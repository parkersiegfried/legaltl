/**
 * `pnpm db:seed`: apply migrations, then insert the sample vocabulary and "[SAMPLE] ..." pages.
 * Existing rows are never changed, so it is safe to re-run.
 */
import { loadConfig, resolveDatabasePath } from '../config';
import { closeDatabase, openDatabase } from '../db/client';
import { runMigrations } from '../db/migrate';
import { seedDatabase } from '../db/seed';
import { createLogger } from '../logger';

const log = createLogger({ pretty: true });

try {
  const path = resolveDatabasePath(loadConfig());
  const db = openDatabase(path);
  try {
    runMigrations(db);
    const summary = seedDatabase(db);
    log.info({ path, ...summary }, 'database seeded');
  } finally {
    closeDatabase(db);
  }
} catch (err) {
  log.fatal({ err }, 'seeding failed');
  process.exitCode = 1;
}
