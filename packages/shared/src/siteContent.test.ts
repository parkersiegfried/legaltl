import { describe, expect, it } from 'vitest';
import { DEFAULT_SITE_CONTENT } from './messages';
import {
  resolveWikiDemo,
  siteContentSchema,
  TUTORIAL_STEP_KEYS,
  type SiteContent,
  type WikiDemoPage,
} from './siteContent';

const withWikiDemo = (wikiDemo: Partial<SiteContent['tutorial']['wikiDemo']>): unknown => ({
  ...DEFAULT_SITE_CONTENT,
  tutorial: {
    ...DEFAULT_SITE_CONTENT.tutorial,
    wikiDemo: { ...DEFAULT_SITE_CONTENT.tutorial.wikiDemo, ...wikiDemo },
  },
});

describe('siteContentSchema', () => {
  it('accepts the placeholder defaults, which are bracketed placeholders with no wiki page', () => {
    expect(siteContentSchema.parse(DEFAULT_SITE_CONTENT)).toEqual(DEFAULT_SITE_CONTENT);
    expect(DEFAULT_SITE_CONTENT.landing.headline).toBe('[LANDING_HEADLINE]');
    expect(Object.keys(DEFAULT_SITE_CONTENT.tutorial.steps)).toEqual([...TUTORIAL_STEP_KEYS]);
    expect(DEFAULT_SITE_CONTENT.tutorial.wikiDemo.pageId).toBeNull();
  });

  it('accepts a page with or without a section', () => {
    expect(siteContentSchema.safeParse(withWikiDemo({ pageId: 3 })).success).toBe(true);
    expect(
      siteContentSchema.safeParse(withWikiDemo({ pageId: 3, sectionAnchor: 'intro' })).success,
    ).toBe(true);
  });

  it.each<[string, unknown]>([
    ['a section without a page', withWikiDemo({ sectionAnchor: 'intro' })],
    ['a non-positive page id', withWikiDemo({ pageId: 0 })],
    ['an empty demo question', withWikiDemo({ question: '  ' })],
    [
      'an empty headline',
      { ...DEFAULT_SITE_CONTENT, landing: { ...DEFAULT_SITE_CONTENT.landing, headline: '' } },
    ],
    ['an unknown field', { ...DEFAULT_SITE_CONTENT, extra: 1 }],
    [
      'a missing step',
      {
        ...DEFAULT_SITE_CONTENT,
        tutorial: {
          ...DEFAULT_SITE_CONTENT.tutorial,
          steps: { ...DEFAULT_SITE_CONTENT.tutorial.steps, wiki: undefined },
        },
      },
    ],
  ])('rejects %s', (_name, value) => {
    expect(siteContentSchema.safeParse(value).success).toBe(false);
  });
});

describe('resolveWikiDemo', () => {
  const page: WikiDemoPage = {
    slug: 'severability',
    title: 'Severability',
    status: 'published',
    bodyMd: '# Severability\n\n## In employment contracts\n\nText.\n',
  };

  it('is skipped when no page is chosen', () => {
    expect(resolveWikiDemo({ pageId: null, sectionAnchor: null }, page)).toEqual({
      status: 'none',
      target: null,
    });
  });

  it.each<[string, WikiDemoPage | undefined]>([
    ['deleted', undefined],
    ['unpublished', { ...page, status: 'draft' }],
  ])('is skipped when the page was %s', (_name, current) => {
    expect(resolveWikiDemo({ pageId: 1, sectionAnchor: null }, current)).toEqual({
      status: 'page_unavailable',
      target: null,
    });
  });

  it('opens the page top when no section is chosen', () => {
    expect(resolveWikiDemo({ pageId: 1, sectionAnchor: null }, page)).toEqual({
      status: 'ok',
      target: {
        slug: 'severability',
        title: 'Severability',
        bodyMd: page.bodyMd,
        sectionAnchor: null,
      },
    });
  });

  it('opens the chosen section when its heading exists', () => {
    const result = resolveWikiDemo({ pageId: 1, sectionAnchor: 'in-employment-contracts' }, page);
    expect(result.status).toBe('ok');
    expect(result.target?.sectionAnchor).toBe('in-employment-contracts');
  });

  it('opens the page top, flagged section_missing, when the heading was renamed', () => {
    const result = resolveWikiDemo({ pageId: 1, sectionAnchor: 'old-heading' }, page);
    expect(result.status).toBe('section_missing');
    expect(result.target).toMatchObject({ slug: 'severability', sectionAnchor: null });
  });

  it('only counts H2 headings as sections', () => {
    const result = resolveWikiDemo({ pageId: 1, sectionAnchor: 'severability' }, page);
    expect(result.status).toBe('section_missing');
  });
});
