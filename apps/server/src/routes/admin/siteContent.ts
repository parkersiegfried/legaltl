import { siteContentSchema, type AdminSiteContentResponse } from '@legaltl/shared';
import type { FastifyPluginAsync } from 'fastify';
import type { Db } from '../../db/client';
import { loadAdminSiteContent, saveSiteContent } from '../../db/siteContent';

/** Admin Tutorial tab (§12): read and save the landing page and tutorial text. */
export const adminSiteContentRoutes: FastifyPluginAsync<{ db: Db }> = async (app, { db }) => {
  app.get('/site-content', async (): Promise<AdminSiteContentResponse> => loadAdminSiteContent(db));

  app.put('/site-content', async (request): Promise<AdminSiteContentResponse> => {
    saveSiteContent(db, siteContentSchema.parse(request.body));
    return loadAdminSiteContent(db);
  });
};
