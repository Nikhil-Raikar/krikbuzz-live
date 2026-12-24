// Two instances behind one Postgres + Redis: fans on A and B must see identical streams.
import { WebSocket } from 'ws';
const [a, b] = ['http://localhost:3201', 'http://localhost:3202'];
const got: number[][] = [[], []];
const ws = [a, b].map((u, i) => {
  const s = new WebSocket(`${u.replace('http', 'ws')}/ws?matchId=demo&since=0`);
  s.on('message', d => { const m = JSON.parse(String(d)); if (m.type === 'ball') got[i].push(m.seq); });
  return s;
});
const post = async (url: string, body: unknown, token?: string) => {
  const r = await fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(body) });
  return { status: r.status, body: (await r.json()) as any };
};
const token = (await post(`${a}/api/auth/signup`, { email: `m${Date.now()}@x.io`, password: 'secret123', name: 'Multi' })).body.token;
let chatOnB = false;
ws[1].on('message', d => { if (JSON.parse(String(d)).type === 'chat') chatOnB = true; });
await new Promise(r => setTimeout(r, 1000));
await post(`${a}/api/matches/demo/chat`, { text: 'hello from A' }, token);
// Rate limit is shared across instances.
const codes: number[] = [];
for (let i = 0; i < 5; i++) codes.push((await post(`${i % 2 ? a : b}/api/matches/demo/chat`, { text: `msg ${i}` }, token)).status);
await new Promise(r => setTimeout(r, 6000));
console.log('before failover', got.map(g => g.length), 'chat reached B:', chatOnB, 'chat codes:', codes.join(','));
process.send?.('x');
const { execSync } = await import('node:child_process');
execSync(`kill -INT $(cat /tmp/kbA.pid)`); // kill the first instance; B must take over
await new Promise(r => setTimeout(r, 11000));
const gapless = (g: number[]) => g.every((s, i) => i === 0 || s === g[i - 1] + 1);
console.log('after stopping A: B received', got[1].length, 'balls, gapless:', gapless(got[1]), 'A stream gapless:', gapless(got[0]));
ws.forEach(s => s.close());
