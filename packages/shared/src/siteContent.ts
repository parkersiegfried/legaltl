import { z } from 'zod';
import { parseSections } from './slug';

/**
 * Admin-editable landing page and tutorial text (§12). One shared copy, stored as JSON in the
 * `site_content` table; saving it in the admin Tutorial tab makes it live immediately. Until an
 * admin saves, `DEFAULT_SITE_CONTENT` (bracketed placeholders, messages.ts) is served.
 */

const shortText = z.string().trim().min(1).max(200);
const markdown = z.string().max(20_000);

export const landingContentSchema = z.strictObject({
  headline: shortText,
  introMd: markdown,
  translatorButtonLabel: shortText,
  tutorialButtonLabel: shortText,
  footerMd: markdown,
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
