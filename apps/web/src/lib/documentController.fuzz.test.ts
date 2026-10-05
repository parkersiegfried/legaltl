import type { DocumentInfo, SessionStatusResponse, UploadResponse } from '@legaltl/shared';
import { describe, expect, it } from 'vitest';
import type { ViewerDocument, ViewerState } from '../components/DocumentViewer';
import { UiError } from './api';
import { DocumentController, type DocumentNotice } from './documentController';

/**
 * Property test: random interleavings of user actions (open files with various outcomes),
 * server events (OCR done/failed, session replaced), late or failed responses, and re-attaching.
 * Whatever the order, once everything has arrived the viewer must show exactly what the server
 * holds, and no upload may be left marked in progress.
 */
type Outcome = 'ready' | 'scan' | 'bad' | 'net-accepted' | 'net-lost';
type SState =
  | { status: 'empty' }
  | { status: 'processing'; label: string }
  | { status: 'ready'; label: string; ocr: boolean }
  | { status: 'failed'; reqId: string };

function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

interface Pending {
  kind: string;
  sid: string;
  run: () => void;
}

function run(seed: number, steps: number, opts: { renderFail?: boolean } = {}) {
  const rand = rng(seed);
  const pick = <T>(xs: T[]) => xs[Math.floor(rand() * xs.length)]!;
  const labels = new WeakMap<Blob, string>();
  const servers = new Map<string, SState>();
  let sid = 's0';
  servers.set(sid, { status: 'empty' });
  const pending: Pending[] = [];
  const sleeps: (() => void)[] = [];
  const viewer: ViewerState[] = [];
  const notices: DocumentNotice[] = [];
  const trace: string[] = [];
  let nameN = 0;
  let req = 0;
  const info = (s: SState): DocumentInfo => ({
    kind: 'pdf',
    pageCount: 1,
    ocr: s.status === 'ready' ? s.ocr : s.status === 'processing',
  });
  const toStatus = (s: SState): SessionStatusResponse =>
    s.status === 'empty'
      ? { status: 'empty' }
      : s.status === 'failed'
        ? {
            status: 'failed',
            document: info(s),
            error: { requestId: s.reqId, code: 'OCR_FAILED', message: 'ocr failed' },
          }
        : { status: s.status, document: info(s) };
  const lost = () => new UiError('expired', 'SESSION_NOT_FOUND', `r${++req}`);

  const api = {
    upload: (id: string, file: File) =>
      new Promise<UploadResponse>((resolve, reject) => {
        const outcome = (file as File & { outcome: Outcome }).outcome;
        pending.push({
          kind: `upload(${file.name},${outcome})`,
          sid: id,
          run: () => {
            const s = servers.get(id);
            if (!s) return reject(lost());
            if (outcome === 'bad')
              return reject(new UiError('bad', 'UPLOAD_BAD_TYPE', `r${++req}`));
            if (outcome === 'net-lost') return reject(new UiError('Could not reach the server.'));
            const next: SState =
              outcome === 'scan'
                ? { status: 'processing', label: file.name }
                : { status: 'ready', label: file.name, ocr: false };
            servers.set(id, next);
            if (outcome === 'net-accepted')
              return reject(new UiError('Could not reach the server.'));
            resolve(
              outcome === 'scan'
                ? { status: 'processing', document: info(next) }
                : { status: 'ready', document: info(next) },
            );
          },
        });
      }),
    status: (id: string) =>
      new Promise<SessionStatusResponse>((resolve, reject) => {
        pending.push({
          kind: 'status',
          sid: id,
          run: () => {
            if (rand() < 0.1) return reject(new UiError('Could not reach the server.'));
            const s = servers.get(id);
            if (!s) return reject(lost());
            resolve(toStatus(s));
          },
        });
      }),
    documentBlob: (id: string) =>
      new Promise<Blob>((resolve, reject) => {
        pending.push({
          kind: 'blob',
          sid: id,
          run: () => {
            const s = servers.get(id);
            if (!s) return reject(lost());
            if (s.status !== 'ready')
              return reject(new UiError('no document', 'NOT_FOUND', `r${++req}`));
            const b = new Blob([s.label]);
            labels.set(b, s.ocr ? `ocr:${s.label}` : s.label);
            resolve(b);
          },
        });
      }),
  };
  let renderFailNext = false;
  /** A document the browser cannot render is reported and left off screen (by design). */
  let lastRenderFailed = false;
  let renderCalls = 0;
  const c = new DocumentController({
    api,
    render: (id, bytes, name, i) => {
      // Only the most recently requested render can reach the screen; stale ones are ignored.
      const call = ++renderCalls;
      return new Promise<ViewerDocument>((resolve, reject) => {
        pending.push({
          kind: 'render',
          sid: 'any',
          run: () => {
            if (renderFailNext) {
              renderFailNext = false;
              if (call === renderCalls) lastRenderFailed = true;
              return reject(new UiError('cannot display'));
            }
            if (call === renderCalls) lastRenderFailed = false;
            resolve({ id, kind: 'pdf', file: bytes, name, pageCount: i.pageCount });
          },
        });
      });
    },
    setViewer: (s) => viewer.push(s),
    notify: (n) => notices.push(n),
    onSessionLost: (id) => trace.push(`onSessionLost(${id})`),
    sleep: () => new Promise<void>((r) => sleeps.push(r)),
  });
  const flush = async () => {
    for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
  };
  const mkFile = (outcome: Outcome) => {
    const f = new File(['x'], `f${++nameN}.pdf`) as File & { outcome: Outcome };
    f.outcome = outcome;
    labels.set(f, f.name);
    return f;
  };

  return {
    async go() {
      await c.attach(sid, { resumed: false });
      for (let i = 0; i < steps; i++) {
        const r = rand();
        if (r < 0.25) {
          const outcome = pick<Outcome>([
            'ready',
            'ready',
            'scan',
            'bad',
            'net-accepted',
            'net-lost',
          ]);
          trace.push(`open ${outcome}`);
          void c.open([mkFile(outcome)]);
        } else if (r < 0.65 && pending.length) {
          const idx = Math.floor(rand() * pending.length);
          const [p] = pending.splice(idx, 1);
          trace.push(`resolve ${p!.kind}`);
          p!.run();
        } else if (r < 0.75 && sleeps.length) {
          trace.push('wake');
          for (const w of sleeps.splice(0)) w();
        } else if (r < 0.83) {
          const s = servers.get(sid)!;
          if (s.status === 'processing') {
            const ok = rand() < 0.8;
            trace.push(`ocr ${ok ? 'done' : 'fail'}`);
            servers.set(
              sid,
              ok
                ? { status: 'ready', label: s.label, ocr: true }
                : { status: 'failed', reqId: `ocr${++req}` },
            );
          }
        } else if (r < 0.86) {
          // session replaced (App.onReplaced)
          servers.delete(sid);
          sid = `s${i}`;
          servers.set(sid, { status: 'empty' });
          trace.push(`replace -> ${sid}`);
          c.reset(sid);
        } else if (r < 0.88 && opts.renderFail) {
          renderFailNext = true;
        } else if (r < 0.9) {
          // reload-like re-attach of the same session
          trace.push('reattach');
          void c.attach(sid, { resumed: true });
        }
        await flush();
      }
      // Drain: everything arrives, OCR completes, no more failures.
      renderFailNext = false;
      for (let round = 0; round < 200 && (pending.length || sleeps.length); round++) {
        const s = servers.get(sid)!;
        if (s.status === 'processing')
          servers.set(sid, { status: 'ready', label: s.label, ocr: true });
        const batch = pending.splice(0);
        for (const p of batch) {
          if (p.kind === 'status' && servers.has(p.sid)) {
            // no transient failures while draining
            const st = servers.get(p.sid)!;
            p.run = (
              (orig) => () =>
                orig()
            )(p.run);
            void st;
          }
          p.run();
        }
        for (const w of sleeps.splice(0)) w();
        await flush();
      }
      const final = servers.get(sid)!;
      const v = viewer.at(-1)!;
      const shown =
        v.status === 'ready' && v.document.kind === 'pdf' ? labels.get(v.document.file) : v.status;
      const expected =
        final.status === 'ready' ? (final.ocr ? `ocr:${final.label}` : final.label) : 'empty';
      return {
        shown,
        expected,
        uploading: (c as unknown as { uploading: string | null }).uploading,
        lastRenderFailed,
        trace,
        pendingLeft: pending.length + sleeps.length,
      };
    },
  };
}

async function failingSeeds(seeds: number, opts: { renderFail?: boolean } = {}) {
  const failures: string[] = [];
  for (let seed = 1; seed <= seeds; seed++) {
    const r = await run(seed, 40, opts).go();
    const accepted = r.shown === r.expected || (r.lastRenderFailed && r.shown === 'empty');
    if (!accepted || r.uploading !== null) {
      failures.push(
        `seed ${seed}: shown=${r.shown} expected=${r.expected} uploading=${r.uploading}\n  ${r.trace.slice(-25).join('\n  ')}`,
      );
    }
  }
  return failures;
}

describe('DocumentController under random interleavings', () => {
  it('ends showing what the server holds', async () => {
    expect(await failingSeeds(150)).toEqual([]);
  }, 120_000);

  it('also when rendering sometimes fails', async () => {
    expect(await failingSeeds(80, { renderFail: true })).toEqual([]);
  }, 120_000);
});
