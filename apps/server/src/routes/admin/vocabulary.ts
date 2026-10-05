import {
  dimensionInputSchema,
  newTagInputSchema,
  tagInputSchema,
  type AdminVocabulary,
} from '@legaltl/shared';
import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import {
  createDimension,
  createTag,
  deleteDimension,
  deleteTag,
  loadAdminVocabulary,
  updateDimension,
  updateTag,
} from '../../db/admin';
import type { Db } from '../../db/client';

const idParams = z.object({ id: z.coerce.number().int().positive() });

/** Vocabulary manager (§9): dimensions and tags, with usage. In-use tags can't be deleted. */
export const adminVocabularyRoutes: FastifyPluginAsync<{ db: Db }> = async (app, { db }) => {
  app.get('/vocabulary', async (): Promise<AdminVocabulary> => loadAdminVocabulary(db));

  app.post('/dimensions', async (request, reply) => {
    const id = createDimension(db, dimensionInputSchema.parse(request.body));
    return reply.status(201).send({ id });
  });
  app.put('/dimensions/:id', async (request, reply) => {
    updateDimension(
      db,
      idParams.parse(request.params).id,
      dimensionInputSchema.parse(request.body),
    );
    return reply.status(204).send();
  });
  app.delete('/dimensions/:id', async (request, reply) => {
    deleteDimension(db, idParams.parse(request.params).id);
    return reply.status(204).send();
  });

  app.post('/tags', async (request, reply) => {
    const id = createTag(db, newTagInputSchema.parse(request.body));
    return reply.status(201).send({ id });
  });
  app.put('/tags/:id', async (request, reply) => {
    updateTag(db, idParams.parse(request.params).id, tagInputSchema.parse(request.body));
    return reply.status(204).send();
  });
  app.delete('/tags/:id', async (request, reply) => {
    deleteTag(db, idParams.parse(request.params).id);
    return reply.status(204).send();
  });
};
