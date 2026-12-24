import { createServer, type Server } from 'node:http';
import { createApp } from '../server/app.ts';
import { config } from '../server/config.ts';
import { createLlm } from '../server/ai/llm.ts';

/** A fake OpenAI-compatible endpoint so the LLM paths are exercised without a real key. */
export async function fakeLlm() {
  const server: Server = createServer((req, res) => {
    let body = '';
    req.on('data', d => (body += d));
    req.on('end', () => {
      const [system, user] = JSON.parse(body).messages.map((m: any) => m.content);
      let content = 'nonsense';
      if (system.startsWith('You are a lively')) content = JSON.stringify(JSON.parse(user).map((f: any) => ({ seq: f.seq, line: 'A lively moment out in the middle.' })));
      if (system.startsWith('You moderate')) content = JSON.stringify({ abusive: user.includes('subtle-insult') });
      if (system.startsWith('Classify')) content = '{"intent":"unsupported"}';
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ choices: [{ message: { content } }] }));
    });
  });
  await new Promise<void>(r => server.listen(0, r));
  const url = `http://127.0.0.1:${(server.address() as any).port}`;
  return { server, llm: createLlm([{ name: 'fake', baseUrl: url, key: 'x', model: 'x' }], { perDay: 10000, perMinute: 10000 }) };
}

export async function startApp(overrides: Partial<typeof config> = {}, llm = createLlm([])) {
  const app = await createApp({
    ...config, databaseUrl: process.env.TEST_DATABASE_URL ?? '', redisUrl: '', sqlitePath: ':memory:', simulator: false,
    adminEmail: 'admin@test.io', adminPassword: 'admin-pass-123', jwtSecret: 'test-secret', ...overrides,
  }, { llm });
  await new Promise<void>(r => app.server.listen(0, r));
  const base = `http://127.0.0.1:${(app.server.address() as any).port}`;
  const call = async (path: string, body?: unknown, token?: string) => {
    const res = await fetch(base + path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return { status: res.status, body: (await res.json()) as any };
  };
  return { ...app, base, ws: base.replace('http', 'ws'), call };
}
