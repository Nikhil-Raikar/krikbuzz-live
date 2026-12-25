// Tests your API key against the three jobs the app gives the model. Usage: npm run check:ai
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import '../server/config.ts';
import { createLlm, providersFromEnv } from '../server/ai/llm.ts';
import { moderate } from '../server/ai/moderation.ts';
import { classify, phrase } from '../server/ai/ask.ts';
import { commentator } from '../server/ai/commentary.ts';
import { nextDelivery } from '../server/sim/engine.ts';

const providers = providersFromEnv();
if (!providers.length) {
  console.log('No API key found.');
  if (!existsSync('.env')) console.log(`There is no file named .env in ${process.cwd()}. Files that look similar: ${readdirSync('.').filter(f => f.includes('env')).join(', ') || 'none'}`);
  else if (/^\s*#\s*GROQ_API_KEY=\S/m.test(readFileSync('.env', 'utf8'))) console.log('Your GROQ_API_KEY line starts with #. Remove the # and save.');
  else console.log('.env exists, but has no GROQ_API_KEY=your-key line. Save the file and try again.');
  process.exit(1);
}
console.log(`Testing: ${providers.map(p => p.name).join(', ')}\n`);
const llm = createLlm(providers, { perDay: 100, perMinute: 10 });
const report = (job: string, ok: boolean, detail: string) => console.log(`${ok ? 'PASS' : 'FAIL'}  ${job.padEnd(11)} ${detail}`);
let failed = 0;
const check = (job: string, ok: boolean, detail: string) => { if (!ok) failed++; report(job, ok, detail); };

const mod = await moderate(llm, 'people like you should never be allowed to watch cricket, go away');
check('Moderation', mod.by === 'ai', mod.by === 'ai' ? `the model ${mod.blocked ? 'blocked' : 'allowed'} the sample message` : 'the model did not answer');

let used = '';
const q = await classify({ ...llm, chat: (s, u, o) => llm.chat(s, u, { ...o, onUsed: p => { used = p; } }) }, 'how is the chase shaping up');
check('Ask', !!used, used ? `understood the question as "${q?.intent ?? 'unsupported'}"` : 'the model did not answer');
const base = 'Aarav Rathore (Mumbai Mariners), 42 from 30 balls is the top scorer.';
const said = await phrase(llm, 'Who is the top scorer?', base);
report('Ask wording', said !== base, said !== base ? said : 'kept the plain sentence (no reply, or it changed a fact)');

let line = '';
const ball = { ...nextDelivery('demo', null, () => 0.5, { force: '6' }), winProb: 0.5, commentary: '', commentarySource: 'template' as const, ts: Date.now() };
const c = commentator(llm, { batchMs: 0, shouldRun: () => true, onLine: async (_b, t) => { line = t; } });
c.add(ball);
for (let i = 0; i < 60 && !line; i++) await new Promise(r => setTimeout(r, 200));
check('Commentary', !!line, line || 'no usable line');

console.log('');
for (const s of llm.status()) console.log(`${s.provider} ${s.model} [${s.jobs.join(', ')}] ok=${s.ok} failed=${s.failed}${s.lastError ? ` last error: ${s.lastError}` : ''}`);
process.exit(failed ? 1 : 0);
