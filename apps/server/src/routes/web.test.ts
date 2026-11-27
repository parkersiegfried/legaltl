import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { apiErrorSchema } from '@legaltl/shared';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { buildApp } from '../app';
import { parseConfig } from '../config';
import { openDatabase } from '../db/client';
import { createLogger } from '../logger';
import { MockProvider } from '../models/mock';

const config = parseConfig({
  models: {
    classifier: { provider: 'mock', model: 'mock-classifier', maxOutputTokens: 512 },
    generator: { provider: 'mock', model: 'mock-generator', maxOutputTokens: 4096 },
  },
  providers: { mock: { type: 'mock' } },
});

const INDEX = '<!doctype html><title>legaltl</title>';
const HTML = { accept: 'text/html,application/xhtml+xml,*/*;q=0.8' };

let parent: string;
let dir: string;
beforeEach(() => {
  parent = mkdtempSync(join(tmpdir(), 'legaltl-web-'));
  dir = join(parent, 'dist');
  mkdirSync(dir);
  // Beside the build directory: must never be served.
  writeFileSync(join(parent, 'secret.txt'), 'SECRET');
  writeFileSync(join(dir, 'index.html'), INDEX);
  mkdirSync(join(dir, 'assets'));
  writeFileSync(join(dir, 'assets', 'index-abc123.js'), 'console.log(1);');
  writeFileSync(join(dir, 'favicon.svg'), '<svg/>');
});
afterEach(() => {
  rmSync(parent, { recursive: true, force: true });
});

function app(webRoot: string | null) {
  return buildApp({
    config,
    logger: createLogger({ level: 'silent' }),
    db: openDatabase(':memory:'),
    providers: { classifier: new MockProvider(), generator: new MockProvider() },
    webRoot,
  });
}

describe('serving the built web app', () => {
  it.each(['/', '/translate', '/tutorial', '/wiki/some-page', '/admin/pages?status=draft'])(
    'answers the page route %s with index.html',
    async (url) => {
      const res = await app(dir).inject({ method: 'GET', url, headers: HTML });
      expect(res.statusCode).toBe(200);
      expect(res.headers['content-type']).toMatch(/^text\/html/);
      expect(res.headers['cache-control']).toBe('no-cache');
      expect(res.body).toBe(INDEX);
    },
  );

  it('serves hashed bundles with a long cache lifetime', async () => {
    const res = await app(dir).inject({ method: 'GET', url: '/assets/index-abc123.js' });
    expect(res.statusCode).toBe(200);
    expect(res.headers['content-type']).toMatch(/javascript/);
    expect(res.headers['cache-control']).toBe('public, max-age=31536000, immutable');
  });

  it('serves other files without a long cache lifetime', async () => {
    const res = await app(dir).inject({ method: 'GET', url: '/favicon.svg' });
    expect(res.statusCode).toBe(200);
    expect(res.headers['cache-control']).toBe('no-cache');
  });

  it('still serves the API', async () => {
    const res = await app(dir).inject({ method: 'GET', url: '/api/health', headers: HTML });
    expect(res.json()).toEqual({ status: 'ok' });
  });

  it.each([
    ['an unknown API route, even when HTML is accepted', '/api/nope', HTML],
    ['a missing asset', '/assets/missing.js', { accept: '*/*' }],
  ])('returns the JSON 404 for %s', async (_name, url, headers) => {
    const res = await app(dir).inject({ method: 'GET', url, headers });
    expect(res.statusCode).toBe(404);
    expect(apiErrorSchema.parse(res.json()).code).toBe('NOT_FOUND');
  });

  it.each(['/../secret.txt', '/%2e%2e/secret.txt', '/assets/..%2f..%2fsecret.txt'])(
    'never serves files outside the build directory (%s)',
    async (url) => {
      const res = await app(dir).inject({ method: 'GET', url, headers: { accept: '*/*' } });
      expect(res.body).not.toContain('SECRET');
    },
  );

  it('does not answer non-GET requests with the page', async () => {
    const res = await app(dir).inject({ method: 'POST', url: '/translate', headers: HTML });
    expect(res.statusCode).toBe(404);
  });

  it('serves only /api without a web root', async () => {
    const res = await app(null).inject({ method: 'GET', url: '/translate', headers: HTML });
    expect(res.statusCode).toBe(404);
    expect(apiErrorSchema.parse(res.json()).code).toBe('NOT_FOUND');
  });
});
