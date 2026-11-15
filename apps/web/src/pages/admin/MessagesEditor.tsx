import type { MessageContent } from '@legaltl/shared';
import { useState } from 'react';
import { WikiRenderer } from '../../components/WikiRenderer';
import { UiError } from '../../lib/api';
import { adminApi } from '../../lib/adminApi';
import { useLoad } from '../../lib/useLoad';
import { AdminError } from './AdminError';
import styles from './Admin.module.css';

/** /admin/messages: the disclaimers and redirect messages (§10). Saving makes them live. */
export function MessagesEditor() {
  const { state } = useLoad('messages-editor', () => adminApi.messages());
  if (state.status === 'loading') return <p>Loading…</p>;
  if (state.status === 'error') return <AdminError error={state.error} />;
  return <MessagesForm saved={state.data} />;
}

type MessageKey = keyof MessageContent;

interface MessageField {
  key: MessageKey;
  label: string;
  /** Where users see it. */
  help: string;
  /** Disclaimers preview as the notice above sample content; redirect messages as a chat reply. */
  kind: 'disclaimer' | 'message';
}

/** The tab's fields, in order. */
export const MESSAGE_FIELDS: readonly MessageField[] = [
  {
    key: 'disclaimerMd',
    label: 'Generated explanation disclaimer',
    help: 'Shown above every explanation written by the generator model, in the chat or the sidebar, and above the tutorial’s step 3 demo answer.',
    kind: 'disclaimer',
  },
  {
    key: 'wikiDisclaimerMd',
    label: 'Wiki disclaimer',
    help: 'Shown above every wiki page: in the translator’s sidebar, on the public wiki, and in the tutorial’s step 4 demo.',
    kind: 'disclaimer',
  },
  {
    key: 'legalAdviceRedirectMd',
    label: 'Legal-advice redirect message',
    help: 'Posted in the chat, instead of an explanation, when a question asks for legal advice.',
    kind: 'message',
  },
  {
    key: 'offTopicRedirectMd',
    label: 'Off-topic redirect message',
    help: 'Posted in the chat, instead of an explanation, when a question is not about contracts.',
    kind: 'message',
  },
];

const SAMPLE_CONTENT = '_The explanation or wiki page appears here._';

/** The fields left empty, which the server would refuse to save. */
export function emptyMessageFields(content: MessageContent): MessageKey[] {
  return MESSAGE_FIELDS.filter((f) => content[f.key].trim() === '').map((f) => f.key);
}

export function MessagesForm({ saved }: { saved: MessageContent }) {
  const [form, setForm] = useState<MessageContent>(saved);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<UiError | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const empty = emptyMessageFields(form);

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      setForm(await adminApi.saveMessages(form));
      setNotice(`Saved ${new Date().toLocaleTimeString()}. The changes are live.`);
    } catch (err) {
      setError(UiError.from(err));
    } finally {
      setSaving(false);
    }
  };

  const saveButton = (
    <button type="submit" className={styles.button} disabled={saving || empty.length > 0}>
      {saving ? 'Saving…' : 'Save'}
    </button>
  );

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
    >
      <h1>Disclaimers and messages</h1>
      <div className={styles.toolbar}>{saveButton}</div>
      <p className={styles.muted}>
        Saving makes the changes live immediately. Every field is Markdown and must not be empty.
      </p>
      {notice && <p className={styles.notice}>{notice}</p>}
      {error && <AdminError error={error} keepPage />}

      {MESSAGE_FIELDS.map((field) => (
        <section key={field.key} className={styles.section}>
          <h2>{field.label}</h2>
          <p className={styles.muted}>{field.help}</p>
          <div className={`${styles.editor} ${styles.markdownRow}`}>
            <label className={styles.field}>
              {field.label} (Markdown)
              <textarea
                className={styles.markdownField}
                value={form[field.key]}
                onChange={(e) => {
                  setForm({ ...form, [field.key]: e.target.value });
                  setNotice(null);
                }}
              />
            </label>
            <div className={styles.field}>
              Preview
              <div className={styles.preview} aria-label={`${field.label} preview`}>
                {field.kind === 'disclaimer' ? (
                  <WikiRenderer disclaimerMd={form[field.key]} markdown={SAMPLE_CONTENT} />
                ) : (
                  <WikiRenderer disclaimerMd={null} markdown={form[field.key]} />
                )}
              </div>
            </div>
          </div>
          {empty.includes(field.key) && (
            <p className={styles.warning} role="alert">
              This message is empty. Enter some text before saving.
            </p>
          )}
        </section>
      ))}

      <div className={styles.toolbar}>{saveButton}</div>
    </form>
  );
}
