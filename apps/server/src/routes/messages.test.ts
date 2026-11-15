import {
  apiErrorSchema,
  DEFAULT_MESSAGE_CONTENT,
  messageContentSchema,
  siteContentResponseSchema,
  wikiPageResponseSchema,
  type MessageContent,
} from '@legaltl/shared';
import type { InjectOptions } from 'fastify';
import { afterEach, describe, expect, it } from 'vitest';
import { buildApp } from '../app';
import { closeDatabase, type Db } from '../db/client';
import { messageContent } from '../db/schema';
import { MockProvider } from '../models/mock';
import { captureLogs, TEST_ADMIN, testConfig, testDb } from '../testSupport';

let db: Db;
afterEach(() => closeDatabase(db));

const EDITED: MessageContent = {
  disclaimerMd: 'This explanation was **generated**. It is not legal advice.',
  wikiDisclaimerMd: 'Educational only. See [terms](https://example.org/terms).',
  legalAdviceRedirectMd: 'We cannot advise you. Contact a lawyer.',
  offTopicRedirectMd: 'Please ask about your contract.',
};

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
  const admin = (method: InjectOptions['method'], payload?: unknown) =>
    app.inject({
      method,
      url: '/api/admin/messages',
      headers: { cookie },
      ...(payload !== undefined && { payload: payload as InjectOptions['payload'] }),
    });
  const wikiPage = async () =>
    wikiPageResponseSchema.parse(
      (await app.inject({ method: 'GET', url: '/api/wiki/sample-severability' })).json(),
    );
  const siteContent = async () =>
    siteContentResponseSchema.parse(
      (await app.inject({ method: 'GET', url: '/api/site-content' })).json(),
    );
  return { app, admin, wikiPage, siteContent };
}

describe('GET /api/admin/messages', () => {
  it('serves the placeholder defaults before anything is saved', async () => {
    const { admin, wikiPage, siteContent } = await setup();
    const res = await admin('GET');
    expect(res.statusCode).toBe(200);
    expect(messageContentSchema.parse(res.json())).toEqual(DEFAULT_MESSAGE_CONTENT);
    expect((await wikiPage()).disclaimerMd).toBe(DEFAULT_MESSAGE_CONTENT.wikiDisclaimerMd);
    expect((await siteContent()).tutorial.generatedDemo.disclaimerMd).toBe(
      DEFAULT_MESSAGE_CONTENT.disclaimerMd,
    );
  });

  it('needs the admin cookie', async () => {
    const { app } = await setup();
    const res = await app.inject({ method: 'GET', url: '/api/admin/messages' });
    expect(res.statusCode).toBe(401);
  });
});

describe('PUT /api/admin/messages', () => {
  it('is live on save: wiki pages and tutorial demos use the new text immediately', async () => {
    const { admin, wikiPage, siteContent } = await setup();
    const res = await admin('PUT', EDITED);
    expect(res.statusCode).toBe(200);
    expect(messageContentSchema.parse(res.json())).toEqual(EDITED);
    expect(messageContentSchema.parse((await admin('GET')).json())).toEqual(EDITED);
    expect((await wikiPage()).disclaimerMd).toBe(EDITED.wikiDisclaimerMd);
    expect((await siteContent()).tutorial.generatedDemo.disclaimerMd).toBe(EDITED.disclaimerMd);
  });

  it('saves again over the stored row', async () => {
    const { admin } = await setup();
    await admin('PUT', EDITED);
    const second = { ...EDITED, offTopicRedirectMd: 'Second.' };
    await admin('PUT', second);
    expect(messageContentSchema.parse((await admin('GET')).json())).toEqual(second);
    expect(db.select().from(messageContent).all()).toHaveLength(1);
  });

  it.each([
    ['an empty message', { ...EDITED, wikiDisclaimerMd: '   ' }],
    ['a missing message', { ...EDITED, disclaimerMd: undefined }],
    ['an unknown field', { ...EDITED, extra: 'x' }],
  ])('refuses %s with BAD_REQUEST and changes nothing', async (_name, body) => {
    const { admin } = await setup();
    const res = await admin('PUT', body);
    expect(res.statusCode).toBe(400);
    expect(apiErrorSchema.parse(res.json()).code).toBe('BAD_REQUEST');
    expect(messageContentSchema.parse((await admin('GET')).json())).toEqual(
      DEFAULT_MESSAGE_CONTENT,
    );
  });
});
