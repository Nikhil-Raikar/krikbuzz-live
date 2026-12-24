// WebSocket hub. Guarantees each client sees every ball after `since`, once, in seq order.
import { WebSocketServer, WebSocket } from 'ws';
import type { Server } from 'node:http';
import type { Ball } from '../shared/cricket.ts';
import type { Store } from './store.ts';

interface Client { ws: WebSocket; matchId: string; last: number; ready: boolean; pending: Ball[]; alive: boolean }
const RING = 600;             // recent balls kept in memory, so reconnect storms do not hit the database
const MAX_BUFFERED = 2_000_000;

export function createHub(server: Server, store: Store, isMatch: (id: string) => boolean) {
  const wss = new WebSocketServer({ noServer: true, maxPayload: 1024 });
  const rooms = new Map<string, Set<Client>>();
  const rings = new Map<string, Ball[]>();
  const chains = new Map<string, Promise<void>>();

  const raw = (c: Client, data: string) => {
    if (c.ws.readyState !== WebSocket.OPEN) return;
    // A consumer that cannot keep up is dropped; it reconnects with its last seq and catches up.
    if (c.ws.bufferedAmount > MAX_BUFFERED) return c.ws.terminate();
    c.ws.send(data);
  };
  const deliver = (c: Client, b: Ball, data = JSON.stringify(b)) => {
    if (b.seq <= c.last) return;
    c.last = b.seq;
    raw(c, data);
  };

  async function missed(matchId: string, since: number): Promise<Ball[]> {
    const ring = rings.get(matchId);
    if (ring?.length && ring[0].seq <= since + 1) return ring.filter(b => b.seq > since);
    return store.ballsSince(matchId, since);
  }

  server.on('upgrade', (req, socket, head) => {
    const url = new URL(req.url ?? '/', 'http://x');
    const matchId = url.searchParams.get('matchId') ?? '';
    if (url.pathname !== '/ws' || !isMatch(matchId)) {
      socket.end('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n');
      return;
    }
    const sinceParam = url.searchParams.get('since');
    wss.handleUpgrade(req, socket, head, ws => void join(ws, matchId, sinceParam).catch(() => ws.close(1011)));
  });

  async function join(ws: WebSocket, matchId: string, sinceParam: string | null) {
    const since = sinceParam === null ? null : Math.max(0, Math.floor(Number(sinceParam)) || 0);
    const c: Client = { ws, matchId, last: since ?? 0, ready: since === null, pending: [], alive: true };
    ws.on('pong', () => { c.alive = true; });
    ws.on('error', () => ws.terminate());
    ws.on('close', () => rooms.get(matchId)?.delete(c));
    // Join first and buffer live balls, so nothing falls between the replay query and going live.
    if (!rooms.has(matchId)) rooms.set(matchId, new Set());
    rooms.get(matchId)!.add(c);
    raw(c, JSON.stringify({ type: 'hello', matchId, viewers: rooms.get(matchId)!.size }));
    if (since === null) return;
    const replay = await missed(matchId, since);
    for (const b of replay) deliver(c, b);
    for (const b of c.pending) deliver(c, b);
    c.pending = [];
    c.ready = true;
    raw(c, JSON.stringify({ type: 'synced', seq: c.last }));
  }

  function fan(matchId: string, b: Ball) {
    const data = JSON.stringify(b);
    for (const c of rooms.get(matchId) ?? []) {
      if (c.ready) deliver(c, b, data);
      else c.pending.push(b);
    }
  }

  async function onBall(b: Ball) {
    let ring = rings.get(b.matchId);
    if (!ring) rings.set(b.matchId, (ring = []));
    const top = ring.length ? ring[ring.length - 1].seq : b.seq - 1;
    if (b.seq <= top) return;
    // Pub/sub is at-most-once: fill any hole from the database before moving on.
    const batch = b.seq > top + 1 ? (await store.ballsSince(b.matchId, top)).filter(x => x.seq <= b.seq) : [b];
    for (const x of batch) {
      ring.push(x);
      fan(x.matchId, x);
    }
    if (ring.length > RING) ring.splice(0, ring.length - RING);
  }

  const heartbeat = setInterval(() => {
    for (const room of rooms.values()) {
      for (const c of room) {
        if (!c.alive) { c.ws.terminate(); continue; }
        c.alive = false;
        c.ws.ping();
      }
    }
  }, 25_000);
  heartbeat.unref();

  return {
    handle(event: any) {
      const matchId = event.matchId;
      if (event.type === 'ball') {
        const chain = (chains.get(matchId) ?? Promise.resolve()).then(() => onBall(event)).catch(e => console.error('hub', e));
        chains.set(matchId, chain);
        return;
      }
      if (event.type === 'commentary') {
        const b = rings.get(matchId)?.find(x => x.seq === event.seq);
        if (b) { b.commentary = event.text; b.commentarySource = 'ai'; }
      }
      const data = JSON.stringify(event);
      for (const c of rooms.get(matchId) ?? []) raw(c, data);
    },
    viewers: (matchId: string) => rooms.get(matchId)?.size ?? 0,
    close() {
      clearInterval(heartbeat);
      for (const room of rooms.values()) for (const c of room) c.ws.close(1012, 'restarting');
      wss.close();
    },
  };
}
