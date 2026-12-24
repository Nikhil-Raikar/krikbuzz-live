export interface User { id: string; email: string; name: string; role: 'fan' | 'admin' }
export interface Session { token: string; user: User }

export const session = {
  load(): Session | null { try { return JSON.parse(localStorage.getItem('kb.session') ?? 'null'); } catch { return null; } },
  save(s: Session | null) {
    try { s ? localStorage.setItem('kb.session', JSON.stringify(s)) : localStorage.removeItem('kb.session'); } catch { /* private mode */ }
  },
};

export class ApiError extends Error { status: number; constructor(s: number, m: string) { super(m); this.status = s; } }

export async function api<T = any>(path: string, opts: { method?: string; body?: unknown; token?: string } = {}): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method: opts.method ?? (opts.body ? 'POST' : 'GET'),
      headers: {
        ...(opts.body ? { 'content-type': 'application/json' } : {}),
        ...(opts.token ? { authorization: `Bearer ${opts.token}` } : {}),
      },
      body: opts.body ? JSON.stringify(opts.body) : undefined,
    });
  } catch { throw new ApiError(0, 'You appear to be offline'); }
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(res.status, json.error ?? 'Request failed');
  return json as T;
}
