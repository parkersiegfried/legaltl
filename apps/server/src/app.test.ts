import type { AddressInfo } from 'node:net';
import { connect } from 'node:net';
import { Writable } from 'node:stream';
import { apiErrorSchema, healthResponseSchema } from '@legaltl/shared';
import { describe, expect, it } from 'vitest';
import { buildApp } from './app';
import { parseConfig } from './config';
import { openDatabase } from './db/client';
import { AppError } from './errors';
import { createLogger } from './logger';
import { MockProvider } from './models/mock';

const config = parseConfig({
  models: {
    classifier: { provider: 'mock', model: 'mock-classifier', maxOutputTokens: 512 },
    generator: { provider: 'mock', model: 'mock-generator', maxOutputTokens: 4096 },
  },
  providers: { mock: { type: 'mock' } },
});

function setup() {
  const lines: Record<string, unknown>[] = [];
  const destination = new Writable({
    write(chunk: Buffer, _encoding, callback) {
      for (const line of chunk.toString().split('\n').filter(Boolean)) {
        lines.push(JSON.parse(line) as Record<string, unknown>);
      }
      callback();
    },
  });
  const app = buildApp({
    config,
    logger: createLogger({ level: 'debug', destination }),
    db: openDatabase(':memory:'),
    providers: { classifier: new MockProvider(), generator: new MockProvider() },
  });
  return { app, lines };
}

describe('app', () => {
  it('GET /api/health returns ok with a request id header', async () => {
    const { app } = setup();
    const res = await app.inject({ method: 'GET', url: '/api/health' });
    expect(res.statusCode).toBe(200);
    expect(healthResponseSchema.parse(res.json())).toEqual({ status: 'ok' });
    expect(res.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('gives every request a unique requestId and logs it', async () => {
    const { app, lines } = setup();
    const a = await app.inject({ method: 'GET', url: '/api/health' });
    const b = await app.inject({ method: 'GET', url: '/api/health' });
    const idA = a.headers['x-request-id'];
    const idB = b.headers['x-request-id'];
    expect(idA).not.toBe(idB);
    expect(lines.some((l) => l.requestId === idA)).toBe(true);
    expect(lines.some((l) => l.requestId === idB)).toBe(true);
  });

  it('returns { requestId, code, message } for unknown routes', async () => {
    const { app } = setup();
    const res = await app.inject({ method: 'GET', url: '/api/nope' });
    expect(res.statusCode).toBe(404);
    const body = apiErrorSchema.parse(res.json());
    expect(body.code).toBe('NOT_FOUND');
    expect(body.requestId).toBe(res.headers['x-request-id']);
  });

  it('maps AppError to its code and status', async () => {
    const { app } = setup();
    app.get('/test/app-error', () => {
      throw new AppError('SESSION_NOT_FOUND', 'Session expired');
    });
    const res = await app.inject({ method: 'GET', url: '/test/app-error' });
    expect(res.statusCode).toBe(404);
    expect(res.json()).toEqual({
      requestId: res.headers['x-request-id'],
      code: 'SESSION_NOT_FOUND',
      message: 'Session expired',
    });
  });

  it('hides unexpected errors behind INTERNAL_ERROR and logs them', async () => {
    const { app, lines } = setup();
    app.get('/test/crash', () => {
      throw new Error('secret internals');
    });
    const res = await app.inject({ method: 'GET', url: '/test/crash' });
    expect(res.statusCode).toBe(500);
    const body = apiErrorSchema.parse(res.json());
    expect(body).toMatchObject({ code: 'INTERNAL_ERROR', message: 'Internal server error' });
    expect(lines.some((l) => l.level === 50 && l.requestId === body.requestId)).toBe(true);
  });

  it('maps malformed JSON bodies to BAD_REQUEST', async () => {
    const { app } = setup();
    app.post('/test/echo', (request) => request.body);
    const res = await app.inject({
      method: 'POST',
      url: '/test/echo',
      headers: { 'content-type': 'application/json' },
      payload: '{not json',
    });
    expect(res.statusCode).toBe(400);
    expect(apiErrorSchema.parse(res.json()).code).toBe('BAD_REQUEST');
  });
});

describe('requests the HTTP parser rejects', () => {
  it('answer in the API error shape with a request id', async () => {
    const { app } = setup();
    await app.listen({ host: '127.0.0.1', port: 0 });
    try {
      const { port } = app.server.address() as AddressInfo;
      const raw = await new Promise<string>((resolve, reject) => {
        const socket = connect(port, '127.0.0.1', () => {
          socket.write(`GET /api/wiki/${'a'.repeat(20_000)} HTTP/1.1\r\nHost: x\r\n\r\n`);
        });
        let data = '';
        socket.on('data', (chunk) => (data += chunk.toString()));
        socket.on('end', () => resolve(data));
        socket.on('error', reject);
      });
      const [head = '', body = ''] = raw.split('\r\n\r\n');
      expect(head).toMatch(/^HTTP\/1\.1 431 /);
      const requestId = /x-request-id: (\S+)/i.exec(head)?.[1];
      expect(apiErrorSchema.parse(JSON.parse(body))).toEqual({
        requestId,
        code: 'BAD_REQUEST',
        message: 'Request Header Fields Too Large',
      });
    } finally {
      await app.close();
    }
  });
});
