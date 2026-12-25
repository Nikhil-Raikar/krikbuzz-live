// Minimal OpenAI-compatible client with a model per job, budgets, fallback and circuit breaking.
// Every caller must handle `null`: the app works fully with no LLM at all.
export type Purpose = 'commentary' | 'summary' | 'ask' | 'moderation';
export const PURPOSES: Purpose[] = ['ask', 'moderation', 'commentary', 'summary'];
const BACKGROUND: Purpose[] = ['commentary', 'summary'];

export interface Provider {
  name: string; baseUrl: string; key: string; model: string;
  /** Different model per job. Free tiers limit each model separately, so this multiplies the allowance. */
  models?: Partial<Record<Purpose, string>>;
  perDay?: number; perMinute?: number;
}

export function providersFromEnv(e = process.env): Provider[] {
  const list: Provider[] = [];
  const key = (v?: string) => v?.trim().replace(/^["']|["']$/g, '') || '';
  if (e.LLM_BASE_URL) list.push({ name: 'custom', baseUrl: e.LLM_BASE_URL, key: key(e.LLM_API_KEY), model: e.LLM_MODEL || 'default' });
  if (key(e.GROQ_API_KEY)) {
    const one = e.GROQ_MODEL;
    const main = one || 'openai/gpt-oss-20b';
    const background = e.GROQ_MODEL_COMMENTARY || one || 'qwen/qwen3.8-27b';
    list.push({
      name: 'groq', baseUrl: e.GROQ_BASE_URL || 'https://api.groq.com/openai/v1', key: key(e.GROQ_API_KEY), model: main,
      models: {
        ask: e.GROQ_MODEL_ASK || one || 'openai/gpt-oss-120b',
        moderation: e.GROQ_MODEL_MODERATION || main,
        commentary: background, summary: background,
      },
      // Free plan limits per model. Raise these on a paid plan.
      perDay: Number(e.GROQ_DAILY_LIMIT || 100), perMinute: Number(e.GROQ_PER_MINUTE || 10),
    });
  }
  if (key(e.GEMINI_API_KEY)) list.push({
    name: 'gemini', baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai', key: key(e.GEMINI_API_KEY),
    model: e.GEMINI_MODEL || 'gemini-3.5-flash-lite',
  });
  if (key(e.OPENROUTER_API_KEY)) list.push({
    name: 'openrouter', baseUrl: 'https://openrouter.ai/api/v1', key: key(e.OPENROUTER_API_KEY),
    model: e.OPENROUTER_MODEL || 'openrouter/free',
  });
  return list;
}

export interface ChatOptions { purpose?: Purpose; timeoutMs?: number; maxTokens?: number; onUsed?: (provider: string) => void }
export interface Llm {
  available(): boolean;
  chat(system: string, user: string, opts?: ChatOptions): Promise<string | null>;
  status(): { provider: string; model: string; jobs: string[]; usedToday: number; ok: number; failed: number; lastError: string | null }[];
}

const HINTS: Record<number, string> = {
  401: 'the API key was rejected', 403: 'the key may not use this model', 404: 'model not found',
  429: 'rate or daily limit reached', 400: 'request refused, often a wrong model name',
};

export function createLlm(providers: Provider[], limits = { perDay: 450, perMinute: 12 }): Llm {
  // One budget per provider and model.
  interface Slot { p: Provider; model: string; jobs: Purpose[]; day: string; used: number; ok: number; failed: number; recent: number[]; blockedUntil: number; lastError: string | null }
  const slots = new Map<string, Slot>();
  const slotFor = (p: Provider, purpose: Purpose) => {
    const model = p.models?.[purpose] ?? p.model;
    const id = `${p.name}:${model}`;
    let s = slots.get(id);
    if (!s) slots.set(id, (s = { p, model, jobs: PURPOSES.filter(j => (p.models?.[j] ?? p.model) === model), day: '', used: 0, ok: 0, failed: 0, recent: [], blockedUntil: 0, lastError: null }));
    return s;
  };
  for (const p of providers) for (const j of PURPOSES) slotFor(p, j);

  const usable = (s: Slot, purpose: Purpose) => {
    const now = Date.now();
    const today = new Date().toISOString().slice(0, 10);
    if (s.day !== today) { s.day = today; s.used = 0; }
    s.recent = s.recent.filter(t => now - t < 60_000);
    // Background work leaves room for fans only when both share a model.
    const share = BACKGROUND.includes(purpose) && s.jobs.some(j => !BACKGROUND.includes(j)) ? 0.7 : 1;
    return now >= s.blockedUntil && s.used < (s.p.perDay ?? limits.perDay) * share && s.recent.length < Math.ceil((s.p.perMinute ?? limits.perMinute) * share);
  };

  return {
    available: () => providers.length > 0,
    status: () => [...slots.values()].map(s => ({ provider: s.p.name, model: s.model, jobs: s.jobs, usedToday: s.used, ok: s.ok, failed: s.failed, lastError: s.lastError })),
    async chat(system, user, { purpose = 'ask', timeoutMs = 6000, maxTokens = 800, onUsed } = {}) {
      for (const p of providers) {
        const s = slotFor(p, purpose);
        if (!usable(s, purpose)) continue;
        s.used++;
        s.recent.push(Date.now());
        const fail = (why: string, wait: number) => {
          s.failed++; s.lastError = why; s.blockedUntil = Date.now() + wait;
          console.warn(`llm ${p.name} ${s.model} (${purpose}): ${why}`);
        };
        try {
          const res = await fetch(`${p.baseUrl.replace(/\/$/, '')}/chat/completions`, {
            method: 'POST',
            headers: { 'content-type': 'application/json', authorization: `Bearer ${p.key}` },
            signal: AbortSignal.timeout(timeoutMs),
            body: JSON.stringify({
              model: s.model, temperature: purpose === 'commentary' ? 0.8 : 0.2, max_tokens: maxTokens,
              ...(s.model.includes('gpt-oss') ? { reasoning_effort: 'low' } : {}),
              messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
            }),
          });
          if (!res.ok) { fail(`HTTP ${res.status}, ${HINTS[res.status] ?? 'provider error'}`, res.status === 429 ? 60_000 : 30_000); continue; }
          const json: any = await res.json();
          const text = String(json?.choices?.[0]?.message?.content ?? '').replace(/<think>[\s\S]*?(<\/think>|$)/g, '').trim();
          if (text) { s.ok++; s.lastError = null; onUsed?.(p.name); return text; }
          fail('empty reply', 0);
        } catch (err: any) {
          fail(err.name === 'TimeoutError' ? 'timed out' : `network error (${err.cause?.code ?? err.name})`, 10_000);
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
