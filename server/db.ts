// One SQL dialect, two drivers: Postgres when DATABASE_URL is set, else SQLite.
import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';

export interface Db {
  query<T = any>(sql: string, params?: unknown[]): Promise<T[]>;
  close(): Promise<void>;
}

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, email TEXT UNIQUE NOT NULL, name TEXT NOT NULL,
     pass_hash TEXT NOT NULL, role TEXT NOT NULL CHECK (role IN ('fan','admin')), created_at BIGINT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS balls (match_id TEXT NOT NULL, seq INTEGER NOT NULL, game INTEGER NOT NULL,
     innings INTEGER NOT NULL, over_no INTEGER NOT NULL, data TEXT NOT NULL, PRIMARY KEY (match_id, seq))`,
  `CREATE INDEX IF NOT EXISTS balls_game ON balls (match_id, game, innings, over_no)`,
  `CREATE TABLE IF NOT EXISTS predictions (match_id TEXT NOT NULL, game INTEGER NOT NULL, innings INTEGER NOT NULL,
     over_no INTEGER NOT NULL, user_id TEXT NOT NULL, bucket TEXT NOT NULL, created_at BIGINT NOT NULL,
     points INTEGER, PRIMARY KEY (match_id, game, innings, over_no, user_id))`,
  `CREATE TABLE IF NOT EXISTS chat (id TEXT PRIMARY KEY, match_id TEXT NOT NULL, user_id TEXT NOT NULL,
     name TEXT NOT NULL, body TEXT NOT NULL, created_at BIGINT NOT NULL)`,
  `CREATE INDEX IF NOT EXISTS chat_match ON chat (match_id, created_at)`,
  `CREATE TABLE IF NOT EXISTS summaries (match_id TEXT NOT NULL, game INTEGER NOT NULL, innings INTEGER NOT NULL,
     data TEXT NOT NULL, PRIMARY KEY (match_id, game, innings))`,
  `CREATE TABLE IF NOT EXISTS results (match_id TEXT NOT NULL, game INTEGER NOT NULL, ended_at BIGINT NOT NULL,
     data TEXT NOT NULL, PRIMARY KEY (match_id, game))`,
  `CREATE TABLE IF NOT EXISTS push_subs (endpoint TEXT PRIMARY KEY, user_id TEXT NOT NULL, match_id TEXT NOT NULL, data TEXT NOT NULL)`,
  `CREATE TABLE IF NOT EXISTS kv (k TEXT PRIMARY KEY, v TEXT NOT NULL)`,
];

export async function openDb(url: string, sqlitePath: string): Promise<Db> {
  let db: Db;
  if (url) {
    const { default: pg } = await import('pg');
    pg.types.setTypeParser(20, Number); // BIGINT -> number
    const pool = new pg.Pool({ connectionString: url, max: 10 });
    pool.on('error', err => console.error('postgres pool error', err.message));
    db = {
      query: async (sql, params = []) => (await pool.query(sql, params as any[])).rows,
      close: () => pool.end(),
    };
    // Serialise schema creation when several instances boot together.
    const c = await pool.connect();
    try {
      await c.query('SELECT pg_advisory_lock(727274)');
      for (const s of SCHEMA) await c.query(s);
      await c.query('SELECT pg_advisory_unlock(727274)');
    } finally { c.release(); }
  } else {
    const { DatabaseSync } = await import('node:sqlite');
    if (sqlitePath !== ':memory:') mkdirSync(dirname(sqlitePath), { recursive: true });
    const lite = new DatabaseSync(sqlitePath);
    lite.exec('PRAGMA journal_mode=WAL; PRAGMA busy_timeout=3000');
    for (const s of SCHEMA) lite.exec(s);
    db = {
      query: async (sql, params = []) => {
        // $1 -> ?1 (SQLite numbered parameters)
        const stmt = lite.prepare(sql.replace(/\$(\d+)/g, '?$1'));
        return stmt.all(...(params as any[])) as any[];
      },
      close: async () => lite.close(),
    };
  }
  return db;
}
