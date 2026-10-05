import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, type UiError } from './api';
import { SessionClient, type SessionCallbacks } from './session';

type Handler = (body: unknown) => Response | Promise<Response>;

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
const notFound = () =>
  json(404, { requestId: 'r', code: 'SESSION_NOT_FOUND', message: 'This session has expired.' });

let routes: Record<string, Handler>;
let storage: Map<string, string>;
let heldLocks: Set<string>;
let beacons: { url: string; body: string }[];
let ids: number;

beforeEach(() => {
  routes = {};
  storage = new Map();
  heldLocks = new Set();
  beacons = [];
  ids = 0;
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    const handler = routes[`${init?.method ?? 'GET'} ${url}`];
    if (!handler) throw new TypeError('fetch failed');
    return handler(init?.body ? JSON.parse(init.body as string) : undefined);
  });
  vi.stubGlobal('window', { addEventListener: vi.fn(), removeEventListener: vi.fn() });
  vi.stubGlobal('sessionStorage', {
    getItem: (k: string) => storage.get(k) ?? null,
    setItem: (k: string, v: string) => storage.set(k, v),
  });
  vi.stubGlobal('navigator', {
    sendBeacon: (url: string, body: string) => beacons.push({ url, body }) > 0,
    locks: {
      request: (name: string, _opts: unknown, callback: (lock: unknown) => unknown) => {
        const granted = !heldLocks.has(name);
        if (granted) heldLocks.add(name);
        return Promise.resolve(callback(granted ? { name } : null));
      },
    },
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

/** A unique session ID per test (claims are remembered per page, i.e. per test module). */
const newId = () => `${expect.getState().currentTestName?.replace(/\W+/g, '-')}-${++ids}`;

function createSessionRoute() {
  routes['POST /api/session'] = () => json(201, { sessionId: newId(), heartbeatSeconds: 30 });
}

function callbacks() {
  const calls = {
    ready: [] as [string, boolean][],
    replaced: [] as string[],
    errors: [] as string[],
  };
  const cb: SessionCallbacks = {
    onReady: (id, { resumed }) => calls.ready.push([id, resumed]),
    onReplaced: (id) => calls.replaced.push(id),
    onError: (err) => calls.errors.push(err.message),
  };
  return { cb, calls };
}

describe('SessionClient', () => {
  it('keeps retrying when the server is down at load, reporting the outage once (review finding)', async () => {
    vi.useFakeTimers();
    const { cb, calls } = callbacks();
    const client = new SessionClient(cb);
    await client.start(); // no routes: fetch fails
    await vi.advanceTimersByTimeAsync(1000);
    await vi.advanceTimersByTimeAsync(2000);
    expect(calls.errors).toHaveLength(1);
    expect(client.id).toBeNull();
    createSessionRoute();
    await vi.advanceTimersByTimeAsync(4000);
    expect(client.id).not.toBeNull();
    expect(calls.ready).toEqual([[client.id, false]]);
    client.stop();
  });

  it('retryNow connects immediately once the server is back', async () => {
    vi.useFakeTimers();
    const { cb } = callbacks();
    const client = new SessionClient(cb);
    await client.start();
    createSessionRoute();
    await client.retryNow();
    expect(client.id).not.toBeNull();
    client.stop();
  });

  it('resumes the stored session after a reload and says so', async () => {
    const { cb, calls } = callbacks();
    const id = newId();
    storage.set('legaltl.sessionId', id);
    routes['POST /api/session/heartbeat'] = () => json(200, { heartbeatSeconds: 30 });
    const client = new SessionClient(cb);
    await client.start();
    expect(calls.ready).toEqual([[id, true]]);
    client.stop();
  });

  it('a duplicated tab (same stored ID, lock held by the original) starts its own session (review finding)', async () => {
    const { cb, calls } = callbacks();
    const id = newId();
    storage.set('legaltl.sessionId', id);
    heldLocks.add(`legaltl-session-${id}`);
    routes['POST /api/session/heartbeat'] = () => json(200, { heartbeatSeconds: 30 });
    createSessionRoute();
    const client = new SessionClient(cb);
    vi.useFakeTimers();
    const started = client.start();
    await vi.advanceTimersByTimeAsync(3000);
    await started;
    expect(client.id).not.toBe(id);
    expect(calls.ready).toEqual([[client.id, false]]);
    expect(storage.get('legaltl.sessionId')).toBe(client.id);
    client.stop();
  });

  it('a client stopped mid-create (React StrictMode) neither stores nor keeps its session (review finding)', async () => {
    let releaseFirst!: () => void;
    const firstGate = new Promise<void>((resolve) => (releaseFirst = resolve));
    let creates = 0;
    routes['POST /api/session'] = async () => {
      const n = ++creates;
      if (n === 1) await firstGate; // the discarded client's response arrives last
      return json(201, { sessionId: `strict-${n}`, heartbeatSeconds: 30 });
    };
    const first = new SessionClient(callbacks().cb);
    const firstStart = first.start();
    first.stop();
    const { cb, calls } = callbacks();
    const second = new SessionClient(cb);
    await second.start();
    releaseFirst();
    await firstStart;
    expect(second.id).toBe('strict-2');
    expect(storage.get('legaltl.sessionId')).toBe('strict-2');
    expect(beacons).toEqual([
      { url: '/api/session/close', body: JSON.stringify({ sessionId: 'strict-1' }) },
    ]);
    expect(calls.ready).toEqual([['strict-2', false]]);
    second.stop();
  });

  it('concurrent renewals of a lost session create one replacement (review finding)', async () => {
    createSessionRoute();
    const { cb, calls } = callbacks();
    const client = new SessionClient(cb);
    await client.start();
    const lost = client.id!;
    await Promise.all([client.renew(lost), client.renew(lost), client.renew(lost)]);
    expect(calls.replaced).toHaveLength(1);
    expect(client.id).not.toBe(lost);
    await client.renew(lost); // already replaced: nothing happens
    expect(calls.replaced).toHaveLength(1);
    client.stop();
  });

  it('a heartbeat that finds the session gone starts a new one', async () => {
    vi.useFakeTimers();
    createSessionRoute();
    routes['POST /api/session/heartbeat'] = notFound;
    const { cb, calls } = callbacks();
    const client = new SessionClient(cb);
    await client.start();
    const first = client.id;
    await vi.advanceTimersByTimeAsync(30_000);
    expect(calls.replaced).toEqual([client.id]);
    expect(client.id).not.toBe(first);
    client.stop();
  });
});

describe('api errors', () => {
  it('a gateway error with no API body (dev proxy, server down) reads as unreachable', async () => {
    routes['POST /api/session'] = () => new Response('', { status: 502 });
    const err = (await api.createSession().then(
      () => null,
      (e: unknown) => e,
    )) as UiError;
    expect(err.message).toMatch(/^Could not reach the server/);
    expect(err.code).toBeNull();
  });

  it('other non-API errors keep the status and request ID', async () => {
    routes['POST /api/session'] = () =>
      new Response('oops', { status: 500, headers: { 'x-request-id': 'req-9' } });
    const err = (await api.createSession().then(
      () => null,
      (e: unknown) => e,
    )) as UiError;
    expect(err.message).toContain('HTTP 500');
    expect(err.requestId).toBe('req-9');
  });
});

describe('claimSession', () => {
  it('a Locks API that rejects or never answers does not block start (review finding)', async () => {
    vi.useFakeTimers();
    for (const request of [
      () => Promise.reject(new DOMException('denied', 'SecurityError')),
      () => new Promise<never>(() => {}),
    ]) {
      vi.stubGlobal('navigator', { sendBeacon: () => true, locks: { request } });
      const id = newId();
      storage.set('legaltl.sessionId', id);
      routes['POST /api/session/heartbeat'] = () => json(200, { heartbeatSeconds: 30 });
      const { cb, calls } = callbacks();
      const client = new SessionClient(cb);
      const started = client.start();
      await vi.advanceTimersByTimeAsync(2000);
      await started;
      expect(calls.ready).toEqual([[id, true]]);
      client.stop();
    }
  });
});
