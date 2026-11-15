/**
 * SQLite schema (CLAUDE.md §7). Holds the tag vocabulary, wiki pages, and the audit log of
 * generated explanations. Never stores documents, document filenames, or document heads.
 *
 * After changing this file, run `pnpm db:generate` to write a migration, then `pnpm db:migrate`.
 */
import { PAGE_STATUSES, QUERY_SOURCES, SCOPES } from '@legaltl/shared';
import { sql } from 'drizzle-orm';
import {
  check,
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
  unique,
  type AnySQLiteColumn,
} from 'drizzle-orm/sqlite-core';

const createdAt = () =>
  integer('created_at', { mode: 'timestamp_ms' })
    .notNull()
    .$defaultFn(() => new Date());

/** SQL `IN (...)` list for a CHECK constraint over a fixed set of string literals. */
const oneOf = (values: readonly string[]) =>
  sql.raw(values.map((v) => `'${v.replaceAll("'", "''")}'`).join(', '));

// --- Vocabulary (§7.1) ---

export const dimensions = sqliteTable('dimensions', {
  id: integer('id').primaryKey({ autoIncrement: true }),
  key: text('key').notNull().unique(),
  label: text('label').notNull(),
});

export const tags = sqliteTable(
  'tags',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    // RESTRICT: a dimension can only be deleted once it has no tags.
    dimensionId: integer('dimension_id')
      .notNull()
      .references(() => dimensions.id, { onDelete: 'restrict' }),
    key: text('key').notNull(),
    label: text('label').notNull(),
    /** Shown to the classifier, so it can tell when the tag applies. */
    description: text('description').notNull().default(''),
  },
  (t) => [unique('tags_dimension_key_unique').on(t.dimensionId, t.key)],
);

// --- Wiki (§7.2) ---

export const pages = sqliteTable(
  'pages',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    slug: text('slug').notNull().unique(),
    title: text('title').notNull(),
    scope: text('scope', { enum: SCOPES }).notNull(),
    status: text('status', { enum: PAGE_STATUSES }).notNull().default('draft'),
    bodyMd: text('body_md').notNull().default(''),
    /** The audit record this page was promoted from, if any. */
    sourceAuditId: integer('source_audit_id').references(
      (): AnySQLiteColumn => auditExplanations.id,
      { onDelete: 'set null' },
    ),
    createdAt: createdAt(),
    updatedAt: integer('updated_at', { mode: 'timestamp_ms' })
      .notNull()
      .$defaultFn(() => new Date())
      .$onUpdateFn(() => new Date()),
  },
  (t) => [
    check('pages_scope_check', sql`${t.scope} IN (${oneOf(SCOPES)})`),
    check('pages_status_check', sql`${t.status} IN (${oneOf(PAGE_STATUSES)})`),
  ],
);

// Tag links use ON DELETE RESTRICT on tag_id: a tag in use by any page or section cannot be
// deleted (§7.1). Deleting a page removes its links.

export const pageTags = sqliteTable(
  'page_tags',
  {
    pageId: integer('page_id')
      .notNull()
      .references(() => pages.id, { onDelete: 'cascade' }),
    tagId: integer('tag_id')
      .notNull()
      .references(() => tags.id, { onDelete: 'restrict' }),
  },
  (t) => [primaryKey({ columns: [t.pageId, t.tagId] }), index('page_tags_tag_idx').on(t.tagId)],
);

export const sectionTags = sqliteTable(
  'section_tags',
  {
    pageId: integer('page_id')
      .notNull()
      .references(() => pages.id, { onDelete: 'cascade' }),
    /** Anchor of an H2 heading in the page body (`parseSections` in @legaltl/shared). */
    sectionAnchor: text('section_anchor').notNull(),
    tagId: integer('tag_id')
      .notNull()
      .references(() => tags.id, { onDelete: 'restrict' }),
  },
  (t) => [
    primaryKey({ columns: [t.pageId, t.sectionAnchor, t.tagId] }),
    index('section_tags_tag_idx').on(t.tagId),
  ],
);

// --- Audit log (§7.3) ---

export const auditExplanations = sqliteTable(
  'audit_explanations',
  {
    id: integer('id').primaryKey({ autoIncrement: true }),
    createdAt: createdAt(),
    requestId: text('request_id').notNull(),
    source: text('source', { enum: QUERY_SOURCES }).notNull(),
    /** Only general and clause requests reach the generator. */
    intent: text('intent', { enum: SCOPES }).notNull(),
    /** The query text as sent (`text` in POST /api/query). */
    queryText: text('query_text').notNull(),
    /** The highlighted excerpt; NULL for chat queries. */
    excerpt: text('excerpt'),
    /** Request tags (`dimensionKey:tagKey`) as a JSON array. */
    tagsJson: text('tags_json').notNull(),
    classifierModel: text('classifier_model').notNull(),
    generatorModel: text('generator_model').notNull(),
    /** Prompt file versions used, as a JSON object, e.g. {"classifier":"v1","generator":"v1"}. */
    promptVersionsJson: text('prompt_versions_json').notNull(),
    outputMd: text('output_md').notNull(),
    /** The draft page created from this record; NULL until promoted. */
    promotedPageId: integer('promoted_page_id').references((): AnySQLiteColumn => pages.id, {
      onDelete: 'set null',
    }),
  },
  (t) => [
    index('audit_created_at_idx').on(t.createdAt),
    index('audit_intent_idx').on(t.intent),
    check('audit_source_check', sql`${t.source} IN (${oneOf(QUERY_SOURCES)})`),
    check('audit_intent_check', sql`${t.intent} IN (${oneOf(SCOPES)})`),
  ],
);

// --- Landing page and tutorial text (§12) ---

/** A single row (id 1): the admin-edited `SiteContent` as JSON. No row means the defaults. */
export const siteContent = sqliteTable(
  'site_content',
  {
    id: integer('id').primaryKey(),
    contentJson: text('content_json').notNull(),
    updatedAt: integer('updated_at', { mode: 'timestamp_ms' })
      .notNull()
      .$defaultFn(() => new Date())
      .$onUpdateFn(() => new Date()),
  },
  (t) => [check('site_content_single_row', sql`${t.id} = 1`)],
);

// --- Disclaimers and redirect messages (§10) ---

/** A single row (id 1): the admin-edited `MessageContent` as JSON. No row means the defaults. */
export const messageContent = sqliteTable(
  'message_content',
  {
    id: integer('id').primaryKey(),
    contentJson: text('content_json').notNull(),
    updatedAt: integer('updated_at', { mode: 'timestamp_ms' })
      .notNull()
      .$defaultFn(() => new Date())
      .$onUpdateFn(() => new Date()),
  },
  (t) => [check('message_content_single_row', sql`${t.id} = 1`)],
);
