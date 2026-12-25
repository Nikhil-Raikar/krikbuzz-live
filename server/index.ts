import { config } from './config.ts';
import { createApp } from './app.ts';
import { providersFromEnv } from './ai/llm.ts';

const names = providersFromEnv().map(p => p.name);
console.log(names.length ? `AI: ${names.join(', ')} (check with: npm run check:ai)`
  : 'AI: OFF. No API key found. Put GROQ_API_KEY=... in a file named .env in this folder.');
const app = await createApp(config);
app.server.listen(config.port, () =>
  console.log(`Krikbuzz Live on http://localhost:${config.port} (db: ${config.databaseUrl ? 'postgres' : 'sqlite'}, redis: ${config.redisUrl ? 'on' : 'off'})`));
for (const sig of ['SIGINT', 'SIGTERM'] as const)
  process.once(sig, () => void app.close().finally(() => process.exit(0)));
