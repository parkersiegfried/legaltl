import {
  DEFAULT_SITE_CONTENT,
  resolveWikiDemo,
  siteContentSchema,
  type AdminSiteContentResponse,
  type ResolvedWikiDemo,
  type SiteContent,
  type SiteContentResponse,
} from '@legaltl/shared';
import { eq } from 'drizzle-orm';
import { AppError, BadRequestError } from '../errors';
import type { Db } from './client';
import { loadMessageContent } from './messageContent';
import { pages, siteContent } from './schema';

/** The stored landing page and tutorial text (§12), or the placeholder defaults if never saved. */
export function loadSiteContent(db: Db): SiteContent {
  const row = db
    .select({ json: siteContent.contentJson })
    .from(siteContent)
    .where(eq(siteContent.id, 1))
    .get();
  if (!row) return DEFAULT_SITE_CONTENT;
  try {
    return siteContentSchema.parse(JSON.parse(row.json));
  } catch (err) {
    throw new AppError('INTERNAL_ERROR', 'The stored landing page and tutorial text is invalid.', {
      cause: err,
    });
  }
}

function resolveStoredWikiDemo(db: Db, content: SiteContent): ResolvedWikiDemo {
  const { pageId } = content.tutorial.wikiDemo;
  const page =
    pageId === null
      ? undefined
      : db
          .select({
            slug: pages.slug,
            title: pages.title,
            status: pages.status,
            bodyMd: pages.bodyMd,
          })
          .from(pages)
          .where(eq(pages.id, pageId))
          .get();
  return resolveWikiDemo(content.tutorial.wikiDemo, page);
}

/**
 * Save the landing page and tutorial text; it is live immediately. A chosen wiki page must exist
 * and be published, and a chosen section must be one of its H2 headings, at the time of saving.
 */
export function saveSiteContent(db: Db, content: SiteContent): void {
  const { status } = resolveStoredWikiDemo(db, content);
  if (status === 'page_unavailable') {
    throw new BadRequestError('The chosen wiki page does not exist or is not published.');
  }
  if (status === 'section_missing') {
    throw new BadRequestError('The chosen section is not a heading of the chosen wiki page.');
  }
  const contentJson = JSON.stringify(content);
  db.insert(siteContent)
    .values({ id: 1, contentJson })
    .onConflictDoUpdate({ target: siteContent.id, set: { contentJson, updatedAt: new Date() } })
    .run();
}

export function loadAdminSiteContent(db: Db): AdminSiteContentResponse {
  const content = loadSiteContent(db);
  return { content, wikiDemoStatus: resolveStoredWikiDemo(db, content).status };
}

/**
 * What the landing page and tutorial show. Demo answers get the same code-inserted disclaimers as
 * real ones. The wiki demo is null (skipped) when no page is chosen or the page is unavailable,
 * and opens at the page top when the chosen section is gone.
 */
export function loadPublicSiteContent(db: Db): SiteContentResponse {
  const content = loadSiteContent(db);
  const { target } = resolveStoredWikiDemo(db, content);
  const { steps, generatedDemo, wikiDemo } = content.tutorial;
  const messages = loadMessageContent(db);
  return {
    landing: content.landing,
    tutorial: {
      steps,
      generatedDemo: {
        question: generatedDemo.question,
        disclaimerMd: messages.disclaimerMd,
        markdown: generatedDemo.answerMd,
      },
      wikiDemo: target && {
        question: wikiDemo.question,
        slug: target.slug,
        title: target.title,
        sectionAnchor: target.sectionAnchor,
        disclaimerMd: messages.wikiDisclaimerMd,
        markdown: target.bodyMd,
      },
    },
  };
}
