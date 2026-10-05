/** Helpers shared by unit tests. Not imported by app code. */
import { Writable } from 'node:stream';
import type { AppConfig } from '@legaltl/shared';
import { Document as DocxDocument, Packer, Paragraph } from 'docx';
import JSZip from 'jszip';
import { PDFDocument, rgb, StandardFonts } from 'pdf-lib';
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

/** Admin secrets for tests (buildApp's `admin` option). */
export const TEST_ADMIN = {
  password: 'test admin password',
  cookieSecret: 'test-cookie-secret-that-is-long-enough-0123456789',
};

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

// --- Document fixtures, generated in code (CLAUDE.md working rule 5) ---

/** A PDF with a text layer: each page gets the given lines. `textless` pages have none (scanned). */
export async function makePdf({
  pages = 1,
  lines = ['1. Rent. Tenant shall pay rent on the first day of each month.'],
  textless = false,
}: {
  pages?: number;
  /** The lines on every page, or per page (0-based). */
  lines?: string[] | ((page: number) => string[]);
  textless?: boolean;
} = {}): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  for (let p = 0; p < pages; p++) {
    const page = doc.addPage([612, 792]);
    if (textless) {
      page.drawRectangle({ x: 50, y: 600, width: 400, height: 100, color: rgb(0.2, 0.2, 0.2) });
      continue;
    }
    (typeof lines === 'function' ? lines(p) : lines).forEach((line, i) =>
      page.drawText(line, { x: 50, y: 740 - i * 16, size: 11, font }),
    );
  }
  return doc.save();
}

/**
 * A .docx with the given paragraphs. `appXmlPages` writes `<Pages>` into docProps/app.xml;
 * otherwise app.xml has no page count, so the word-count fallback applies.
 */
export async function makeDocx({
  paragraphs = ['1. Rent. Tenant shall pay rent on the first day of each month.'],
  appXmlPages,
}: { paragraphs?: string[]; appXmlPages?: number } = {}): Promise<Uint8Array> {
  const docx = new DocxDocument({
    sections: [{ children: paragraphs.map((text) => new Paragraph(text)) }],
  });
  const zip = await JSZip.loadAsync(await Packer.toBuffer(docx));
  const appXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties">' +
    (appXmlPages === undefined ? '' : `<Pages>${appXmlPages}</Pages>`) +
    '</Properties>';
  zip.file('docProps/app.xml', appXml);
  return zip.generateAsync({ type: 'uint8array' });
}

/** A ZIP that is not a Word document (no word/document.xml). */
export async function makeZip(): Promise<Uint8Array> {
  const zip = new JSZip();
  zip.file('readme.txt', 'not a word document');
  return zip.generateAsync({ type: 'uint8array' });
}
