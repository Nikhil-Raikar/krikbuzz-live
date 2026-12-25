import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { createLlm, providersFromEnv } from '../server/ai/llm.ts';
import { faithful, phrase } from '../server/ai/ask.ts';
import { moderate } from '../server/ai/moderation.ts';

test('groq: each job gets its own model and budget', async () => {
  const models: string[] = [];
  const server = createServer((req, res) => {
    let body = '';
    req.on('data', d => (body += d));
    req.on('end', () => {
      models.push(JSON.parse(body).model);
      res.end(JSON.stringify({ choices: [{ message: { content: '<think>hm</think>{"abusive": false}' } }] }));
    });
  });
  await new Promise<void>(r => server.listen(0, r));
  const env = { GROQ_API_KEY: ' "k" ', GROQ_DAILY_LIMIT: '2', GROQ_BASE_URL: `http://127.0.0.1:${(server.address() as any).port}` };
  assert.equal(providersFromEnv(env)[0].key, 'k');
  const llm = createLlm(providersFromEnv(env));
  for (let i = 0; i < 5; i++) await llm.chat('s', 'u', { purpose: 'commentary' });
  assert.equal(models.length, 2, 'commentary stops at its own limit');
  assert.deepEqual(await moderate(llm, 'nice shot'), { blocked: false, by: 'ai' }, 'moderation still has budget');
  await llm.chat('s', 'u', { purpose: 'ask' });
  assert.equal(new Set(models).size, 3);
  server.close();
});

test('ask wording is rejected when it changes a fact', async () => {
  const base = 'Aarav Rathore (Mumbai Mariners), 42 from 30 balls is the top scorer.';
  assert.ok(faithful(base, 'What a knock! Aarav Rathore of Mumbai Mariners leads with 42 from 30 balls.'));
  for (const bad of [
    'Aarav Rathore of Mumbai Mariners leads with 45 from 30 balls.',
    'Kabir Sethi of Mumbai Mariners leads with 42 from 30 balls.',
    'Aarav Rathore of Mumbai Mariners, 30 from 42 balls.',
    'Aarav Rathore of Mumbai Mariners is not the top scorer, 42 from 30 balls.',
    'Aarav Rathore of Mumbai Mariners, 42 from 30 balls, nearly a fifty.',
  ]) assert.ok(!faithful(base, bad), bad);
  const liar = { available: () => true, status: () => [], chat: async () => 'Aarav Rathore of Mumbai Mariners smashed 99.' };
  assert.equal(await phrase(liar, 'who?', base), base);
});

test('moderation reports honestly when the model is unavailable', async () => {
  assert.deepEqual(await moderate(createLlm([]), 'nice shot'), { blocked: false, by: 'filter' });
});
