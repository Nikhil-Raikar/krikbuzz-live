import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { WebSocket } from 'ws';
import { startApp, fakeLlm } from './helpers.ts';

let app: Awaited<ReturnType<typeof startApp>>;
let fake: Awaited<ReturnType<typeof fakeLlm>>;
let fan = '', admin = '';
const M = '/api/matches/demo';

before(async () => {
  fake = await fakeLlm();
  app = await startApp({ commentaryBatchMs: 50, commentaryOnlyWhenWatched: false }, fake.llm);
  fan = (await app.call('/api/auth/signup', { email: 'Fan@Test.io', password: 'secret123', name: 'Fan', role: 'admin' })).body.token;
  admin = (await app.call('/api/auth/login', { email: 'admin@test.io', password: 'admin-pass-123' })).body.token;
});
after(async () => { await app.close(); fake.server.close(); });

const bowl = (outcome?: string) => app.call(`${M}/simulate`, outcome ? { outcome } : {}, admin);

/** Collect messages until `done` says stop. */
function listen(since: number, done: (msgs: any[]) => boolean) {
  const ws = new WebSocket(`${app.ws}/ws?matchId=demo&since=${since}`);
  const msgs: any[] = [];
  const result = new Promise<any[]>((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('timeout')), 4000);
    ws.on('message', d => { msgs.push(JSON.parse(String(d))); if (done(msgs)) { clearTimeout(t); ws.close(); resolve(msgs); } });
  });
  return { ws, result, open: new Promise(r => ws.once('open', r)) };
}

test('health', async () => assert.deepEqual((await app.call('/api/health')).body, { status: 'ok' }));

test('auth and roles are enforced on the server', async () => {
  const me = await app.call('/api/auth/me', undefined, fan);
  assert.equal(me.body.user.role, 'fan', 'role in the signup body is ignored');
  assert.equal((await app.call('/api/auth/signup', { email: 'fan@test.io', password: 'secret123', name: 'x' })).status, 409);
  assert.equal((await app.call('/api/auth/login', { email: 'fan@test.io', password: 'nope-nope' })).status, 401);
  assert.equal((await app.call(`${M}/simulate`, {})).status, 401);
  assert.equal((await app.call(`${M}/simulate`, {}, fan)).status, 403);
  assert.equal((await app.call(`${M}/chat`, { text: 'hi' }, fan + 'x')).status, 401);
});

test('predictions lock, reject doubles and are scored', async () => {
  const p = (over: number, bucket: string) => app.call(`${M}/predictions`, { innings: 1, over, bucket }, fan);
  assert.equal((await p(1, '6-10')).status, 200);
  assert.equal((await p(1, '0-5')).status, 409, 'one per fan per over');
  assert.equal((await p(1, 'lots')).status, 400);
  await bowl('4');
  assert.equal((await p(1, '6-10')).status, 409, 'locked once the over starts');
  assert.equal((await p(3, '6-10')).status, 409, 'only the next over is open');
  assert.equal((await p(2, '0-5')).status, 200);
  for (const o of ['4', '0', '0', '0', '0']) await bowl(o); // over 1 = 8 runs
  const row = (await app.call(`${M}/leaderboard`)).body.leaderboard.find((r: any) => r.name === 'Fan');
  assert.equal(row.points, 10);
  assert.equal(row.played, 1);
});

test('balls since seq', async () => {
  const all = (await app.call(`${M}/balls?since=0`)).body.balls;
  assert.deepEqual(all.map((b: any) => b.seq), [1, 2, 3, 4, 5, 6]);
  assert.equal((await app.call(`${M}/balls?since=4`)).body.balls.length, 2);
  assert.equal((await app.call(`${M}/balls?since=abc`)).status, 400);
});

test('reconnecting client gets missed balls in order, then live ones', async () => {
  const c = listen(2, m => m.filter(x => x.type === 'ball').length >= 8);
  await c.open;
  await Promise.all([bowl('1'), bowl('2'), bowl('0'), bowl('1')]);
  const seqs = (await c.result).filter(x => x.type === 'ball').map(x => x.seq);
  assert.deepEqual(seqs, [3, 4, 5, 6, 7, 8, 9, 10]);
});

test('AI commentary arrives after the ball and is stored', async () => {
  const c = listen(10, m => m.some(x => x.type === 'commentary' && x.seq === 11)); // earlier balls' lines may also arrive
  await c.open;
  await bowl('0');
  const msgs = await c.result;
  assert.ok(msgs.findIndex(x => x.type === 'ball' && x.seq === 11) < msgs.findIndex(x => x.type === 'commentary' && x.seq === 11));
  const stored = (await app.call(`${M}/balls?since=10`)).body.balls[0];
  assert.equal(stored.commentarySource, 'ai');
});

test('chat: broadcast, moderation and rate limit', async () => {
  const c = listen(999, m => m.some(x => x.type === 'chat'));
  await c.open;
  const send = (text: string) => app.call(`${M}/chat`, { text }, fan);
  assert.equal((await send('come on!')).status, 200);
  assert.equal((await c.result).find(x => x.type === 'chat').message.text, 'come on!');
  assert.equal((await send('you idiot')).status, 422);
  assert.equal((await send('a subtle-insult')).status, 422, 'blocked by the LLM layer');
  assert.equal((await send('four')).status, 200);
  assert.equal((await send('five')).status, 200);
  assert.equal((await send('six')).status, 429);
});

test('ask', async () => {
  const top = await app.call(`${M}/ask`, { question: 'Who is the top scorer?' }, fan);
  assert.match(top.body.answer, /top scorer/);
  const no = await app.call(`${M}/ask`, { question: 'Who will win the next world cup?' }, fan);
  assert.equal(no.body.refused, true);
  assert.doesNotMatch(no.body.answer, /\d/);
});

test('push subscriptions cannot point at arbitrary hosts', async () => {
  const sub = { endpoint: 'https://internal.example/x', keys: { p256dh: 'a', auth: 'b' } };
  assert.equal((await app.call(`${M}/push`, { subscription: sub }, fan)).status, 400);
});

test('innings summary is produced when an innings ends', async () => {
  let ball: any;
  for (let i = 0; i < 12 && !ball?.inningsEnd; i++) ball = (await bowl('W')).body.ball;
  assert.equal(ball.inningsEnd, true);
  await new Promise(r => setTimeout(r, 300));
  const s = (await app.call(M)).body.summaries[0];
  assert.equal(s.highlights.length, 3);
});

test('several live matches, history with player of the match', async () => {
  const list = (await app.call('/api/matches')).body.matches;
  assert.equal(list.filter((m: any) => m.status === 'live').length, 3);
  const results = (await app.call('/api/history')).body.results;
  assert.ok(results.length >= 6);
  const { report } = (await app.call(`/api/history/${results[0].matchId}/${results[0].game}`)).body;
  assert.ok(report.playerOfMatch.name && report.cards.length === 2 && report.insights.length >= 3);
  assert.equal((await app.call('/api/matches/north/simulate', { outcome: '6' }, admin)).body.ball.matchId, 'north');
});

test('reactions reach everyone watching, with the sender name', async () => {
  const c = listen(9999, m => m.some(x => x.type === 'reaction'));
  await c.open;
  await app.call(`${M}/react`, { kind: 'party' }, fan);
  const r = (await c.result).find(x => x.type === 'reaction');
  assert.equal(r.kind, 'party');
  assert.equal(r.name, 'Fan');
});
