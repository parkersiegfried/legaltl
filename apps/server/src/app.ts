import { randomUUID } from 'node:crypto';
import type { AppConfig } from '@legaltl/shared';
import { fastify, LogController } from 'fastify';
import type { Db } from './db/client';
import { NotFoundError, toHttpError } from './errors';
import type { Logger } from './logger';
import type { ModelRole } from './models/factory';
import type { ModelProvider } from './models/provider';
import type { OcrEngine } from './documents/ocr';
import type { SessionDocuments } from './pipeline/query';
import { healthRoutes } from './routes/health';
import { queryRoutes } from './routes/query';
import { sessionRoutes } from './routes/session';
import { wikiRoutes } from './routes/wiki';
import { SessionStore } from './session/store';

declare module 'fastify' {
  interface FastifyInstance {
    config: AppConfig;
  }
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
}

export function buildApp({
  config,
  logger,
  db,
  providers,
  ocr = null,
  store = new SessionStore({ settings: config.session, log: logger }),
  sessions = store,
}: BuildAppOptions) {
  const app = fastify({
    loggerInstance: logger,
    genReqId: () => randomUUID(),
    logController: new LogController({ requestIdLogLabel: 'requestId' }),
  });

  app.decorate('config', config);

  app.addHook('onRequest', async (request, reply) => {
    void reply.header('x-request-id', request.id);
  });

  app.setErrorHandler(async (err, request, reply) => {
    const { statusCode, body } = toHttpError(err, request.id);
    if (statusCode >= 500) {
      request.log.error({ err, code: body.code }, 'request failed');
    } else {
      request.log.warn({ code: body.code, statusCode }, 'request rejected');
    }
    return reply.status(statusCode).send(body);
  });

  app.setNotFoundHandler(async (request) => {
    throw new NotFoundError(`Route ${request.method} ${request.url} not found`);
  });

  app.addHook('onClose', async () => store.purgeAll());

  void app.register(healthRoutes, { prefix: '/api' });
  void app.register(sessionRoutes, { prefix: '/api', config, store, ocr });
  void app.register(wikiRoutes, { prefix: '/api', db });
  void app.register(queryRoutes, {
    prefix: '/api',
    deps: { config, db, providers, sessions },
  });

  return app;
}
