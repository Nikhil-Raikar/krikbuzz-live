import { config } from './config.ts';
import { createApp } from './app.ts';

const app = await createApp(config);
app.server.listen(config.port, () =>
  console.log(`Krikbuzz Live on http://localhost:${config.port} (db: ${config.databaseUrl ? 'postgres' : 'sqlite'}, redis: ${config.redisUrl ? 'on' : 'off'})`));
for (const sig of ['SIGINT', 'SIGTERM'] as const)
  process.once(sig, () => void app.close().finally(() => process.exit(0)));
