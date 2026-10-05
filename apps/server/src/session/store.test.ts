import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { captureLogs, testConfig } from '../testSupport';
import { SessionStore, type StoredDocument } from './store';

// heartbeat 30s, expire after 90s, close grace 10s (config defaults).
const settings = testConfig().session;
const SECRET = 'CONFIDENTIAL-CLAUSE-TEXT';

function doc(text = SECRET): StoredDocument {
  return { kind: 'pdf', bytes: new Uint8Array([1]), text, pageCount: 1, ocr: false };
}

function setup() {
  const { logger, lines, raw } = captureLogs();
  const store = new SessionStore({ settings, log: logger });
  const purged = () => lines.filter((l) => l.msg === 'session.purged');
  return { store, lines, raw, purged };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

describe('SessionStore lifecycle', () => {
  it('creates 128-bit random hex IDs', () => {
    const { store } = setup();
    const a = store.create();
    const b = store.create();
    expect(a).toMatch(/^[0-9a-f]{32}$/);
    expect(a).not.toBe(b);
    expect(store.status(a)).toEqual({ status: 'empty' });
  });

  it('expiry purges a session with no heartbeat after expireAfterSeconds', () => {
    const { store, purged } = setup();
    const id = store.create();
    vi.advanceTimersByTime(89_999);
    expect(store.has(id)).toBe(true);
    vi.advanceTimersByTime(1);
    expect(store.has(id)).toBe(false);
    expect(purged()).toEqual([expect.objectContaining({ sessionId: id, reason: 'expired' })]);
  });

  it('heartbeats keep a session alive', () => {
    const { store } = setup();
    const id = store.create();
    for (let i = 0; i < 10; i++) {
      vi.advanceTimersByTime(30_000);
      expect(store.heartbeat(id)).toBe(true);
    }
    vi.advanceTimersByTime(89_000);
    expect(store.has(id)).toBe(true);
  });

  it('close purges after closeGraceSeconds', () => {
    const { store, purged } = setup();
    const id = store.create();
    expect(store.close(id)).toBe(true);
    vi.advanceTimersByTime(9_999);
    expect(store.has(id)).toBe(true);
    vi.advanceTimersByTime(1);
    expect(store.has(id)).toBe(false);
    expect(purged()).toEqual([expect.objectContaining({ sessionId: id, reason: 'closed' })]);
  });

  it('a heartbeat after close cancels the purge (page reload)', () => {
    const { store, purged } = setup();
    const id = store.create();
    store.close(id);
    vi.advanceTimersByTime(5_000);
    store.heartbeat(id);
    vi.advanceTimersByTime(60_000);
    expect(store.has(id)).toBe(true);
    expect(purged()).toEqual([]);
  });

  it('repeated close beacons do not extend the grace period', () => {
    const { store } = setup();
    const id = store.create();
    store.close(id);
    vi.advanceTimersByTime(8_000);
    store.close(id);
    vi.advanceTimersByTime(2_000);
    expect(store.has(id)).toBe(false);
  });

  it('unknown sessions: heartbeat and close return false, lookups return undefined', () => {
    const { store } = setup();
    expect(store.heartbeat('nope')).toBe(false);
    expect(store.close('nope')).toBe(false);
    expect(store.status('nope')).toBeUndefined();
    expect(store.getDocumentText('nope')).toBeUndefined();
    expect(store.beginUpload('nope')).toBeUndefined();
  });

  it('purge logs the session ID and reason, never content', () => {
    const { store, raw } = setup();
    const id = store.create();
    store.commitUpload(store.beginUpload(id)!, { status: 'ready', document: doc() });
    vi.advanceTimersByTime(90_000);
    expect(store.getDocumentText(id)).toBeUndefined();
    expect(raw()).toContain(id);
    expect(raw()).not.toContain(SECRET);
  });

  it('purgeAll purges every session', () => {
    const { store } = setup();
    store.create();
    store.create();
    store.purgeAll();
    expect(store.size).toBe(0);
  });
});

describe('SessionStore documents', () => {
  it('document text is null until a document is ready', () => {
    const { store } = setup();
    const id = store.create();
    expect(store.getDocumentText(id)).toBeNull();
    const ticket = store.beginUpload(id)!;
    store.commitUpload(ticket, {
      status: 'processing',
      info: { kind: 'pdf', pageCount: 1, ocr: true },
    });
    expect(store.getDocumentText(id)).toBeNull();
    store.finishProcessing(ticket, { status: 'ready', document: doc('after OCR') });
    expect(store.getDocumentText(id)).toBe('after OCR');
  });

  it('a new upload replaces the old document', () => {
    const { store, lines } = setup();
    const id = store.create();
    store.commitUpload(store.beginUpload(id)!, { status: 'ready', document: doc('first') });
    store.commitUpload(store.beginUpload(id)!, { status: 'ready', document: doc('second') });
    expect(store.getDocumentText(id)).toBe('second');
    expect(lines).toContainEqual(
      expect.objectContaining({ msg: 'session.document_replaced', sessionId: id }),
    );
  });

  it('an older upload that finishes after a newer one is committed is refused', () => {
    const { store } = setup();
    const id = store.create();
    const older = store.beginUpload(id)!;
    const newer = store.beginUpload(id)!;
    expect(store.commitUpload(newer, { status: 'ready', document: doc('newer') })).not.toBe(false);
    expect(store.commitUpload(older, { status: 'ready', document: doc('older') })).toBe(false);
    expect(store.getDocumentText(id)).toBe('newer');
  });

  it('replacing a processing upload aborts its OCR job and ignores its result', () => {
    const { store } = setup();
    const id = store.create();
    const first = store.beginUpload(id)!;
    const committed = store.commitUpload(first, {
      status: 'processing',
      info: { kind: 'pdf', pageCount: 1, ocr: true },
    });
    const signal = committed ? committed.signal : null;
    store.commitUpload(store.beginUpload(id)!, { status: 'ready', document: doc('second') });
    expect(signal?.aborted).toBe(true);
    expect(store.finishProcessing(first, { status: 'ready', document: doc('stale') })).toBe(false);
    expect(store.getDocumentText(id)).toBe('second');
  });

  it('purging a session aborts its OCR job', () => {
    const { store } = setup();
    const id = store.create();
    const ticket = store.beginUpload(id)!;
    const committed = store.commitUpload(ticket, {
      status: 'processing',
      info: { kind: 'pdf', pageCount: 1, ocr: true },
    });
    store.purge(id, 'closed');
    expect(committed && committed.signal?.aborted).toBe(true);
    expect(store.finishProcessing(ticket, { status: 'ready', document: doc() })).toBe(false);
  });
});

describe('SessionStore upload cancellation', () => {
  it('a committed upload aborts older uploads that are still being read', () => {
    const { store } = setup();
    const id = store.create();
    const older = store.beginUpload(id)!;
    const newer = store.beginUpload(id)!;
    store.commitUpload(newer, { status: 'ready', document: doc('newer') });
    expect(older.signal.aborted).toBe(true);
    expect(newer.signal.aborted).toBe(false);
  });

  it('a newer upload that is rejected does not abort an older one', () => {
    const { store } = setup();
    const id = store.create();
    const older = store.beginUpload(id)!;
    const newer = store.beginUpload(id)!;
    store.endUpload(newer);
    expect(older.signal.aborted).toBe(false);
    expect(store.commitUpload(older, { status: 'ready', document: doc('older') })).not.toBe(false);
    expect(store.getDocumentText(id)).toBe('older');
  });

  it('purging a session aborts uploads still being read', () => {
    const { store } = setup();
    const id = store.create();
    const ticket = store.beginUpload(id)!;
    store.purge(id, 'closed');
    expect(ticket.signal.aborted).toBe(true);
  });
});
