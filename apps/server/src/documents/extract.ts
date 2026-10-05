import { fork, type ChildProcess } from 'node:child_process';
import { fileURLToPath } from 'node:url';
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

const PROCESS_PATH = fileURLToPath(new URL('./extractProcess.mjs', import.meta.url));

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

const MB = 1024 * 1024;

/**
 * Run `task` after every earlier extraction has finished. If `signal` aborts before the task
 * starts (including before this call), the returned promise rejects at once, and the slot is
 * passed on when the earlier work finishes.
 */
function exclusively<T>(task: () => Promise<T>, signal: AbortSignal | undefined): Promise<T> {
  if (signal?.aborted) return Promise.reject(abortReason(signal));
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
        reject(abortReason(signal));
        release();
        return;
      }
      task().then(resolve, reject).finally(release);
    });
  });
}

/**
 * Read a document's text and page count in a separate, short-lived process (§8.1, §8.2), so a
 * pathological file cannot block the event loop or exhaust the server's memory, and all memory
 * the parsers used is returned to the system afterwards. One extraction runs at a time (others
 * wait their turn, until the previous process has exited). The process is stopped after
 * `extractTimeoutSeconds` or when it grows by more than `extractMemoryMB`, and the upload is
 * rejected as too large or complex (UPLOAD_TOO_LARGE). XML in a .docx is
 * capped at extractMemoryMB / 32 after decompression. Throws UPLOAD_BAD_TYPE for files the
 * parsers cannot read and UPLOAD_TOO_MANY_PAGES above `maxPages` (checked before extraction where
 * the count is known up front).
 */
export function extractDocument(
  kind: DocumentKind,
  bytes: Uint8Array,
  { limits, signal }: ExtractOptions,
): Promise<Extracted> {
  return exclusively(() => extractInProcess(kind, bytes, { limits, signal }), signal);
}

function extractInProcess(
  kind: DocumentKind,
  bytes: Uint8Array,
  { limits, signal }: ExtractOptions,
): Promise<Extracted> {
  return new Promise<Extracted>((resolve, reject) => {
    if (signal?.aborted) {
      reject(abortReason(signal));
      return;
    }
    let child: ChildProcess;
    try {
      child = fork(PROCESS_PATH, [], {
        // No loaders or flags from the server's own command line: the script is plain JavaScript.
        execArgv: [],
        serialization: 'advanced',
        // Library warnings stay out of the server's output: they can describe document internals.
        stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
      });
    } catch (err) {
      reject(cannotStartError(err));
      return;
    }

    // The promise settles once the process has exited, so the next extraction never overlaps it.
    let outcome: (() => void) | null = null;
    let finished = false;
    const stopWith = (result: () => void) => {
      outcome ??= result;
      child.kill('SIGKILL');
    };
    const finish = (fallback: () => void) => {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      signal?.removeEventListener('abort', onAbort);
      (outcome ?? fallback)();
    };
    const onAbort = () => stopWith(() => reject(abortReason(signal)));
    const timer = setTimeout(
      () => stopWith(() => reject(tooComplexError())),
      limits.extractTimeoutSeconds * 1000,
    );
    signal?.addEventListener('abort', onAbort, { once: true });

    child.once('message', (message: unknown) => {
      const parsed = workerResultSchema.safeParse(message);
      outcome ??= () => {
        if (!parsed.success) {
          reject(new Error('Extraction process returned an invalid message'));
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
      };
    });
    // `on`, not `once`: a failed start can be followed by a failed write to its channel, and an
    // 'error' event without a listener would take the whole server down.
    child.on('error', (err) => {
      stopWith(() => reject(cannotStartError(err)));
      // A process that never started emits no 'exit'.
      if (child.pid === undefined) finish(() => {});
    });
    child.once('exit', (code, exitSignal) =>
      finish(() =>
        reject(new Error(`Extraction process exited (code ${code}, signal ${exitSignal})`)),
      ),
    );
    // Without a channel the start failed, and the 'error' event above reports it.
    if (!child.connected) return;
    child.send(
      {
        kind,
        bytes,
        maxPages: limits.maxPages,
        wordsPerPage: limits.docxWordsPerPageFallback,
        maxXmlBytes: Math.floor((limits.extractMemoryMB * MB) / 32),
        memoryMB: limits.extractMemoryMB,
      },
      // With a callback, a failed send is reported here instead of as an 'error' event.
      (err) => {
        if (err) stopWith(() => reject(cannotStartError(err)));
      },
    );
  });
}

/** The extraction process could not be started or reached (e.g. the Node binary was removed). */
function cannotStartError(cause: unknown): AppError {
  return new AppError(
    'INTERNAL_ERROR',
    'The server could not start reading this document. Try again; if it keeps failing, restart the server.',
    { cause },
  );
}
