import { useEffect, useRef, useState } from 'react';
import type { UiError } from '../lib/api';
import type { ResultChatEntry } from '../lib/routeResult';
import styles from './ChatPanel.module.css';
import { ErrorBoundary } from './ErrorBoundary';
import { ErrorNotice } from './ErrorNotice';
import { FileDrop, FilePickerButton } from './FileDrop';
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

/** Left panel: typed questions, answers, notes, and errors. Also a drop target for uploads. */
export function ChatPanel({ entries, pending, onSend, onFiles, demoDraft }: ChatPanelProps) {
  const [typed, setTyped] = useState('');
  const demo = demoDraft !== undefined;
  const text = demo ? demoDraft : typed;
  const setText = (value: string) => {
    if (!demo) setTyped(value);
  };
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ block: 'end' });
  }, [entries.length, pending]);

  const send = () => {
    const trimmed = text.trim();
    if (!trimmed || pending || demo) return;
    onSend(trimmed);
    setText('');
  };

  return (
    <FileDrop className={styles.panel} onFiles={onFiles} area="chat">
      <header className={styles.header}>
        <h1 className={styles.title}>Legalese Translator</h1>
        <span className={styles.links}>
          {/* A full page load, so leaving ends the session like closing the tab (§8.4). */}
          <a href="/" className={styles.wikiLink}>
            Home
          </a>
          <a href="/wiki" target="_blank" rel="noopener" className={styles.wikiLink}>
            Wiki
          </a>
        </span>
      </header>
      <div className={styles.log} aria-live="polite">
        {entries.length === 0 && (
          <p className={styles.hint}>
            Open a contract (.docx or .pdf) by dropping it here or on the viewer, then highlight
            text or ask a question.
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
          <FilePickerButton onFiles={onFiles} label="Open file…" disabled={demo} />
          <button type="submit" className={styles.send} disabled={pending || demo || !text.trim()}>
            Send
          </button>
        </div>
      </form>
    </FileDrop>
  );
}
