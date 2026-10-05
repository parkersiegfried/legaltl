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
import { DocumentController } from '../lib/documentController';
import { renderDocx } from '../lib/renderDocx';
import { routeResult, type SidebarContent } from '../lib/routeResult';
import { SessionClient } from '../lib/session';
import styles from './App.module.css';

type NewEntry = ChatEntry extends infer E ? (E extends ChatEntry ? Omit<E, 'id'> : never) : never;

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
    throw new UiError(
      'This Word document was accepted but cannot be displayed here. Questions in the chat still use it.',
    );
  }
}

/** Files dropped outside the drop zones would make the browser open them, unloading the app. */
function preventStrayFileDrops(): () => void {
  const guard = (event: DragEvent) => {
    if (event.dataTransfer?.types.includes('Files')) event.preventDefault();
  };
  window.addEventListener('dragover', guard);
  window.addEventListener('drop', guard);
  return () => {
    window.removeEventListener('dragover', guard);
    window.removeEventListener('drop', guard);
  };
}

/** Main screen: chat on the left, document viewer in the centre, sidebar on the right. */
export function App() {
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [entries, setEntries] = useState<ChatEntry[]>([]);
  const [viewer, setViewer] = useState<ViewerState>({ status: 'empty' });
  const [sidebar, setSidebar] = useState<SidebarContent | null>(null);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [pending, setPending] = useState(false);
  const nextId = useRef(1);
  const session = useRef<SessionClient | null>(null);
  const documents = useRef<DocumentController | null>(null);

  const post = useCallback((...added: NewEntry[]) => {
    setEntries((prev) => [...prev, ...added.map((e) => ({ ...e, id: nextId.current++ }))]);
  }, []);
  const postError = useCallback(
    (err: unknown) => post({ kind: 'error', error: UiError.from(err) }),
    [post],
  );

  useEffect(preventStrayFileDrops, []);

  useEffect(() => {
    const controller = new DocumentController({
      api,
      render: toViewerDocument,
      setViewer,
      notify: post,
      onSessionLost: (id) => void session.current?.renew(id),
    });
    const client = new SessionClient({
      onReady: (id, { resumed }) => {
        setSessionId(id);
        void controller.attach(id, { resumed });
      },
      onReplaced: (id) => {
        const hadDocument = controller.hasDocument;
        setSessionId(id);
        controller.reset(id);
        post({
          kind: 'status',
          text: hadDocument
            ? 'Your session expired, so the document was removed. Open it again to continue.'
            : 'Your session expired; a new one has started.',
        });
      },
      onError: postError,
    });
    documents.current = controller;
    session.current = client;
    void client.start();
    return () => {
      client.stop();
      controller.reset(null);
    };
  }, [post, postError]);

  const openFiles = useCallback((files: File[]) => {
    if (!session.current?.id) void session.current?.retryNow();
    void documents.current?.open(files);
  }, []);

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
        // Redirect messages and errors stand alone, even for highlights (no quote of the excerpt).
        if (targets.chat) post(targets.chat);
      } catch (err) {
        postError(err);
        if (sessionId && err instanceof UiError && err.code === 'SESSION_NOT_FOUND') {
          void session.current?.renew(sessionId);
        }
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
        onFiles={openFiles}
      />
      <DocumentViewer
        state={viewer}
        explainDisabled={pending}
        onFiles={openFiles}
        onExplain={(excerpt) => void ask('highlight', excerpt)}
      />
      <Sidebar content={sidebar} open={sidebarOpen} onToggle={() => setSidebarOpen((o) => !o)} />
    </div>
  );
}
