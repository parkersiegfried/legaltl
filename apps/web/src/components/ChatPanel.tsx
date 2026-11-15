import { useEffect, useRef, useState } from 'react';
import type { UiError } from '../lib/api';
import type { ResultChatEntry } from '../lib/routeResult';
import styles from './ChatPanel.module.css';
import { ErrorBoundary } from './ErrorBoundary';
import { ErrorNotice } from './ErrorNotice';
import { FileDrop } from './FileDrop';
import { WikiRenderer } from './WikiRenderer';

export type ChatEntry = { id: number } & (
  | ResultChatEntry
  | { kind: 'user'; text: string }
  | { kind: 'status'; text: string }
  | { kind: 'error'; error: UiError }
);

export interface ChatPanelProps {
  entries: ChatEntry[];
  pending: boolean;
  onSend: (text: string) => void;
  onFiles: (files: File[]) => void;
  /** The window is open rather than collapsed to its launcher button (§13.2, lib/chatWindow.ts). */
  open: boolean;
  onToggle: () => void;
  /**
   * Tutorial only (§12.3): the question box shows this scripted text, read-only, and nothing can
   * be sent or opened.
   */
  demoDraft?: string;
}

function Entry({ entry }: { entry: ChatEntry }) {
  switch (entry.kind) {
    case 'user':
      return <div className={`${styles.bubble} ${styles.user}`}>{entry.text}</div>;
    case 'note':
    case 'status':
      return <div className={styles.note}>{entry.text}</div>;
    case 'message':
      return (
        <div className={`${styles.bubble} ${styles.reply}`}>
          <WikiRenderer disclaimerMd={null} markdown={entry.markdown} newTabLinks />
        </div>
      );
    case 'markdown':
      return (
        <div className={`${styles.bubble} ${styles.reply}`}>
          <WikiRenderer disclaimerMd={entry.disclaimerMd} markdown={entry.markdown} newTabLinks />
        </div>
      );
    case 'error':
      return <ErrorNotice error={entry.error} />;
  }
}

/**
 * The chat (§13.2): a floating window in the bottom-left corner with typed questions, answers,
 * notes, and errors, and a drop target for uploads. It collapses to a launcher button; when
 * collapsed it is kept in the page (inert), so a half-typed question survives.
 */
export function ChatPanel({
  entries,
  pending,
  onSend,
  onFiles,
  open,
  onToggle,
  demoDraft,
}: ChatPanelProps) {
  const [typed, setTyped] = useState('');
  const demo = demoDraft !== undefined;
  const text = demo ? demoDraft : typed;
  const setText = (value: string) => {
    if (!demo) setTyped(value);
  };
  const endRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const launcherRef = useRef<HTMLButtonElement>(null);
  /** Move focus with the user's own open/collapse click, but not when the window opens itself. */
  const focusAfterToggle = useRef(false);

  useEffect(() => {
    if (open) endRef.current?.scrollIntoView({ block: 'end' });
  }, [entries.length, pending, open]);

  useEffect(() => {
    if (!focusAfterToggle.current) return;
    focusAfterToggle.current = false;
    (open ? inputRef.current : launcherRef.current)?.focus();
  }, [open]);

  const toggle = () => {
    focusAfterToggle.current = true;
    onToggle();
  };

  const send = () => {
    const trimmed = text.trim();
    if (!trimmed || pending || demo) return;
    onSend(trimmed);
    setText('');
  };

  return (
    <>
      <button
        ref={launcherRef}
        type="button"
        className={`${styles.launcher} ${open ? styles.launcherHidden : ''}`}
        aria-expanded={open}
        aria-controls="chat-window"
        tabIndex={open ? -1 : 0}
        aria-hidden={open}
        onClick={toggle}
      >
        Chat
      </button>
      <section
        id="chat-window"
        aria-label="Chat"
        className={`${styles.window} ${open ? '' : styles.collapsed}`}
        inert={!open}
      >
        <FileDrop className={styles.panel} onFiles={onFiles} area="chat">
          <header className={styles.header}>
            <h2 className={styles.title}>Chat</h2>
            <button
              type="button"
              className={styles.collapse}
              aria-label="Collapse chat"
              title="Collapse chat"
              onClick={toggle}
            >
              –
            </button>
          </header>
          <div className={styles.log} aria-live="polite">
            {entries.length === 0 && (
              <p className={styles.hint}>
                Open a contract (.docx or .pdf) with Open file… or by dropping it on the page, then
                highlight text or ask a question.
              </p>
            )}
            {entries.map((entry) => (
              // One message that cannot be displayed does not take the chat (or the app) with it.
              <ErrorBoundary
                key={entry.id}
                fallback={(err) => (
                  <div className={styles.note} role="alert">
                    This message could not be displayed ({err.message}).
                  </div>
                )}
              >
                <Entry entry={entry} />
              </ErrorBoundary>
            ))}
            {pending && <div className={styles.note}>Working…</div>}
            <div ref={endRef} />
          </div>
          <form
            className={styles.form}
            onSubmit={(e) => {
              e.preventDefault();
              send();
            }}
          >
            <textarea
              ref={inputRef}
              className={styles.input}
              value={text}
              readOnly={demo}
              rows={3}
              placeholder="Ask about the contract…"
              aria-label="Question"
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  send();
                }
              }}
            />
            <div className={styles.actions}>
              <button
                type="submit"
                className={styles.send}
                disabled={pending || demo || !text.trim()}
              >
                Send
              </button>
            </div>
          </form>
        </FileDrop>
      </section>
    </>
  );
}
