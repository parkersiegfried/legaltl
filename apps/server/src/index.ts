import dotenv from 'dotenv';
import { buildApp } from './app';
import {
  DEFAULT_ENV_PATH,
  loadAdminSecrets,
  loadConfig,
  resolveDatabasePath,
  resolveListenHost,
  resolveWebRoot,
} from './config';
import { closeDatabase, openDatabase } from './db/client';
import { runMigrations } from './db/migrate';
import { detectOcr, sweepStaleOcrDirs } from './documents/ocr';
import { createLogger } from './logger';
import { createModelProviders } from './models/factory';

dotenv.config({ path: DEFAULT_ENV_PATH, quiet: true });

const logger = createLogger({
  level: process.env.LOG_LEVEL,
  pretty: process.env.NODE_ENV !== 'production',
});

try {
  const config = loadConfig();
  const admin = loadAdminSecrets();
  const host = resolveListenHost(config);
  const webRoot = resolveWebRoot();
  const providers = createModelProviders(config);
  const db = openDatabase(resolveDatabasePath(config));
  runMigrations(db);
  const ocr = await detectOcr(config.ocr.enabled, { log: logger });
  // Before any OCR can start here: removes OCR temp directories left by servers that stopped
  // mid-OCR (those of other running servers are kept).
  await sweepStaleOcrDirs(logger);
  const app = buildApp({ config, logger, db, providers, ocr, admin, webRoot });

  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.once(signal, () => {
      logger.info({ signal }, 'shutting down');
      void app.close().finally(() => closeDatabase(db));
    });
  }

  await app.listen({ host, port: config.server.port });
} catch (err) {
  logger.fatal({ err }, 'server failed to start');
  process.exitCode = 1;
}
