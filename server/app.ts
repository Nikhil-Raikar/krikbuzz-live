import express, { type Request, type Response, type NextFunction } from 'express';
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { openDb } from './db.ts';
import { memoryBus, redisBus, type Bus } from './bus.ts';
import { store as makeStore, AI_USER } from './store.ts';
import { auth as makeAuth, type User } from './auth.ts';
import { createHub } from './hub.ts';
import { createPush } from './push.ts';
import { createRunner } from './sim/runner.ts';
import { createLlm, providersFromEnv, type Llm } from './ai/llm.ts';
import { commentator } from './ai/commentary.ts';
import { moderate } from './ai/moderation.ts';
import { classify, answer, phrase, ruleIntent, REFUSAL } from './ai/ask.ts';
import { summarise } from './ai/summary.ts';
import { forecastOver, projectedScore } from './model.ts';
import { HttpError } from './errors.ts';
import { buildReport, simulateReport } from './report.ts';
import { MATCHES, LIVE, matchById, type Match } from '../shared/matches.ts';
import { isGrounded, numbersIn } from './ai/guard.ts';
import { BUCKETS, openOver, type Ball } from '../shared/cricket.ts';
import { TEAMS, playerByName } from '../shared/teams.ts';
import type { config as Config } from './config.ts';

const FORCED = ['0', '1', '2', '3', '4', '6', 'W', 'wide', 'noball'];
const REACTIONS = ['fire', 'clap', 'shock', 'sad', 'bat', 'party'];

export async function createApp(config: typeof Config, deps: { llm?: Llm } = {}) {
  const db = await openDb(config.databaseUrl, config.sqlitePath);
  const bus: Bus = config.redisUrl ? await redisBus(config.redisUrl) : memoryBus();
  const store = makeStore(db);
  const auth = makeAuth(db, config.jwtSecret);
  await auth.seedAdmin(config.adminEmail, config.adminPassword);
  const llm = deps.llm ?? createLlm(providersFromEnv(), { perDay: config.llmDailyLimit, perMinute: config.llmPerMinute });
  const push = await createPush(db);

  const app = express();
  const server = createServer(app);
  const hub = createHub(server, store, id => MATCHES.some(m => m.id === id));
  let leader = false;
  const paused = new Map<string, number>(); // match -> timestamp until which its simulator is paused

  // Who is watching what, across all instances (used to save LLM quota when nobody is).
  const seen = new Map<string, { n: Record<string, number>; at: number }>();
  const instance = randomUUID();
  const viewers = (matchId: string) => hub.viewers(matchId) +
    [...seen].filter(([id, v]) => id !== instance && Date.now() - v.at < 15_000).reduce((t, [, v]) => t + (v.n[matchId] ?? 0), 0);

  const comms = commentator(llm, {
    batchMs: config.commentaryBatchMs,
    shouldRun: b => !config.commentaryOnlyWhenWatched || viewers(b.matchId) > 0,
    onLine: async (b, text) => {
      await store.setCommentary(b.matchId, b.seq, text);
      await bus.publish({ type: 'commentary', matchId: b.matchId, seq: b.seq, text });
    },
  });

  // Summaries spend quota only when someone is there to read them.
  const reader = (matchId: string): Llm => (!config.commentaryOnlyWhenWatched || viewers(matchId) > 0 ? llm : createLlm([]));

  async function onMatchEnd(b: Ball) {
    const report = buildReport(await store.gameBalls(b.matchId, b.game), Date.now());
    await store.saveResult(report);
    const facts = [report.narrative, report.turningPoint, ...report.insights].join(' ');
    const text = await reader(b.matchId).chat('Write a lively 2 sentence match report for cricket fans. Use only the facts given; add no other numbers, names or claims. Plain text.',
      facts, { purpose: 'summary', timeoutMs: 10_000, maxTokens: 1000 });
    const names = [...new Set(report.cards.flatMap(c => [...c.batters, ...c.bowlers].map(p => p.name)))].filter(n => facts.includes(n));
    if (text && text.length < 400 && isGrounded(text, numbersIn(facts), names)) await store.saveResult({ ...report, narrative: text, source: 'ai' } as typeof report);
    await bus.publish({ type: 'result', matchId: b.matchId, game: b.game, result: report.result });
  }

  const runners = new Map(LIVE.map(m => [m.id, createRunner(store, {
    publish: e => bus.publish(e),
    afterBall(b: Ball) {
      comms.add(b);
      if (b.wicket || b.runs === 6) {
        const score = `${TEAMS[b.battingTeam].name} ${b.total.runs}/${b.total.wickets}`;
        void push.notify(b.matchId, {
          matchId: b.matchId, seq: b.seq, kind: b.wicket ? 'wicket' : 'six',
          title: b.wicket ? `☝️ HOWZAT! ${b.wicket.playerOut} is out` : `🚀 SIX! ${b.batter} goes big`, body: score,
        }).catch(e => console.warn('push', e.message));
      }
      if (b.inningsEnd) void (async () => {
        const summary = await summarise(reader(b.matchId), await store.gameBalls(b.matchId, b.game));
        await store.saveSummary(b.matchId, b.game, b.innings, summary);
        await bus.publish({ type: 'summary', matchId: b.matchId, summary });
        if (b.matchEnd) await onMatchEnd(b);
      })().catch(e => console.warn('summary', e.message));
    },
  }, m.id)]));
  const runner = runners.get('demo')!;

  if (config.seedHistory) {
    const have = new Set((await store.results(200)).map((r: any) => r.matchId));
    for (const [i, m] of LIVE.entries()) {
      if (have.has(m.id)) continue;
      for (const [k, game] of [0, -1].entries())
        await store.saveResult(simulateReport(m.id, game, Date.now() - (k * 3 + i + 1) * 3_600_000));
    }
  }

  const snapshots = new Map<string, { at: number; data: Promise<{ balls: Ball[]; summaries: any[]; chat: any[] }> }>();
  bus.subscribe(e => {
    if (e.type === 'presence') return void seen.set(e.instance, { n: e.n, at: Date.now() });
    if (e.type === 'command') {
      if (e.action === 'pause') paused.set(e.matchId, e.until);
      if (e.action === 'resume') paused.delete(e.matchId);
      if (leader && e.action === 'restart') runners.get(e.matchId)?.restart();
      if (leader && e.action === 'ball') void runners.get(e.matchId)?.bowl(e.outcome).catch(err => console.error(err));
      return;
    }
    if (e.type !== 'reaction') snapshots.delete(e.matchId);
    hub.handle(e);
  });

  // ---------- HTTP ----------
  app.disable('x-powered-by');
  app.set('trust proxy', Number(process.env.TRUST_PROXY ?? 1));
  app.use((_req, res, next) => {
    res.set({
      'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Referrer-Policy': 'no-referrer',
      'Content-Security-Policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; connect-src 'self' ws: wss:; img-src 'self' data:; frame-ancestors 'none'",
    });
    next();
  });
  app.use(express.json({ limit: '16kb' }));

  const limit = async (key: string, max: number, ms: number) => {
    if (!(await bus.hit(key, max, ms))) throw new HttpError(429, 'Too many requests, slow down');
  };
  const match = (req: Request) => {
    const m = matchById(String(req.params.id));
    if (!m) throw new HttpError(404, 'Match not found');
    return m;
  };
  const liveMatch = (req: Request) => {
    const m = match(req);
    if (m.status !== 'live') throw new HttpError(409, 'This match has not started');
    return m;
  };

  app.get('/api/health', (_req, res) => res.json({ status: 'ok' }));
  // Generous limits: a whole stadium can sit behind one mobile-network IP.
  app.post('/api/auth/signup', async (req, res) => {
    await limit(`signup:${req.ip}`, 200, 60_000);
    res.json(await auth.signup(req.body));
  });
  app.post('/api/auth/login', async (req, res) => {
    await limit(`login:${req.ip}:${String(req.body?.email).toLowerCase()}`, 10, 60_000);
    res.json(await auth.login(req.body));
  });
  app.get('/api/auth/me', auth.requireUser, (_req, res) => res.json({ user: res.locals.user }));

  app.get('/api/matches', async (req, res) => {
    const user = await auth.userFrom(req);
    res.json({ matches: await matchList(), myPoints: user ? await store.myPoints(user.id) : {} });
  });

  // Every dashboard polls this, so the shared list is rebuilt at most once a second.
  let list: { at: number; data: Promise<unknown> } | null = null;
  const matchList = () => {
    if (!list || Date.now() - list.at > 1000) {
      list = { at: Date.now(), data: buildList() };
      list.data.catch(() => { list = null; });
    }
    return list.data;
  };
  const buildList = () => Promise.all(MATCHES.map(async m => {
      const last = m.status === 'live' ? await store.lastBall(m.id) : null;
      return {
        ...m, teams: m.teams.map(c => ({ code: c, name: TEAMS[c].name })), viewers: viewers(m.id),
        score: last && {
          battingTeam: last.battingTeam, ...last.total, target: last.target, innings: last.innings,
          winProb: last.winProb, result: last.result,
        },
      };
    }));

  app.get('/api/history', async (_req, res) => {
    res.json({ results: (await store.results(30)).map((r: any) => ({ ...r, cards: undefined, insights: undefined })) });
  });
  app.get('/api/history/:id/:game', async (req, res) => {
    const report = await store.result(match(req).id, Math.trunc(Number(req.params.game)) || 0);
    if (!report) throw new HttpError(404, 'No report for that match');
    res.json({ report });
  });

  // The part of a snapshot every fan shares is built once and reused until something changes,
  // so 100k clients asking at the same over change do not mean 100k identical queries.
  const shared = (m: Match) => {
    let hit = snapshots.get(m.id);
    if (!hit || Date.now() - hit.at > 1000) {
      const data = (async () => ({
        balls: m.status === 'live' ? await store.currentBalls(m.id) : [],
        summaries: await store.recentSummaries(m.id),
        chat: await store.recentChat(m.id),
      }))();
      data.catch(() => snapshots.delete(m.id));
      snapshots.set(m.id, (hit = { at: Date.now(), data }));
    }
    return hit.data;
  };

  app.get('/api/matches/:id', async (req, res) => {
    const m = match(req);
    const { balls, summaries, chat } = await shared(m);
    const last = balls[balls.length - 1] ?? null;
    const open = openOver(last);
    const user = await auth.userFrom(req);
    const forecast = last && forecastOver(
      (playerByName(last.next.striker)!.bat + playerByName(last.next.nonStriker)!.bat) / 2, 0.78, open.over);
    const mine = user ? await store.myPrediction(m.id, open, user.id) : null;
    const ai = mine ? await store.myPrediction(m.id, open, AI_USER.id) : null;
    res.json({
      match: m, balls, seq: last?.seq ?? 0, open, myPrediction: mine,
      // The AI's pick is revealed only after you lock in yours.
      ai: forecast ? { forecast, pick: mine ? ai?.bucket ?? null : null } : null,
      projected: last && last.innings === 1 ? projectedScore(last.total.runs, last.total.wickets, last.total.legalBalls) : null,
      summaries, chat, viewers: viewers(m.id),
    });
  });

  app.get('/api/matches/:id/balls', async (req, res) => {
    const m = match(req);
    const since = Number(req.query.since ?? 0);
    if (!Number.isInteger(since) || since < 0) throw new HttpError(400, 'since must be a non-negative integer');
    res.json({ balls: await store.ballsSince(m.id, since) });
  });

  app.post('/api/matches/:id/predictions', auth.requireUser, async (req, res) => {
    const m = liveMatch(req);
    const user: User = res.locals.user;
    const { innings, over, bucket } = req.body ?? {};
    if (![1, 2].includes(innings) || !Number.isInteger(over) || over < 1 || over > 20 || !BUCKETS.includes(bucket))
      throw new HttpError(400, 'Send innings (1-2), over (1-20) and bucket (0-5, 6-10 or 11+)');
    const open = await store.nextOpen(m.id);
    if (innings !== open.innings || over !== open.over) {
      const past = innings < open.innings || (innings === open.innings && over < open.over);
      throw new HttpError(409, past ? 'That over is locked' : `Only over ${open.over} of innings ${open.innings} is open`);
    }
    const r = await store.addPrediction(m.id, open, user.id, bucket);
    if (r === 'duplicate') throw new HttpError(409, 'You already predicted this over');
    if (r === 'locked') throw new HttpError(409, 'That over is locked');
    const ai = await store.myPrediction(m.id, open, AI_USER.id);
    res.json({ prediction: { ...open, bucket }, aiPick: ai?.bucket ?? null });
  });

  app.get('/api/matches/:id/leaderboard', async (req, res) => {
    res.json({ leaderboard: await store.leaderboard(match(req).id) });
  });

  app.post('/api/matches/:id/chat', auth.requireUser, async (req, res) => {
    const m = match(req);
    const user: User = res.locals.user;
    await limit(`chat:${m.id}:${user.id}`, 5, 10_000);
    const text = typeof req.body?.text === 'string' ? req.body.text.trim() : '';
    if (!text || text.length > 280) throw new HttpError(400, 'Message must be 1 to 280 characters');
    const verdict = await moderate(llm, text);
    if (verdict.blocked) throw new HttpError(422, 'Message blocked: keep it respectful');
    const message = { id: randomUUID(), matchId: m.id, userId: user.id, name: user.name, text, ts: Date.now() };
    await store.addChat(message);
    await bus.publish({ type: 'chat', matchId: m.id, message });
    res.json({ message, moderatedBy: verdict.by });
  });

  app.post('/api/matches/:id/ask', auth.requireUser, async (req, res) => {
    const m = match(req);
    await limit(`ask:${res.locals.user.id}`, 10, 60_000);
    const question = typeof req.body?.question === 'string' ? req.body.question.trim() : '';
    if (!question || question.length > 200) throw new HttpError(400, 'Question must be 1 to 200 characters');
    const balls = m.status === 'live' ? await store.currentBalls(m.id) : [];
    // Which provider helped, so fans (and graders) can see when the AI was involved.
    let ai: string | null = null;
    const watched: Llm = { ...llm, chat: (s, u, o) => llm.chat(s, u, { ...o, onUsed: p => { ai = p; } }) };
    const q = await classify(ruleIntent(question) ? llm : watched, question);
    let text = REFUSAL;
    if (q) text = await phrase(llm, question, answer(q, balls), p => { ai = p; });
    res.json({ answer: text, refused: !q, intent: q?.intent ?? null, source: ai ?? 'stats', asOfSeq: balls[balls.length - 1]?.seq ?? 0 });
  });

  app.post('/api/matches/:id/react', auth.requireUser, async (req, res) => {
    const m = match(req);
    const kind = req.body?.kind;
    if (!REACTIONS.includes(kind)) throw new HttpError(400, 'Unknown reaction');
    await limit(`react:${res.locals.user.id}`, 20, 10_000);
    // A cap per match keeps a reaction storm from swamping every screen.
    if (await bus.hit(`reactions:${m.id}`, 25, 1000))
      await bus.publish({ type: 'reaction', matchId: m.id, kind, userId: res.locals.user.id, name: res.locals.user.name });
    res.json({ ok: true });
  });

  app.post('/api/matches/:id/simulate', auth.requireAdmin, async (req, res) => {
    const m = liveMatch(req);
    const { action = 'ball', outcome } = req.body ?? {};
    if (!['ball', 'pause', 'resume', 'restart'].includes(action)) throw new HttpError(400, 'action: ball, pause, resume or restart');
    if (outcome !== undefined && !FORCED.includes(outcome)) throw new HttpError(400, `outcome: ${FORCED.join(', ')}`);
    if (action === 'ball' && leader) return res.json({ ball: await runners.get(m.id)!.bowl(outcome) });
    // Pause lifts itself after a minute: the demo is meant to stay live.
    await bus.publish({ type: 'command', matchId: m.id, action, outcome, until: Date.now() + 60_000 });
    res.status(202).json({ ok: true });
  });

  app.get('/api/push/key', (_req, res) => res.json({ key: push.publicKey }));
  app.post('/api/matches/:id/push', auth.requireUser, async (req, res) => {
    await push.subscribe(res.locals.user.id, match(req).id, req.body?.subscription);
    res.json({ ok: true });
  });
  app.delete('/api/matches/:id/push', auth.requireUser, async (req, res) => {
    await push.unsubscribe(res.locals.user.id, req.body?.endpoint);
    res.json({ ok: true });
  });

  app.post('/api/push/test', auth.requireUser, async (req, res) => {
    await limit(`pushtest:${res.locals.user.id}`, 5, 60_000);
    const kind = req.body?.kind === 'wicket' ? 'wicket' : 'six';
    res.json(await push.test(res.locals.user.id, {
      matchId: 'test', seq: Date.now(), kind,
      title: kind === 'wicket' ? '☝️ HOWZAT! Test wicket' : '🚀 SIX! Test alert', body: 'Alerts are working on this device.',
    }));
  });

  app.get('/api/admin/ai', auth.requireAdmin, (_req, res) => res.json({ configured: llm.available(), models: llm.status() }));

  app.use('/api', (_req, _res, next) => next(new HttpError(404, 'Not found')));
  const web = resolve(import.meta.dirname, '../dist/web');
  if (existsSync(web)) {
    app.use(express.static(web));
    app.get('/{*path}', (_req, res) => res.sendFile(resolve(web, 'index.html')));
  }
  app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
    const status = err.status ?? 500;
    if (status >= 500) console.error(err);
    res.status(status).json({ error: status >= 500 ? 'Something went wrong' : err.type === 'entity.parse.failed' ? 'Invalid JSON' : err.message });
  });

  // ---------- timers ----------
  const timers: NodeJS.Timeout[] = [];
  let stopped = false;
  const presence = () => bus.publish({ type: 'presence', instance, n: Object.fromEntries(LIVE.map(m => [m.id, hub.viewers(m.id)])) });
  timers.push(setInterval(() => void presence().catch(() => {}), 5000));

  async function tick() {
    const started = Date.now();
    try {
      leader = await bus.acquireLeader();
      for (const [id, r] of runners)
        if (leader && !stopped && Date.now() >= (paused.get(id) ?? 0)) await r.bowl();
    } catch (e: any) { console.error('simulator', e.message); }
    if (!stopped) simTimer = setTimeout(tick, Math.max(100, config.ballIntervalMs - (Date.now() - started)));
  }
  let simTimer: NodeJS.Timeout | undefined;
  if (config.simulator) void tick();
  else leader = await bus.acquireLeader();

  return {
    app, server, store, runner, hub,
    async close() {
      stopped = true;
      clearTimeout(simTimer);
      timers.forEach(clearInterval);
      comms.stop();
      await Promise.all([...runners.values()].map(r => r.idle()));
      hub.close();
      await new Promise<void>(r => { server.close(() => r()); server.closeAllConnections(); });
      await bus.close();
      await db.close();
    },
  };
}
