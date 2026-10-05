import {
  apiErrorSchema,
  createSessionResponseSchema,
  sessionStatusResponseSchema,
  uploadResponseSchema,
  type ErrorCode,
} from '@legaltl/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildApp } from '../app';
import { closeDatabase, type Db } from '../db/client';
import type { OcrEngine } from '../documents/ocr';
import { AppError } from '../errors';
import { MockProvider } from '../models/mock';
import {
  captureLogs,
  classifierReply,
  makeDocx,
  makePdf,
  testConfig,
  testDb,
} from '../testSupport';

const SECRET = 'Tenant shall pay CONFIDENTIAL-RENT-MARKER monthly.';

let db: Db;
afterEach(() => closeDatabase(db));

function setup({
  ocr = null,
  config,
}: { ocr?: OcrEngine | null; config?: Record<string, unknown> } = {}) {
  db = testDb();
  const classifier = new MockProvider([classifierReply('off_topic')], 'mock-classifier');
  const { logger, lines, raw } = captureLogs();
  const app = buildApp({
    config: testConfig(config),
    logger,
    db,
    providers: { classifier, generator: new MockProvider([], 'mock-generator') },
    ocr,
  });

  async function createSession(): Promise<string> {
    const res = await app.inject({ method: 'POST', url: '/api/session' });
    expect(res.statusCode).toBe(201);
    return createSessionResponseSchema.parse(res.json()).sessionId;
  }

  function upload(sessionId: string, filename: string, bytes: Uint8Array) {
    const boundary = '----legaltl-test-boundary';
    const payload = Buffer.concat([
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="${filename}"\r\n` +
          'Content-Type: application/octet-stream\r\n\r\n',
      ),
      Buffer.from(bytes),
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]);
    return app.inject({
      method: 'POST',
      url: `/api/session/document?sessionId=${sessionId}`,
      headers: { 'content-type': `multipart/form-data; boundary=${boundary}` },
      payload,
    });
  }

  const status = async (sessionId: string) => {
    const res = await app.inject({
      method: 'GET',
      url: `/api/session/status?sessionId=${sessionId}`,
    });
    return {
      res,
      body: res.statusCode === 200 ? sessionStatusResponseSchema.parse(res.json()) : null,
    };
  };
  const fetchDocument = (sessionId: string) =>
    app.inject({ method: 'GET', url: `/api/session/document?sessionId=${sessionId}` });

  const rawUpload = (sessionId: string, contentType: string, payload: Buffer) =>
    app.inject({
      method: 'POST',
      url: `/api/session/document?sessionId=${sessionId}`,
      headers: { 'content-type': contentType },
      payload,
    });

  return {
    app,
    classifier,
    lines,
    raw,
    createSession,
    upload,
    rawUpload,
    status,
    fetchDocument,
  };
}

function expectError(res: { statusCode: number; json: () => unknown }, code: ErrorCode) {
  expect(res.statusCode).toBeGreaterThanOrEqual(400);
  const body = apiErrorSchema.parse(res.json());
  expect(body.code).toBe(code);
  expect(body.requestId).toBeTruthy();
  return body;
}

describe('session routes', () => {
  it('heartbeat keeps a known session; unknown sessions get SESSION_NOT_FOUND', async () => {
    const { app, createSession } = setup();
    const sessionId = await createSession();
    const ok = await app.inject({
      method: 'POST',
      url: '/api/session/heartbeat',
      payload: { sessionId },
    });
    expect(ok.statusCode).toBe(200);
    expect(ok.json()).toEqual({ heartbeatSeconds: 30 });
    const missing = await app.inject({
      method: 'POST',
      url: '/api/session/heartbeat',
      payload: { sessionId: 'f'.repeat(32) },
    });
    expectError(missing, 'SESSION_NOT_FOUND');
  });

  it('close accepts a sendBeacon text/plain body and purges after the grace period', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const { app, createSession, status } = setup();
      const sessionId = await createSession();
      const res = await app.inject({
        method: 'POST',
        url: '/api/session/close',
        headers: { 'content-type': 'text/plain;charset=UTF-8' },
        payload: JSON.stringify({ sessionId }),
      });
      expect(res.statusCode).toBe(204);
      expect((await status(sessionId)).body).toEqual({ status: 'empty' });
      vi.advanceTimersByTime(10_000);
      expectError((await status(sessionId)).res, 'SESSION_NOT_FOUND');
    } finally {
      vi.useRealTimers();
    }
  });

  it('close of an unknown session is a no-op', async () => {
    const { app } = setup();
    const res = await app.inject({
      method: 'POST',
      url: '/api/session/close',
      payload: { sessionId: 'f'.repeat(32) },
    });
    expect(res.statusCode).toBe(204);
  });
});

describe('upload route', () => {
  it('accepts a PDF, serves it back, and makes its text available to queries', async () => {
    const { app, classifier, createSession, upload, status, fetchDocument, raw } = setup();
    const sessionId = await createSession();
    const bytes = await makePdf({ pages: 2, lines: [SECRET] });
    const res = await upload(sessionId, 'secret-lease.pdf', bytes);
    expect(res.statusCode).toBe(200);
    expect(uploadResponseSchema.parse(res.json())).toEqual({
      status: 'ready',
      document: { kind: 'pdf', pageCount: 2, ocr: false },
    });
    expect((await status(sessionId)).body).toMatchObject({ status: 'ready' });

    const served = await fetchDocument(sessionId);
    expect(served.statusCode).toBe(200);
    expect(served.headers['content-type']).toBe('application/pdf');
    expect(served.headers['cache-control']).toBe('no-store');
    expect(served.rawPayload.equals(Buffer.from(bytes))).toBe(true);

    await app.inject({
      method: 'POST',
      url: '/api/query',
      payload: { sessionId, source: 'chat', text: 'What is this?' },
    });
    const classifierPrompt = JSON.stringify(classifier.calls[0]);
    expect(classifierPrompt).toContain('CONFIDENTIAL-RENT-MARKER');

    expect(raw()).not.toContain('CONFIDENTIAL-RENT-MARKER');
    expect(raw()).not.toContain('secret-lease');
  });

  it('accepts a DOCX and serves it with the Word content type', async () => {
    const { createSession, upload, fetchDocument } = setup();
    const sessionId = await createSession();
    const res = await upload(sessionId, 'a.docx', await makeDocx({ appXmlPages: 2 }));
    expect(res.json()).toEqual({
      status: 'ready',
      document: { kind: 'docx', pageCount: 2, ocr: false },
    });
    expect((await fetchDocument(sessionId)).headers['content-type']).toBe(
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    );
  });

  it('a new upload replaces the old document', async () => {
    const { createSession, upload, fetchDocument, status } = setup();
    const sessionId = await createSession();
    await upload(sessionId, 'a.pdf', await makePdf({ pages: 1 }));
    const docx = await makeDocx();
    await upload(sessionId, 'b.docx', docx);
    expect((await status(sessionId)).body).toMatchObject({ document: { kind: 'docx' } });
    expect((await fetchDocument(sessionId)).rawPayload.equals(Buffer.from(docx))).toBe(true);
  });

  it('a rejected upload keeps the previous document', async () => {
    const { createSession, upload, status } = setup();
    const sessionId = await createSession();
    await upload(sessionId, 'a.pdf', await makePdf());
    expectError(await upload(sessionId, 'notes.txt', Buffer.from('hello')), 'UPLOAD_BAD_TYPE');
    expect((await status(sessionId)).body).toMatchObject({
      status: 'ready',
      document: { kind: 'pdf' },
    });
  });

  it.each<[string, () => Promise<[string, Uint8Array]>, ErrorCode, number]>([
    ['wrong type', async () => ['a.txt', Buffer.from('plain')], 'UPLOAD_BAD_TYPE', 415],
    [
      'too many pages',
      async () => ['a.pdf', await makePdf({ pages: 3 })],
      'UPLOAD_TOO_MANY_PAGES',
      422,
    ],
    [
      'scanned PDF without OCR',
      async () => ['a.pdf', await makePdf({ textless: true })],
      'PDF_NO_TEXT_LAYER',
      422,
    ],
  ])('rejects %s', async (_name, file, code, statusCode) => {
    const { createSession, upload } = setup({ config: { uploads: { maxPages: 2 } } });
    const sessionId = await createSession();
    const [filename, bytes] = await file();
    const res = await upload(sessionId, filename, bytes);
    expect(res.statusCode).toBe(statusCode);
    expectError(res, code);
  });

  it('rejects a file over maxFileSizeMB while streaming it, with UPLOAD_TOO_LARGE', async () => {
    const { createSession, upload } = setup({ config: { uploads: { maxFileSizeMB: 1 } } });
    const sessionId = await createSession();
    const big = Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(1024 * 1024 + 1, 0x20)]);
    const res = await upload(sessionId, 'big.pdf', big);
    expect(res.statusCode).toBe(413);
    expectError(res, 'UPLOAD_TOO_LARGE');
  });

  it('upload to an unknown session is SESSION_NOT_FOUND', async () => {
    const { upload } = setup();
    expectError(await upload('f'.repeat(32), 'a.pdf', await makePdf()), 'SESSION_NOT_FOUND');
  });

  it('GET document with no document is NOT_FOUND', async () => {
    const { createSession, fetchDocument } = setup();
    expectError(await fetchDocument(await createSession()), 'NOT_FOUND');
  });
});

describe('upload route with OCR', () => {
  it('returns processing, then serves the OCR output once ready', async () => {
    const ocrPdf = await makePdf({ lines: ['Recognized text from the scan, long enough.'] });
    let finish!: () => void;
    const gate = new Promise<void>((resolve) => (finish = resolve));
    const ocr: OcrEngine = { run: vi.fn(async () => (await gate, ocrPdf)) };
    const { createSession, upload, status, fetchDocument } = setup({ ocr });
    const sessionId = await createSession();

    const res = await upload(sessionId, 'scan.pdf', await makePdf({ textless: true }));
    expect(res.statusCode).toBe(202);
    expect(res.json()).toEqual({
      status: 'processing',
      document: { kind: 'pdf', pageCount: 1, ocr: true },
    });
    expect((await status(sessionId)).body).toMatchObject({ status: 'processing' });
    expectError(await fetchDocument(sessionId), 'NOT_FOUND');

    finish();
    await vi.waitFor(async () => {
      expect((await status(sessionId)).body).toMatchObject({
        status: 'ready',
        document: { ocr: true },
      });
    });
    expect((await fetchDocument(sessionId)).rawPayload.equals(Buffer.from(ocrPdf))).toBe(true);
  });

  it('reports an OCR failure through the status endpoint with the upload requestId', async () => {
    const ocr: OcrEngine = {
      run: async () => {
        throw new AppError('OCR_FAILED', 'Text recognition (OCR) failed on this PDF.');
      },
    };
    const { createSession, upload, status } = setup({ ocr });
    const sessionId = await createSession();
    const res = await upload(sessionId, 'scan.pdf', await makePdf({ textless: true }));
    await vi.waitFor(async () => {
      expect((await status(sessionId)).body).toMatchObject({
        status: 'failed',
        error: { code: 'OCR_FAILED', requestId: res.headers['x-request-id'] },
      });
    });
  });
});

describe('upload route: malformed requests', () => {
  const boundary = 'xyz';
  const filePart = (bytes: Buffer) =>
    Buffer.concat([
      Buffer.from(
        `--${boundary}\r\nContent-Disposition: form-data; name="file"; filename="a.pdf"\r\n\r\n`,
      ),
      bytes,
    ]);

  it('400 BAD_REQUEST (not 500) for a multipart body cut off before its closing boundary', async () => {
    const { createSession, rawUpload } = setup();
    const sessionId = await createSession();
    const truncated = filePart(Buffer.from(await makePdf()));
    const res = await rawUpload(sessionId, `multipart/form-data; boundary=${boundary}`, truncated);
    expect(res.statusCode).toBe(400);
    expectError(res, 'BAD_REQUEST');
  });

  it('400 BAD_REQUEST for multipart without a boundary', async () => {
    const { createSession, rawUpload } = setup();
    const res = await rawUpload(await createSession(), 'multipart/form-data', Buffer.from('x'));
    expect(res.statusCode).toBeLessThan(500);
    expectError(res, 'BAD_REQUEST');
  });

  it('rejects extra non-file parts instead of buffering them', async () => {
    const { createSession, rawUpload, status } = setup();
    const sessionId = await createSession();
    const field = Buffer.from(
      `--${boundary}\r\nContent-Disposition: form-data; name="junk"\r\n\r\n${'x'.repeat(1_000_000)}\r\n`,
    );
    const payload = Buffer.concat([
      field,
      filePart(Buffer.from(await makePdf())),
      Buffer.from(`\r\n--${boundary}--\r\n`),
    ]);
    const res = await rawUpload(sessionId, `multipart/form-data; boundary=${boundary}`, payload);
    expect(res.statusCode).toBeGreaterThanOrEqual(400);
    expect(res.statusCode).toBeLessThan(500);
    expect((await status(sessionId)).body).toEqual({ status: 'empty' });
  });

  it('serves documents with nosniff', async () => {
    const { createSession, upload, fetchDocument } = setup();
    const sessionId = await createSession();
    await upload(sessionId, 'a.pdf', await makePdf());
    expect((await fetchDocument(sessionId)).headers['x-content-type-options']).toBe('nosniff');
  });

  it('app.close() purges every session', async () => {
    const { app, createSession, upload, lines } = setup();
    const sessionId = await createSession();
    await upload(sessionId, 'a.pdf', await makePdf());
    await app.close();
    expect(lines).toContainEqual(
      expect.objectContaining({ msg: 'session.purged', sessionId, reason: 'shutdown' }),
    );
  });
});
