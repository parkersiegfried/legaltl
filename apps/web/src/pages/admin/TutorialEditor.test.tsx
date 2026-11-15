import {
  DEFAULT_SITE_CONTENT,
  type AdminPageList,
  type AdminSiteContentResponse,
  type Section,
  type WikiDemoSelection,
  type WikiDemoStatus,
} from '@legaltl/shared';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { describe, expect, it } from 'vitest';
import type { Load } from '../../lib/useLoad';
import {
  savedWikiDemoWarning,
  ThirdButtonFields,
  TutorialForm,
  WikiDemoFields,
  wikiDemoProblems,
} from './TutorialEditor';

const pages: AdminPageList['pages'] = [
  {
    id: 1,
    slug: 'severability',
    title: 'Severability',
    scope: 'clause',
    status: 'published',
    tags: [],
    updatedAt: 0,
  },
  {
    id: 2,
    slug: 'leases',
    title: 'Residential leases',
    scope: 'general',
    status: 'published',
    tags: [],
    updatedAt: 0,
  },
];
const sections: Section[] = [
  { anchor: 'overview', heading: 'Overview' },
  { anchor: 'in-employment-contracts', heading: 'In employment contracts' },
];

const selection = (patch: Partial<WikiDemoSelection> = {}): WikiDemoSelection => ({
  question: 'What is severability?',
  pageId: 1,
  sectionAnchor: null,
  ...patch,
});

const renderFields = (value: WikiDemoSelection, loaded: Load<Section[]>) =>
  renderToStaticMarkup(
    <MemoryRouter>
      <WikiDemoFields value={value} onChange={() => {}} pages={pages} sections={loaded} />
    </MemoryRouter>,
  );

const renderForm = (saved: AdminSiteContentResponse) =>
  renderToStaticMarkup(
    <MemoryRouter>
      <TutorialForm saved={saved} pages={pages} disclaimerMd="Edited **demo** disclaimer." />
    </MemoryRouter>,
  );

describe('wikiDemoProblems', () => {
  it.each<[string, Partial<WikiDemoSelection>, Section[] | null, boolean, boolean]>([
    ['no page', { pageId: null }, null, false, false],
    ['a published page', {}, sections, false, false],
    ['a page that is no longer published', { pageId: 9 }, null, true, false],
    ['an existing section', { sectionAnchor: 'overview' }, sections, false, false],
    ['a section whose heading is gone', { sectionAnchor: 'gone' }, sections, false, true],
    ['a section, while headings load', { sectionAnchor: 'gone' }, null, false, false],
  ])('%s', (_name, patch, loaded, pageUnavailable, sectionMissing) => {
    expect(wikiDemoProblems(selection(patch), pages, loaded)).toEqual({
      pageUnavailable,
      sectionMissing,
    });
  });
});

describe('savedWikiDemoWarning', () => {
  it.each<[WikiDemoStatus, RegExp | null]>([
    ['none', null],
    ['ok', null],
    ['page_unavailable', /skips that demo/],
    ['section_missing', /opens the page at the top/],
  ])('%s', (status, expected) => {
    const warning = savedWikiDemoWarning(status);
    if (expected === null) expect(warning).toBeNull();
    else expect(warning).toMatch(expected);
  });
});

describe('WikiDemoFields', () => {
  it('lists the published pages and the chosen page’s sections', () => {
    const html = renderFields(selection({ sectionAnchor: 'overview' }), {
      status: 'ok',
      data: sections,
    });
    expect(html).toContain('>Severability</option>');
    expect(html).toContain('>Residential leases</option>');
    expect(html).toContain('>None (skip this demo)</option>');
    expect(html).toContain('<option value="overview" selected="">Overview</option>');
    expect(html).toContain('>In employment contracts</option>');
    expect(html).not.toContain('role="alert"');
  });

  it('says the demo is skipped when no page is chosen, with the section picker disabled', () => {
    const html = renderFields(selection({ pageId: null }), { status: 'ok', data: [] });
    expect(html).toContain('the tutorial skips this demo');
    expect(html).toMatch(/<select disabled="">\s*<option value="" selected="">Top of the page/);
  });

  it('warns about a page that is no longer published and keeps it visible as the choice', () => {
    const html = renderFields(selection({ pageId: 9 }), { status: 'ok', data: [] });
    expect(html).toContain('<option value="9" selected="">Unavailable page (#9)</option>');
    expect(html).toContain('no longer published');
  });

  it('warns about a section whose heading is gone', () => {
    const html = renderFields(selection({ sectionAnchor: 'gone' }), {
      status: 'ok',
      data: sections,
    });
    expect(html).toContain('<option value="gone" selected="">Missing section (#gone)</option>');
    expect(html).toContain('heading is no longer in the page');
  });

  it('shows sections as loading until the chosen page’s headings arrive', () => {
    const html = renderFields(selection(), { status: 'loading' });
    expect(html).toContain('Loading sections…');
    expect(html).not.toContain('role="alert"');
  });
});

describe('TutorialForm', () => {
  const saved = (wikiDemoStatus: WikiDemoStatus = 'none'): AdminSiteContentResponse => ({
    content: DEFAULT_SITE_CONTENT,
    wikiDemoStatus,
  });

  it('shows every field with a live preview, including the demo answer’s disclaimer', () => {
    const html = renderForm(saved());
    for (const placeholder of [
      '[LANDING_HEADLINE]',
      '[LANDING_TRANSLATOR_BUTTON]',
      '[LANDING_TUTORIAL_BUTTON]',
      '[TUTORIAL_STEP_5_TITLE]',
      '[TUTORIAL_GENERATED_DEMO_QUESTION]',
      '[TUTORIAL_WIKI_DEMO_QUESTION]',
    ]) {
      expect(html).toContain(`value="${placeholder}"`);
    }
    // Each Markdown field appears in its textarea and again in its preview.
    for (const placeholder of ['[LANDING_INTRO]', '[LANDING_FOOTER]', '[TUTORIAL_STEP_1_BODY]']) {
      expect(html.split(placeholder)).toHaveLength(3);
    }
    expect(html).toContain('aria-label="Answer preview"');
    expect(html).toContain('Edited <strong>demo</strong> disclaimer.');
    expect(html).toContain('Step 4: Answers from the wiki (right sidebar)');
  });

  it.each<[WikiDemoStatus, string]>([
    ['page_unavailable', 'skips that demo'],
    ['section_missing', 'opens the page at the top'],
  ])('warns when the live wiki demo is %s', (status, text) => {
    expect(renderForm(saved(status))).toContain(text);
    expect(renderForm(saved('ok'))).not.toContain(text);
  });
});

describe('ThirdButtonFields', () => {
  const render = (label: string, link: string) =>
    renderToStaticMarkup(<ThirdButtonFields label={label} link={link} onChange={() => {}} />);

  it('shows both fields with no warning when both are empty or both valid', () => {
    const empty = render('', '');
    expect(empty).toContain('Third button (optional)');
    expect(empty).toContain('Third button link');
    expect(empty).not.toContain('role="alert"');
    expect(render('Wiki', '/wiki')).not.toContain('role="alert"');
  });

  it.each([
    ['Wiki', '', 'needs a link'],
    ['', '/wiki', 'needs a label'],
    ['Wiki', 'javascript:alert(1)', 'app path'],
  ])('warns about label %j with link %j', (label, link, text) => {
    expect(render(label, link)).toMatch(new RegExp(`role="alert">[^<]*${text}`));
  });

  it('disables Save on the form while the button cannot be saved', () => {
    const content = {
      ...DEFAULT_SITE_CONTENT,
      landing: { ...DEFAULT_SITE_CONTENT.landing, thirdButtonLabel: 'Wiki' },
    };
    const html = renderForm({ content, wikiDemoStatus: 'none' });
    expect(html).toMatch(/<button type="submit"[^>]*disabled=""/);
    expect(renderForm({ content: DEFAULT_SITE_CONTENT, wikiDemoStatus: 'none' })).not.toMatch(
      /<button type="submit"[^>]*disabled=""/,
    );
  });
});
