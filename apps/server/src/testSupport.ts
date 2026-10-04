/** Helpers shared by unit tests. Not imported by app code. */
import { Writable } from 'node:stream';
import type { AppConfig } from '@legaltl/shared';
import { parseConfig } from './config';
import { openDatabase, type Db } from './db/client';
import { runMigrations } from './db/migrate';
import { seedDatabase } from './db/seed';
import { createLogger, type Logger } from './logger';
import type { MockReply } from './models/mock';

export type LogLine = Record<string, unknown> & { level: number; msg?: string };

/** A debug-level JSON logger whose output is kept in memory. */
export function captureLogs(): { logger: Logger; lines: LogLine[]; raw: () => string } {
  const chunks: string[] = [];
  const lines: LogLine[] = [];
  const destination = new Writable({
    write(chunk: Buffer, _encoding, callback) {
      const text = chunk.toString();
      chunks.push(text);
      for (const line of text.split('\n').filter(Boolean)) lines.push(JSON.parse(line) as LogLine);
      callback();
    },
  });
  return {
    logger: createLogger({ level: 'debug', destination }),
    lines,
    raw: () => chunks.join(''),
  };
}

/** A valid config using the mock provider for both models, with top-level sections overridden. */
export function testConfig(overrides: Record<string, unknown> = {}): AppConfig {
  return parseConfig({
    models: {
      classifier: { provider: 'mock', model: 'mock-classifier', maxOutputTokens: 512 },
      generator: { provider: 'mock', model: 'mock-generator', maxOutputTokens: 4096 },
    },
    providers: { mock: { type: 'mock' } },
    ...overrides,
  });
}

/** An in-memory database with migrations applied and, optionally, the sample seed data. */
export function testDb({ seed = true } = {}): Db {
  const db = openDatabase(':memory:');
  runMigrations(db);
  if (seed) seedDatabase(db);
  return db;
}

/** A well-formed classifier reply for the mock provider. */
export function classifierReply(
  intent: string,
  tags: string[] = [],
  reason = 'test classification',
): MockReply {
  return { json: { intent, tags, reason } };
}
