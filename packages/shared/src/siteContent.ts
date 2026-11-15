import { z } from 'zod';
import { parseSections } from './slug';

/**
 * Admin-editable landing page and tutorial text (§12). One shared copy, stored as JSON in the
 * `site_content` table; saving it in the admin Tutorial tab makes it live immediately. Until an
 * admin saves, `DEFAULT_SITE_CONTENT` (bracketed placeholders, messages.ts) is served.
 */

const shortText = z.string().trim().min(1).max(200);
const markdown = z.string().max(20_000);

/**
 * Whether `link` may be the landing page's third button target (§12.2): an app path starting with
 * `/` (but not `//`, which browsers read as another host), or an absolute http(s) URL. Backslashes,
 * whitespace and control characters are refused everywhere, since browsers rewrite `/\host` to
 * `//host` and strip some of them before navigating.
 */
export function isButtonLink(link: string): boolean {
  if (link === '' || /[\\\s]/.test(link)) return false;
  if ([...link].some((ch) => ch.charCodeAt(0) < 0x20 || ch.charCodeAt(0) === 0x7f)) return false;
  if (link.startsWith('/')) return !link.startsWith('//');
  // An absolute http(s) URL with a non-empty host.
  return /^https?:\/\/[^/?#:]+/i.test(link);
}

/** Whether the third button's link opens another site (in a new tab) rather than an app path. */
export const isExternalButtonLink = (link: string): boolean => /^https?:\/\//i.test(link);

/**
 * Why the third button's label and link cannot be saved, or null when they can: both empty (the
 * button is hidden), or a label with a valid link (§12.2). Shared by the schema and the admin tab.
 */
export function thirdButtonProblem(label: string, link: string): string | null {
  const hasLabel = label.trim() !== '';
  const hasLink = link.trim() !== '';
  if (!hasLabel && !hasLink) return null;
  if (!hasLabel) return 'The third button needs a label as well as a link.';
  if (!hasLink) return 'The third button needs a link as well as a label.';
  if (!isButtonLink(link.trim())) {
    return 'The third button\'s link must be an app path starting with "/" or an http(s):// address.';
  }
  return null;
}

export const landingContentSchema = z
  .strictObject({
    headline: shortText,
    introMd: markdown,
    translatorButtonLabel: shortText,
    tutorialButtonLabel: shortText,
    /** Optional third button (§12.2): hidden while both are empty. Missing in content saved
     * before the button existed, so they default to empty. */
    thirdButtonLabel: z.string().trim().max(200).default(''),
    thirdButtonLink: z.string().trim().max(2000).default(''),
    footerMd: markdown,
  })
  .superRefine((landing, ctx) => {
    const problem = thirdButtonProblem(landing.thirdButtonLabel, landing.thirdButtonLink);
    if (problem) {
      const path = landing.thirdButtonLabel === '' ? 'thirdButtonLabel' : 'thirdButtonLink';
      ctx.addIssue({ code: 'custom', message: problem, path: [path] });
    }
  });
export type LandingContent = z.infer<typeof landingContentSchema>;

/** The tutorial's five steps, in order (§12.3). Which area each step spotlights is fixed in code. */
export const TUTORIAL_STEP_KEYS = ['welcome', 'contract', 'chat', 'sidebar', 'wiki'] as const;
export type TutorialStepKey = (typeof TUTORIAL_STEP_KEYS)[number];

export const tutorialStepSchema = z.strictObject({ title: shortText, bodyMd: markdown });
export type TutorialStep = z.infer<typeof tutorialStepSchema>;

const stepsSchema = z.strictObject({
  welcome: tutorialStepSchema,
  contract: tutorialStepSchema,
  chat: tutorialStepSchema,
  sidebar: tutorialStepSchema,
  wiki: tutorialStepSchema,
} satisfies Record<TutorialStepKey, typeof tutorialStepSchema>);

/** Which wiki page (and optionally which H2 section) the tutorial's wiki demo opens. */
export const wikiDemoSelectionSchema = z
  .strictObject({
    question: z.string().trim().min(1).max(500),
    pageId: z.int().positive().nullable(),
    sectionAnchor: z.string().min(1).max(300).nullable(),
  })
  .refine((s) => s.pageId !== null || s.sectionAnchor === null, {
    message: 'A section can only be chosen together with a page.',
    path: ['sectionAnchor'],
  });
export type WikiDemoSelection = z.infer<typeof wikiDemoSelectionSchema>;

export const tutorialContentSchema = z.strictObject({
  steps: stepsSchema,
  /** Step 3: a chat question answered with a generated-style explanation. */
  generatedDemo: z.strictObject({
    question: z.string().trim().min(1).max(500),
    answerMd: z.string().trim().min(1).max(20_000),
  }),
  /** Step 4: a chat question that opens the chosen wiki page in the sidebar. */
  wikiDemo: wikiDemoSelectionSchema,
});
export type TutorialContent = z.infer<typeof tutorialContentSchema>;

/** GET/PUT /api/admin/site-content body, and the stored JSON. */
export const siteContentSchema = z.strictObject({
  landing: landingContentSchema,
  tutorial: tutorialContentSchema,
});
export type SiteContent = z.infer<typeof siteContentSchema>;

// --- Wiki demo resolution ---

export const WIKI_DEMO_STATUSES = [
  /** No page chosen: the wiki demo is skipped. */
  'none',
  /** The page is published and the section (if any) still exists. */
  'ok',
  /** The chosen page was deleted or unpublished: the wiki demo is skipped. */
  'page_unavailable',
  /** The chosen section's heading is gone: the demo opens the page at the top. */
  'section_missing',
] as const;
export type WikiDemoStatus = (typeof WIKI_DEMO_STATUSES)[number];

export interface WikiDemoPage {
  slug: string;
  title: string;
  status: 'draft' | 'published';
  bodyMd: string;
}

export interface ResolvedWikiDemo {
  status: WikiDemoStatus;
  /** What the demo shows, or null when the demo is skipped. */
  target: { slug: string; title: string; bodyMd: string; sectionAnchor: string | null } | null;
}

/**
 * Decide what the tutorial's wiki demo shows (§12.4). `page` is the page with the chosen id, or
 * undefined when it no longer exists. Pure, so the server and the admin tab agree.
 */
export function resolveWikiDemo(
  selection: Pick<WikiDemoSelection, 'pageId' | 'sectionAnchor'>,
  page: WikiDemoPage | undefined,
): ResolvedWikiDemo {
  if (selection.pageId === null) return { status: 'none', target: null };
  if (!page || page.status !== 'published') return { status: 'page_unavailable', target: null };
  const { slug, title, bodyMd } = page;
  const anchor = selection.sectionAnchor;
  if (anchor !== null && !parseSections(bodyMd).some((s) => s.anchor === anchor)) {
    return { status: 'section_missing', target: { slug, title, bodyMd, sectionAnchor: null } };
  }
  return { status: 'ok', target: { slug, title, bodyMd, sectionAnchor: anchor } };
}

// --- API responses ---

/** GET /api/admin/site-content: the stored content plus the wiki demo's current state. */
export const adminSiteContentResponseSchema = z.strictObject({
  content: siteContentSchema,
  wikiDemoStatus: z.enum(WIKI_DEMO_STATUSES),
});
export type AdminSiteContentResponse = z.infer<typeof adminSiteContentResponseSchema>;

/**
 * GET /api/site-content: what the landing page and tutorial show. Demo answers carry the same
 * code-inserted disclaimers as real answers (§5.4), as `disclaimerMd`. `wikiDemo` is null when the demo is skipped.
 */
export const siteContentResponseSchema = z.strictObject({
  landing: landingContentSchema,
  tutorial: z.strictObject({
    steps: stepsSchema,
    generatedDemo: z.strictObject({
      question: z.string(),
      disclaimerMd: z.string(),
      markdown: z.string(),
    }),
    wikiDemo: z
      .strictObject({
        question: z.string(),
        slug: z.string(),
        title: z.string(),
        sectionAnchor: z.string().nullable(),
        disclaimerMd: z.string(),
        markdown: z.string(),
      })
      .nullable(),
  }),
});
export type SiteContentResponse = z.infer<typeof siteContentResponseSchema>;
