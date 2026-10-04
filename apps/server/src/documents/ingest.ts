import type { AppConfig, DocumentInfo } from '@legaltl/shared';
import { AppError } from '../errors';
import type { PipelineLogger } from '../pipeline/stageLog';
import type { StoredDocument } from '../session/store';
import { extractDocxText, looksScanned, openPdf } from './extract';
import type { OcrEngine } from './ocr';
import { assertFileSize, assertPageCount, detectKind, docxPageCount, openDocx } from './validate';

export interface IngestDeps {
  limits: AppConfig['uploads'];
  ocr: OcrEngine | null;
  log: PipelineLogger;
}

export type IngestResult =
  | { status: 'ready'; document: StoredDocument }
  /** A scanned PDF that passed validation; run `completeOcr` on it. */
  | { status: 'needs_ocr'; info: DocumentInfo };

const NO_TEXT_LAYER_MESSAGE =
  'This PDF has no selectable text (it looks scanned), and text recognition (OCR) is not available.';

/**
 * Validate an upload and extract its text (§8.1, §8.2), in order: type, size, page count, text
 * layer. Throws the matching UPLOAD_* or PDF_NO_TEXT_LAYER error. Never logs content or filename.
 */
export async function ingestUpload(
  file: { filename: string; bytes: Uint8Array },
  { limits, ocr, log }: IngestDeps,
): Promise<IngestResult> {
  const { bytes } = file;
  const kind = detectKind(file.filename, bytes);
  assertFileSize(bytes, limits);

  if (kind === 'docx') {
    const zip = await openDocx(bytes);
    const text = await extractDocxText(bytes);
    const { pageCount, method } = await docxPageCount(zip, text, limits);
    log.info({ stage: 'upload', kind, pageCount, pageCountMethod: method }, 'docx page count');
    assertPageCount(pageCount, limits);
    return { status: 'ready', document: { kind, bytes, text, pageCount, ocr: false } };
  }

  const pdf = await openPdf(bytes);
  try {
    const pageCount = pdf.numPages;
    log.info({ stage: 'upload', kind, pageCount }, 'pdf page count');
    assertPageCount(pageCount, limits);
    const text = await pdf.extractText();
    if (!looksScanned(text, pageCount)) {
      return { status: 'ready', document: { kind, bytes, text, pageCount, ocr: false } };
    }
    log.info({ stage: 'upload', kind, pageCount, ocrAvailable: ocr !== null }, 'pdf looks scanned');
    if (!ocr) throw new AppError('PDF_NO_TEXT_LAYER', NO_TEXT_LAYER_MESSAGE);
    return { status: 'needs_ocr', info: { kind, pageCount, ocr: true } };
  } finally {
    await pdf.close();
  }
}

/** OCR a scanned PDF accepted by `ingestUpload` and extract the new text layer. */
export async function completeOcr(
  bytes: Uint8Array,
  ocr: OcrEngine,
  { log, signal }: { log: PipelineLogger; signal?: AbortSignal },
): Promise<StoredDocument> {
  const startedAt = performance.now();
  const ocrBytes = await ocr.run(bytes, signal);
  const pdf = await openPdf(ocrBytes).catch((err: unknown) => {
    throw new AppError('OCR_FAILED', 'Text recognition (OCR) produced an unreadable PDF.', {
      cause: err,
    });
  });
  try {
    const text = await pdf.extractText();
    const pageCount = pdf.numPages;
    log.info(
      { stage: 'ocr', durationMs: Math.round(performance.now() - startedAt), pageCount },
      'ocr finished',
    );
    if (looksScanned(text, pageCount)) {
      throw new AppError(
        'PDF_NO_TEXT_LAYER',
        'Text recognition (OCR) found no readable text in this PDF.',
      );
    }
    return { kind: 'pdf', bytes: ocrBytes, text, pageCount, ocr: true };
  } finally {
    await pdf.close();
  }
}
