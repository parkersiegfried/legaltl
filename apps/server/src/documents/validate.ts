import type { AppConfig, DocumentKind } from '@legaltl/shared';
import { AppError } from '../errors';

export type UploadLimits = AppConfig['uploads'];

const PDF_MAGIC = Buffer.from('%PDF-', 'latin1');
const ZIP_MAGIC = Buffer.from([0x50, 0x4b, 0x03, 0x04]);

const KIND_BY_EXTENSION: Record<string, DocumentKind> = { '.pdf': 'pdf', '.docx': 'docx' };

const BAD_TYPE_MESSAGE = 'Only .docx and .pdf files are supported.';

function startsWith(bytes: Uint8Array, magic: Buffer): boolean {
  return bytes.length >= magic.length && magic.equals(bytes.subarray(0, magic.length));
}

/** File type from the extension *and* the magic bytes (§8.1). Throws UPLOAD_BAD_TYPE. */
export function detectKind(filename: string, bytes: Uint8Array): DocumentKind {
  const dot = filename.lastIndexOf('.');
  const kind = dot === -1 ? undefined : KIND_BY_EXTENSION[filename.slice(dot).toLowerCase()];
  if (!kind) throw new AppError('UPLOAD_BAD_TYPE', BAD_TYPE_MESSAGE);
  const magicOk = kind === 'pdf' ? startsWith(bytes, PDF_MAGIC) : startsWith(bytes, ZIP_MAGIC);
  if (!magicOk) {
    throw new AppError(
      'UPLOAD_BAD_TYPE',
      `This file is not a valid .${kind} file. ${BAD_TYPE_MESSAGE}`,
    );
  }
  return kind;
}

export function maxFileBytes(limits: UploadLimits): number {
  return Math.floor(limits.maxFileSizeMB * 1024 * 1024);
}

export function tooLargeError(limits: UploadLimits): AppError {
  return new AppError(
    'UPLOAD_TOO_LARGE',
    `This file is larger than the ${limits.maxFileSizeMB} MB limit.`,
  );
}

export function assertFileSize(bytes: Uint8Array, limits: UploadLimits): void {
  if (bytes.length > maxFileBytes(limits)) throw tooLargeError(limits);
}

export function tooManyPagesError(pageCount: number, limits: UploadLimits): AppError {
  const count = Number.isSafeInteger(pageCount)
    ? `${pageCount} pages`
    : `more than ${limits.maxPages} pages`;
  return new AppError(
    'UPLOAD_TOO_MANY_PAGES',
    `This document has ${count}; the limit is ${limits.maxPages}.`,
  );
}

export function assertPageCount(pageCount: number, limits: UploadLimits): void {
  if (pageCount > limits.maxPages) throw tooManyPagesError(pageCount, limits);
}
