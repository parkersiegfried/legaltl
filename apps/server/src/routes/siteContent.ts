import type { SiteContentResponse } from '@legaltl/shared';
import type { FastifyPluginAsync } from 'fastify';
import type { Db } from '../db/client';
import { loadPublicSiteContent } from '../db/siteContent';

/** Public GET /api/site-content: the landing page and tutorial text (§12). */
export const siteContentRoutes: FastifyPluginAsync<{ db: Db }> = async (app, { db }) => {
  app.get('/site-content', async (): Promise<SiteContentResponse> => loadPublicSiteContent(db));
};
