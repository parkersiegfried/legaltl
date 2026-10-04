import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import Database from 'better-sqlite3';
import { drizzle, type BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import * as schema from './schema';

export type Db = BetterSQLite3Database<typeof schema> & { $client: Database.Database };

/** Open (creating if needed) the SQLite database at `path`. Use ':memory:' in tests. */
export function openDatabase(path: string): Db {
  const inMemory = path === ':memory:';
  if (!inMemory) mkdirSync(dirname(path), { recursive: true });
  const sqlite = new Database(path);
  // SQLite leaves foreign keys unenforced unless asked; RESTRICT on in-use tags depends on it.
  sqlite.pragma('foreign_keys = ON');
  if (!inMemory) sqlite.pragma('journal_mode = WAL');
  return drizzle({ client: sqlite, schema });
}

export function closeDatabase(db: Db): void {
  db.$client.close();
}
