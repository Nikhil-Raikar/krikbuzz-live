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
import { classify, answer, REFUSAL } from './ai/ask.ts';
import { summarise } from './ai/summary.ts';
import { forecastOver, projectedScore } from './model.ts';
import { HttpError } from './errors.ts';
import { BUCKETS, openOver, type Ball } from '../shared/cricket.ts';
import { TEAMS, playerByName } from '../shared/teams.ts';
import type { config as Config } from './config.ts';

const MATCHES = [
  { id: 'demo', title: 'Krikbuzz Premier · Live demo', teams: ['MUM', 'BLR'], status: 'live' },
  { id: 'final', title: 'Krikbuzz Premier · Final', teams: ['BLR', 'MUM'], status: 'upcoming' },
];
const FORCED = ['0', '1', '2', '3', '4', '6', 'W', 'wide', 'noball'];
const REACTIONS = ['fire', 'clap', 'shock', 'sad'];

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
  let paused = 0; // timestamp until which the simulator is paused

  // How many fans are watching across all instances (used to save LLM quota when nobody is).
  const seen = new Map<string, { n: number; at: number }>();
  const instance = randomUUID();
  const watchers = () => [...seen.values()].filter(v => Date.now() - v.at < 15_000).reduce((t, v) => t + v.n, 0);

  const comms = commentator(llm, {
    batchMs: config.commentaryBatchMs,
    shouldRun: () => !config.commentaryOnlyWhenWatched || watchers() + hub.viewers('demo') > 0,
    onLine: async (b, text) => {
      await store.setCommentary(b.matchId, b.seq, text);
      await bus.publish({ type: 'commentary', matchId: b.matchId, seq: b.seq, text });
    },
  });

  const runner = createRunner(store, {
    publish: e => bus.publish(e),
    afterBall(b: Ball) {
      comms.add(b);
      if (b.wicket) void push.notify(b.matchId, `WICKET! ${TEAMS[b.battingTeam].name} ${b.total.runs}/${b.total.wickets}`,
        `${b.wicket.playerOut} is out (${b.wicket.kind}).`).catch(() => {});
      if (b.inningsEnd) void (async () => {
        const summary = await summarise(llm, await store.gameBalls(b.matchId, b.game));
        await store.saveSummary(b.matchId, b.game, b.innings, summary);
        await bus.publish({ type: 'summary', matchId: b.matchId, summary });
      })().catch(e => console.warn('summary', e.message));
    },
  });

  let reactions: Record<string, number> = {};
  const snapshots = new Map<string, { at: number; data: Promise<{ balls: Ball[]; summaries: any[]; chat: any[] }> }>();
  bus.subscribe(e => {
    if (e.type === 'presence') return void seen.set(e.instance, { n: e.n, at: Date.now() });
    if (e.type === 'command') {
      if (e.action === 'pause') paused = e.until;
      if (e.action === 'resume') paused = 0;
      if (leader && e.action === 'restart') runner.restart();
      if (leader && e.action === 'ball') void runner.bowl(e.outcome).catch(err => console.error(err));
      return;
    }
    if (e.type !== 'reactions') snapshots.delete(e.matchId);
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
    const m = MATCHES.find(x => x.id === req.params.id);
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

  app.get('/api/matches', async (_req, res) => {
    const last = await store.lastBall('demo');
    res.json({
      matches: MATCHES.map(m => ({
        ...m, teams: m.teams.map(c => ({ code: c, name: TEAMS[c].name })),
        score: m.id === 'demo' && last ? { battingTeam: last.battingTeam, ...last.total } : null,
      })),
    });
  });

  // The part of a snapshot every fan shares is built once and reused until something changes,
  // so 100k clients asking at the same over change do not mean 100k identical queries.
  const shared = (m: (typeof MATCHES)[number]) => {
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
      summaries, chat, viewers: hub.viewers(m.id),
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
    if ((await moderate(llm, text)).blocked) throw new HttpError(422, 'Message blocked: keep it respectful');
    const message = { id: randomUUID(), matchId: m.id, userId: user.id, name: user.name, text, ts: Date.now() };
    await store.addChat(message);
    await bus.publish({ type: 'chat', matchId: m.id, message });
    res.json({ message });
  });

  app.post('/api/matches/:id/ask', auth.requireUser, async (req, res) => {
    const m = match(req);
    await limit(`ask:${res.locals.user.id}`, 10, 60_000);
    const question = typeof req.body?.question === 'string' ? req.body.question.trim() : '';
    if (!question || question.length > 200) throw new HttpError(400, 'Question must be 1 to 200 characters');
    const balls = m.status === 'live' ? await store.currentBalls(m.id) : [];
    const q = await classify(llm, question);
    res.json({
      answer: q ? answer(q, balls) : REFUSAL,
      refused: !q, intent: q?.intent ?? null, asOfSeq: balls[balls.length - 1]?.seq ?? 0,
    });
  });

  app.post('/api/matches/:id/react', auth.requireUser, async (req, res) => {
    const m = match(req);
    const kind = req.body?.kind;
    if (!REACTIONS.includes(kind)) throw new HttpError(400, 'Unknown reaction');
    await limit(`react:${res.locals.user.id}`, 20, 10_000);
    reactions[`${m.id}:${kind}`] = (reactions[`${m.id}:${kind}`] ?? 0) + 1;
    res.json({ ok: true });
  });

  app.post('/api/matches/:id/simulate', auth.requireAdmin, async (req, res) => {
    liveMatch(req);
    const { action = 'ball', outcome } = req.body ?? {};
    if (!['ball', 'pause', 'resume', 'restart'].includes(action)) throw new HttpError(400, 'action: ball, pause, resume or restart');
    if (outcome !== undefined && !FORCED.includes(outcome)) throw new HttpError(400, `outcome: ${FORCED.join(', ')}`);
    if (action === 'ball' && leader) return res.json({ ball: await runner.bowl(outcome) });
    // Pause lifts itself after a minute: the demo is meant to stay live.
    await bus.publish({ type: 'command', matchId: 'demo', action, outcome, until: Date.now() + 60_000 });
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
  timers.push(setInterval(() => void bus.publish({ type: 'presence', instance, n: hub.viewers('demo') }).catch(() => {}), 5000));
  timers.push(setInterval(() => {
    for (const m of MATCHES) {
      const counts = Object.fromEntries(REACTIONS.map(k => [k, reactions[`${m.id}:${k}`] ?? 0]).filter(([, n]) => n));
      if (Object.keys(counts).length) void bus.publish({ type: 'reactions', matchId: m.id, counts }).catch(() => {});
    }
    reactions = {};
  }, 1000));

  async function tick() {
    const started = Date.now();
    try {
      leader = await bus.acquireLeader();
      if (leader && Date.now() >= paused && !stopped) await runner.bowl();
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
      await runner.idle();
      hub.close();
      await new Promise<void>(r => { server.close(() => r()); server.closeAllConnections(); });
      await bus.close();
      await db.close();
    },
  };
}
