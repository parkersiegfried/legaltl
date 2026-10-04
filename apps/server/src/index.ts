import dotenv from 'dotenv';
import { buildApp } from './app';
import { DEFAULT_ENV_PATH, loadConfig } from './config';
import { createLogger } from './logger';

dotenv.config({ path: DEFAULT_ENV_PATH, quiet: true });

const logger = createLogger({
  level: process.env.LOG_LEVEL,
  pretty: process.env.NODE_ENV !== 'production',
});

try {
  const config = loadConfig();
  const app = buildApp({ config, logger });

  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.once(signal, () => {
      logger.info({ signal }, 'shutting down');
      void app.close();
    });
  }

  await app.listen({ host: config.server.host, port: config.server.port });
} catch (err) {
  logger.fatal({ err }, 'server failed to start');
  process.exitCode = 1;
}
