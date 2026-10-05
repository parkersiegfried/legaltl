import type { AdminVocabulary, TagUsage } from '@legaltl/shared';
import { useState } from 'react';
import { Link } from 'react-router';
import { ErrorNotice } from '../../components/ErrorNotice';
import { UiError } from '../../lib/api';
import { adminApi } from '../../lib/adminApi';
import { useLoad } from '../../lib/useLoad';
import { AdminError } from './AdminError';
import styles from './Admin.module.css';

type Dimension = AdminVocabulary['dimensions'][number];
type Tag = Dimension['tags'][number];

const usageCount = (usage: TagUsage) => usage.pages.length + usage.sections.length;

function Usage({ usage }: { usage: TagUsage }) {
  if (usageCount(usage) === 0) return <span className={styles.muted}>unused</span>;
  return (
    <span className={styles.muted}>
      {usage.pages.map((p) => (
        <span key={`p${p.id}`}>
          <Link to={`/admin/pages/${p.id}`}>{p.title}</Link>{' '}
        </span>
      ))}
      {usage.sections.map((s) => (
        <span key={`s${s.id}#${s.anchor}`}>
          <Link to={`/admin/pages/${s.id}`}>
            {s.title} #{s.anchor}
          </Link>{' '}
        </span>
      ))}
    </span>
  );
}

/** One editable tag row. */
function TagRow({
  tag,
  onChanged,
  onError,
}: {
  tag: Tag;
  onChanged: () => void;
  onError: (e: UiError) => void;
}) {
  const [draft, setDraft] = useState({
    key: tag.key,
    label: tag.label,
    description: tag.description,
  });
  const dirty =
    draft.key !== tag.key || draft.label !== tag.label || draft.description !== tag.description;
  const inUse = usageCount(tag.usage) > 0;
  const run = (action: () => Promise<unknown>) => () =>
    void action().then(onChanged, (err: unknown) => onError(UiError.from(err)));
  return (
    <tr>
      <td>
        <input
          aria-label="Tag key"
          value={draft.key}
          size={16}
          onChange={(e) => setDraft({ ...draft, key: e.target.value })}
        />
      </td>
      <td>
        <input
          aria-label="Tag label"
          value={draft.label}
          size={20}
          onChange={(e) => setDraft({ ...draft, label: e.target.value })}
        />
      </td>
      <td>
        <textarea
          aria-label="Tag description (shown to the classifier)"
          value={draft.description}
          rows={2}
          cols={40}
          onChange={(e) => setDraft({ ...draft, description: e.target.value })}
        />
      </td>
      <td>
        <Usage usage={tag.usage} />
      </td>
      <td>
        <button
          type="button"
          className={styles.button}
          disabled={!dirty}
          onClick={run(() => adminApi.updateTag(tag.id, draft))}
        >
          Save
        </button>{' '}
        <button
          type="button"
          className={`${styles.button} ${styles.danger}`}
          disabled={inUse}
          title={inUse ? 'In use: remove it from those pages and sections first' : undefined}
          onClick={run(async () => {
            if (window.confirm(`Delete tag "${tag.label}"?`)) await adminApi.deleteTag(tag.id);
          })}
        >
          Delete
        </button>
      </td>
    </tr>
  );
}

function NewTag({
  dimension,
  onChanged,
  onError,
}: {
  dimension: Dimension;
  onChanged: () => void;
  onError: (e: UiError) => void;
}) {
  const [draft, setDraft] = useState({ key: '', label: '', description: '' });
  return (
    <form
      className={styles.toolbar}
      onSubmit={(e) => {
        e.preventDefault();
        adminApi.createTag({ ...draft, dimensionId: dimension.id }).then(
          () => {
            setDraft({ key: '', label: '', description: '' });
            onChanged();
          },
          (err: unknown) => onError(UiError.from(err)),
        );
      }}
    >
      <label className={styles.field}>
        New tag key
        <input
          value={draft.key}
          placeholder="e.g. indemnification"
          onChange={(e) => setDraft({ ...draft, key: e.target.value })}
        />
      </label>
      <label className={styles.field}>
        Label
        <input
          value={draft.label}
          onChange={(e) => setDraft({ ...draft, label: e.target.value })}
        />
      </label>
      <label className={styles.field}>
        Description
        <input
          value={draft.description}
          size={40}
          onChange={(e) => setDraft({ ...draft, description: e.target.value })}
        />
      </label>
      <button type="submit" className={styles.button} disabled={!draft.key || !draft.label}>
        Add tag
      </button>
    </form>
  );
}

function DimensionBlock({
  dimension,
  onChanged,
  onError,
}: {
  dimension: Dimension;
  onChanged: () => void;
  onError: (e: UiError) => void;
}) {
  const [draft, setDraft] = useState({ key: dimension.key, label: dimension.label });
  const dirty = draft.key !== dimension.key || draft.label !== dimension.label;
  const run = (action: () => Promise<unknown>) => () =>
    void action().then(onChanged, (err: unknown) => onError(UiError.from(err)));
  return (
    <section className={styles.section}>
      <div className={styles.toolbar}>
        <label className={styles.field}>
          Dimension key
          <input value={draft.key} onChange={(e) => setDraft({ ...draft, key: e.target.value })} />
        </label>
        <label className={styles.field}>
          Label
          <input
            value={draft.label}
            onChange={(e) => setDraft({ ...draft, label: e.target.value })}
          />
        </label>
        <button
          type="button"
          className={styles.button}
          disabled={!dirty}
          onClick={run(() => adminApi.updateDimension(dimension.id, draft))}
        >
          Save
        </button>
        <button
          type="button"
          className={`${styles.button} ${styles.danger}`}
          disabled={dimension.tags.length > 0}
          title={dimension.tags.length > 0 ? 'Delete its tags first' : undefined}
          onClick={run(async () => {
            if (window.confirm(`Delete dimension "${dimension.label}"?`))
              await adminApi.deleteDimension(dimension.id);
          })}
        >
          Delete
        </button>
      </div>
      {dimension.tags.length > 0 && (
        <table className={styles.table}>
          <thead>
            <tr>
              <th>Key</th>
              <th>Label</th>
              <th>Description</th>
              <th>Used by</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {dimension.tags.map((tag) => (
              <TagRow
                key={`${tag.id}:${tag.key}:${tag.label}:${tag.description}`}
                tag={tag}
                onChanged={onChanged}
                onError={onError}
              />
            ))}
          </tbody>
        </table>
      )}
      <NewTag dimension={dimension} onChanged={onChanged} onError={onError} />
    </section>
  );
}

/** /admin/vocabulary: dimensions and tags with usage (§9). Tags in use can't be deleted. */
export function Vocabulary() {
  const { state, reload } = useLoad('vocabulary', () => adminApi.vocabulary());
  const [error, setError] = useState<UiError | null>(null);
  const [draft, setDraft] = useState({ key: '', label: '' });
  const changed = () => {
    setError(null);
    reload();
  };
  return (
    <>
      <h1>Vocabulary</h1>
      <p className={styles.muted}>
        Tags are written <code>dimension_key:tag_key</code>. Keys are lowercase snake_case. The
        classifier sees every tag with its description.
      </p>
      {error && <ErrorNotice error={error} />}
      {state.status === 'loading' && <p>Loading…</p>}
      {state.status === 'error' && <AdminError error={state.error} />}
      {state.status === 'ok' && (
        <>
          {state.data.dimensions.length === 0 && <p className={styles.muted}>No dimensions yet.</p>}
          {state.data.dimensions.map((dimension) => (
            <DimensionBlock
              key={`${dimension.id}:${dimension.key}:${dimension.label}`}
              dimension={dimension}
              onChanged={changed}
              onError={setError}
            />
          ))}
          <h2>New dimension</h2>
          <form
            className={styles.toolbar}
            onSubmit={(e) => {
              e.preventDefault();
              adminApi.createDimension(draft).then(
                () => {
                  setDraft({ key: '', label: '' });
                  changed();
                },
                (err: unknown) => setError(UiError.from(err)),
              );
            }}
          >
            <label className={styles.field}>
              Key
              <input
                value={draft.key}
                placeholder="e.g. party_role"
                onChange={(e) => setDraft({ ...draft, key: e.target.value })}
              />
            </label>
            <label className={styles.field}>
              Label
              <input
                value={draft.label}
                onChange={(e) => setDraft({ ...draft, label: e.target.value })}
              />
            </label>
            <button type="submit" className={styles.button} disabled={!draft.key || !draft.label}>
              Add dimension
            </button>
          </form>
        </>
      )}
    </>
  );
}
