/** `pnpm db:migrate`: apply pending migrations to the database at `database.path`. */
import { loadConfig, resolveDatabasePath } from '../config';
import { closeDatabase, openDatabase } from '../db/client';
import { runMigrations } from '../db/migrate';
import { createLogger } from '../logger';

const log = createLogger({ pretty: true });

try {
  const path = resolveDatabasePath(loadConfig());
  const db = openDatabase(path);
  try {
    runMigrations(db);
  } finally {
    closeDatabase(db);
  }
  log.info({ path }, 'database migrated');
} catch (err) {
  log.fatal({ err }, 'migration failed');
  process.exitCode = 1;
}
