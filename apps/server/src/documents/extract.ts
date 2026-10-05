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

/**
 * Read a document's text and page count in a worker thread (§8.1, §8.2). The worker is stopped
 * after `extractTimeoutSeconds` or when its heap exceeds `extractMemoryMB`, so a pathological file
 * is rejected (UPLOAD_TOO_LARGE) instead of blocking the event loop or crashing the server. XML in
 * a .docx is capped at extractMemoryMB / 32 after decompression. Throws UPLOAD_BAD_TYPE for files
 * the parsers cannot read and UPLOAD_TOO_MANY_PAGES above `maxPages` (checked before extraction
 * where the count is known up front).
 */
export function extractDocument(
  kind: DocumentKind,
  bytes: Uint8Array,
  { limits, signal }: ExtractOptions,
): Promise<Extracted> {
  return new Promise<Extracted>((resolve, reject) => {
    if (signal?.aborted) {
      reject(abortReason(signal));
      return;
    }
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
      signal?.removeEventListener('abort', onAbort);
      void worker.terminate();
      outcome();
    };
    const onAbort = () => finish(() => reject(abortReason(signal)));
    const timer = setTimeout(
      () => finish(() => reject(tooComplexError())),
      limits.extractTimeoutSeconds * 1000,
    );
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
