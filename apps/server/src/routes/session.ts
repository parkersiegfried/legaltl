import multipart from '@fastify/multipart';
import {
  sessionIdSchema,
  type AppConfig,
  sessionRefSchema,
  type CreateSessionResponse,
  type HeartbeatResponse,
  type DocumentKind,
  type SessionStatusResponse,
  type UploadResponse,
} from '@legaltl/shared';
import type { FastifyBaseLogger, FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { completeOcr, ingestUpload } from '../documents/ingest';
import type { OcrEngine } from '../documents/ocr';
import { maxFileBytes, tooLargeError } from '../documents/validate';
import { AppError, BadRequestError, NotFoundError, toHttpError } from '../errors';
import { documentInfo, type SessionStore, type UploadTicket } from '../session/store';

export interface SessionRoutesOptions {
  config: AppConfig;
  store: SessionStore;
  ocr: OcrEngine | null;
}

const CONTENT_TYPES: Record<DocumentKind, string> = {
  pdf: 'application/pdf',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
};

const sessionQuerySchema = z.object({ sessionId: sessionIdSchema });

function sessionNotFound(): AppError {
  return new AppError('SESSION_NOT_FOUND', 'This session has expired or does not exist.');
}

/** Why a commit was refused: the session is gone, or a newer upload already replaced this one. */
function commitRefused(store: SessionStore, sessionId: string): AppError {
  return store.has(sessionId)
    ? new BadRequestError('A newer upload replaced this one.')
    : sessionNotFound();
}

/** `navigator.sendBeacon` posts a string as text/plain, so accept JSON in either content type. */
function parseSessionRef(body: unknown) {
  if (typeof body === 'string') {
    try {
      body = JSON.parse(body);
    } catch (err) {
      throw new BadRequestError('Body must be JSON: { "sessionId": "..." }', { cause: err });
    }
  }
  return sessionRefSchema.parse(body);
}

/**
 * Session lifecycle and the session's single document (§3.1, §8):
 * - POST /session, POST /session/heartbeat, POST /session/close
 * - POST /session/document?sessionId= (multipart upload; replaces any previous document)
 * - GET /session/document?sessionId= (the bytes to render: the upload, or the OCR'd PDF)
 * - GET /session/status?sessionId=
 */
export const sessionRoutes: FastifyPluginAsync<SessionRoutesOptions> = async (
  app,
  { config, store, ocr },
) => {
  // One file part and nothing else: other parts would be buffered in memory outside fileSize.
  await app.register(multipart, {
    limits: {
      fileSize: maxFileBytes(config.uploads),
      files: 1,
      fields: 0,
      parts: 1,
      fieldNameSize: 100,
      headerPairs: 100,
    },
  });

  app.post('/session', async (_request, reply): Promise<CreateSessionResponse> => {
    void reply.status(201);
    return { sessionId: store.create(), heartbeatSeconds: config.session.heartbeatSeconds };
  });

  app.post('/session/heartbeat', async (request): Promise<HeartbeatResponse> => {
    const { sessionId } = parseSessionRef(request.body);
    if (!store.heartbeat(sessionId)) throw sessionNotFound();
    return { heartbeatSeconds: config.session.heartbeatSeconds };
  });

  // Idempotent: closing an unknown or already-purged session is not an error.
  app.post('/session/close', async (request, reply) => {
    const { sessionId } = parseSessionRef(request.body);
    store.close(sessionId);
    return reply.status(204).send();
  });

  app.get('/session/status', async (request): Promise<SessionStatusResponse> => {
    const { sessionId } = sessionQuerySchema.parse(request.query);
    const status = store.status(sessionId);
    if (!status) throw sessionNotFound();
    return status;
  });

  app.get('/session/document', async (request, reply) => {
    const { sessionId } = sessionQuerySchema.parse(request.query);
    const document = store.getDocument(sessionId);
    if (document === undefined) throw sessionNotFound();
    if (document === null) throw new NotFoundError('This session has no document ready.');
    return reply
      .header('content-type', CONTENT_TYPES[document.kind])
      .header('content-disposition', 'inline')
      .header('cache-control', 'no-store')
      .header('x-content-type-options', 'nosniff')
      .send(Buffer.from(document.bytes));
  });

  app.post('/session/document', async (request, reply): Promise<UploadResponse> => {
    const { sessionId } = sessionQuerySchema.parse(request.query);
    const ticket = store.beginUpload(sessionId);
    if (!ticket) throw sessionNotFound();
    // Stop extracting if the client goes away before the response is sent.
    const clientGone = new AbortController();
    reply.raw.once('close', () => {
      if (!reply.raw.writableFinished) clientGone.abort();
    });
    const signal = AbortSignal.any([ticket.signal, clientGone.signal]);
    try {
      return await upload(request, reply, ticket, signal);
    } catch (err) {
      // Cancelled because a newer upload was committed or the session was purged.
      if (signal.aborted && !(err instanceof AppError)) throw commitRefused(store, sessionId);
      throw err;
    } finally {
      store.endUpload(ticket);
    }
  });

  async function readFile(request: FastifyRequest): Promise<{ filename: string; bytes: Buffer }> {
    try {
      const part = await request.file();
      if (!part) throw new BadRequestError('No file was uploaded.');
      return { filename: part.filename, bytes: await part.toBuffer() };
    } catch (err) {
      if (err instanceof AppError) throw err;
      if (err instanceof app.multipartErrors.RequestFileTooLargeError) {
        throw tooLargeError(config.uploads);
      }
      // Malformed or truncated multipart bodies, extra parts, and wrong content types.
      const message = err instanceof Error ? err.message : String(err);
      throw new BadRequestError(`The upload could not be read: ${message}`, { cause: err });
    }
  }

  async function upload(
    request: FastifyRequest,
    reply: FastifyReply,
    ticket: UploadTicket,
    signal: AbortSignal,
  ): Promise<UploadResponse> {
    const { filename, bytes } = await readFile(request);
    const log = request.log;
    const result = await ingestUpload(
      { filename, bytes },
      { limits: config.uploads, ocr, log, signal },
    );

    if (result.status === 'ready') {
      if (!store.commitUpload(ticket, result)) throw commitRefused(store, ticket.sessionId);
      log.info({ stage: 'upload', ...documentInfo(result.document) }, 'document ready');
      return { status: 'ready', document: documentInfo(result.document) };
    }

    const committed = store.commitUpload(ticket, { status: 'processing', info: result.info });
    if (!committed) throw commitRefused(store, ticket.sessionId);
    if (!ocr) throw new Error('needs_ocr without an OCR engine');
    void runOcrJob({
      store,
      ocr,
      limits: config.uploads,
      ticket,
      signal: committed.signal ?? undefined,
      bytes,
      info: result.info,
      requestId: request.id,
      log,
    });
    void reply.status(202);
    return { status: 'processing', document: result.info };
  }
};

interface OcrJob {
  store: SessionStore;
  ocr: OcrEngine;
  limits: AppConfig['uploads'];
  ticket: UploadTicket;
  signal: AbortSignal | undefined;
  bytes: Uint8Array;
  info: UploadResponse['document'];
  requestId: string;
  log: FastifyBaseLogger;
}

/** Runs after the upload response; the client polls GET /session/status for the outcome. */
async function runOcrJob(job: OcrJob) {
  const { store, ocr, limits, ticket, signal, bytes, info, requestId, log } = job;
  try {
    const document = await completeOcr(bytes, ocr, { limits, log, signal });
    if (store.finishProcessing(ticket, { status: 'ready', document })) {
      log.info({ stage: 'ocr', ...documentInfo(document) }, 'document ready');
    }
  } catch (err) {
    if (signal?.aborted) {
      log.info({ stage: 'ocr' }, 'ocr cancelled: document replaced or session purged');
      return;
    }
    const { body } = toHttpError(err, requestId);
    // Only the code and error name: subprocess errors carry command lines and output.
    const errorName = err instanceof Error ? err.name : typeof err;
    log.warn({ stage: 'ocr', code: body.code, errorName }, 'ocr failed');
    store.finishProcessing(ticket, { status: 'failed', info, error: body });
  }
}
