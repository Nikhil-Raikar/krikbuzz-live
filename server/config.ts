import { randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';

if (existsSync('.env')) process.loadEnvFile('.env');
const e = process.env;
const production = e.NODE_ENV === 'production';
if (production && !e.JWT_SECRET) throw new Error('JWT_SECRET is required in production');

export const config = {
  port: Number(e.PORT || 3000),
  jwtSecret: e.JWT_SECRET || randomBytes(32).toString('hex'),
  databaseUrl: e.DATABASE_URL || '',
  sqlitePath: e.SQLITE_PATH || 'data/krikbuzz.db',
  redisUrl: e.REDIS_URL || '',
  ballIntervalMs: Math.min(3000, Number(e.BALL_INTERVAL_MS || 2500)),
  simulator: e.SIMULATOR !== 'off',
  adminEmail: (e.ADMIN_EMAIL || '').toLowerCase(),
  adminPassword: e.ADMIN_PASSWORD || '',
  commentaryBatchMs: Number(e.COMMENTARY_BATCH_MS || 15000),
  commentaryOnlyWhenWatched: e.COMMENTARY_ONLY_WHEN_WATCHED !== 'false',
  seedHistory: e.SEED_HISTORY !== 'false',
  llmDailyLimit: Number(e.LLM_DAILY_LIMIT || 450),
  llmPerMinute: Number(e.LLM_PER_MINUTE || 12),
};
