import { randomUUID } from 'node:crypto';
import type { AppConfig } from '@legaltl/shared';
import { fastify, LogController } from 'fastify';
import { NotFoundError, toHttpError } from './errors';
import type { Logger } from './logger';
import { healthRoutes } from './routes/health';

declare module 'fastify' {
  interface FastifyInstance {
    config: AppConfig;
  }
}

export interface BuildAppOptions {
  config: AppConfig;
  logger: Logger;
}

export function buildApp({ config, logger }: BuildAppOptions) {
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

  return app;
}
