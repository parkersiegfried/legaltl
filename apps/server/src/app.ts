import { randomUUID } from 'node:crypto';
import { STATUS_CODES } from 'node:http';
import fastifyStatic from '@fastify/static';
import type { AppConfig } from '@legaltl/shared';
import { fastify, LogController, type FastifyReply } from 'fastify';
import type { Db } from './db/client';
import { AppError, NotFoundError, toHttpError } from './errors';
import type { Logger } from './logger';
import type { ModelRole } from './models/factory';
import { apiErrorType, errorClassName, type ModelProvider } from './models/provider';
import type { OcrEngine } from './documents/ocr';
import type { SessionDocuments } from './pipeline/query';
import { healthRoutes } from './routes/health';
import { adminRoutes } from './routes/admin';
import type { AdminSecrets } from './routes/admin/auth';
import { queryRoutes } from './routes/query';
import { sessionRoutes } from './routes/session';
import { siteContentRoutes } from './routes/siteContent';
import { isPageRequest, webAppOptions } from './routes/web';
import { wikiRoutes } from './routes/wiki';
import { SessionStore } from './session/store';

declare module 'fastify' {
  interface FastifyInstance {
    config: AppConfig;
  }
}

/** The class, API error type, and HTTP status of an error's cause, without its message. */
function describeCause(
  cause: unknown,
): { name: string; status?: number; type?: string } | undefined {
  if (cause === undefined) return undefined;
  const status =
    typeof cause === 'object' && cause !== null && 'status' in cause ? cause.status : undefined;
  const type = apiErrorType(cause);
  return {
    name: errorClassName(cause),
    ...(typeof status === 'number' && { status }),
    ...(type && { type }),
  };
}

export interface BuildAppOptions {
  config: AppConfig;
  logger: Logger;
  /** Migrated database; the caller owns it and closes it after the app. */
  db: Db;
  providers: Record<ModelRole, ModelProvider>;
  /** OCR engine from `detectOcr`, or null when OCR is unavailable (the default). */
  ocr?: OcrEngine | null;
  /** In-memory session store. Defaults to a new one, purged when the app closes. */
  store?: SessionStore;
  /** Document lookup for queries. Defaults to the session store; tests may stub it. */
  sessions?: SessionDocuments;
  /** Admin password and cookie secret. Without them the admin API is not served. */
  admin?: AdminSecrets;
  /** Built web app directory to serve (see `resolveWebRoot`), or null to serve only /api. */
  webRoot?: string | null;
}

export function buildApp({
  config,
  logger,
  db,
  providers,
  ocr = null,
  store = new SessionStore({ settings: config.session, log: logger }),
  sessions = store,
  admin,
  webRoot = null,
}: BuildAppOptions) {
  const app = fastify({
    loggerInstance: logger,
    // Wiki slugs may be up to 200 characters (pageSlugSchema); the default limit is 100.
    routerOptions: { maxParamLength: 256 },
    // Requests Node's HTTP parser rejects (oversized headers, invalid characters) never reach
    // Fastify's error handler; answer them in the API error shape too.
    clientErrorHandler: (err, socket) => {
      const code = (err as NodeJS.ErrnoException).code;
      if (code === 'ECONNRESET' || !socket.writable) {
        socket.destroy();
        return;
      }
      const statusCode =
        code === 'HPE_HEADER_OVERFLOW' ? 431 : code === 'ERR_HTTP_REQUEST_TIMEOUT' ? 408 : 400;
      const requestId = randomUUID();
      const reason = STATUS_CODES[statusCode] ?? 'Bad Request';
      const body = JSON.stringify({ requestId, code: 'BAD_REQUEST', message: reason });
      logger.warn(
        { requestId, code: 'BAD_REQUEST', statusCode, parserError: code },
        'client error',
      );
      socket.end(
        `HTTP/1.1 ${statusCode} ${reason}\r\ncontent-type: application/json; charset=utf-8\r\n` +
          `content-length: ${Buffer.byteLength(body)}\r\nx-request-id: ${requestId}\r\n` +
          `connection: close\r\n\r\n${body}`,
      );
    },
    genReqId: () => randomUUID(),
    // Errors raised before routing (e.g. malformed URL encoding) get the API error shape too.
    frameworkErrors: (err, request, reply) => {
      const { statusCode, body } = toHttpError(err, request.id);
      void (reply as FastifyReply).header('x-request-id', request.id).status(statusCode).send(body);
    },
    logController: new LogController({ requestIdLogLabel: 'requestId' }),
  });

  app.decorate('config', config);

  app.addHook('onRequest', async (request, reply) => {
    void reply.header('x-request-id', request.id);
  });

  app.setErrorHandler(async (err, request, reply) => {
    const { statusCode, body } = toHttpError(err, request.id);
    if (statusCode >= 500) {
      // Typed errors are logged by code and cause type only: causes (e.g. SDK errors) can quote
      // model output or prompts, and logs must never contain document text (§11).
      request.log.error(
        err instanceof AppError
          ? { code: body.code, cause: describeCause(err.cause) }
          : { err, code: body.code },
        'request failed',
      );
    } else {
      request.log.warn({ code: body.code, statusCode }, 'request rejected');
    }
    return reply.status(statusCode).send(body);
  });

  app.setNotFoundHandler(async (request, reply) => {
    if (webRoot !== null && isPageRequest(request)) {
      return reply.header('cache-control', 'no-cache').sendFile('index.html');
    }
    throw new NotFoundError(`Route ${request.method} ${request.url} not found`);
  });

  app.addHook('onClose', async () => store.purgeAll());

  void app.register(healthRoutes, { prefix: '/api' });
  void app.register(sessionRoutes, { prefix: '/api', config, store, ocr });
  void app.register(wikiRoutes, { prefix: '/api', db });
  void app.register(siteContentRoutes, { prefix: '/api', db });
  if (admin) void app.register(adminRoutes, { prefix: '/api/admin', db, secrets: admin });
  void app.register(queryRoutes, {
    prefix: '/api',
    deps: { config, db, providers, sessions },
  });
  if (webRoot !== null) void app.register(fastifyStatic, webAppOptions(webRoot));

  return app;
}
