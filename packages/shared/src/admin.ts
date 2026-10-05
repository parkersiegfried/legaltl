import { z } from 'zod';
import {
  pageSlugSchema,
  pageStatusSchema,
  scopeSchema,
  tagRefSchema,
  vocabKeySchema,
} from './schemas';
import { parseSections } from './slug';

// --- Admin API (§9). Every route except login requires the signed admin cookie. ---

export const adminLoginRequestSchema = z.strictObject({ password: z.string().min(1).max(1000) });
export type AdminLoginRequest = z.infer<typeof adminLoginRequestSchema>;

// --- Vocabulary (§7.1) ---

const labelSchema = z.string().trim().min(1).max(200);

export const dimensionInputSchema = z.strictObject({ key: vocabKeySchema, label: labelSchema });
export type DimensionInput = z.infer<typeof dimensionInputSchema>;

export const tagInputSchema = z.strictObject({
  key: vocabKeySchema,
  label: labelSchema,
  /** Shown to the classifier so it can tell when the tag applies. */
  description: z.string().trim().max(2000),
});
export type TagInput = z.infer<typeof tagInputSchema>;

export const newTagInputSchema = tagInputSchema.extend({ dimensionId: z.int().positive() });
export type NewTagInput = z.infer<typeof newTagInputSchema>;

export const pageRefSchema = z.strictObject({
  id: z.int(),
  slug: z.string(),
  title: z.string(),
});
export type PageRef = z.infer<typeof pageRefSchema>;

/** Where a tag is used. A tag in use cannot be deleted (§7.1). */
export const tagUsageSchema = z.strictObject({
  pages: z.array(pageRefSchema),
  sections: z.array(pageRefSchema.extend({ anchor: z.string() })),
});
export type TagUsage = z.infer<typeof tagUsageSchema>;

export const adminVocabularySchema = z.strictObject({
  dimensions: z.array(
    z.strictObject({
      id: z.int(),
      key: z.string(),
      label: z.string(),
      tags: z.array(
        z.strictObject({
          id: z.int(),
          key: z.string(),
          label: z.string(),
          description: z.string(),
          usage: tagUsageSchema,
        }),
      ),
    }),
  ),
});
export type AdminVocabulary = z.infer<typeof adminVocabularySchema>;

// --- Pages (§7.2) ---

/** Section tags by section anchor (an H2 heading's id), as tag refs. */
export const sectionTagsSchema = z.record(z.string().min(1).max(300), z.array(tagRefSchema));
export type SectionTags = z.infer<typeof sectionTagsSchema>;

export const pageInputSchema = z.strictObject({
  slug: pageSlugSchema,
  title: z.string().trim().min(1).max(300),
  scope: scopeSchema,
  status: pageStatusSchema,
  bodyMd: z.string().max(500_000),
  tags: z.array(tagRefSchema),
  sectionTags: sectionTagsSchema,
});
export type PageInput = z.infer<typeof pageInputSchema>;

export const adminPageSchema = pageInputSchema.extend({
  id: z.int(),
  sourceAuditId: z.int().nullable(),
  createdAt: z.number(),
  updatedAt: z.number(),
});
export type AdminPage = z.infer<typeof adminPageSchema>;

export const adminPageListSchema = z.strictObject({
  pages: z.array(
    z.strictObject({
      id: z.int(),
      slug: z.string(),
      title: z.string(),
      scope: scopeSchema,
      status: pageStatusSchema,
      tags: z.array(z.string()),
      updatedAt: z.number(),
    }),
  ),
});
export type AdminPageList = z.infer<typeof adminPageListSchema>;

export const pageListQuerySchema = z.strictObject({
  status: pageStatusSchema.optional(),
  scope: scopeSchema.optional(),
});

/**
 * Section-tag anchors that no longer match an H2 heading of `bodyMd` (§7.2): a heading was renamed
 * or removed. The editor offers to remap or delete them; the server refuses to save them.
 */
export function findOrphanedAnchors(bodyMd: string, anchors: Iterable<string>): string[] {
  const current = new Set(parseSections(bodyMd).map((s) => s.anchor));
  return [...new Set(anchors)].filter((anchor) => !current.has(anchor));
}

// --- Audit log (§7.3) ---

export const auditListQuerySchema = z.strictObject({
  /** Inclusive lower bound on created_at, epoch milliseconds. */
  from: z.coerce.number().int().nonnegative().optional(),
  /** Exclusive upper bound on created_at, epoch milliseconds. */
  to: z.coerce.number().int().nonnegative().optional(),
  intent: scopeSchema.optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
  offset: z.coerce.number().int().nonnegative().default(0),
});
export type AuditListQuery = z.infer<typeof auditListQuerySchema>;

export const auditSummarySchema = z.strictObject({
  id: z.int(),
  createdAt: z.number(),
  source: z.enum(['chat', 'highlight']),
  intent: scopeSchema,
  /** The first characters of the query text. */
  queryPreview: z.string(),
  promotedPageId: z.int().nullable(),
});
export type AuditSummary = z.infer<typeof auditSummarySchema>;

export const auditListSchema = z.strictObject({
  items: z.array(auditSummarySchema),
  total: z.int(),
});
export type AuditList = z.infer<typeof auditListSchema>;

export const auditDetailSchema = z.strictObject({
  id: z.int(),
  createdAt: z.number(),
  requestId: z.string(),
  source: z.enum(['chat', 'highlight']),
  intent: scopeSchema,
  queryText: z.string(),
  excerpt: z.string().nullable(),
  tags: z.array(z.string()),
  classifierModel: z.string(),
  generatorModel: z.string(),
  promptVersions: z.record(z.string(), z.string()),
  outputMd: z.string(),
  promotedPageId: z.int().nullable(),
});
export type AuditDetail = z.infer<typeof auditDetailSchema>;

export const promoteResponseSchema = z.strictObject({
  pageId: z.int(),
  /** False when the record had already been promoted and that draft still exists. */
  created: z.boolean(),
  /**
   * The record's tags that are no longer in the vocabulary (deleted or renamed since), so they
   * were not added to the new draft. Empty when nothing was created.
   */
  droppedTags: z.array(z.string()),
});
export type PromoteResponse = z.infer<typeof promoteResponseSchema>;
