import { queryRequestSchema, type QueryResponse } from '@legaltl/shared';
import type { FastifyPluginAsync } from 'fastify';
import { runQuery, type QueryDeps } from '../pipeline/query';

export interface QueryRoutesOptions {
  deps: QueryDeps;
}

/** POST /api/query (§5.7). Invalid bodies are rejected with BAD_REQUEST. */
export const queryRoutes: FastifyPluginAsync<QueryRoutesOptions> = async (app, { deps }) => {
  app.post('/query', async (request): Promise<QueryResponse> => {
    const body = queryRequestSchema.parse(request.body);
    return runQuery(deps, body, { requestId: request.id, log: request.log });
  });
};
