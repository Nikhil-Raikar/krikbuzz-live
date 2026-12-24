import { randomBytes, randomUUID, scrypt, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import jwt from 'jsonwebtoken';
import type { Request, Response, NextFunction } from 'express';
import type { Db } from './db.ts';
import { HttpError } from './errors.ts';

const kdf = promisify(scrypt) as (p: string, s: Buffer, n: number) => Promise<Buffer>;
export interface User { id: string; email: string; name: string; role: 'fan' | 'admin' }

export async function hashPassword(pw: string) {
  const salt = randomBytes(16);
  return `${salt.toString('hex')}:${(await kdf(pw, salt, 64)).toString('hex')}`;
}
export async function verifyPassword(pw: string, stored: string) {
  const [salt, hash] = stored.split(':');
  return timingSafeEqual(await kdf(pw, Buffer.from(salt, 'hex'), 64), Buffer.from(hash, 'hex'));
}

export function auth(db: Db, secret: string) {
  const session = (u: User) => ({
    token: jwt.sign({ sub: u.id }, secret, { expiresIn: '7d', algorithm: 'HS256' }),
    user: { id: u.id, email: u.email, name: u.name, role: u.role },
  });
  let dummy: Promise<string> | null = null;

  async function createUser(email: string, password: string, name: string, role: User['role']) {
    const u: User = { id: randomUUID(), email, name, role };
    const r = await db.query(
      `INSERT INTO users (id,email,name,pass_hash,role,created_at) VALUES ($1,$2,$3,$4,$5,$6)
       ON CONFLICT (email) DO NOTHING RETURNING id`,
      [u.id, email, name, await hashPassword(password), role, Date.now()]);
    return r.length ? u : null;
  }

  async function userFrom(req: Request): Promise<User | null> {
    const header = req.headers.authorization ?? '';
    if (!header.startsWith('Bearer ')) return null;
    try {
      const { sub } = jwt.verify(header.slice(7), secret, { algorithms: ['HS256'] }) as { sub: string };
      // The role is read from the database every time, never trusted from the token.
      const r = await db.query<User>('SELECT id,email,name,role FROM users WHERE id=$1', [sub]);
      return r[0] ?? null;
    } catch { return null; }
  }

  const require_ = (role?: User['role']) => async (req: Request, res: Response, next: NextFunction) => {
    try {
      const u = await userFrom(req);
      if (!u) throw new HttpError(401, 'Please log in');
      if (role && u.role !== role) throw new HttpError(403, `${role} role required`);
      res.locals.user = u;
      next();
    } catch (e) { next(e); }
  };

  return {
    userFrom,
    requireUser: require_(),
    requireAdmin: require_('admin'),
    async signup(body: any) {
      const email = String(body?.email ?? '').trim().toLowerCase();
      const password = String(body?.password ?? '');
      const name = String(body?.name ?? '').trim();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) throw new HttpError(400, 'Enter a valid email');
      if (password.length < 6 || password.length > 128) throw new HttpError(400, 'Password must be 6 to 128 characters');
      if (name.length < 1 || name.length > 40) throw new HttpError(400, 'Name must be 1 to 40 characters');
      // Role is never read from the request.
      const u = await createUser(email, password, name, 'fan');
      if (!u) throw new HttpError(409, 'That email is already registered');
      return session(u);
    },
    async login(body: any) {
      const email = String(body?.email ?? '').trim().toLowerCase();
      const password = String(body?.password ?? '').slice(0, 128);
      const r = await db.query('SELECT * FROM users WHERE email=$1', [email]);
      dummy ??= hashPassword('timing-equaliser');
      const ok = await verifyPassword(password, r[0]?.pass_hash ?? (await dummy));
      if (!r[0] || !ok) throw new HttpError(401, 'Wrong email or password');
      return session(r[0]);
    },
    async seedAdmin(email: string, password: string) {
      if (!email || !password) return;
      if (password.length < 8) throw new Error('ADMIN_PASSWORD must be at least 8 characters');
      if (!(await createUser(email, password, 'Admin', 'admin'))) {
        // If someone signed up with this address first, take the account over with the configured password.
        await db.query(`UPDATE users SET role='admin', pass_hash=$2 WHERE email=$1`, [email, await hashPassword(password)]);
      }
    },
  };
}
