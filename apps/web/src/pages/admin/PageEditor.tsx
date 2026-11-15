import {
  findOrphanedAnchors,
  PAGE_STATUSES,
  pageSlugFromTitle,
  parseSections,
  SCOPES,
  type AdminPage,
  type AdminVocabulary,
  type PageInput,
  type SectionTags,
} from '@legaltl/shared';
import { useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useNavigate, useParams } from 'react-router';
import { TagPicker } from '../../components/TagPicker';
import { WikiRenderer } from '../../components/WikiRenderer';
import { UiError } from '../../lib/api';
import { adminApi } from '../../lib/adminApi';
import { useLoad } from '../../lib/useLoad';
import { AdminError } from './AdminError';
import styles from './Admin.module.css';

const NEW_PAGE: PageInput = {
  slug: '',
  title: '',
  scope: 'clause',
  status: 'draft',
  bodyMd: '',
  tags: [],
  sectionTags: {},
};

/** /admin/pages/new and /admin/pages/:id: the wiki page editor (§9). */
export function PageEditor() {
  const { id } = useParams();
  const pageId = id === undefined ? null : Number(id);
  const { state } = useLoad(`editor:${id ?? 'new'}`, async () => ({
    vocabulary: await adminApi.vocabulary(),
    page: pageId === null ? null : await adminApi.page(pageId),
    messages: await adminApi.messages(),
  }));
  if (state.status === 'loading') return <p>Loading…</p>;
  if (state.status === 'error') return <AdminError error={state.error} />;
  return (
    <EditorForm
      key={id ?? 'new'}
      page={state.data.page}
      vocabulary={state.data.vocabulary}
      wikiDisclaimerMd={state.data.messages.wikiDisclaimerMd}
    />
  );
}

/** Drop empty lists so the saved section tags are exactly the tagged anchors. */
function nonEmpty(sectionTags: SectionTags): SectionTags {
  return Object.fromEntries(Object.entries(sectionTags).filter(([, refs]) => refs.length > 0));
}

/**
 * A record's own value for a key. Anchors come from headings, so a heading such as
 * "## Constructor" must not read inherited properties of plain objects.
 */
function own<T>(record: Record<string, T>, key: string): T | undefined {
  return Object.hasOwn(record, key) ? record[key] : undefined;
}

/**
 * A heading whose anchor is "__proto__" cannot carry section tags: section tags travel as a JSON
 * object keyed by anchor, and that key is refused (it would change the object's prototype).
 */
const UNTAGGABLE_ANCHOR = '__proto__';

/** Router state passed to the editor when it opens a page just created. */
interface EditorLocationState {
  /** The confirmation after creating the page here. */
  saved?: string;
  /** After promoting an audit record: its tags that no longer exist, so were not added. */
  droppedTags?: string[];
}

export function EditorForm({
  page: loaded,
  vocabulary,
  wikiDisclaimerMd,
}: {
  page: AdminPage | null;
  vocabulary: AdminVocabulary;
  /** The current wiki disclaimer (§10), shown above the preview as readers see it. */
  wikiDisclaimerMd: string;
}) {
  const navigate = useNavigate();
  const location = useLocation();
  /** The page as last loaded or saved: the header, wiki link and delete prompt follow it. */
  const [page, setPage] = useState(loaded);
  const [form, setForm] = useState<PageInput>(() =>
    page
      ? {
          slug: page.slug,
          title: page.title,
          scope: page.scope,
          status: page.status,
          bodyMd: page.bodyMd,
          tags: page.tags,
          sectionTags: page.sectionTags,
        }
      : NEW_PAGE,
  );
  const [slugEdited, setSlugEdited] = useState(page !== null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<UiError | null>(null);
  const [saved, setSaved] = useState<string | null>(
    () => (location.state as EditorLocationState | null)?.saved ?? null,
  );
  const [droppedTags] = useState(
    () => (location.state as EditorLocationState | null)?.droppedTags ?? [],
  );
  // The notices are for this visit only: clear them from history so a reload or Back does not
  // show them again, out of date.
  useEffect(() => {
    if (location.state !== null) {
      void navigate(
        { pathname: location.pathname, search: location.search, hash: location.hash },
        { replace: true, state: null },
      );
    }
  }, [location, navigate]);
  const [remapTarget, setRemapTarget] = useState<Record<string, string>>({});

  const sections = useMemo(() => parseSections(form.bodyMd), [form.bodyMd]);
  const tagged = nonEmpty(form.sectionTags);
  const orphaned = findOrphanedAnchors(form.bodyMd, Object.keys(tagged));

  const update = (patch: Partial<PageInput>) => {
    setForm((prev) => ({ ...prev, ...patch }));
    setSaved(null);
  };
  const setSectionTags = (anchor: string, refs: string[]) =>
    update({ sectionTags: { ...form.sectionTags, [anchor]: refs } });
  const removeAnchor = (anchor: string) => {
    const next = { ...form.sectionTags };
    delete next[anchor];
    update({ sectionTags: next });
  };
  const remap = (from: string, to: string) => {
    const merged = [
      ...new Set([...(own(form.sectionTags, to) ?? []), ...(own(form.sectionTags, from) ?? [])]),
    ];
    const next = { ...form.sectionTags, [to]: merged.sort() };
    delete next[from];
    update({ sectionTags: next });
  };

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      const input = { ...form, sectionTags: nonEmpty(form.sectionTags) };
      const result = page
        ? await adminApi.updatePage(page.id, input)
        : await adminApi.createPage(input);
      const notice = `Saved ${new Date(result.updatedAt).toLocaleTimeString()}.`;
      if (page) {
        setPage(result);
        setSaved(notice);
      } else {
        const state: EditorLocationState = { saved: notice };
        void navigate(`/admin/pages/${result.id}`, { replace: true, state });
      }
    } catch (err) {
      setError(UiError.from(err));
    } finally {
      setSaving(false);
    }
  };

  const remove = async () => {
    if (!page || !window.confirm(`Delete "${page.title}"? This cannot be undone.`)) return;
    try {
      await adminApi.deletePage(page.id);
      void navigate('/admin/pages');
    } catch (err) {
      setError(UiError.from(err));
    }
  };

  return (
    <>
      <p>
        <Link to="/admin/pages">← Pages</Link>
      </p>
      <h1>{page ? `Edit: ${page.title}` : 'New page'}</h1>
      {page?.sourceAuditId != null && (
        <p className={styles.muted}>
          Promoted from{' '}
          <Link to={`/admin/audit/${page.sourceAuditId}`}>audit record #{page.sourceAuditId}</Link>.
        </p>
      )}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <div className={styles.toolbar}>
          <label className={styles.field}>
            Title
            <input
              value={form.title}
              size={40}
              onChange={(e) =>
                update({
                  title: e.target.value,
                  ...(!slugEdited && { slug: pageSlugFromTitle(e.target.value) }),
                })
              }
            />
          </label>
          <label className={styles.field}>
            Slug
            <input
              value={form.slug}
              size={30}
              onChange={(e) => {
                setSlugEdited(true);
                update({ slug: e.target.value });
              }}
            />
          </label>
          <label className={styles.field}>
            Scope
            <select
              value={form.scope}
              onChange={(e) => update({ scope: e.target.value as PageInput['scope'] })}
            >
              {SCOPES.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </label>
          <label className={styles.field}>
            Status
            <select
              value={form.status}
              onChange={(e) => update({ status: e.target.value as PageInput['status'] })}
            >
              {PAGE_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </label>
          <button type="submit" className={styles.button} disabled={saving || orphaned.length > 0}>
            {saving ? 'Saving…' : 'Save'}
          </button>
          {page && (
            <button
              type="button"
              className={`${styles.button} ${styles.danger}`}
              onClick={() => void remove()}
            >
              Delete
            </button>
          )}
          {page?.status === 'published' && (
            <a href={`/wiki/${page.slug}`} target="_blank" rel="noopener">
              View in wiki
            </a>
          )}
        </div>
        {saved && <p className={styles.notice}>{saved}</p>}
        {droppedTags.length > 0 && (
          <p className={styles.warning}>
            Not added from the audit record, because these tags are no longer in the vocabulary
            (deleted or renamed): {droppedTags.join(', ')}.
          </p>
        )}
        {error && <AdminError error={error} keepPage />}

        {orphaned.length > 0 && (
          <div className={styles.warning} role="alert">
            <p>
              <strong>Section tags point at headings that are no longer in the page.</strong> A
              heading was renamed or removed. Remap each to a current heading or remove it before
              saving.
            </p>
            {orphaned.map((anchor) => (
              <div key={anchor} className={styles.toolbar}>
                <span>
                  <code>#{anchor}</code>: {own(tagged, anchor)?.join(', ')}
                </span>
                <select
                  aria-label={`Remap #${anchor} to`}
                  value={own(remapTarget, anchor) ?? ''}
                  onChange={(e) => setRemapTarget({ ...remapTarget, [anchor]: e.target.value })}
                >
                  <option value="">Remap to…</option>
                  {sections
                    .filter((s) => s.anchor !== UNTAGGABLE_ANCHOR)
                    .map((s) => (
                      <option key={s.anchor} value={s.anchor}>
                        {s.heading}
                      </option>
                    ))}
                </select>
                <button
                  type="button"
                  className={`${styles.button} ${styles.secondary}`}
                  disabled={!own(remapTarget, anchor)}
                  onClick={() => remap(anchor, own(remapTarget, anchor)!)}
                >
                  Remap
                </button>
                <button
                  type="button"
                  className={`${styles.button} ${styles.danger}`}
                  onClick={() => removeAnchor(anchor)}
                >
                  Remove
                </button>
              </div>
            ))}
          </div>
        )}

        <h2>Page tags</h2>
        <TagPicker
          label="Page tags"
          vocabulary={vocabulary}
          value={form.tags}
          onChange={(tags) => update({ tags })}
        />

        <div className={styles.editor}>
          <div>
            <h2>Markdown</h2>
            <textarea
              className={styles.body}
              aria-label="Page body (Markdown)"
              value={form.bodyMd}
              onChange={(e) => update({ bodyMd: e.target.value })}
            />
          </div>
          <div>
            <h2>Preview</h2>
            <div className={styles.preview}>
              <h1>{form.title || 'Untitled'}</h1>
              <WikiRenderer disclaimerMd={wikiDisclaimerMd} markdown={form.bodyMd} />
            </div>
          </div>
        </div>

        <h2>Sections</h2>
        <p className={styles.muted}>
          Each H2 heading (<code>## Heading</code>) is a section. A section's tags are added to the
          page tags when matching, so a section can serve more specific requests.
        </p>
        {sections.length === 0 && <p className={styles.muted}>No H2 headings yet.</p>}
        {sections.map((section) => (
          <div key={section.anchor} className={styles.section}>
            <strong>{section.heading}</strong>{' '}
            <code className={styles.muted}>#{section.anchor}</code>
            {section.anchor === UNTAGGABLE_ANCHOR ? (
              <p className={styles.muted}>
                This heading cannot have section tags. Rename it to tag this section.
              </p>
            ) : (
              <TagPicker
                label={`Tags for section ${section.heading}`}
                vocabulary={vocabulary}
                value={own(form.sectionTags, section.anchor) ?? []}
                onChange={(refs) => setSectionTags(section.anchor, refs)}
              />
            )}
          </div>
        ))}
      </form>
    </>
  );
}
