// N WebSocket fans: measures ball delivery latency, checks for gaps, and tests reconnect replay.
// Usage: npm run loadtest -- https://your-app.example.com 50 30
import { WebSocket } from 'ws';

const [url = 'http://localhost:3000', nArg = '50', secArg = '20'] = process.argv.slice(2);
const n = Number(nArg), seconds = Number(secArg);
const wsBase = url.replace(/^http/, 'ws').replace(/\/$/, '');
const start: number = ((await (await fetch(`${url}/api/matches/demo`)).json()) as any).seq;

const arrivals = new Map<number, number[]>(); // seq -> arrival time at each client
const latencies: number[] = [];
let problems = 0;

function client(since: number, got: number[]) {
  const ws = new WebSocket(`${wsBase}/ws?matchId=demo&since=${since}`);
  ws.on('message', d => {
    const m = JSON.parse(String(d));
    if (m.type !== 'ball') return;
    const expected = (got.at(-1) ?? since) + 1;
    if (m.seq !== expected) problems++;
    got.push(m.seq);
    const now = Date.now();
    latencies.push(now - m.ts);
    (arrivals.get(m.seq) ?? arrivals.set(m.seq, []).get(m.seq)!).push(now);
  });
  ws.on('error', () => problems++);
  return ws;
}

const logs = Array.from({ length: n }, () => [] as number[]);
const sockets = logs.map(g => client(start, g));
await new Promise(r => setTimeout(r, (seconds * 1000) / 2));
// Drop one fan, let the match move on, reconnect with the last seq.
sockets[0].close();
await new Promise(r => setTimeout(r, 6000));
sockets[0] = client(logs[0].at(-1) ?? start, logs[0]);
await new Promise(r => setTimeout(r, Math.max(2000, (seconds * 1000) / 2 - 6000)));
await new Promise(r => setTimeout(r, 200));
sockets.forEach(s => s.close());

const full = [...arrivals].filter(([, t]) => t.length >= n - 1);
const spread = Math.max(...full.map(([, t]) => Math.max(...t.slice(0, n - 1)) - Math.min(...t)));
const short = logs.filter(g => g.length < full.length - 1).length;
latencies.sort((a, b) => a - b);
const pct = (p: number) => latencies[Math.min(latencies.length - 1, Math.floor(p * latencies.length))];
console.log({
  clients: n, balls: arrivals.size, clientsMissingBalls: short, orderingOrGapErrors: problems,
  maxFanOutSpreadMs: spread,
  // Uses the server's clock, so only meaningful when server and tester share a clock (or are NTP synced).
  latencyMs: { p50: pct(0.5), p99: pct(0.99) },
  reconnectedClientGapless: logs[0].every((s, i) => i === 0 || s === logs[0][i - 1] + 1),
});
process.exit(problems || short ? 1 : 0);
