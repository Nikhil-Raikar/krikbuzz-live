// Pub/sub, leader election and rate limiting. In-memory for one instance, Redis for many.
import { randomUUID } from 'node:crypto';

export interface Bus {
  publish(event: any): Promise<void>;
  subscribe(fn: (event: any) => void): void;
  /** True if this instance should run the simulator. */
  acquireLeader(): Promise<boolean>;
  /** Sliding window: false when more than `max` hits happen within `windowMs`. */
  hit(key: string, max: number, windowMs: number): Promise<boolean>;
  close(): Promise<void>;
  kind: 'memory' | 'redis';
}

export function memoryBus(): Bus {
  const subs: ((e: any) => void)[] = [];
  const hits = new Map<string, number[]>();
  const sweep = setInterval(() => {
    const now = Date.now();
    for (const [k, v] of hits) if (!v.length || now - v[v.length - 1] > 600_000) hits.delete(k);
  }, 60_000);
  sweep.unref();
  return {
    kind: 'memory',
    publish: async e => { for (const f of subs) f(e); },
    subscribe: f => { subs.push(f); },
    acquireLeader: async () => true,
    hit: async (key, max, windowMs) => {
      const now = Date.now();
      const list = (hits.get(key) ?? []).filter(t => now - t < windowMs);
      const ok = list.length < max;
      if (ok) list.push(now);
      hits.set(key, list);
      return ok;
    },
    close: async () => clearInterval(sweep),
  };
}

const LIMIT_LUA = `
redis.call('ZREMRANGEBYSCORE', KEYS[1], 0, ARGV[1] - ARGV[3])
if redis.call('ZCARD', KEYS[1]) >= tonumber(ARGV[2]) then return 0 end
redis.call('ZADD', KEYS[1], ARGV[1], ARGV[4])
redis.call('PEXPIRE', KEYS[1], ARGV[3])
return 1`;
const LEAD_LUA = `
local v = redis.call('GET', KEYS[1])
if v == false then redis.call('SET', KEYS[1], ARGV[1], 'PX', ARGV[2]) return 1 end
if v == ARGV[1] then redis.call('PEXPIRE', KEYS[1], ARGV[2]) return 1 end
return 0`;

export async function redisBus(url: string, prefix = 'kb'): Promise<Bus> {
  const { Redis } = await import('ioredis');
  const pub = new Redis(url);
  const sub = new Redis(url);
  for (const r of [pub, sub]) r.on('error', err => console.error('redis error', err.message));
  const subs: ((e: any) => void)[] = [];
  const me = randomUUID();
  await sub.subscribe(`${prefix}:events`);
  sub.on('message', (_c, msg) => { const e = JSON.parse(msg); for (const f of subs) f(e); });
  return {
    kind: 'redis',
    publish: async e => { await pub.publish(`${prefix}:events`, JSON.stringify(e)); },
    subscribe: f => { subs.push(f); },
    acquireLeader: async () => (await pub.eval(LEAD_LUA, 1, `${prefix}:leader`, me, 6000)) === 1,
    hit: async (key, max, windowMs) =>
      (await pub.eval(LIMIT_LUA, 1, `${prefix}:rl:${key}`, Date.now(), max, windowMs, randomUUID())) === 1,
    close: async () => {
      if ((await pub.get(`${prefix}:leader`)) === me) await pub.del(`${prefix}:leader`);
      pub.disconnect(); sub.disconnect();
    },
  };
}
