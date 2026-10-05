import type { ErrorCode } from '@legaltl/shared';
import { describe, expect, it } from 'vitest';
import { AppError } from '../errors';
import { captureLogs, makeDocx, makePdf, makeZip, testConfig } from '../testSupport';
import { looksScanned } from './extract';
import { completeOcr, ingestUpload, type IngestDeps } from './ingest';
import type { OcrEngine } from './ocr';
import { detectKind } from './validate';

const limits = testConfig().uploads;
const fakeOcr: OcrEngine = { run: () => Promise.reject(new Error('not used')) };

function deps(overrides: Partial<IngestDeps> = {}) {
  const { logger, lines, raw } = captureLogs();
  return { deps: { limits, ocr: null, log: logger, ...overrides }, lines, raw };
}

async function expectCode(promise: Promise<unknown>, code: ErrorCode) {
  const err: unknown = await promise.then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(AppError);
  expect((err as AppError).code).toBe(code);
}

const pdfBytes = Buffer.from('%PDF-1.7\n');
const zipBytes = Buffer.from([0x50, 0x4b, 0x03, 0x04, 0, 0]);

describe('detectKind (extension and magic bytes)', () => {
  it.each([
    ['contract.pdf', pdfBytes, 'pdf'],
    ['CONTRACT.PDF', pdfBytes, 'pdf'],
    ['contract.docx', zipBytes, 'docx'],
  ])('accepts %s', (name, bytes, kind) => {
    expect(detectKind(name, bytes)).toBe(kind);
  });

  it.each([
    ['contract.txt', Buffer.from('plain text')],
    ['contract', pdfBytes],
    ['contract.doc', zipBytes],
    ['contract.pdf', zipBytes],
    ['contract.docx', pdfBytes],
    ['contract.pdf', Buffer.from('%PD')],
  ])('rejects %s with mismatched or unsupported content', (name, bytes) => {
    expect(() => detectKind(name, bytes)).toThrow(
      expect.objectContaining({ code: 'UPLOAD_BAD_TYPE' }),
    );
  });
});

describe('ingestUpload: validation error codes', () => {
  it('UPLOAD_BAD_TYPE for a ZIP without word/document.xml', async () => {
    await expectCode(
      ingestUpload({ filename: 'a.docx', bytes: await makeZip() }, deps().deps),
      'UPLOAD_BAD_TYPE',
    );
  });

  it('UPLOAD_BAD_TYPE for a file with a PDF header that pdf.js cannot read', async () => {
    const bytes = Buffer.from('%PDF-1.7\nthis is not really a pdf');
    await expectCode(ingestUpload({ filename: 'a.pdf', bytes }, deps().deps), 'UPLOAD_BAD_TYPE');
  });

  it('UPLOAD_TOO_LARGE above uploads.maxFileSizeMB', async () => {
    const bytes = await makePdf();
    const small = { ...limits, maxFileSizeMB: (bytes.length - 1) / (1024 * 1024) };
    await expectCode(
      ingestUpload({ filename: 'a.pdf', bytes }, deps({ limits: small }).deps),
      'UPLOAD_TOO_LARGE',
    );
  });

  it('UPLOAD_TOO_MANY_PAGES for a PDF above uploads.maxPages', async () => {
    const bytes = await makePdf({ pages: 3 });
    await expectCode(
      ingestUpload({ filename: 'a.pdf', bytes }, deps({ limits: { ...limits, maxPages: 2 } }).deps),
      'UPLOAD_TOO_MANY_PAGES',
    );
  });

  it('UPLOAD_TOO_MANY_PAGES for a DOCX above uploads.maxPages', async () => {
    const bytes = await makeDocx({ appXmlPages: 401 });
    await expectCode(
      ingestUpload({ filename: 'a.docx', bytes }, deps().deps),
      'UPLOAD_TOO_MANY_PAGES',
    );
  });

  it('PDF_NO_TEXT_LAYER for a scanned PDF when OCR is unavailable', async () => {
    const bytes = await makePdf({ pages: 2, textless: true });
    await expectCode(ingestUpload({ filename: 'a.pdf', bytes }, deps().deps), 'PDF_NO_TEXT_LAYER');
  });
});

describe('ingestUpload: accepted documents', () => {
  it('extracts PDF text with line ends kept and pages separated', async () => {
    const bytes = await makePdf({ pages: 2, lines: ['1. Rent. Tenant pays.', '2. Repairs.'] });
    const { deps: d, raw } = deps();
    const result = await ingestUpload({ filename: 'lease.pdf', bytes }, d);
    expect(result.status).toBe('ready');
    if (result.status !== 'ready') return;
    expect(result.document).toMatchObject({ kind: 'pdf', pageCount: 2, ocr: false });
    expect(result.document.text).toBe(
      '1. Rent. Tenant pays.\n2. Repairs.\n\n1. Rent. Tenant pays.\n2. Repairs.',
    );
    expect(raw()).not.toContain('Tenant');
    expect(raw()).not.toContain('lease.pdf');
  });

  it('DOCX page count from docProps/app.xml, logging the method', async () => {
    const bytes = await makeDocx({ paragraphs: ['One two three.'], appXmlPages: 7 });
    const { deps: d, lines } = deps();
    const result = await ingestUpload({ filename: 'a.docx', bytes }, d);
    expect(result).toMatchObject({ status: 'ready', document: { kind: 'docx', pageCount: 7 } });
    expect(lines).toContainEqual(expect.objectContaining({ pageCountMethod: 'app_xml' }));
  });

  it('DOCX page count from the word-count fallback, rounded up', async () => {
    const words = Array.from({ length: 1001 }, (_, i) => `word${i}`).join(' ');
    const bytes = await makeDocx({ paragraphs: [words] });
    const { deps: d, lines } = deps();
    const result = await ingestUpload({ filename: 'a.docx', bytes }, d);
    // 1001 words / 500 per page -> 3 pages.
    expect(result).toMatchObject({ status: 'ready', document: { pageCount: 3 } });
    if (result.status === 'ready') expect(result.document.text).toContain('word1000');
    expect(lines).toContainEqual(expect.objectContaining({ pageCountMethod: 'word_count' }));
  });

  it('DOCX <Pages>0</Pages> is treated as missing and falls back to the word count', async () => {
    const bytes = await makeDocx({ paragraphs: ['One two three.'], appXmlPages: 0 });
    const { deps: d, lines } = deps();
    const result = await ingestUpload({ filename: 'a.docx', bytes }, d);
    expect(result).toMatchObject({ status: 'ready', document: { pageCount: 1 } });
    expect(lines).toContainEqual(expect.objectContaining({ pageCountMethod: 'word_count' }));
  });

  it('a scanned PDF needs OCR when an engine is available', async () => {
    const bytes = await makePdf({ pages: 2, textless: true });
    const result = await ingestUpload({ filename: 'a.pdf', bytes }, deps({ ocr: fakeOcr }).deps);
    expect(result).toEqual({ status: 'needs_ocr', info: { kind: 'pdf', pageCount: 2, ocr: true } });
  });
});

describe('scanned-PDF detection', () => {
  it('uses the average of non-whitespace characters per page', () => {
    expect(looksScanned('', 1)).toBe(true);
    expect(looksScanned('x'.repeat(39) + ' \n'.repeat(50), 2)).toBe(true);
    expect(looksScanned('x'.repeat(40), 2)).toBe(false);
  });

  it('a PDF with a little text on one page of many is scanned', async () => {
    const bytes = await makePdf({ pages: 3, lines: ['Page 1'] });
    const result = await ingestUpload({ filename: 'a.pdf', bytes }, deps({ ocr: fakeOcr }).deps);
    expect(result.status).toBe('needs_ocr');
  });
});

describe('completeOcr', () => {
  it('returns the OCR output and its text', async () => {
    const ocrPdf = await makePdf({ lines: ['Recognized clause text.'] });
    const document = await completeOcr(
      await makePdf({ textless: true }),
      { run: async () => ocrPdf },
      { limits, log: deps().deps.log },
    );
    expect(document).toMatchObject({ kind: 'pdf', pageCount: 1, ocr: true });
    expect(document.text).toBe('Recognized clause text.');
    expect(document.bytes).toBe(ocrPdf);
  });

  it('PDF_NO_TEXT_LAYER when OCR finds no text', async () => {
    const blank = await makePdf({ textless: true });
    await expectCode(
      completeOcr(blank, { run: async () => blank }, { limits, log: deps().deps.log }),
      'PDF_NO_TEXT_LAYER',
    );
  });
});
