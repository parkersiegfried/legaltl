import { Worker } from 'node:worker_threads';
import type { AppConfig, DocumentKind } from '@legaltl/shared';
import { z } from 'zod';
import { abortReason, AppError } from '../errors';
import { tooManyPagesError } from './validate';

/** Below this many non-whitespace characters per page on average, a PDF is treated as scanned. */
export const SCANNED_PDF_CHARS_PER_PAGE = 20;

/** §8.2: fewer than 20 extractable characters per page on average means no usable text layer. */
export function looksScanned(text: string, pageCount: number): boolean {
  if (pageCount === 0) return true;
  const chars = text.replace(/\s/g, '').length;
  return chars / pageCount < SCANNED_PDF_CHARS_PER_PAGE;
}

export type PageCountMethod = 'pdfjs' | 'app_xml' | 'word_count';

export interface Extracted {
  /** PDF: page texts with line ends kept, separated by a blank line. DOCX: mammoth raw text. */
  text: string;
  pageCount: number;
  pageCountMethod: PageCountMethod;
}

const workerResultSchema = z.discriminatedUnion('ok', [
  z.object({
    ok: z.literal(true),
    text: z.string(),
    pageCount: z.int().positive(),
    pageCountMethod: z.enum(['pdfjs', 'app_xml', 'word_count']),
  }),
  z.object({
    ok: z.literal(false),
    reason: z.enum(['unreadable', 'encrypted', 'not_docx', 'too_many_pages', 'too_large']),
    pageCount: z.number().optional(),
    errorName: z.string().optional(),
  }),
]);

const WORKER_URL = new URL('./extractWorker.mjs', import.meta.url);

export function tooComplexError(): AppError {
  return new AppError(
    'UPLOAD_TOO_LARGE',
    'This document is too large or complex to process. Try a smaller or simpler file.',
  );
}

function rejection(kind: DocumentKind, reason: string): AppError {
  switch (reason) {
    case 'encrypted':
      return new AppError(
        'UPLOAD_BAD_TYPE',
        'This PDF is password-protected. Remove the password and upload it again.',
      );
    case 'not_docx':
      return new AppError('UPLOAD_BAD_TYPE', 'This file is not a valid Word document (.docx).');
    case 'too_large':
      return tooComplexError();
    default:
      return new AppError(
        'UPLOAD_BAD_TYPE',
        kind === 'pdf'
          ? 'This file could not be read as a PDF.'
          : 'This Word document could not be read.',
      );
  }
}

export interface ExtractOptions {
  limits: AppConfig['uploads'];
  /** Stops the worker; the promise then rejects with the signal's reason. */
  signal?: AbortSignal;
}

/** Extractions run one at a time, so memory use stays bounded and attributable to one file. */
let extractionQueue: Promise<unknown> = Promise.resolve();

/**
 * Run `task` after every earlier extraction has finished. If `signal` aborts while waiting, the
 * returned promise rejects at once, and the slot is passed on when the earlier work finishes.
 */
function exclusively<T>(task: () => Promise<T>, signal: AbortSignal | undefined): Promise<T> {
  const previous = extractionQueue;
  let release!: () => void;
  const done = new Promise<void>((r) => (release = r));
  extractionQueue = previous.then(() => done);
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(abortReason(signal));
    signal?.addEventListener('abort', onAbort, { once: true });
    void previous.then(() => {
      signal?.removeEventListener('abort', onAbort);
      if (signal?.aborted) {
        release();
        return;
      }
      task().then(resolve, reject).finally(release);
    });
  });
}

const MB = 1024 * 1024;
const MEMORY_CHECK_MS = 100;

/**
 * Read a document's text and page count in a worker thread (§8.1, §8.2). One extraction runs at
 * a time (others wait their turn). The worker is stopped after `extractTimeoutSeconds`, or when
 * the process grows by more than `extractMemoryMB` while it runs (this also counts pdf.js's
 * decompressed streams, which live outside the V8 heap), so a pathological file is rejected
 * (UPLOAD_TOO_LARGE) instead of blocking the event loop or exhausting memory. XML in a .docx is
 * capped at extractMemoryMB / 32 after decompression. Throws UPLOAD_BAD_TYPE for files the
 * parsers cannot read and UPLOAD_TOO_MANY_PAGES above `maxPages` (checked before extraction where
 * the count is known up front).
 */
export function extractDocument(
  kind: DocumentKind,
  bytes: Uint8Array,
  { limits, signal }: ExtractOptions,
): Promise<Extracted> {
  return exclusively(() => extractInWorker(kind, bytes, { limits, signal }), signal);
}

function extractInWorker(
  kind: DocumentKind,
  bytes: Uint8Array,
  { limits, signal }: ExtractOptions,
): Promise<Extracted> {
  return new Promise<Extracted>((resolve, reject) => {
    if (signal?.aborted) {
      reject(abortReason(signal));
      return;
    }
    const baselineRss = process.memoryUsage.rss();
    const worker = new Worker(WORKER_URL, {
      workerData: {
        kind,
        bytes,
        maxPages: limits.maxPages,
        wordsPerPage: limits.docxWordsPerPageFallback,
        maxXmlBytes: Math.floor((limits.extractMemoryMB * 1024 * 1024) / 32),
      },
      resourceLimits: { maxOldGenerationSizeMb: limits.extractMemoryMB },
      // Library warnings stay out of the server's output: they can describe document internals.
      stdout: true,
      stderr: true,
    });
    worker.stdout.resume();
    worker.stderr.resume();

    let settled = false;
    const finish = (outcome: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      clearInterval(memoryCheck);
      signal?.removeEventListener('abort', onAbort);
      void worker.terminate();
      outcome();
    };
    const onAbort = () => finish(() => reject(abortReason(signal)));
    const timer = setTimeout(
      () => finish(() => reject(tooComplexError())),
      limits.extractTimeoutSeconds * 1000,
    );
    const memoryCheck = setInterval(() => {
      if (process.memoryUsage.rss() - baselineRss > limits.extractMemoryMB * MB) {
        finish(() => reject(tooComplexError()));
      }
    }, MEMORY_CHECK_MS);
    signal?.addEventListener('abort', onAbort, { once: true });

    worker.once('message', (message: unknown) => {
      const parsed = workerResultSchema.safeParse(message);
      finish(() => {
        if (!parsed.success) {
          reject(new Error('Extraction worker returned an invalid message'));
        } else if (parsed.data.ok) {
          resolve({
            text: parsed.data.text,
            pageCount: parsed.data.pageCount,
            pageCountMethod: parsed.data.pageCountMethod,
          });
        } else if (parsed.data.reason === 'too_many_pages') {
          reject(tooManyPagesError(parsed.data.pageCount ?? Infinity, limits));
        } else {
          reject(rejection(kind, parsed.data.reason));
        }
      });
    });
    worker.once('error', (err: Error & { code?: string }) => {
      finish(() =>
        reject(
          err.code === 'ERR_WORKER_OUT_OF_MEMORY' ? tooComplexError() : rejection(kind, 'error'),
        ),
      );
    });
    worker.once('exit', (code) => {
      finish(() => reject(new Error(`Extraction worker exited with code ${code}`)));
    });
  });
}
