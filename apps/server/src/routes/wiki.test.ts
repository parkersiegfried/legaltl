import {
  apiErrorSchema,
  WIKI_DISCLAIMER,
  wikiIndexResponseSchema,
  wikiPageResponseSchema,
} from '@legaltl/shared';
import { eq } from 'drizzle-orm';
import { afterEach, describe, expect, it } from 'vitest';
import { buildApp } from '../app';
import { closeDatabase, type Db } from '../db/client';
import { pages } from '../db/schema';
import { MockProvider } from '../models/mock';
import { captureLogs, testConfig, testDb } from '../testSupport';

let db: Db;
afterEach(() => closeDatabase(db));

function setup() {
  db = testDb();
  return buildApp({
    config: testConfig(),
    logger: captureLogs().logger,
    db,
    providers: { classifier: new MockProvider(), generator: new MockProvider() },
  });
}

describe('GET /api/wiki', () => {
  it('groups published pages by dimension and tag, without drafts', async () => {
    const app = setup();
    db.insert(pages)
      .values({ slug: 'untagged-page', title: 'Untagged', scope: 'general', status: 'published' })
      .run();
    const res = await app.inject({ method: 'GET', url: '/api/wiki' });
    expect(res.statusCode).toBe(200);
    const body = wikiIndexResponseSchema.parse(res.json());
    expect(body.dimensions.map((d) => d.label)).toEqual(['Clause type', 'Contract type']);
    const clause = body.dimensions[0]!;
    // The governing-law sample page is a draft, so its tag is left out.
    expect(clause.tags).toEqual([
      {
        key: 'severability',
        label: 'Severability',
        pages: [{ slug: 'sample-severability', title: '[SAMPLE] Severability' }],
      },
    ]);
    expect(body.dimensions[1]!.tags.map((t) => t.key)).toEqual(['employment', 'lease']);
    expect(body.untagged).toEqual([{ slug: 'untagged-page', title: 'Untagged' }]);
    expect(JSON.stringify(body)).not.toContain('governing');
  });
});

describe('GET /api/wiki/:slug', () => {
  it('returns a published page with the wiki disclaimer', async () => {
    const app = setup();
    const res = await app.inject({ method: 'GET', url: '/api/wiki/sample-severability' });
    const body = wikiPageResponseSchema.parse(res.json());
    expect(body.title).toBe('[SAMPLE] Severability');
    expect(body.disclaimerMd).toBe(WIKI_DISCLAIMER);
    expect(body.markdown).not.toContain(WIKI_DISCLAIMER);
  });

  it.each(['sample-governing-law', 'no-such-page', 'Bad%20Slug'])(
    '404 NOT_FOUND for %s (draft, missing, or malformed)',
    async (slug) => {
      const app = setup();
      const res = await app.inject({ method: 'GET', url: `/api/wiki/${slug}` });
      expect(res.statusCode).toBe(404);
      expect(apiErrorSchema.parse(res.json()).code).toBe('NOT_FOUND');
    },
  );

  it('stops serving a page once it is unpublished', async () => {
    const app = setup();
    db.update(pages).set({ status: 'draft' }).where(eq(pages.slug, 'sample-severability')).run();
    const res = await app.inject({ method: 'GET', url: '/api/wiki/sample-severability' });
    expect(res.statusCode).toBe(404);
  });
});

describe('wiki route edge cases', () => {
  it('a 200-character slug reaches the route (API error shape, not a router 414)', async () => {
    const app = setup();
    const res = await app.inject({ method: 'GET', url: `/api/wiki/${'a'.repeat(200)}` });
    expect(res.statusCode).toBe(404);
    expect(apiErrorSchema.parse(res.json())).toMatchObject({
      code: 'NOT_FOUND',
      requestId: res.headers['x-request-id'],
    });
  });

  it('malformed percent-encoding gets the API error shape', async () => {
    const app = setup();
    const res = await app.inject({ method: 'GET', url: '/api/wiki/%E0%A4%A' });
    expect(res.statusCode).toBe(400);
    expect(apiErrorSchema.parse(res.json())).toMatchObject({
      code: 'BAD_REQUEST',
      requestId: res.headers['x-request-id'],
    });
  });
});
