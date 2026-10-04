import {
  parseSections,
  type MatchablePage,
  type WikiIndexResponse,
  type WikiPageSummary,
} from '@legaltl/shared';
import { and, eq, sql } from 'drizzle-orm';
import type { Logger } from '../logger';
import type { Db } from './client';
import { dimensions, pages, pageTags, sectionTags, tags } from './schema';

const tagRef = sql<string>`${dimensions.key} || ':' || ${tags.key}`;

function groupBy<T, K>(rows: readonly T[], key: (row: T) => K): Map<K, T[]> {
  const groups = new Map<K, T[]>();
  for (const row of rows) {
    const k = key(row);
    const group = groups.get(k);
    if (group) group.push(row);
    else groups.set(k, [row]);
  }
  return groups;
}

/**
 * Load every published page as matcher input (§5.5). Sections come from the page body's H2
 * headings; section tags whose anchor no longer matches a heading (a renamed heading the editor
 * has not remapped) are skipped with a warn, so a match never points at a missing section.
 */
export function loadMatchablePages(db: Db, log?: Pick<Logger, 'warn'>): MatchablePage[] {
  const pageRows = db
    .select({
      id: pages.id,
      slug: pages.slug,
      title: pages.title,
      scope: pages.scope,
      status: pages.status,
      bodyMd: pages.bodyMd,
    })
    .from(pages)
    .where(eq(pages.status, 'published'))
    .all();

  const pageTagRows = db
    .select({ pageId: pageTags.pageId, ref: tagRef })
    .from(pageTags)
    .innerJoin(pages, eq(pageTags.pageId, pages.id))
    .innerJoin(tags, eq(pageTags.tagId, tags.id))
    .innerJoin(dimensions, eq(tags.dimensionId, dimensions.id))
    .where(eq(pages.status, 'published'))
    .all();

  const sectionTagRows = db
    .select({ pageId: sectionTags.pageId, anchor: sectionTags.sectionAnchor, ref: tagRef })
    .from(sectionTags)
    .innerJoin(pages, eq(sectionTags.pageId, pages.id))
    .innerJoin(tags, eq(sectionTags.tagId, tags.id))
    .innerJoin(dimensions, eq(tags.dimensionId, dimensions.id))
    .where(eq(pages.status, 'published'))
    .all();

  const pageTagsByPage = groupBy(pageTagRows, (r) => r.pageId);
  const sectionTagsByPage = groupBy(sectionTagRows, (r) => r.pageId);

  return pageRows.map((page) => {
    const anchors = new Set(parseSections(page.bodyMd).map((s) => s.anchor));
    const byAnchor = groupBy(sectionTagsByPage.get(page.id) ?? [], (r) => r.anchor);
    const sections: MatchablePage['sections'][number][] = [];
    for (const [anchor, rows] of byAnchor) {
      if (anchors.has(anchor)) {
        sections.push({ anchor, tags: rows.map((r) => r.ref) });
      } else {
        log?.warn(
          { stage: 'wikiIndex', pageSlug: page.slug, sectionAnchor: anchor },
          'section tags reference a heading that no longer exists; skipping them',
        );
      }
    }
    return {
      slug: page.slug,
      title: page.title,
      scope: page.scope,
      status: page.status,
      tags: (pageTagsByPage.get(page.id) ?? []).map((r) => r.ref),
      sections,
    };
  });
}

export interface PublishedPage {
  slug: string;
  title: string;
  bodyMd: string;
}

/** A published page by slug, or undefined when it doesn't exist or is a draft. */
export function loadPublishedPage(db: Db, slug: string): PublishedPage | undefined {
  return db
    .select({ slug: pages.slug, title: pages.title, bodyMd: pages.bodyMd })
    .from(pages)
    .where(and(eq(pages.slug, slug), eq(pages.status, 'published')))
    .get();
}

/**
 * The public wiki index (§9): published pages grouped by dimension, then tag, using page tags.
 * Pages with no page tags go in `untagged`. Sorted by label, then title.
 */
export function loadWikiIndex(db: Db): WikiIndexResponse {
  const pageRows = db
    .select({ id: pages.id, slug: pages.slug, title: pages.title })
    .from(pages)
    .where(eq(pages.status, 'published'))
    .all();
  const linkRows = db
    .select({
      pageId: pageTags.pageId,
      dimensionKey: dimensions.key,
      dimensionLabel: dimensions.label,
      tagKey: tags.key,
      tagLabel: tags.label,
    })
    .from(pageTags)
    .innerJoin(pages, eq(pageTags.pageId, pages.id))
    .innerJoin(tags, eq(pageTags.tagId, tags.id))
    .innerJoin(dimensions, eq(tags.dimensionId, dimensions.id))
    .where(eq(pages.status, 'published'))
    .all();

  const byLabel = (a: { label: string }, b: { label: string }) => a.label.localeCompare(b.label);
  const byTitle = (a: WikiPageSummary, b: WikiPageSummary) => a.title.localeCompare(b.title);
  const summary = new Map(pageRows.map((p) => [p.id, { slug: p.slug, title: p.title }]));

  const dims = new Map<string, WikiIndexResponse['dimensions'][number]>();
  for (const row of linkRows) {
    const page = summary.get(row.pageId);
    if (!page) continue;
    let dim = dims.get(row.dimensionKey);
    if (!dim) {
      dim = { key: row.dimensionKey, label: row.dimensionLabel, tags: [] };
      dims.set(row.dimensionKey, dim);
    }
    let tag = dim.tags.find((t) => t.key === row.tagKey);
    if (!tag) {
      tag = { key: row.tagKey, label: row.tagLabel, pages: [] };
      dim.tags.push(tag);
    }
    tag.pages.push(page);
  }

  const tagged = new Set(linkRows.map((r) => r.pageId));
  const dimensionsOut = [...dims.values()].sort(byLabel);
  for (const dim of dimensionsOut) {
    dim.tags.sort(byLabel);
    for (const tag of dim.tags) tag.pages.sort(byTitle);
  }
  return {
    dimensions: dimensionsOut,
    untagged: pageRows
      .filter((p) => !tagged.has(p.id))
      .map((p) => ({ slug: p.slug, title: p.title }))
      .sort(byTitle),
  };
}
