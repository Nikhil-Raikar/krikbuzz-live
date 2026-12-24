// Minimal OpenAI-compatible client with provider fallback, budgets and circuit breaking.
// Every caller must handle `null`: the app works fully with no LLM at all.
export interface Provider { name: string; baseUrl: string; key: string; model: string; extra?: Record<string, unknown> }

export function providersFromEnv(e = process.env): Provider[] {
  const list: Provider[] = [];
  if (e.LLM_BASE_URL) list.push({ name: 'custom', baseUrl: e.LLM_BASE_URL, key: e.LLM_API_KEY || '', model: e.LLM_MODEL || 'default' });
  if (e.GEMINI_API_KEY) list.push({
    name: 'gemini', baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai', key: e.GEMINI_API_KEY,
    model: e.GEMINI_MODEL || 'gemini-3.5-flash-lite',
  });
  if (e.GROQ_API_KEY) list.push({
    name: 'groq', baseUrl: 'https://api.groq.com/openai/v1', key: e.GROQ_API_KEY,
    model: e.GROQ_MODEL || 'openai/gpt-oss-20b', extra: { reasoning_effort: 'low' },
  });
  if (e.OPENROUTER_API_KEY) list.push({
    name: 'openrouter', baseUrl: 'https://openrouter.ai/api/v1', key: e.OPENROUTER_API_KEY,
    model: e.OPENROUTER_MODEL || 'openrouter/free',
  });
  return list;
}

export interface Llm {
  available(): boolean;
  /** `background` calls (commentary) may only use part of the budget, keeping room for fans. */
  chat(system: string, user: string, opts?: { timeoutMs?: number; background?: boolean; maxTokens?: number }): Promise<string | null>;
  status(): { provider: string; model: string; usedToday: number }[];
}

export function createLlm(providers: Provider[], limits = { perDay: 450, perMinute: 12 }): Llm {
  const state = providers.map(p => ({ p, day: '', used: 0, recent: [] as number[], blockedUntil: 0 }));
  const usable = (s: (typeof state)[number], background: boolean) => {
    const now = Date.now();
    const today = new Date().toISOString().slice(0, 10);
    if (s.day !== today) { s.day = today; s.used = 0; }
    s.recent = s.recent.filter(t => now - t < 60_000);
    const share = background ? 0.7 : 1;
    return now >= s.blockedUntil && s.used < limits.perDay * share && s.recent.length < Math.ceil(limits.perMinute * share);
  };
  return {
    available: () => providers.length > 0,
    status: () => state.map(s => ({ provider: s.p.name, model: s.p.model, usedToday: s.used })),
    async chat(system, user, { timeoutMs = 6000, background = false, maxTokens = 800 } = {}) {
      for (const s of state) {
        if (!usable(s, background)) continue;
        s.used++;
        s.recent.push(Date.now());
        try {
          const res = await fetch(`${s.p.baseUrl.replace(/\/$/, '')}/chat/completions`, {
            method: 'POST',
            headers: { 'content-type': 'application/json', authorization: `Bearer ${s.p.key}` },
            signal: AbortSignal.timeout(timeoutMs),
            body: JSON.stringify({
              model: s.p.model, temperature: 0.7, max_tokens: maxTokens, ...s.p.extra,
              messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
            }),
          });
          if (!res.ok) {
            s.blockedUntil = Date.now() + (res.status === 429 ? 60_000 : 30_000);
            console.warn(`llm ${s.p.name}: HTTP ${res.status}`);
            continue;
          }
          const json: any = await res.json();
          const text = json?.choices?.[0]?.message?.content;
          if (typeof text === 'string' && text.trim()) return text.trim();
        } catch (err: any) {
          s.blockedUntil = Date.now() + 10_000;
          console.warn(`llm ${s.p.name}: ${err.name}`);
        }
      }
      return null;
    },
  };
}

export function parseJson<T = any>(text: string | null): T | null {
  if (!text) return null;
  const m = text.match(/[[{][\s\S]*[\]}]/);
  if (!m) return null;
  try { return JSON.parse(m[0]); } catch { return null; }
}
