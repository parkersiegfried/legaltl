import type { DocumentInfo, QuerySource } from '@legaltl/shared';
import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import type { ChatEntry } from '../components/ChatPanel';
import type { ViewerDocument, ViewerState } from '../components/DocumentViewer';
import { TranslatorLayout } from '../components/TranslatorLayout';
import { api, UiError } from '../lib/api';
import { chatWindowReducer, initialChatWindow } from '../lib/chatWindow';
import { DocumentController } from '../lib/documentController';
import { renderDocx } from '../lib/renderDocx';
import { routeResult, type SidebarContent } from '../lib/routeResult';
import { SessionClient } from '../lib/session';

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

/** /translate: the translator, with its session, document, and queries. */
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

  // Open with no document; a document collapses it, and answers open it again (§13.2).
  const [chatWindow, dispatchChatWindow] = useReducer(
    chatWindowReducer,
    { hasDocument: false },
    initialChatWindow,
  );

  const post = useCallback((...added: NewEntry[]) => {
    setEntries((prev) => [...prev, ...added.map((e) => ({ ...e, id: nextId.current++ }))]);
    dispatchChatWindow({ type: 'entriesAdded', kinds: added.map((e) => e.kind) });
  }, []);

  const openDocumentId = viewer.status === 'ready' ? viewer.document.id : null;
  useEffect(() => {
    if (openDocumentId !== null) dispatchChatWindow({ type: 'documentOpened' });
  }, [openDocumentId]);
  const postError = useCallback(
    (err: unknown) => post({ kind: 'error', error: UiError.from(err) }),
    [post],
  );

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
    <TranslatorLayout
      chat={{
        entries,
        pending,
        onSend: (text) => void ask('chat', text),
        onFiles: openFiles,
        open: chatWindow.open,
        onToggle: () => dispatchChatWindow({ type: 'toggle' }),
      }}
      topBar={{ onFiles: openFiles }}
      viewer={{
        state: viewer,
        explainBusy: pending,
        onFiles: openFiles,
        onExplain: (excerpt) => void ask('highlight', excerpt),
      }}
      sidebar={{
        content: sidebar,
        open: sidebarOpen,
        onToggle: () => setSidebarOpen((o) => !o),
      }}
    />
  );
}
