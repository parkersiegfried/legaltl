import type { DocumentInfo, QuerySource } from '@legaltl/shared';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ChatPanel, type ChatEntry } from '../components/ChatPanel';
import {
  DocumentViewer,
  type ViewerDocument,
  type ViewerState,
} from '../components/DocumentViewer';
import { Sidebar } from '../components/Sidebar';
import { api, UiError } from '../lib/api';
import { renderDocx } from '../lib/renderDocx';
import { routeResult, type SidebarContent } from '../lib/routeResult';
import { SessionClient } from '../lib/session';
import styles from './App.module.css';

const OCR_POLL_MS = 2000;

type NewEntry = ChatEntry extends infer E ? (E extends ChatEntry ? Omit<E, 'id'> : never) : never;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function toViewerDocument(
  id: number,
  file: Blob,
  name: string,
  info: DocumentInfo,
): Promise<ViewerDocument> {
  if (info.kind === 'pdf') return { id, kind: 'pdf', file, name, pageCount: info.pageCount };
  try {
    return { id, kind: 'docx', html: await renderDocx(file), name };
  } catch {
    throw new UiError('This Word document was accepted but could not be displayed.');
  }
}

const pages = (n: number) => `${n} page${n === 1 ? '' : 's'}`;

/** Main screen: chat on the left, document viewer in the centre, sidebar on the right. */
export function App() {
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [entries, setEntries] = useState<ChatEntry[]>([]);
  const [viewer, setViewer] = useState<ViewerState>({ status: 'empty' });
  const [sidebar, setSidebar] = useState<SidebarContent | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [pending, setPending] = useState(false);
  const nextId = useRef(1);
  /** Only the latest upload may update the viewer. */
  const uploadSeq = useRef(0);

  const post = useCallback((...added: NewEntry[]) => {
    setEntries((prev) => [...prev, ...added.map((e) => ({ ...e, id: nextId.current++ }))]);
  }, []);
  const postError = useCallback(
    (err: unknown) => post({ kind: 'error', error: UiError.from(err) }),
    [post],
  );

  useEffect(() => {
    const client = new SessionClient({
      onReady: setSessionId,
      onReplaced: (id) => {
        uploadSeq.current++;
        setSessionId(id);
        setViewer({ status: 'empty' });
        post({
          kind: 'status',
          text: 'Your session expired, so the document was removed. Open it again to continue.',
        });
      },
      onError: postError,
    });
    void client.start();
    return () => client.stop();
  }, [post, postError]);

  const openFile = useCallback(
    async (files: File[]) => {
      if (!sessionId) {
        postError(new UiError('Still connecting to the server. Try again in a moment.'));
        return;
      }
      const [file] = files;
      if (!file) return;
      if (files.length > 1) {
        postError(new UiError('Drop one file at a time.'));
        return;
      }
      const seq = ++uploadSeq.current;
      const isCurrent = () => seq === uploadSeq.current;
      const previous = viewer;
      setViewer({ status: 'loading', message: `Checking ${file.name}…` });
      try {
        const res = await api.upload(sessionId, file);
        if (!isCurrent()) return;
        if (res.status === 'ready') {
          const doc = await toViewerDocument(seq, file, file.name, res.document);
          if (!isCurrent()) return;
          setViewer({ status: 'ready', document: doc });
          post({ kind: 'status', text: `Opened ${file.name} (${pages(res.document.pageCount)}).` });
          return;
        }
        // Scanned PDF: the server runs OCR; poll, then render the OCR'd PDF it holds (§8.3).
        setViewer({
          status: 'loading',
          message: `Running text recognition (OCR) on ${file.name}…`,
        });
        post({ kind: 'status', text: `${file.name} is scanned; running text recognition (OCR)…` });
        for (;;) {
          await sleep(OCR_POLL_MS);
          if (!isCurrent()) return;
          const status = await api.status(sessionId);
          if (!isCurrent()) return;
          if (status.status === 'processing') continue;
          if (status.status === 'failed') {
            setViewer({ status: 'empty' });
            const { message, code, requestId } = status.error;
            postError(new UiError(message, code, requestId));
            return;
          }
          if (status.status === 'empty') {
            setViewer({ status: 'empty' });
            return;
          }
          const blob = await api.documentBlob(sessionId);
          if (!isCurrent()) return;
          const doc = await toViewerDocument(seq, blob, file.name, status.document);
          if (!isCurrent()) return;
          setViewer({ status: 'ready', document: doc });
          post({
            kind: 'status',
            text: `Opened ${file.name} (${pages(status.document.pageCount)}, OCR).`,
          });
          return;
        }
      } catch (err) {
        if (!isCurrent()) return;
        // A rejected upload leaves the server's previous document in place, so keep showing it.
        const rejected = err instanceof UiError && err.code !== null && err.code !== 'OCR_FAILED';
        setViewer(rejected ? previous : { status: 'empty' });
        postError(err);
      }
    },
    [sessionId, viewer, post, postError],
  );

  const ask = useCallback(
    async (source: QuerySource, text: string) => {
      if (source === 'chat') post({ kind: 'user', text });
      setPending(true);
      try {
        const res = await api.query({ source, text, ...(sessionId && { sessionId }) });
        const targets = routeResult(res, source);
        if (targets.navigate) {
          window.location.assign(targets.navigate);
          return;
        }
        if (targets.sidebar) {
          setSidebar(targets.sidebar);
          setSidebarOpen(true);
        }
        if (targets.chat) {
          if (source === 'highlight') post({ kind: 'highlight', excerpt: text }, targets.chat);
          else post(targets.chat);
        }
      } catch (err) {
        if (source === 'highlight') post({ kind: 'highlight', excerpt: text });
        postError(err);
      } finally {
        setPending(false);
      }
    },
    [sessionId, post, postError],
  );

  return (
    <div className={`${styles.layout} ${sidebarOpen ? '' : styles.sidebarCollapsed}`}>
      <ChatPanel
        entries={entries}
        pending={pending}
        onSend={(text) => void ask('chat', text)}
        onFiles={(files) => void openFile(files)}
      />
      <DocumentViewer
        state={viewer}
        explainDisabled={pending}
        onFiles={(files) => void openFile(files)}
        onExplain={(excerpt) => void ask('highlight', excerpt)}
      />
      <Sidebar content={sidebar} open={sidebarOpen} onToggle={() => setSidebarOpen((o) => !o)} />
    </div>
  );
}
