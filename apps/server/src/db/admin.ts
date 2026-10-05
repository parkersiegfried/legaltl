import {
  findOrphanedAnchors,
  formatTagRef,
  type AdminPage,
  type AdminPageList,
  type AdminVocabulary,
  type AuditDetail,
  type AuditList,
  type AuditListQuery,
  type DimensionInput,
  type NewTagInput,
  type PageInput,
  type PageStatus,
  type PromoteResponse,
  type Scope,
  type TagInput,
  type TagUsage,
} from '@legaltl/shared';
import { and, asc, count, desc, eq, gte, lt, type SQL } from 'drizzle-orm';
import { AppError, NotFoundError } from '../errors';
import type { Db } from './client';
import { auditExplanations, dimensions, pages, pageTags, sectionTags, tags } from './schema';

/** SQLite's UNIQUE constraint error, raised by better-sqlite3. */
function isUniqueViolation(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    (err.code === 'SQLITE_CONSTRAINT_UNIQUE' || err.code === 'SQLITE_CONSTRAINT_PRIMARYKEY')
  );
}

function alreadyExists(what: string): AppError {
  return new AppError('ALREADY_EXISTS', `${what} already exists.`);
}

// --- Vocabulary -----------------------------------------------------------------------------------

/** Every page and section that uses each tag, by tag id. */
function tagUsage(db: Db): Map<number, TagUsage> {
  const usage = new Map<number, TagUsage>();
  const entry = (tagId: number) => {
    let found = usage.get(tagId);
    if (!found) usage.set(tagId, (found = { pages: [], sections: [] }));
    return found;
  };
  const pageRows = db
    .select({ tagId: pageTags.tagId, id: pages.id, slug: pages.slug, title: pages.title })
    .from(pageTags)
    .innerJoin(pages, eq(pageTags.pageId, pages.id))
    .orderBy(asc(pages.title))
    .all();
  for (const { tagId, ...page } of pageRows) entry(tagId).pages.push(page);
  const sectionRows = db
    .select({
      tagId: sectionTags.tagId,
      id: pages.id,
      slug: pages.slug,
      title: pages.title,
      anchor: sectionTags.sectionAnchor,
    })
    .from(sectionTags)
    .innerJoin(pages, eq(sectionTags.pageId, pages.id))
    .orderBy(asc(pages.title), asc(sectionTags.sectionAnchor))
    .all();
  for (const { tagId, ...section } of sectionRows) entry(tagId).sections.push(section);
  return usage;
}

export function loadAdminVocabulary(db: Db): AdminVocabulary {
  const usage = tagUsage(db);
  const tagRows = db.select().from(tags).orderBy(asc(tags.key)).all();
  return {
    dimensions: db
      .select()
      .from(dimensions)
      .orderBy(asc(dimensions.key))
      .all()
      .map((d) => ({
        id: d.id,
        key: d.key,
        label: d.label,
        tags: tagRows
          .filter((t) => t.dimensionId === d.id)
          .map((t) => ({
            id: t.id,
            key: t.key,
            label: t.label,
            description: t.description,
            usage: usage.get(t.id) ?? { pages: [], sections: [] },
          })),
      })),
  };
}

export function createDimension(db: Db, input: DimensionInput): number {
  try {
    return db.insert(dimensions).values(input).returning({ id: dimensions.id }).get().id;
  } catch (err) {
    if (isUniqueViolation(err)) throw alreadyExists(`A dimension with key "${input.key}"`);
    throw err;
  }
}

export function updateDimension(db: Db, id: number, input: DimensionInput): void {
  try {
    const { changes } = db.update(dimensions).set(input).where(eq(dimensions.id, id)).run();
    if (changes === 0) throw new NotFoundError('This dimension does not exist.');
  } catch (err) {
    if (isUniqueViolation(err)) throw alreadyExists(`A dimension with key "${input.key}"`);
    throw err;
  }
}

/** Only an empty dimension can be deleted; delete or move its tags first. */
export function deleteDimension(db: Db, id: number): void {
  const [{ tagCount } = { tagCount: 0 }] = db
    .select({ tagCount: count() })
    .from(tags)
    .where(eq(tags.dimensionId, id))
    .all();
  if (tagCount > 0) {
    throw new AppError(
      'IN_USE',
      `This dimension still has ${tagCount} tag${tagCount === 1 ? '' : 's'}. Delete them first.`,
    );
  }
  const { changes } = db.delete(dimensions).where(eq(dimensions.id, id)).run();
  if (changes === 0) throw new NotFoundError('This dimension does not exist.');
}

export function createTag(db: Db, input: NewTagInput): number {
  const dimension = db.select().from(dimensions).where(eq(dimensions.id, input.dimensionId)).get();
  if (!dimension) throw new NotFoundError('This dimension does not exist.');
  try {
    return db.insert(tags).values(input).returning({ id: tags.id }).get().id;
  } catch (err) {
    if (isUniqueViolation(err)) {
      throw alreadyExists(`A tag "${formatTagRef(dimension.key, input.key)}"`);
    }
    throw err;
  }
}

export function updateTag(db: Db, id: number, input: TagInput): void {
  try {
    const { changes } = db.update(tags).set(input).where(eq(tags.id, id)).run();
    if (changes === 0) throw new NotFoundError('This tag does not exist.');
  } catch (err) {
    if (isUniqueViolation(err))
      throw alreadyExists(`A tag with key "${input.key}" in this dimension`);
    throw err;
  }
}

/** A tag used by any page or section cannot be deleted (§7.1); the error says where it is used. */
export function deleteTag(db: Db, id: number): void {
  const usage = tagUsage(db).get(id);
  if (usage && (usage.pages.length > 0 || usage.sections.length > 0)) {
    const where = [
      ...usage.pages.map((p) => `"${p.title}"`),
      ...usage.sections.map((s) => `"${s.title}" #${s.anchor}`),
    ];
    throw new AppError('IN_USE', `This tag is used by ${where.join(', ')}. Remove it there first.`);
  }
  const { changes } = db.delete(tags).where(eq(tags.id, id)).run();
  if (changes === 0) throw new NotFoundError('This tag does not exist.');
}

// --- Pages ----------------------------------------------------------------------------------------

/** Tag ids by `dimensionKey:tagKey`, for the refs given; throws BAD_REQUEST for unknown refs. */
function resolveTagRefs(db: Db, refs: Iterable<string>): Map<string, number> {
  const wanted = [...new Set(refs)];
  const resolved = new Map<string, number>();
  if (wanted.length === 0) return resolved;
  const rows = db
    .select({ id: tags.id, dimensionKey: dimensions.key, tagKey: tags.key })
    .from(tags)
    .innerJoin(dimensions, eq(tags.dimensionId, dimensions.id))
    .all();
  for (const row of rows) resolved.set(formatTagRef(row.dimensionKey, row.tagKey), row.id);
  const unknown = wanted.filter((ref) => !resolved.has(ref));
  if (unknown.length > 0) {
    throw new AppError('BAD_REQUEST', `Unknown tags: ${unknown.join(', ')}.`);
  }
  return resolved;
}

function tagRefsById(db: Db): Map<number, string> {
  return new Map(
    db
      .select({ id: tags.id, dimensionKey: dimensions.key, tagKey: tags.key })
      .from(tags)
      .innerJoin(dimensions, eq(tags.dimensionId, dimensions.id))
      .all()
      .map((row) => [row.id, formatTagRef(row.dimensionKey, row.tagKey)]),
  );
}

export interface PageFilters {
  status?: PageStatus;
  scope?: Scope;
}

export function listAdminPages(db: Db, filters: PageFilters): AdminPageList {
  const conditions: SQL[] = [];
  if (filters.status) conditions.push(eq(pages.status, filters.status));
  if (filters.scope) conditions.push(eq(pages.scope, filters.scope));
  const rows = db
    .select()
    .from(pages)
    .where(conditions.length > 0 ? and(...conditions) : undefined)
    .orderBy(asc(pages.title))
    .all();
  const refs = tagRefsById(db);
  const links = db.select().from(pageTags).all();
  return {
    pages: rows.map((page) => ({
      id: page.id,
      slug: page.slug,
      title: page.title,
      scope: page.scope,
      status: page.status,
      tags: links
        .filter((l) => l.pageId === page.id)
        .map((l) => refs.get(l.tagId)!)
        .sort(),
      updatedAt: page.updatedAt.getTime(),
    })),
  };
}

export function loadAdminPage(db: Db, id: number): AdminPage {
  const page = db.select().from(pages).where(eq(pages.id, id)).get();
  if (!page) throw new NotFoundError('This page does not exist.');
  const refs = tagRefsById(db);
  // A Map, not a plain object: anchors come from headings ("## Constructor" → "constructor").
  const sections = new Map<string, string[]>();
  for (const row of db.select().from(sectionTags).where(eq(sectionTags.pageId, id)).all()) {
    const list = sections.get(row.sectionAnchor);
    if (list) list.push(refs.get(row.tagId)!);
    else sections.set(row.sectionAnchor, [refs.get(row.tagId)!]);
  }
  for (const list of sections.values()) list.sort();
  return {
    id: page.id,
    slug: page.slug,
    title: page.title,
    scope: page.scope,
    status: page.status,
    bodyMd: page.bodyMd,
    tags: db
      .select({ tagId: pageTags.tagId })
      .from(pageTags)
      .where(eq(pageTags.pageId, id))
      .all()
      .map((r) => refs.get(r.tagId)!)
      .sort(),
    sectionTags: Object.fromEntries(sections),
    sourceAuditId: page.sourceAuditId,
    createdAt: page.createdAt.getTime(),
    updatedAt: page.updatedAt.getTime(),
  };
}

/**
 * Create or replace a page with its page tags and section tags, in one transaction. Section tags
 * must point at H2 headings of the body: orphaned anchors (§7.2) are refused so the editor can
 * offer to remap or delete them.
 */
export function savePage(db: Db, id: number | null, input: PageInput): number {
  const anchors = Object.keys(input.sectionTags).filter((a) => input.sectionTags[a]!.length > 0);
  const orphaned = findOrphanedAnchors(input.bodyMd, anchors);
  if (orphaned.length > 0) {
    throw new AppError(
      'ORPHANED_SECTION_TAGS',
      `Section tags point at headings that are not in the page: ${orphaned.map((a) => `#${a}`).join(', ')}. Remap or remove them.`,
    );
  }
  const tagIds = resolveTagRefs(db, [...input.tags, ...Object.values(input.sectionTags).flat()]);
  const values = {
    slug: input.slug,
    title: input.title,
    scope: input.scope,
    status: input.status,
    bodyMd: input.bodyMd,
  };
  try {
    return db.transaction((tx) => {
      let pageId: number;
      if (id === null) {
        pageId = tx.insert(pages).values(values).returning({ id: pages.id }).get().id;
      } else {
        const { changes } = tx.update(pages).set(values).where(eq(pages.id, id)).run();
        if (changes === 0) throw new NotFoundError('This page does not exist.');
        pageId = id;
        tx.delete(pageTags).where(eq(pageTags.pageId, id)).run();
        tx.delete(sectionTags).where(eq(sectionTags.pageId, id)).run();
      }
      const pageTagIds = [...new Set(input.tags.map((ref) => tagIds.get(ref)!))];
      if (pageTagIds.length > 0) {
        tx.insert(pageTags)
          .values(pageTagIds.map((tagId) => ({ pageId, tagId })))
          .run();
      }
      const sectionRows = anchors.flatMap((anchor) =>
        [...new Set(input.sectionTags[anchor]!.map((ref) => tagIds.get(ref)!))].map((tagId) => ({
          pageId,
          sectionAnchor: anchor,
          tagId,
        })),
      );
      if (sectionRows.length > 0) tx.insert(sectionTags).values(sectionRows).run();
      return pageId;
    });
  } catch (err) {
    if (isUniqueViolation(err)) throw alreadyExists(`A page with slug "${input.slug}"`);
    throw err;
  }
}

export function deletePage(db: Db, id: number): void {
  const { changes } = db.delete(pages).where(eq(pages.id, id)).run();
  if (changes === 0) throw new NotFoundError('This page does not exist.');
}

// --- Audit log ------------------------------------------------------------------------------------

const PREVIEW_CHARS = 120;
/** Also a size cap (UTF-16 units): one character, as readers count them, can be any length. */
const PREVIEW_UNITS = 480;
const graphemes = new Intl.Segmenter('en', { granularity: 'grapheme' });

/**
 * The first PREVIEW_CHARS characters of a query, as readers count them, within PREVIEW_UNITS: a
 * flag, an emoji with modifiers, or a letter with an accent is not split, unless a single one is
 * longer than the whole budget (then it is cut between code points).
 */
function preview(text: string): string {
  let count = 0;
  for (const { index, segment } of graphemes.segment(text)) {
    if (count === PREVIEW_CHARS || index + segment.length > PREVIEW_UNITS) {
      if (index > 0) return `${text.slice(0, index)}…`;
      let head = '';
      for (const codePoint of text) {
        if (head.length + codePoint.length > PREVIEW_UNITS) break;
        head += codePoint;
      }
      return `${head}…`;
    }
    count += 1;
  }
  return text;
}

export function listAudit(db: Db, query: AuditListQuery): AuditList {
  const conditions: SQL[] = [];
  if (query.from !== undefined)
    conditions.push(gte(auditExplanations.createdAt, new Date(query.from)));
  if (query.to !== undefined) conditions.push(lt(auditExplanations.createdAt, new Date(query.to)));
  if (query.intent) conditions.push(eq(auditExplanations.intent, query.intent));
  const where = conditions.length > 0 ? and(...conditions) : undefined;
  const [{ total } = { total: 0 }] = db
    .select({ total: count() })
    .from(auditExplanations)
    .where(where)
    .all();
  const rows = db
    .select({
      id: auditExplanations.id,
      createdAt: auditExplanations.createdAt,
      source: auditExplanations.source,
      intent: auditExplanations.intent,
      // The whole text (at most query.maxTextChars): truncated below by what readers see as
      // characters, which SQL cannot do.
      queryText: auditExplanations.queryText,
      promotedPageId: auditExplanations.promotedPageId,
    })
    .from(auditExplanations)
    .where(where)
    .orderBy(desc(auditExplanations.createdAt), desc(auditExplanations.id))
    .limit(query.limit)
    .offset(query.offset)
    .all();
  return {
    total,
    items: rows.map((row) => ({
      id: row.id,
      createdAt: row.createdAt.getTime(),
      source: row.source,
      intent: row.intent,
      queryPreview: preview(row.queryText),
      promotedPageId: row.promotedPageId,
    })),
  };
}

function parseJson<T>(text: string, fallback: T): T {
  try {
    return JSON.parse(text) as T;
  } catch {
    return fallback;
  }
}

export function loadAudit(db: Db, id: number): AuditDetail {
  const row = db.select().from(auditExplanations).where(eq(auditExplanations.id, id)).get();
  if (!row) throw new NotFoundError('This audit record does not exist.');
  return {
    id: row.id,
    createdAt: row.createdAt.getTime(),
    requestId: row.requestId,
    source: row.source,
    intent: row.intent,
    queryText: row.queryText,
    excerpt: row.excerpt,
    tags: parseJson<string[]>(row.tagsJson, []),
    classifierModel: row.classifierModel,
    generatorModel: row.generatorModel,
    promptVersions: parseJson<Record<string, string>>(row.promptVersionsJson, {}),
    outputMd: row.outputMd,
    promotedPageId: row.promotedPageId,
  };
}

/**
 * "Promote to draft" (§9): a draft page with the audited explanation as its body, the audit's
 * intent as its scope, and the audit's tags that still exist as page tags; the page records its
 * source and the audit record its page. Promoting again returns the existing draft while it exists.
 */
export function promoteAudit(db: Db, auditId: number): PromoteResponse {
  return db.transaction((tx) => {
    const audit = tx
      .select()
      .from(auditExplanations)
      .where(eq(auditExplanations.id, auditId))
      .get();
    if (!audit) throw new NotFoundError('This audit record does not exist.');
    if (audit.promotedPageId !== null) {
      return { pageId: audit.promotedPageId, created: false, droppedTags: [] };
    }

    const auditTags = parseJson<unknown>(audit.tagsJson, []);
    const refs = [
      ...new Set(Array.isArray(auditTags) ? auditTags.filter((t) => typeof t === 'string') : []),
    ];
    const tagIdByRef = new Map(
      tx
        .select({ id: tags.id, dimensionKey: dimensions.key, tagKey: tags.key })
        .from(tags)
        .innerJoin(dimensions, eq(tags.dimensionId, dimensions.id))
        .all()
        .map((row) => [formatTagRef(row.dimensionKey, row.tagKey), row.id]),
    );
    const existing = refs.filter((ref) => tagIdByRef.has(ref)).map((ref) => tagIdByRef.get(ref)!);
    const droppedTags = refs.filter((ref) => !tagIdByRef.has(ref));

    let slug = `draft-from-audit-${audit.id}`;
    for (let n = 2; tx.select().from(pages).where(eq(pages.slug, slug)).get(); n++) {
      slug = `draft-from-audit-${audit.id}-${n}`;
    }
    const pageId = tx
      .insert(pages)
      .values({
        slug,
        title: `Draft from audit #${audit.id}`,
        scope: audit.intent,
        status: 'draft',
        bodyMd: audit.outputMd,
        sourceAuditId: audit.id,
      })
      .returning({ id: pages.id })
      .get().id;
    if (existing.length > 0) {
      tx.insert(pageTags)
        .values(existing.map((tagId) => ({ pageId, tagId })))
        .run();
    }
    tx.update(auditExplanations)
      .set({ promotedPageId: pageId })
      .where(eq(auditExplanations.id, audit.id))
      .run();
    return { pageId, created: true, droppedTags };
  });
}
