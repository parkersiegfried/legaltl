import type { DocumentInfo, SessionStatusResponse, UploadResponse } from '@legaltl/shared';
import { describe, expect, it, vi } from 'vitest';
import type { ViewerState } from '../components/DocumentViewer';
import { UiError } from './api';
import { DocumentController, REOPENED_NAME, type DocumentNotice } from './documentController';

const SID = 's1';
const pdf = (pageCount = 2, ocr = false): DocumentInfo => ({ kind: 'pdf', pageCount, ocr });
const file = (name: string) => new File([name], name);

interface Deferred<T> {
  resolve(value: T): void;
  reject(err: unknown): void;
}

/** A fake server: tests set `status`, control uploads, and advance the poll clock with `tick`. */
function setup() {
  let status: SessionStatusResponse = { status: 'empty' };
  let blob = new Blob(['server bytes']);
  const uploads: Deferred<UploadResponse>[] = [];
  const sleeps: (() => void)[] = [];
  const statusFailures: Error[] = [];
  const api = {
    upload: vi.fn(
      () => new Promise<UploadResponse>((resolve, reject) => uploads.push({ resolve, reject })),
    ),
    status: vi.fn(async () => {
      const failure = statusFailures.shift();
      if (failure) throw failure;
      return status;
    }),
    documentBlob: vi.fn(async () => blob),
  };
  const viewer: ViewerState[] = [];
  const notices: DocumentNotice[] = [];
  const onSessionLost = vi.fn();
  const controller = new DocumentController({
    api,
    render: async (id, bytes, name, info) => ({
      id,
      kind: 'pdf',
      file: bytes,
      name,
      pageCount: info.pageCount,
    }),
    setViewer: (state) => viewer.push(state),
    notify: (notice) => notices.push(notice),
    onSessionLost,
    sleep: () => new Promise<void>((resolve) => sleeps.push(resolve)),
  });
  const flush = () => new Promise((resolve) => setTimeout(resolve, 0));
  return {
    controller,
    api,
    viewer,
    notices,
    onSessionLost,
    uploads,
    statusFailures,
    current: () => viewer.at(-1),
    setStatus: (next: SessionStatusResponse) => (status = next),
    setBlob: (next: Blob) => (blob = next),
    /** Let pending sleeps finish, then let promises settle. */
    tick: async () => {
      for (const wake of sleeps.splice(0)) wake();
      await flush();
    },
    flush,
    pendingSleeps: () => sleeps.length,
  };
}

const shownName = (state: ViewerState | undefined) =>
  state?.status === 'ready'
    ? state.document.name
    : state?.status === 'loading'
      ? state.message
      : state?.status;
const errors = (notices: DocumentNotice[]) =>
  notices.flatMap((n) => (n.kind === 'error' ? [n.error.code ?? n.error.message] : []));

describe('DocumentController', () => {
  it('shows an accepted upload from the local file', async () => {
    const t = setup();
    await t.controller.attach(SID, { resumed: false });
    const opening = t.controller.open([file('lease.pdf')]);
    expect(shownName(t.current())).toBe('Checking lease.pdf…');
    t.uploads[0]!.resolve({ status: 'ready', document: pdf() });
    await opening;
    expect(shownName(t.current())).toBe('lease.pdf');
    expect(t.api.documentBlob).not.toHaveBeenCalled();
    expect(t.notices).toContainEqual({ kind: 'status', text: 'Opened lease.pdf (2 pages).' });
  });

  it('a rejected replacement keeps showing the previous document without refetching it', async () => {
    const t = setup();
    await t.controller.attach(SID, { resumed: false });
    const first = t.controller.open([file('lease.pdf')]);
    t.uploads[0]!.resolve({ status: 'ready', document: pdf() });
    await first;
    const ready = t.current();
    t.setStatus({ status: 'ready', document: pdf() });
    const second = t.controller.open([file('notes.txt')]);
    t.uploads[1]!.reject(
      new UiError('Only .docx and .pdf files are supported.', 'UPLOAD_BAD_TYPE', 'r2'),
    );
    await second;
    expect(t.current()).toBe(ready);
    expect(t.api.documentBlob).not.toHaveBeenCalled();
    expect(errors(t.notices)).toEqual(['UPLOAD_BAD_TYPE']);
  });

  it('a rejected upload during OCR resumes polling and shows the OCR result (review finding)', async () => {
    const t = setup();
    await t.controller.attach(SID, { resumed: false });
    const scan = t.controller.open([file('scan.pdf')]);
    t.uploads[0]!.resolve({ status: 'processing', document: pdf(3, true) });
    await t.flush();
    expect(shownName(t.current())).toBe('Running text recognition (OCR) on scan.pdf…');
    t.setStatus({ status: 'processing', document: pdf(3, true) });

    const bad = t.controller.open([file('notes.txt')]);
    t.uploads[1]!.reject(
      new UiError('Only .docx and .pdf files are supported.', 'UPLOAD_BAD_TYPE', 'r2'),
    );
    await t.flush();
    // Back to the OCR in progress, still polling (not stuck on a stale state).
    expect(shownName(t.current())).toBe('Running text recognition (OCR) on scan.pdf…');
    expect(t.pendingSleeps()).toBeGreaterThan(0);

    t.setStatus({ status: 'ready', document: pdf(3, true) });
    await t.tick();
    await Promise.all([bad, scan]);
    expect(shownName(t.current())).toBe('scan.pdf');
    expect(t.api.documentBlob).toHaveBeenCalledTimes(1);
    expect(t.notices).toContainEqual({ kind: 'status', text: 'Opened scan.pdf (3 pages, OCR).' });
  });

  it('refuses a second file while one is still being checked', async () => {
    const t = setup();
    await t.controller.attach(SID, { resumed: false });
    const first = t.controller.open([file('a.pdf')]);
    await t.controller.open([file('b.pdf')]);
    expect(t.api.upload).toHaveBeenCalledTimes(1);
    expect(t.notices.at(-1)).toMatchObject({ kind: 'error' });
    t.uploads[0]!.resolve({ status: 'ready', document: pdf() });
    await first;
    expect(shownName(t.current())).toBe('a.pdf');
  });

  it('after a reload, shows the document the session still holds (review finding)', async () => {
    const t = setup();
    t.setStatus({ status: 'ready', document: pdf(5) });
    await t.controller.attach(SID, { resumed: true });
    expect(t.api.documentBlob).toHaveBeenCalledTimes(1);
    expect(shownName(t.current())).toBe(REOPENED_NAME);
    expect(t.notices).toContainEqual({ kind: 'status', text: 'Reopened your document (5 pages).' });
  });

  it('after a reload during OCR, keeps polling until the document is ready', async () => {
    const t = setup();
    t.setStatus({ status: 'processing', document: pdf(1, true) });
    const attached = t.controller.attach(SID, { resumed: true });
    await t.flush();
    expect(shownName(t.current())).toBe(`Running text recognition (OCR) on ${REOPENED_NAME}…`);
    t.setStatus({ status: 'ready', document: pdf(1, true) });
    await t.tick();
    await attached;
    expect(shownName(t.current())).toBe(REOPENED_NAME);
  });

  it('a new session (not a reload) starts empty without asking the server', async () => {
    const t = setup();
    await t.controller.attach(SID, { resumed: false });
    expect(t.api.status).not.toHaveBeenCalled();
    expect(t.current()).toEqual({ status: 'empty' });
  });

  it('an upload that fails without a code re-reads what the server holds (review finding)', async () => {
    const t = setup();
    await t.controller.attach(SID, { resumed: false });
    const first = t.controller.open([file('a.pdf')]);
    t.uploads[0]!.resolve({ status: 'ready', document: pdf() });
    await first;
    // The network dropped after the server accepted b.pdf.
    t.setStatus({ status: 'ready', document: pdf(9) });
    const second = t.controller.open([file('b.pdf')]);
    t.uploads[1]!.reject(new UiError('Could not reach the server.'));
    await second;
    expect(t.api.documentBlob).toHaveBeenCalledTimes(1);
    const shown = t.current();
    expect(shown?.status === 'ready' && shown.document).toMatchObject({ pageCount: 9 });
  });

  it('keeps polling through transient status failures', async () => {
    const t = setup();
    await t.controller.attach(SID, { resumed: false });
    const scan = t.controller.open([file('scan.pdf')]);
    t.uploads[0]!.resolve({ status: 'processing', document: pdf(1, true) });
    await t.flush();
    t.statusFailures.push(
      new UiError('Could not reach the server.'),
      new UiError('Could not reach the server.'),
    );
    t.setStatus({ status: 'ready', document: pdf(1, true) });
    for (let i = 0; i < 4 && t.pendingSleeps() > 0; i++) await t.tick();
    await scan;
    expect(shownName(t.current())).toBe('scan.pdf');
  });

  it('reports an OCR failure once, with its request ID, and shows nothing', async () => {
    const t = setup();
    await t.controller.attach(SID, { resumed: false });
    const scan = t.controller.open([file('scan.pdf')]);
    t.uploads[0]!.resolve({ status: 'processing', document: pdf(1, true) });
    await t.flush();
    const failed: SessionStatusResponse = {
      status: 'failed',
      document: pdf(1, true),
      error: { requestId: 'r1', code: 'OCR_FAILED', message: 'Text recognition (OCR) failed.' },
    };
    t.setStatus(failed);
    await t.tick();
    await scan;
    await t.controller.sync();
    expect(t.current()).toEqual({ status: 'empty' });
    const reported = t.notices.flatMap((n) => (n.kind === 'error' ? [n.error] : []));
    expect(reported.map((e) => [e.code, e.requestId])).toEqual([['OCR_FAILED', 'r1']]);
  });

  it('SESSION_NOT_FOUND hands over to session recovery instead of guessing', async () => {
    const t = setup();
    await t.controller.attach(SID, { resumed: false });
    const opening = t.controller.open([file('a.pdf')]);
    t.uploads[0]!.reject(new UiError('This session has expired.', 'SESSION_NOT_FOUND', 'r1'));
    await opening;
    expect(t.onSessionLost).toHaveBeenCalledWith(SID);
    expect(t.api.status).not.toHaveBeenCalled();
  });

  it('reset stops polling for the old session', async () => {
    const t = setup();
    await t.controller.attach(SID, { resumed: false });
    const scan = t.controller.open([file('scan.pdf')]);
    t.uploads[0]!.resolve({ status: 'processing', document: pdf(1, true) });
    await t.flush();
    t.controller.reset('s2');
    await t.tick();
    await scan;
    expect(t.api.status).not.toHaveBeenCalled();
    expect(t.current()).toEqual({ status: 'empty' });
  });

  it('asks the user to wait while there is no session yet', async () => {
    const t = setup();
    await t.controller.open([file('a.pdf')]);
    expect(t.api.upload).not.toHaveBeenCalled();
    expect(t.notices.at(-1)).toMatchObject({ kind: 'error' });
  });
});
