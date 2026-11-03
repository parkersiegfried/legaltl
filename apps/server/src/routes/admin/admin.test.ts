import {
  adminPageSchema,
  adminVocabularySchema,
  apiErrorSchema,
  auditListSchema,
  type ErrorCode,
  type PageInput,
  type PromoteResponse,
} from '@legaltl/shared';
import { eq } from 'drizzle-orm';
import type { InjectOptions } from 'fastify';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { buildApp } from '../../app';
import { closeDatabase, type Db } from '../../db/client';
import { auditExplanations, pages } from '../../db/schema';
import { MockProvider } from '../../models/mock';
import { captureLogs, TEST_ADMIN, testConfig, testDb } from '../../testSupport';
import { ADMIN_COOKIE, ADMIN_SESSION_MS, passwordMatches } from './auth';

let db: Db;
afterEach(() => {
  closeDatabase(db);
  vi.useRealTimers();
});

function setup() {
  db = testDb();
  const { logger, raw } = captureLogs();
  const app = buildApp({
    config: testConfig(),
    logger,
    db,
    providers: { classifier: new MockProvider(), generator: new MockProvider() },
    admin: TEST_ADMIN,
  });
  let cookie = '';
  const login = async (password = TEST_ADMIN.password) => {
    const res = await app.inject({
      method: 'POST',
      url: '/api/admin/login',
      payload: { password },
    });
    const setCookie = res.headers['set-cookie'];
    if (res.statusCode === 204 && typeof setCookie === 'string') cookie = setCookie.split(';')[0]!;
    return res;
  };
  const call = (method: InjectOptions['method'], url: string, payload?: unknown) =>
    app.inject({
      method,
      url,
      ...(payload !== undefined && { payload: payload as InjectOptions['payload'] }),
      headers: cookie ? { cookie } : {},
    });
  return { app, login, call, raw, setCookie: (value: string) => (cookie = value) };
}

function expectError(
  res: { statusCode: number; json: () => unknown },
  code: ErrorCode,
  status: number,
) {
  expect(res.statusCode).toBe(status);
  const body = apiErrorSchema.parse(res.json());
  expect(body.code).toBe(code);
  return body;
}

/** Every protected admin route, with a plausible body. */
const PROTECTED: [InjectOptions['method'], string, unknown?][] = [
  ['GET', '/api/admin/me'],
  ['GET', '/api/admin/vocabulary'],
  ['POST', '/api/admin/dimensions', { key: 'x', label: 'X' }],
  ['PUT', '/api/admin/dimensions/1', { key: 'x', label: 'X' }],
  ['DELETE', '/api/admin/dimensions/1'],
  ['POST', '/api/admin/tags', { dimensionId: 1, key: 'x', label: 'X', description: '' }],
  ['PUT', '/api/admin/tags/1', { key: 'x', label: 'X', description: '' }],
  ['DELETE', '/api/admin/tags/1'],
  ['GET', '/api/admin/pages'],
  ['GET', '/api/admin/pages/1'],
  ['POST', '/api/admin/pages', {}],
  ['PUT', '/api/admin/pages/1', {}],
  ['DELETE', '/api/admin/pages/1'],
  ['GET', '/api/admin/audit'],
  ['GET', '/api/admin/audit/1'],
  ['POST', '/api/admin/audit/1/promote'],
  ['GET', '/api/admin/site-content'],
  ['PUT', '/api/admin/site-content', {}],
  ['GET', '/api/admin/messages'],
  ['PUT', '/api/admin/messages', {}],
];

describe('admin auth', () => {
  it('every admin route except login requires the admin cookie', async () => {
    const { call, app } = setup();
    const registered: string[] = [];
    app.addHook('onRoute', (route) => {
      const methods = Array.isArray(route.method) ? route.method : [route.method];
      for (const method of methods) {
        if (route.url.startsWith('/api/admin/') && method !== 'HEAD') {
          registered.push(`${method} ${route.url}`);
        }
      }
    });
    for (const [method, url, payload] of PROTECTED) {
      const res = await call(method, url, payload);
      expect(res.statusCode, `${method} ${url}`).toBe(401);
      expect(apiErrorSchema.parse(res.json()).code).toBe('UNAUTHORIZED');
    }
    // PROTECTED lists every admin route except login and logout: a new route must be added there.
    const tested = PROTECTED.map(([method, url]) => `${method} ${url.replace(/\/\d+/g, '/:id')}`);
    const unprotected = ['POST /api/admin/login', 'POST /api/admin/logout'];
    expect(registered.filter((r) => !unprotected.includes(r)).sort()).toEqual(tested.sort());
  });

  it('nothing is changed by a rejected request', async () => {
    const { call } = setup();
    await call('DELETE', '/api/admin/pages/1');
    expect(db.select().from(pages).all()).toHaveLength(4);
  });

  it('a wrong password is refused; the right one sets a strict httpOnly cookie for /api/admin', async () => {
    const { login, call, raw } = setup();
    expectError(await login('wrong password'), 'UNAUTHORIZED', 401);
    const res = await login();
    expect(res.statusCode).toBe(204);
    const setCookie = String(res.headers['set-cookie']);
    expect(setCookie).toMatch(new RegExp(`^${ADMIN_COOKIE}=`));
    expect(setCookie).toMatch(/HttpOnly/i);
    expect(setCookie).toMatch(/SameSite=Strict/i);
    expect(setCookie).toMatch(/Path=\/api\/admin/);
    expect((await call('GET', '/api/admin/me')).statusCode).toBe(200);
    expect(raw()).not.toContain(TEST_ADMIN.password);
    expect(raw()).not.toContain('wrong password');
  });

  it('forged, tampered, and expired cookies are refused', async () => {
    const { login, call, setCookie } = setup();
    setCookie(`${ADMIN_COOKIE}=admin.${Date.now()}`);
    expectError(await call('GET', '/api/admin/me'), 'UNAUTHORIZED', 401);
    await login();
    const res = await call('GET', '/api/admin/me');
    expect(res.statusCode).toBe(200);
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(Date.now() + ADMIN_SESSION_MS + 1000);
    expectError(await call('GET', '/api/admin/me'), 'UNAUTHORIZED', 401);
  });

  it('logout clears the cookie and ends that login on the server (a copy stops working)', async () => {
    const { login, call, setCookie } = setup();
    await login();
    const res = await call('POST', '/api/admin/logout');
    expect(res.statusCode).toBe(204);
    expect(String(res.headers['set-cookie'])).toMatch(/Expires=Thu, 01 Jan 1970/);
    // The client kept a copy of the cookie (call() still sends it).
    expectError(await call('GET', '/api/admin/me'), 'UNAUTHORIZED', 401);
    await login();
    expect((await call('GET', '/api/admin/me')).statusCode).toBe(200);
    setCookie('');
  });

  it('changing ADMIN_PASSWORD ends existing logins', async () => {
    const { login, raw } = setup();
    const res = await login();
    const cookie = String(res.headers['set-cookie']).split(';')[0]!;
    const rotated = buildApp({
      config: testConfig(),
      logger: captureLogs().logger,
      db,
      providers: { classifier: new MockProvider(), generator: new MockProvider() },
      admin: { ...TEST_ADMIN, password: `${TEST_ADMIN.password}-new` },
    });
    const me = await rotated.inject({ method: 'GET', url: '/api/admin/me', headers: { cookie } });
    expectError(me, 'UNAUTHORIZED', 401);
    expect(raw()).not.toContain(TEST_ADMIN.password);
  });
});

describe('passwordMatches (timing-safe)', () => {
  it('accepts only the exact password', () => {
    expect(passwordMatches('s3cret pass', 's3cret pass')).toBe(true);
    expect(passwordMatches('s3cret pasS', 's3cret pass')).toBe(false);
    expect(passwordMatches('s3cret', 's3cret pass')).toBe(false);
    expect(passwordMatches('', '')).toBe(false);
  });

  it('always compares two equal-length digests with the constant-time comparison', () => {
    const compare = vi.fn((a: Buffer, b: Buffer) => a.equals(b));
    passwordMatches('short', 'a much longer password', compare);
    passwordMatches('x'.repeat(10_000), 'y', compare);
    for (const [a, b] of compare.mock.calls) {
      expect(a.length).toBe(32);
      expect(b.length).toBe(32);
    }
    expect(compare).toHaveBeenCalledTimes(2);
  });
});

const vocabulary = async (call: ReturnType<typeof setup>['call']) =>
  adminVocabularySchema.parse((await call('GET', '/api/admin/vocabulary')).json());

describe('admin vocabulary', () => {
  it('blocks deleting a tag that a page or section uses, naming where', async () => {
    const { login, call } = setup();
    await login();
    const vocab = await vocabulary(call);
    const severability = vocab.dimensions
      .find((d) => d.key === 'clause_type')!
      .tags.find((t) => t.key === 'severability')!;
    expect(severability.usage.pages.map((p) => p.slug)).toEqual(['sample-severability']);
    const employment = vocab.dimensions
      .find((d) => d.key === 'contract_type')!
      .tags.find((t) => t.key === 'employment')!;
    expect(employment.usage.sections.map((s) => s.anchor)).toEqual([
      'severability-in-employment-contracts',
    ]);

    const blocked = expectError(
      await call('DELETE', `/api/admin/tags/${severability.id}`),
      'IN_USE',
      409,
    );
    expect(blocked.message).toContain('[SAMPLE] Severability');
    const blockedSection = expectError(
      await call('DELETE', `/api/admin/tags/${employment.id}`),
      'IN_USE',
      409,
    );
    expect(blockedSection.message).toContain('#severability-in-employment-contracts');
    expect((await vocabulary(call)).dimensions.flatMap((d) => d.tags)).toHaveLength(5);
  });

  it('deletes an unused tag, and an empty dimension only', async () => {
    const { login, call } = setup();
    await login();
    const dim = (
      await call('POST', '/api/admin/dimensions', { key: 'party_role', label: 'Party role' })
    ).json<{ id: number }>();
    const tag = (
      await call('POST', '/api/admin/tags', {
        dimensionId: dim.id,
        key: 'tenant',
        label: 'Tenant',
        description: '',
      })
    ).json<{ id: number }>();
    expectError(await call('DELETE', `/api/admin/dimensions/${dim.id}`), 'IN_USE', 409);
    expect((await call('DELETE', `/api/admin/tags/${tag.id}`)).statusCode).toBe(204);
    expect((await call('DELETE', `/api/admin/dimensions/${dim.id}`)).statusCode).toBe(204);
  });

  it('rejects duplicate and malformed keys', async () => {
    const { login, call } = setup();
    await login();
    expectError(
      await call('POST', '/api/admin/dimensions', { key: 'clause_type', label: 'Dup' }),
      'ALREADY_EXISTS',
      409,
    );
    expectError(
      await call('POST', '/api/admin/dimensions', { key: 'Bad Key', label: 'X' }),
      'BAD_REQUEST',
      400,
    );
  });
});

describe('admin pages', () => {
  const body = '## Overview\n\nText.\n\n## Employment\n\nMore.';
  const input = (patch: Partial<PageInput> = {}): PageInput => ({
    slug: 'notice-periods',
    title: 'Notice periods',
    scope: 'clause',
    status: 'draft',
    bodyMd: body,
    tags: ['clause_type:severability'],
    sectionTags: { employment: ['contract_type:employment'] },
    ...patch,
  });

  it('creates, reads, filters, and updates a page with page and section tags', async () => {
    const { login, call } = setup();
    await login();
    const created = adminPageSchema.parse((await call('POST', '/api/admin/pages', input())).json());
    expect(created).toMatchObject({
      slug: 'notice-periods',
      sectionTags: { employment: ['contract_type:employment'] },
    });
    const drafts = (await call('GET', '/api/admin/pages?status=draft')).json<{
      pages: { slug: string }[];
    }>();
    expect(drafts.pages.map((p) => p.slug)).toEqual(['notice-periods', 'sample-governing-law']);
    const updated = adminPageSchema.parse(
      (
        await call(
          'PUT',
          `/api/admin/pages/${created.id}`,
          input({ status: 'published', tags: [] }),
        )
      ).json(),
    );
    expect(updated).toMatchObject({ status: 'published', tags: [] });
    expect(
      (await call('GET', '/api/admin/pages?scope=general')).json<{ pages: unknown[] }>().pages,
    ).toHaveLength(2);
  });

  it('refuses section tags whose heading is gone (orphaned anchors) until remapped', async () => {
    const { login, call } = setup();
    await login();
    const created = adminPageSchema.parse((await call('POST', '/api/admin/pages', input())).json());
    const renamed = body.replace('## Employment', '## Employment contracts');
    const refused = expectError(
      await call('PUT', `/api/admin/pages/${created.id}`, input({ bodyMd: renamed })),
      'ORPHANED_SECTION_TAGS',
      422,
    );
    expect(refused.message).toContain('#employment');
    const remapped = await call(
      'PUT',
      `/api/admin/pages/${created.id}`,
      input({
        bodyMd: renamed,
        sectionTags: { 'employment-contracts': ['contract_type:employment'] },
      }),
    );
    expect(remapped.statusCode).toBe(200);
  });

  it('rejects unknown tags and duplicate slugs', async () => {
    const { login, call } = setup();
    await login();
    expectError(
      await call('POST', '/api/admin/pages', input({ tags: ['clause_type:nope'] })),
      'BAD_REQUEST',
      400,
    );
    expectError(
      await call('POST', '/api/admin/pages', input({ slug: 'sample-severability' })),
      'ALREADY_EXISTS',
      409,
    );
  });
});

describe('promote to draft', () => {
  function audit(intent: 'general' | 'clause', tags: string[]) {
    return db
      .insert(auditExplanations)
      .values({
        requestId: 'req-1',
        source: 'chat',
        intent,
        queryText: 'What does severability mean?',
        tagsJson: JSON.stringify(tags),
        classifierModel: 'mock-classifier',
        generatorModel: 'mock-generator',
        promptVersionsJson: JSON.stringify({ classifier: 'v1', generator: 'v1' }),
        outputMd: 'Severability means **the rest survives**.',
      })
      .returning({ id: auditExplanations.id })
      .get().id;
  }

  it('creates a draft from the audit record and links both ways', async () => {
    const { login, call } = setup();
    await login();
    const auditId = audit('clause', ['clause_type:severability', 'clause_type:deleted_tag']);
    const res = await call('POST', `/api/admin/audit/${auditId}/promote`);
    expect(res.statusCode).toBe(201);
    const { pageId, created, droppedTags } = res.json<PromoteResponse>();
    expect(created).toBe(true);
    expect(droppedTags).toEqual(['clause_type:deleted_tag']);
    const page = adminPageSchema.parse((await call('GET', `/api/admin/pages/${pageId}`)).json());
    expect(page).toMatchObject({
      status: 'draft',
      scope: 'clause',
      bodyMd: 'Severability means **the rest survives**.',
      tags: ['clause_type:severability'],
      sourceAuditId: auditId,
      sectionTags: {},
    });
    const row = db.select().from(auditExplanations).where(eq(auditExplanations.id, auditId)).get();
    expect(row?.promotedPageId).toBe(pageId);
  });

  it('reports tags renamed since the audit as dropped', async () => {
    const { login, call } = setup();
    await login();
    const auditId = audit('clause', ['clause_type:severability']);
    const vocabulary = adminVocabularySchema.parse(
      (await call('GET', '/api/admin/vocabulary')).json(),
    );
    const severability = vocabulary.dimensions
      .flatMap((d) => d.tags)
      .find((t) => t.key === 'severability')!;
    const renamed = await call('PUT', `/api/admin/tags/${severability.id}`, {
      key: 'severance',
      label: severability.label,
      description: severability.description,
    });
    expect(renamed.statusCode).toBe(204);
    const res = (await call('POST', `/api/admin/audit/${auditId}/promote`)).json<PromoteResponse>();
    expect(res.droppedTags).toEqual(['clause_type:severability']);
    const page = adminPageSchema.parse(
      (await call('GET', `/api/admin/pages/${res.pageId}`)).json(),
    );
    expect(page.tags).toEqual([]);
  });

  it('promoting again returns the existing draft; after it is deleted, a new one', async () => {
    const { login, call } = setup();
    await login();
    const auditId = audit('general', []);
    const first = (await call('POST', `/api/admin/audit/${auditId}/promote`)).json<{
      pageId: number;
    }>();
    const again = await call('POST', `/api/admin/audit/${auditId}/promote`);
    expect(again.statusCode).toBe(200);
    expect(again.json()).toEqual({ pageId: first.pageId, created: false, droppedTags: [] });
    await call('DELETE', `/api/admin/pages/${first.pageId}`);
    const third = (await call('POST', `/api/admin/audit/${auditId}/promote`)).json<{
      pageId: number;
      created: boolean;
    }>();
    expect(third.created).toBe(true);
    expect(third.pageId).not.toBe(first.pageId);
  });
});

describe('admin pages: anchors that are names of object properties', () => {
  it('saves and reloads section tags under a "## Constructor" heading', async () => {
    const { login, call } = setup();
    await login();
    const input: PageInput = {
      slug: 'ctor',
      title: 'Ctor',
      scope: 'clause',
      status: 'published',
      bodyMd: '## Constructor\n\nText.\n\n## To String\n\nMore.\n\n## hasOwnProperty\n\nMore.',
      tags: ['clause_type:severability'],
      sectionTags: {
        constructor: ['contract_type:lease'],
        hasownproperty: ['contract_type:employment'],
      },
    };
    const created = await call('POST', '/api/admin/pages', input);
    expect(created.statusCode).toBe(201);
    const { id } = adminPageSchema.parse(created.json());
    const loaded = adminPageSchema.parse((await call('GET', `/api/admin/pages/${id}`)).json());
    expect(loaded.sectionTags).toEqual({
      constructor: ['contract_type:lease'],
      hasownproperty: ['contract_type:employment'],
    });
  });
});

describe('audit list', () => {
  it('truncates previews by characters as readers see them (emoji, flags, accents)', async () => {
    const { login, call } = setup();
    await login();
    const insert = (queryText: string) =>
      db
        .insert(auditExplanations)
        .values({
          requestId: queryText.slice(0, 8),
          source: 'chat',
          intent: 'general',
          queryText,
          tagsJson: '[]',
          classifierModel: 'c',
          generatorModel: 'g',
          promptVersionsJson: '{}',
          outputMd: 'out',
        })
        .run();
    const flag = '🇺🇸';
    const family = '👨‍👩‍👧';
    const accented = 'e\u0301';
    insert('🙂'.repeat(100));
    insert(`a${'🙂'.repeat(130)}`);
    insert(`a${flag.repeat(70)}`);
    insert(`ab${family.repeat(130)}`);
    insert(`a${accented.repeat(130)}`);
    insert(`ab\u0000${'x'.repeat(300)}`);
    // One character as readers count them, 20,000 code units long: the preview stays small.
    insert(`b${'\u0301'.repeat(19_999)}`);
    insert(`c${'\u{1F642}\u200D'.repeat(6666)}`);
    const { items } = auditListSchema.parse((await call('GET', '/api/admin/audit')).json());
    const previews = items.map((i) => i.queryPreview);
    expect(previews).toContain('🙂'.repeat(100));
    expect(previews).toContain(`a${'🙂'.repeat(119)}…`);
    expect(previews).toContain(`a${flag.repeat(70)}`);
    expect(previews).toContain(`ab${family.repeat(59)}…`); // the size cap, before 120 characters
    expect(previews).toContain(`a${accented.repeat(119)}…`);
    expect(previews).toContain(`ab\u0000${'x'.repeat(117)}…`);
    expect(previews).toContain(`b${'\u0301'.repeat(479)}…`);
    for (const p of previews) expect(p.length).toBeLessThanOrEqual(481);
  });

  it('filters by date range and intent, newest first, with paging', async () => {
    const { login, call } = setup();
    await login();
    const at = (iso: string, intent: 'general' | 'clause') =>
      db
        .insert(auditExplanations)
        .values({
          createdAt: new Date(iso),
          requestId: iso,
          source: 'highlight',
          intent,
          queryText: `query at ${iso}`,
          excerpt: `query at ${iso}`,
          tagsJson: '[]',
          classifierModel: 'c',
          generatorModel: 'g',
          promptVersionsJson: '{}',
          outputMd: 'out',
        })
        .run();
    at('2026-01-01T10:00:00Z', 'clause');
    at('2026-01-02T10:00:00Z', 'general');
    at('2026-01-03T10:00:00Z', 'clause');
    const list = async (q: string) =>
      auditListSchema.parse((await call('GET', `/api/admin/audit${q}`)).json());
    expect((await list('')).items.map((i) => i.queryPreview)).toEqual([
      'query at 2026-01-03T10:00:00Z',
      'query at 2026-01-02T10:00:00Z',
      'query at 2026-01-01T10:00:00Z',
    ]);
    const from = Date.parse('2026-01-02T00:00:00Z');
    const to = Date.parse('2026-01-03T00:00:00Z');
    expect((await list(`?from=${from}&to=${to}`)).items).toHaveLength(1);
    expect((await list('?intent=clause')).total).toBe(2);
    const paged = await list('?limit=1&offset=1');
    expect(paged).toMatchObject({
      total: 3,
      items: [{ queryPreview: 'query at 2026-01-02T10:00:00Z' }],
    });
  });
});
