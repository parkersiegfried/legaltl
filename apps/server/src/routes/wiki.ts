import { pageSlugSchema, type WikiIndexResponse, type WikiPageResponse } from '@legaltl/shared';
import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import type { Db } from '../db/client';
import { loadMessageContent } from '../db/messageContent';
import { loadPublishedPage, loadWikiIndex } from '../db/wikiIndex';
import { NotFoundError } from '../errors';

export interface WikiRoutesOptions {
  db: Db;
}

const pageParamsSchema = z.object({ slug: z.string() });

/** Public, read-only wiki (§9): GET /wiki and GET /wiki/:slug. Published pages only. */
export const wikiRoutes: FastifyPluginAsync<WikiRoutesOptions> = async (app, { db }) => {
  app.get('/wiki', async (): Promise<WikiIndexResponse> => loadWikiIndex(db));

  app.get('/wiki/:slug', async (request): Promise<WikiPageResponse> => {
    const { slug } = pageParamsSchema.parse(request.params);
    const page = pageSlugSchema.safeParse(slug).success ? loadPublishedPage(db, slug) : undefined;
    if (!page) throw new NotFoundError('This wiki page does not exist or is not published.');
    return {
      slug: page.slug,
      title: page.title,
      disclaimerMd: loadMessageContent(db).wikiDisclaimerMd,
      markdown: page.bodyMd,
    };
  });
};
