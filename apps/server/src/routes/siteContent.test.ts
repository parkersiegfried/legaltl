import {
  adminSiteContentResponseSchema,
  apiErrorSchema,
  DEFAULT_SITE_CONTENT,
  DISCLAIMER,
  siteContentResponseSchema,
  WIKI_DISCLAIMER,
  type SiteContent,
} from '@legaltl/shared';
import { eq } from 'drizzle-orm';
import type { InjectOptions } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { buildApp } from '../app';
import { closeDatabase, type Db } from '../db/client';
import { pages, siteContent } from '../db/schema';
import { MockProvider } from '../models/mock';
import { captureLogs, TEST_ADMIN, testConfig, testDb } from '../testSupport';

let db: Db;
afterEach(() => closeDatabase(db));

const SECTION = 'severability-in-employment-contracts';

async function setup() {
  db = testDb();
  const app = buildApp({
    config: testConfig(),
    logger: captureLogs().logger,
    db,
    providers: { classifier: new MockProvider(), generator: new MockProvider() },
    admin: TEST_ADMIN,
  });
  const login = await app.inject({
    method: 'POST',
    url: '/api/admin/login',
    payload: { password: TEST_ADMIN.password },
  });
  const cookie = String(login.headers['set-cookie']).split(';')[0]!;
  const admin = (method: InjectOptions['method'], payload?: SiteContent) =>
    app.inject({
      method,
      url: '/api/admin/site-content',
      headers: { cookie },
      ...(payload && { payload }),
    });
  const publicContent = async () => {
    const res = await app.inject({ method: 'GET', url: '/api/site-content' });
    expect(res.statusCode).toBe(200);
    return siteContentResponseSchema.parse(res.json());
  };
  const severabilityId = db
    .select({ id: pages.id })
    .from(pages)
    .where(eq(pages.slug, 'sample-severability'))
    .get()!.id;
  return { app, admin, publicContent, severabilityId };
}

function content(
  wikiDemo: Partial<SiteContent['tutorial']['wikiDemo']> = {},
  headline = 'Read your contract',
): SiteContent {
  return {
    landing: { ...DEFAULT_SITE_CONTENT.landing, headline },
    tutorial: {
      ...DEFAULT_SITE_CONTENT.tutorial,
      generatedDemo: { question: 'What is this?', answerMd: 'An **example** answer.' },
      wikiDemo: {
        question: 'What is severability?',
        pageId: null,
        sectionAnchor: null,
        ...wikiDemo,
      },
    },
  };
}

describe('GET /api/site-content', () => {
  it('serves the placeholder defaults before anything is saved, with no wiki demo', async () => {
    const { publicContent } = await setup();
    const body = await publicContent();
    expect(body.landing).toEqual(DEFAULT_SITE_CONTENT.landing);
    expect(body.tutorial.steps).toEqual(DEFAULT_SITE_CONTENT.tutorial.steps);
    expect(body.tutorial.generatedDemo).toEqual({
      question: '[TUTORIAL_GENERATED_DEMO_QUESTION]',
      disclaimerMd: DISCLAIMER,
      markdown: '[TUTORIAL_GENERATED_DEMO_ANSWER]',
    });
    expect(body.tutorial.wikiDemo).toBeNull();
  });

  it('needs no admin cookie', async () => {
    const { app } = await setup();
    const res = await app.inject({ method: 'GET', url: '/api/site-content' });
    expect(res.statusCode).toBe(200);
  });
});

describe('PUT /api/admin/site-content', () => {
  it('is live on save: the public content changes immediately', async () => {
    const { admin, publicContent, severabilityId } = await setup();
    const saved = content({ pageId: severabilityId, sectionAnchor: SECTION });
    const res = await admin('PUT', saved);
    expect(res.statusCode).toBe(200);
    expect(adminSiteContentResponseSchema.parse(res.json())).toEqual({
      content: saved,
      wikiDemoStatus: 'ok',
    });
    const body = await publicContent();
    expect(body.landing.headline).toBe('Read your contract');
    expect(body.tutorial.generatedDemo).toMatchObject({
      disclaimerMd: DISCLAIMER,
      markdown: 'An **example** answer.',
    });
    expect(body.tutorial.wikiDemo).toMatchObject({
      question: 'What is severability?',
      slug: 'sample-severability',
      title: '[SAMPLE] Severability',
      sectionAnchor: SECTION,
      disclaimerMd: WIKI_DISCLAIMER,
    });
    expect(body.tutorial.wikiDemo?.markdown).toContain('## Severability in employment contracts');
  });

  it('saves again over the stored row', async () => {
    const { admin, publicContent } = await setup();
    await admin('PUT', content({}, 'First'));
    await admin('PUT', content({}, 'Second'));
    expect((await publicContent()).landing.headline).toBe('Second');
    expect(db.select().from(siteContent).all()).toHaveLength(1);
  });

  it.each([
    ['a draft page', 'sample-governing-law', null],
    ['a missing page', null, null],
    ['a section that is not a heading of the page', 'sample-severability', 'no-such-heading'],
  ])('refuses %s with BAD_REQUEST and changes nothing', async (_name, slug, sectionAnchor) => {
    const { admin, publicContent } = await setup();
    const pageId =
      slug === null
        ? 9999
        : db.select({ id: pages.id }).from(pages).where(eq(pages.slug, slug)).get()!.id;
    const res = await admin('PUT', content({ pageId, sectionAnchor }));
    expect(res.statusCode).toBe(400);
    expect(apiErrorSchema.parse(res.json()).code).toBe('BAD_REQUEST');
    expect((await publicContent()).landing).toEqual(DEFAULT_SITE_CONTENT.landing);
  });

  it('refuses an invalid body with BAD_REQUEST', async () => {
    const { admin } = await setup();
    const bad = { ...content(), landing: { ...content().landing, headline: '' } };
    const res = await admin('PUT', bad);
    expect(res.statusCode).toBe(400);
    expect(apiErrorSchema.parse(res.json()).code).toBe('BAD_REQUEST');
  });
});

describe('landing third button', () => {
  const withButton = (thirdButtonLabel: string, thirdButtonLink: string): SiteContent => {
    const c = content();
    return { ...c, landing: { ...c.landing, thirdButtonLabel, thirdButtonLink } };
  };

  it('saves a label and link and serves them, trimmed', async () => {
    const { admin, publicContent } = await setup();
    const res = await admin('PUT', withButton(' Browse the wiki ', ' /wiki '));
    expect(res.statusCode).toBe(200);
    const { landing } = await publicContent();
    expect(landing.thirdButtonLabel).toBe('Browse the wiki');
    expect(landing.thirdButtonLink).toBe('/wiki');
  });

  it.each([
    ['a label without a link', 'More', ''],
    ['a link without a label', '', '/wiki'],
    ['a protocol-relative link', 'More', '//evil.example'],
    ['a javascript: link', 'More', 'javascript:alert(1)'],
  ])('refuses %s with BAD_REQUEST', async (_name, label, link) => {
    const { admin, publicContent } = await setup();
    const res = await admin('PUT', withButton(label, link));
    expect(res.statusCode).toBe(400);
    expect(apiErrorSchema.parse(res.json()).code).toBe('BAD_REQUEST');
    expect((await publicContent()).landing).toEqual(DEFAULT_SITE_CONTENT.landing);
  });

  it('still loads content saved before the button existed, with the button hidden', async () => {
    const { admin, publicContent } = await setup();
    const saved = content();
    const oldLanding: Partial<SiteContent['landing']> = { ...saved.landing };
    delete oldLanding.thirdButtonLabel;
    delete oldLanding.thirdButtonLink;
    db.insert(siteContent)
      .values({ id: 1, contentJson: JSON.stringify({ ...saved, landing: oldLanding }) })
      .run();
    expect((await publicContent()).landing).toEqual({
      ...oldLanding,
      thirdButtonLabel: '',
      thirdButtonLink: '',
    });
    expect((await admin('GET')).statusCode).toBe(200);
  });
});

describe('wiki demo after the chosen page changes', () => {
  it('reports page_unavailable and skips the demo once the page is unpublished', async () => {
    const { admin, publicContent, severabilityId } = await setup();
    await admin('PUT', content({ pageId: severabilityId }));
    db.update(pages).set({ status: 'draft' }).where(eq(pages.id, severabilityId)).run();
    expect((await publicContent()).tutorial.wikiDemo).toBeNull();
    const res = adminSiteContentResponseSchema.parse((await admin('GET')).json());
    expect(res.wikiDemoStatus).toBe('page_unavailable');
    expect(res.content.tutorial.wikiDemo.pageId).toBe(severabilityId);
  });

  it('reports page_unavailable and skips the demo once the page is deleted', async () => {
    const { admin, publicContent, severabilityId } = await setup();
    await admin('PUT', content({ pageId: severabilityId }));
    db.delete(pages).where(eq(pages.id, severabilityId)).run();
    expect((await publicContent()).tutorial.wikiDemo).toBeNull();
    const res = adminSiteContentResponseSchema.parse((await admin('GET')).json());
    expect(res.wikiDemoStatus).toBe('page_unavailable');
  });

  it('reports section_missing and opens the page top once the heading is renamed', async () => {
    const { admin, publicContent, severabilityId } = await setup();
    await admin('PUT', content({ pageId: severabilityId, sectionAnchor: SECTION }));
    db.update(pages)
      .set({ bodyMd: '## Renamed heading\n\nText.\n' })
      .where(eq(pages.id, severabilityId))
      .run();
    const demo = (await publicContent()).tutorial.wikiDemo;
    expect(demo).toMatchObject({ slug: 'sample-severability', sectionAnchor: null });
    const res = adminSiteContentResponseSchema.parse((await admin('GET')).json());
    expect(res.wikiDemoStatus).toBe('section_missing');
  });
});
