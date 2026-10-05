import type { DocumentInfo, SessionStatusResponse } from '@legaltl/shared';
import type { ViewerDocument, ViewerState } from '../components/DocumentViewer';
import { UiError, type api as apiClient } from './api';

/** A chat line the controller wants shown. */
export type DocumentNotice = { kind: 'status'; text: string } | { kind: 'error'; error: UiError };

export interface DocumentControllerDeps {
  api: Pick<typeof apiClient, 'upload' | 'status' | 'documentBlob'>;
  /** Turn document bytes into what the viewer shows (DOCX is converted to HTML). */
  render: (id: number, bytes: Blob, name: string, info: DocumentInfo) => Promise<ViewerDocument>;
  setViewer: (state: ViewerState) => void;
  notify: (notice: DocumentNotice) => void;
  /** The server no longer knows the session: start a new one (the controller is reset after). */
  onSessionLost: (sessionId: string) => void;
  pollMs?: number;
  sleep?: (ms: number) => Promise<void>;
}

/** What the server holds, as far as this tab knows. `version` changes with each accepted upload. */
interface ServerDocument {
  version: number;
  name: string;
  /** The uploaded file, while it is what the server holds (not after OCR). */
  file: Blob | null;
}

/** Name used when the server holds a document this page did not upload (e.g. after a reload). */
export const REOPENED_NAME = 'Your document';

const pages = (n: number) => `${n} page${n === 1 ? '' : 's'}`;
const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));
const isSessionLost = (err: unknown) => err instanceof UiError && err.code === 'SESSION_NOT_FOUND';

/**
 * Keeps the viewer in step with the session's document on the server (§3.1, §8.3, §8.4). After
 * anything uncertain — a rejected or failed upload, a reload, a lost poll — it re-reads
 * GET /api/session/status rather than guessing, so the viewer never shows a document the server
 * no longer has, or hides one it does. Only one upload request runs at a time; a new file can
 * replace a document that is still in OCR.
 */
export class DocumentController {
  private sessionId: string | null = null;
  /** Bumped on every upload and session change; stale async work checks it and stops. */
  private seq = 0;
  private uploading: string | null = null;
  private server: ServerDocument | null = null;
  private shown: { version: number; state: ViewerState } | null = null;
  private versions = 0;
  private readonly reportedFailures = new Set<string>();
  private readonly deps: DocumentControllerDeps;
  private readonly pollMs: number;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(deps: DocumentControllerDeps) {
    this.deps = deps;
    this.pollMs = deps.pollMs ?? 2000;
    this.sleep = deps.sleep ?? defaultSleep;
  }

  /** Whether a document (or an upload/OCR of one) is on screen or known to be on the server. */
  get hasDocument(): boolean {
    return this.server !== null || this.uploading !== null;
  }

  /**
   * Use `sessionId` from now on. A resumed session (page reload) may already hold a document,
   * so it is fetched and shown; a new session starts empty.
   */
  async attach(sessionId: string, { resumed }: { resumed: boolean }): Promise<void> {
    // Attaching the current session again keeps any upload or OCR in progress; just re-read.
    if (sessionId === this.sessionId) {
      if (resumed && !this.uploading) await this.sync();
      return;
    }
    const seq = this.reset(sessionId);
    if (resumed) await this.sync(seq);
  }

  /** Forget everything about the previous session; the viewer goes empty. */
  reset(sessionId: string | null): number {
    this.sessionId = sessionId;
    this.uploading = null;
    this.server = null;
    this.shown = null;
    this.deps.setViewer({ status: 'empty' });
    return ++this.seq;
  }

  async open(files: File[]): Promise<void> {
    const { notify } = this.deps;
    const sessionId = this.sessionId;
    if (!sessionId) {
      notify({
        kind: 'error',
        error: new UiError('Still connecting to the server. Try again in a moment.'),
      });
      return;
    }
    const [file] = files;
    if (!file) return;
    if (files.length > 1) {
      notify({ kind: 'error', error: new UiError('Drop one file at a time.') });
      return;
    }
    if (this.uploading) {
      notify({
        kind: 'error',
        error: new UiError(`Still opening ${this.uploading}. Try again when it has finished.`),
      });
      return;
    }

    const seq = ++this.seq;
    this.uploading = file.name;
    this.deps.setViewer({ status: 'loading', message: `Checking ${file.name}…` });
    let response;
    try {
      response = await this.deps.api.upload(sessionId, file);
    } catch (err) {
      if (seq !== this.seq) return;
      this.uploading = null;
      notify({ kind: 'error', error: UiError.from(err) });
      if (isSessionLost(err)) {
        this.deps.onSessionLost(sessionId);
        return;
      }
      // A rejected upload (the server answered with an error code) leaves the server's document
      // as it was. Without a code (network failure) it may have been accepted, so what the server
      // holds is unknown. Either way, show what the server has.
      if (!(err instanceof UiError && err.code)) {
        this.server = null;
        this.shown = null;
      }
      await this.sync(seq);
      return;
    }
    if (seq !== this.seq) return;
    this.uploading = null;
    const version = ++this.versions;
    this.server = { version, name: file.name, file: response.status === 'ready' ? file : null };
    if (response.status === 'ready') {
      if (await this.show(seq, file, response.document)) {
        notify({
          kind: 'status',
          text: `Opened ${file.name} (${pages(response.document.pageCount)}).`,
        });
      }
      return;
    }
    notify({ kind: 'status', text: `${file.name} is scanned; running text recognition (OCR)…` });
    await this.handleStatus(seq, { status: 'processing', document: response.document });
  }

  /** Re-read the server's state and show it. */
  async sync(seq = this.seq): Promise<void> {
    const status = await this.fetchStatus(seq);
    if (status) await this.handleStatus(seq, status);
  }

  /** GET status, retrying transient failures; null when superseded or the session is gone. */
  private async fetchStatus(seq: number): Promise<SessionStatusResponse | null> {
    const sessionId = this.sessionId;
    for (let attempt = 0; sessionId && seq === this.seq; attempt++) {
      try {
        const status = await this.deps.api.status(sessionId);
        return seq === this.seq ? status : null;
      } catch (err) {
        if (seq !== this.seq) return null;
        if (isSessionLost(err)) {
          this.deps.onSessionLost(sessionId);
          return null;
        }
        // Server briefly unreachable: keep trying, backing off to 30 s.
        await this.sleep(Math.min(this.pollMs * 2 ** attempt, 30_000));
      }
    }
    return null;
  }

  private async handleStatus(seq: number, initial: SessionStatusResponse): Promise<void> {
    let status = initial;
    while (status.status === 'processing') {
      if (seq !== this.seq) return;
      this.server ??= { version: ++this.versions, name: REOPENED_NAME, file: null };
      this.shown = null;
      this.deps.setViewer({
        status: 'loading',
        message: `Running text recognition (OCR) on ${this.server.name}…`,
      });
      await this.sleep(this.pollMs);
      const next = await this.fetchStatus(seq);
      if (!next) return;
      status = next;
    }
    if (seq !== this.seq) return;

    switch (status.status) {
      case 'empty':
        this.server = null;
        this.shown = null;
        this.deps.setViewer({ status: 'empty' });
        return;
      case 'failed': {
        this.server = null;
        this.shown = null;
        this.deps.setViewer({ status: 'empty' });
        const { message, code, requestId } = status.error;
        if (!this.reportedFailures.has(requestId)) {
          this.reportedFailures.add(requestId);
          this.deps.notify({ kind: 'error', error: new UiError(message, code, requestId) });
        }
        return;
      }
      case 'ready': {
        const server = (this.server ??= {
          version: ++this.versions,
          name: REOPENED_NAME,
          file: null,
        });
        if (this.shown?.version === server.version) {
          this.deps.setViewer(this.shown.state);
          return;
        }
        const reopened = server.name === REOPENED_NAME;
        let bytes: Blob;
        try {
          bytes =
            server.file && !status.document.ocr
              ? server.file
              : await this.deps.api.documentBlob(this.sessionId!);
        } catch (err) {
          if (seq !== this.seq) return;
          this.deps.setViewer({ status: 'empty' });
          this.deps.notify({ kind: 'error', error: UiError.from(err) });
          return;
        }
        if (!(await this.show(seq, bytes, status.document))) return;
        const label = status.document.ocr
          ? `${pages(status.document.pageCount)}, OCR`
          : pages(status.document.pageCount);
        this.deps.notify({
          kind: 'status',
          text: reopened
            ? `Reopened your document (${label}).`
            : `Opened ${server.name} (${label}).`,
        });
      }
    }
  }

  /** Render and show the server's current document; false if superseded or it can't render. */
  private async show(seq: number, bytes: Blob, info: DocumentInfo): Promise<boolean> {
    const server = this.server!;
    let document: ViewerDocument;
    try {
      document = await this.deps.render(server.version, bytes, server.name, info);
    } catch (err) {
      if (seq !== this.seq) return false;
      this.deps.setViewer({ status: 'empty' });
      this.deps.notify({ kind: 'error', error: UiError.from(err) });
      return false;
    }
    if (seq !== this.seq) return false;
    const state: ViewerState = { status: 'ready', document };
    this.shown = { version: server.version, state };
    this.deps.setViewer(state);
    return true;
  }
}
