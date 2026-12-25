import type { Db } from './db.ts';
import { openOver, pointsFor, bucketOf, ballRuns, type Ball, type Bucket } from '../shared/cricket.ts';

export const AI_USER = { id: 'ai-pundit', name: 'AI Pundit' };

export function store(db: Db) {
  const parse = (rows: { data: string }[]): Ball[] => rows.map(r => JSON.parse(r.data));
  const s = {
    async lastBall(matchId: string): Promise<Ball | null> {
      const r = await db.query('SELECT data FROM balls WHERE match_id=$1 ORDER BY seq DESC LIMIT 1', [matchId]);
      return r.length ? JSON.parse(r[0].data) : null;
    },
    async ballsSince(matchId: string, since: number): Promise<Ball[]> {
      return parse(await db.query('SELECT data FROM balls WHERE match_id=$1 AND seq>$2 ORDER BY seq', [matchId, since]));
    },
    async gameBalls(matchId: string, game: number): Promise<Ball[]> {
      return parse(await db.query('SELECT data FROM balls WHERE match_id=$1 AND game=$2 ORDER BY seq', [matchId, game]));
    },
    async currentBalls(matchId: string): Promise<Ball[]> {
      const last = await s.lastBall(matchId);
      return last ? s.gameBalls(matchId, last.game) : [];
    },
    async insertBall(b: Ball) {
      // The primary key rejects a duplicate seq if two instances ever both think they lead.
      await db.query('INSERT INTO balls (match_id,seq,game,innings,over_no,data) VALUES ($1,$2,$3,$4,$5,$6)',
        [b.matchId, b.seq, b.game, b.innings, b.over, JSON.stringify(b)]);
    },
    async setCommentary(matchId: string, seq: number, text: string) {
      const r = await db.query('SELECT data FROM balls WHERE match_id=$1 AND seq=$2', [matchId, seq]);
      if (!r.length) return;
      const b: Ball = { ...JSON.parse(r[0].data), commentary: text, commentarySource: 'ai' };
      await db.query('UPDATE balls SET data=$3 WHERE match_id=$1 AND seq=$2', [matchId, seq, JSON.stringify(b)]);
    },

    /** Insert only while the over has not started. Atomic in a single statement. */
    async addPrediction(matchId: string, p: { game: number; innings: number; over: number }, userId: string, bucket: Bucket):
      Promise<'ok' | 'duplicate' | 'locked'> {
      const r = await db.query(
        `INSERT INTO predictions (match_id,game,innings,over_no,user_id,bucket,created_at)
         SELECT $1,CAST($2 AS INTEGER),CAST($3 AS INTEGER),CAST($4 AS INTEGER),$5,$6,CAST($7 AS BIGINT)
         WHERE NOT EXISTS (SELECT 1 FROM balls WHERE match_id=$1 AND game=$2 AND innings=$3 AND over_no=$4)
         ON CONFLICT DO NOTHING RETURNING user_id`,
        [matchId, p.game, p.innings, p.over, userId, bucket, Date.now()]);
      if (r.length) return 'ok';
      const mine = await s.myPrediction(matchId, p, userId);
      return mine ? 'duplicate' : 'locked';
    },
    async myPrediction(matchId: string, p: { game: number; innings: number; over: number }, userId: string) {
      const r = await db.query(
        'SELECT bucket, points FROM predictions WHERE match_id=$1 AND game=$2 AND innings=$3 AND over_no=$4 AND user_id=$5',
        [matchId, p.game, p.innings, p.over, userId]);
      return r[0] ? { bucket: r[0].bucket as Bucket, points: r[0].points as number | null } : null;
    },
    /** Score a finished over. Safe to call twice: only unscored rows change. */
    async scoreOver(last: Ball) {
      const balls = (await s.gameBalls(last.matchId, last.game)).filter(b => b.innings === last.innings && b.over === last.over);
      const actual = bucketOf(balls.reduce((t, b) => t + ballRuns(b), 0));
      const startedAt = balls[0].ts;
      const key = [last.matchId, last.game, last.innings, last.over];
      const where = 'match_id=$1 AND game=$2 AND innings=$3 AND over_no=$4 AND points IS NULL';
      // Anything that arrived after the first delivery (a lock race) scores nothing and is dropped.
      await db.query(`DELETE FROM predictions WHERE ${where} AND created_at > $5`, [...key, startedAt]);
      for (const bucket of ['0-5', '6-10', '11+'] as Bucket[])
        await db.query(`UPDATE predictions SET points=$5 WHERE ${where} AND bucket=$6`, [...key, pointsFor(bucket, actual), bucket]);
      return actual;
    },
    async leaderboard(matchId: string, limit = 50) {
      const rows = await db.query(
        `SELECT p.user_id AS "userId", COALESCE(u.name, $3) AS name,
           CAST(SUM(p.points) AS INTEGER) AS points,
           CAST(SUM(CASE WHEN p.points=10 THEN 1 ELSE 0 END) AS INTEGER) AS correct,
           CAST(COUNT(*) AS INTEGER) AS played
         FROM predictions p LEFT JOIN users u ON u.id=p.user_id
         WHERE p.match_id=$1 AND p.points IS NOT NULL
         GROUP BY p.user_id, u.name ORDER BY points DESC, correct DESC, played ASC, p.user_id LIMIT $2`,
        [matchId, limit, AI_USER.name]);
      return rows.map((r: any, i: number) => ({ rank: i + 1, ...r, isAI: r.userId === AI_USER.id }));
    },
    async nextOpen(matchId: string) { return openOver(await s.lastBall(matchId)); },

    async saveResult(r: { matchId: string; game: number; endedAt: number }) {
      await db.query(`INSERT INTO results (match_id,game,ended_at,data) VALUES ($1,$2,$3,$4)
        ON CONFLICT (match_id,game) DO UPDATE SET data=excluded.data`, [r.matchId, r.game, r.endedAt, JSON.stringify(r)]);
    },
    async results(limit = 30) {
      const rows = await db.query('SELECT data FROM results ORDER BY ended_at DESC, match_id LIMIT $1', [limit]);
      return rows.map((x: any) => JSON.parse(x.data));
    },
    async result(matchId: string, game: number) {
      const r = await db.query('SELECT data FROM results WHERE match_id=$1 AND game=$2', [matchId, game]);
      return r[0] ? JSON.parse(r[0].data) : null;
    },
    async myPoints(userId: string): Promise<Record<string, number>> {
      const r = await db.query(
        'SELECT match_id, CAST(SUM(points) AS INTEGER) AS points FROM predictions WHERE user_id=$1 AND points IS NOT NULL GROUP BY match_id', [userId]);
      return Object.fromEntries(r.map((x: any) => [x.match_id, x.points]));
    },

    async addChat(m: { id: string; matchId: string; userId: string; name: string; text: string; ts: number }) {
      await db.query('INSERT INTO chat (id,match_id,user_id,name,body,created_at) VALUES ($1,$2,$3,$4,$5,$6)',
        [m.id, m.matchId, m.userId, m.name, m.text, m.ts]);
    },
    async recentChat(matchId: string) {
      const rows = await db.query(
        'SELECT id, user_id AS "userId", name, body AS text, created_at AS ts FROM chat WHERE match_id=$1 ORDER BY created_at DESC LIMIT 50', [matchId]);
      return rows.reverse();
    },
    async saveSummary(matchId: string, game: number, innings: number, data: unknown) {
      await db.query(`INSERT INTO summaries (match_id,game,innings,data) VALUES ($1,$2,$3,$4)
        ON CONFLICT (match_id,game,innings) DO UPDATE SET data=excluded.data`, [matchId, game, innings, JSON.stringify(data)]);
    },
    async recentSummaries(matchId: string) {
      const r = await db.query('SELECT data FROM summaries WHERE match_id=$1 ORDER BY game DESC, innings DESC LIMIT 2', [matchId]);
      return r.map((x: any) => JSON.parse(x.data));
    },
  };
  return s;
}
export type Store = ReturnType<typeof store>;
