import {
  parseSections,
  thirdButtonProblem,
  TUTORIAL_STEP_KEYS,
  type AdminPageList,
  type AdminSiteContentResponse,
  type Section,
  type SiteContent,
  type TutorialStepKey,
  type WikiDemoSelection,
  type WikiDemoStatus,
} from '@legaltl/shared';
import { useState } from 'react';
import { Link } from 'react-router';
import { WikiRenderer } from '../../components/WikiRenderer';
import { UiError } from '../../lib/api';
import { adminApi } from '../../lib/adminApi';
import { TUTORIAL_STEP_NAMES } from '../../lib/tutorialSteps';
import { useLoad, type Load } from '../../lib/useLoad';
import { AdminError } from './AdminError';
import styles from './Admin.module.css';

type PublishedPage = AdminPageList['pages'][number];

/** /admin/tutorial: the landing page and tutorial text (§12.5). Saving makes it live. */
export function TutorialEditor() {
  const { state } = useLoad('tutorial-editor', async () => ({
    saved: await adminApi.siteContent(),
    pages: (await adminApi.pages({ status: 'published' })).pages,
    messages: await adminApi.messages(),
  }));
  if (state.status === 'loading') return <p>Loading…</p>;
  if (state.status === 'error') return <AdminError error={state.error} />;
  return (
    <TutorialForm
      saved={state.data.saved}
      pages={state.data.pages}
      disclaimerMd={state.data.messages.disclaimerMd}
    />
  );
}

/** Why the live tutorial's wiki demo is not as chosen, or null when it is (§12.4). */
export function savedWikiDemoWarning(status: WikiDemoStatus): string | null {
  switch (status) {
    case 'page_unavailable':
      return (
        'The wiki page chosen for the step 4 demo has been unpublished or deleted, so the ' +
        'tutorial currently skips that demo. Choose another published page and save.'
      );
    case 'section_missing':
      return (
        'The section chosen for the step 4 demo no longer exists (its heading was renamed or ' +
        'removed), so the demo currently opens the page at the top. Choose a section again and save.'
      );
    case 'none':
    case 'ok':
      return null;
  }
}

/**
 * Problems with the wiki demo as currently chosen in the form, which the server would refuse to
 * save. `sections` is null while the chosen page's headings are loading.
 */
export function wikiDemoProblems(
  selection: Pick<WikiDemoSelection, 'pageId' | 'sectionAnchor'>,
  pages: readonly PublishedPage[],
  sections: readonly Section[] | null,
): { pageUnavailable: boolean; sectionMissing: boolean } {
  const pageUnavailable =
    selection.pageId !== null && !pages.some((p) => p.id === selection.pageId);
  const sectionMissing =
    !pageUnavailable &&
    selection.sectionAnchor !== null &&
    sections !== null &&
    !sections.some((s) => s.anchor === selection.sectionAnchor);
  return { pageUnavailable, sectionMissing };
}

function TextField({
  label,
  value,
  onChange,
  size = 50,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  size?: number;
}) {
  return (
    <label className={styles.field}>
      {label}
      <input value={value} size={size} onChange={(e) => onChange(e.target.value)} />
    </label>
  );
}

/**
 * The landing page's optional third button (§12.5): label and link, with the reason it cannot be
 * saved yet (only one of the two set, or a link that is not an app path or http(s) URL).
 */
export function ThirdButtonFields({
  label,
  link,
  onChange,
}: {
  label: string;
  link: string;
  onChange: (patch: { thirdButtonLabel?: string; thirdButtonLink?: string }) => void;
}) {
  const problem = thirdButtonProblem(label, link);
  return (
    <>
      <div className={styles.toolbar}>
        <TextField
          label="Third button (optional)"
          value={label}
          onChange={(thirdButtonLabel) => onChange({ thirdButtonLabel })}
          size={30}
        />
        <TextField
          label="Third button link"
          value={link}
          onChange={(thirdButtonLink) => onChange({ thirdButtonLink })}
          size={40}
        />
      </div>
      <p className={styles.muted}>
        Leave both empty to hide the button. The link is an app path such as /wiki, or an http(s)://
        address, which opens in a new tab.
      </p>
      {problem && (
        <p className={styles.warning} role="alert">
          {problem}
        </p>
      )}
    </>
  );
}

/** A Markdown textarea with its live preview beside it. */
function MarkdownField({
  label,
  value,
  onChange,
  disclaimerMd,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  /** Shown above the preview as the real answer would show it (edited in the Messages tab). */
  disclaimerMd?: string;
}) {
  return (
    <div className={`${styles.editor} ${styles.markdownRow}`}>
      <label className={styles.field}>
        {label} (Markdown)
        <textarea
          className={styles.markdownField}
          value={value}
          onChange={(e) => onChange(e.target.value)}
        />
      </label>
      <div className={styles.field}>
        Preview
        <div className={styles.preview} aria-label={`${label} preview`}>
          <WikiRenderer disclaimerMd={disclaimerMd ?? null} markdown={value} />
        </div>
      </div>
    </div>
  );
}

export interface WikiDemoFieldsProps {
  value: WikiDemoSelection;
  onChange: (value: WikiDemoSelection) => void;
  pages: readonly PublishedPage[];
  /** The chosen page's H2 sections. */
  sections: Load<Section[]>;
}

/** Step 4: the question, and the published page (plus optional section) that it opens. */
export function WikiDemoFields({ value, onChange, pages, sections }: WikiDemoFieldsProps) {
  const loaded = sections.status === 'ok' ? sections.data : null;
  const problems = wikiDemoProblems(value, pages, loaded);
  return (
    <>
      <div className={styles.toolbar}>
        <TextField
          label="Question typed into the chat"
          value={value.question}
          onChange={(question) => onChange({ ...value, question })}
          size={60}
        />
      </div>
      <div className={styles.toolbar}>
        <label className={styles.field}>
          Wiki page that opens in the sidebar
          <select
            value={value.pageId ?? ''}
            onChange={(e) =>
              onChange({
                ...value,
                pageId: e.target.value === '' ? null : Number(e.target.value),
                sectionAnchor: null,
              })
            }
          >
            <option value="">None (skip this demo)</option>
            {problems.pageUnavailable && (
              <option value={value.pageId ?? ''}>Unavailable page (#{value.pageId})</option>
            )}
            {pages.map((p) => (
              <option key={p.id} value={p.id}>
                {p.title}
              </option>
            ))}
          </select>
        </label>
        <label className={styles.field}>
          Section to scroll to
          <select
            value={value.sectionAnchor ?? ''}
            disabled={value.pageId === null || problems.pageUnavailable || loaded === null}
            onChange={(e) =>
              onChange({ ...value, sectionAnchor: e.target.value === '' ? null : e.target.value })
            }
          >
            <option value="">Top of the page</option>
            {problems.sectionMissing && (
              <option value={value.sectionAnchor ?? ''}>
                Missing section (#{value.sectionAnchor})
              </option>
            )}
            {(loaded ?? []).map((s) => (
              <option key={s.anchor} value={s.anchor}>
                {s.heading}
              </option>
            ))}
          </select>
        </label>
        {sections.status === 'loading' && value.pageId !== null && !problems.pageUnavailable && (
          <span className={styles.muted}>Loading sections…</span>
        )}
      </div>
      {sections.status === 'error' && <AdminError error={sections.error} keepPage />}
      {value.pageId === null && (
        <p className={styles.muted}>No page chosen, so the tutorial skips this demo.</p>
      )}
      {problems.pageUnavailable && (
        <p className={styles.warning} role="alert">
          This page is no longer published (or was deleted). Choose a published page, or None,
          before saving.
        </p>
      )}
      {problems.sectionMissing && (
        <p className={styles.warning} role="alert">
          This section&apos;s heading is no longer in the page. Choose another section, or the top
          of the page, before saving.
        </p>
      )}
    </>
  );
}

export function TutorialForm({
  saved: initial,
  pages,
  disclaimerMd,
}: {
  saved: AdminSiteContentResponse;
  pages: readonly PublishedPage[];
  /** The current generated-explanation disclaimer (§10), shown above the step 3 answer preview. */
  disclaimerMd: string;
}) {
  const [saved, setSaved] = useState(initial);
  const [form, setForm] = useState<SiteContent>(initial.content);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<UiError | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const { wikiDemo } = form.tutorial;
  const published = wikiDemo.pageId !== null && pages.some((p) => p.id === wikiDemo.pageId);
  const { state: sections } = useLoad(
    `sections:${published ? wikiDemo.pageId : 'none'}`,
    async () =>
      published && wikiDemo.pageId !== null
        ? parseSections((await adminApi.page(wikiDemo.pageId)).bodyMd)
        : [],
  );
  const problems = wikiDemoProblems(
    wikiDemo,
    pages,
    sections.status === 'ok' ? sections.data : null,
  );
  const blocked =
    problems.pageUnavailable ||
    problems.sectionMissing ||
    thirdButtonProblem(form.landing.thirdButtonLabel, form.landing.thirdButtonLink) !== null;

  const update = (next: SiteContent) => {
    setForm(next);
    setNotice(null);
  };
  const setLanding = (patch: Partial<SiteContent['landing']>) =>
    update({ ...form, landing: { ...form.landing, ...patch } });
  const setTutorial = (patch: Partial<SiteContent['tutorial']>) =>
    update({ ...form, tutorial: { ...form.tutorial, ...patch } });
  const setStep = (
    key: TutorialStepKey,
    patch: Partial<SiteContent['tutorial']['steps']['welcome']>,
  ) =>
    setTutorial({
      steps: { ...form.tutorial.steps, [key]: { ...form.tutorial.steps[key], ...patch } },
    });

  const save = async () => {
    setSaving(true);
    setError(null);
    try {
      const result = await adminApi.saveSiteContent(form);
      setSaved(result);
      setForm(result.content);
      setNotice(`Saved ${new Date().toLocaleTimeString()}. The changes are live.`);
    } catch (err) {
      setError(UiError.from(err));
    } finally {
      setSaving(false);
    }
  };

  const savedWarning = savedWikiDemoWarning(saved.wikiDemoStatus);
  const saveButton = (
    <button type="submit" className={styles.button} disabled={saving || blocked}>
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
      <h1>Landing page and tutorial</h1>
      <div className={styles.toolbar}>
        {saveButton}
        <a href="/" target="_blank" rel="noopener">
          View landing page
        </a>
        <a href="/tutorial" target="_blank" rel="noopener">
          View tutorial
        </a>
      </div>
      <p className={styles.muted}>
        Saving makes the changes live immediately. The disclaimers shown with the demo answers are
        added by the app and are edited in the <Link to="/admin/messages">Messages</Link> tab.
      </p>
      {notice && <p className={styles.notice}>{notice}</p>}
      {error && <AdminError error={error} keepPage />}
      {savedWarning && (
        <p className={styles.warning} role="alert">
          {savedWarning}
        </p>
      )}

      <h2>Landing page</h2>
      <div className={styles.toolbar}>
        <TextField
          label="Headline"
          value={form.landing.headline}
          onChange={(headline) => setLanding({ headline })}
          size={60}
        />
      </div>
      <p className={styles.muted}>
        Wrap words in *asterisks* to show them in the italic accent face; \* is a plain asterisk.
      </p>
      <MarkdownField
        label="Intro"
        value={form.landing.introMd}
        onChange={(introMd) => setLanding({ introMd })}
      />
      <div className={styles.toolbar}>
        <TextField
          label="Translator button"
          value={form.landing.translatorButtonLabel}
          onChange={(translatorButtonLabel) => setLanding({ translatorButtonLabel })}
          size={30}
        />
        <TextField
          label="Tutorial button"
          value={form.landing.tutorialButtonLabel}
          onChange={(tutorialButtonLabel) => setLanding({ tutorialButtonLabel })}
          size={30}
        />
      </div>
      <ThirdButtonFields
        label={form.landing.thirdButtonLabel}
        link={form.landing.thirdButtonLink}
        onChange={setLanding}
      />
      <MarkdownField
        label="Footer"
        value={form.landing.footerMd}
        onChange={(footerMd) => setLanding({ footerMd })}
      />

      <h2>Tutorial steps</h2>
      {TUTORIAL_STEP_KEYS.map((key, i) => (
        <section key={key} className={styles.section}>
          <h3>
            Step {i + 1}: {TUTORIAL_STEP_NAMES[key]}
          </h3>
          <div className={styles.toolbar}>
            <TextField
              label="Title"
              value={form.tutorial.steps[key].title}
              onChange={(title) => setStep(key, { title })}
            />
          </div>
          <MarkdownField
            label="Text"
            value={form.tutorial.steps[key].bodyMd}
            onChange={(bodyMd) => setStep(key, { bodyMd })}
          />
        </section>
      ))}

      <h2>Step 3 demo: an explanation in the chat</h2>
      <div className={styles.toolbar}>
        <TextField
          label="Question typed into the chat"
          value={form.tutorial.generatedDemo.question}
          onChange={(question) =>
            setTutorial({ generatedDemo: { ...form.tutorial.generatedDemo, question } })
          }
          size={60}
        />
      </div>
      <MarkdownField
        label="Answer"
        value={form.tutorial.generatedDemo.answerMd}
        disclaimerMd={disclaimerMd}
        onChange={(answerMd) =>
          setTutorial({ generatedDemo: { ...form.tutorial.generatedDemo, answerMd } })
        }
      />

      <h2>Step 4 demo: a wiki page in the sidebar</h2>
      <WikiDemoFields
        value={wikiDemo}
        onChange={(next) => setTutorial({ wikiDemo: next })}
        pages={pages}
        sections={sections}
      />

      <div className={styles.toolbar}>{saveButton}</div>
    </form>
  );
}
