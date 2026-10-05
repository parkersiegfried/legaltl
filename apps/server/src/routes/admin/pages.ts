import {
  pageInputSchema,
  pageListQuerySchema,
  type AdminPage,
  type AdminPageList,
} from '@legaltl/shared';
import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { deletePage, listAdminPages, loadAdminPage, savePage } from '../../db/admin';
import type { Db } from '../../db/client';

const idParams = z.object({ id: z.coerce.number().int().positive() });

/** Wiki page editor (§9): list with filters, read, create, update, delete. */
export const adminPageRoutes: FastifyPluginAsync<{ db: Db }> = async (app, { db }) => {
  app.get('/pages', async (request): Promise<AdminPageList> =>
    listAdminPages(db, pageListQuerySchema.parse(request.query)),
  );

  app.get('/pages/:id', async (request): Promise<AdminPage> =>
    loadAdminPage(db, idParams.parse(request.params).id),
  );

  app.post('/pages', async (request, reply) => {
    const id = savePage(db, null, pageInputSchema.parse(request.body));
    return reply.status(201).send(loadAdminPage(db, id));
  });

  app.put('/pages/:id', async (request): Promise<AdminPage> => {
    const id = savePage(db, idParams.parse(request.params).id, pageInputSchema.parse(request.body));
    return loadAdminPage(db, id);
  });

  app.delete('/pages/:id', async (request, reply) => {
    deletePage(db, idParams.parse(request.params).id);
    return reply.status(204).send();
  });
};
