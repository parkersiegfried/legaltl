import { randomUUID } from 'node:crypto';
import type { AppConfig } from '@legaltl/shared';
import { fastify, LogController } from 'fastify';
import type { Db } from './db/client';
import { NotFoundError, toHttpError } from './errors';
import type { Logger } from './logger';
import type { ModelRole } from './models/factory';
import type { ModelProvider } from './models/provider';
import { NO_SESSIONS, type SessionDocuments } from './pipeline/query';
import { healthRoutes } from './routes/health';
import { queryRoutes } from './routes/query';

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
  /** Session documents for queries. Defaults to none until the session store exists. */
  sessions?: SessionDocuments;
}

export function buildApp({ config, logger, db, providers, sessions }: BuildAppOptions) {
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

  void app.register(healthRoutes, { prefix: '/api' });
  void app.register(queryRoutes, {
    prefix: '/api',
    deps: { config, db, providers, sessions: sessions ?? NO_SESSIONS },
  });

  return app;
}
