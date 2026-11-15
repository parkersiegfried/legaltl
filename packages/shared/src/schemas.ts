import { z } from 'zod';

/** Stable error codes returned by the API. The UI always shows the code with the message. */
export const ERROR_CODES = [
  'BAD_REQUEST',
  'NOT_FOUND',
  'INTERNAL_ERROR',
  'CONFIG_INVALID',
  'UPLOAD_TOO_LARGE',
  'UPLOAD_TOO_MANY_PAGES',
  'UPLOAD_BAD_TYPE',
  'PDF_NO_TEXT_LAYER',
  'SESSION_NOT_FOUND',
  'CLASSIFIER_INVALID_OUTPUT',
  'MODEL_PROVIDER_ERROR',
  'QUERY_TOO_LONG',
  'GENERATOR_REFUSED',
  'GENERATOR_OUTPUT_TRUNCATED',
  'OCR_FAILED',
  'UNAUTHORIZED',
  'IN_USE',
  'ALREADY_EXISTS',
  'ORPHANED_SECTION_TAGS',
] as const;

export const errorCodeSchema = z.enum(ERROR_CODES);
export type ErrorCode = z.infer<typeof errorCodeSchema>;

export const apiErrorSchema = z.object({
  requestId: z.string(),
  code: errorCodeSchema,
  message: z.string(),
});
export type ApiError = z.infer<typeof apiErrorSchema>;

export const healthResponseSchema = z.object({
  status: z.literal('ok'),
});
export type HealthResponse = z.infer<typeof healthResponseSchema>;

/** Classifier intents (§5.2). */
export const INTENTS = ['general', 'clause', 'legal_advice', 'off_topic', 'injection'] as const;
export const intentSchema = z.enum(INTENTS);
export type Intent = z.infer<typeof intentSchema>;

/** Wiki page scopes (§7.2). These are also the intents that reach the matcher. */
export const SCOPES = ['general', 'clause'] as const;
export const scopeSchema = z.enum(SCOPES);
export type Scope = z.infer<typeof scopeSchema>;

export const PAGE_STATUSES = ['draft', 'published'] as const;
export const pageStatusSchema = z.enum(PAGE_STATUSES);
export type PageStatus = z.infer<typeof pageStatusSchema>;

export const QUERY_SOURCES = ['chat', 'highlight'] as const;
export const querySourceSchema = z.enum(QUERY_SOURCES);
export type QuerySource = z.infer<typeof querySourceSchema>;

const VOCAB_KEY = /^[a-z][a-z0-9_]*$/;

/**
 * Dimension and tag keys: lowercase snake_case. Keys never contain ":", so the serialized form
 * `dimensionKey:tagKey` is unambiguous.
 */
export const vocabKeySchema = z
  .string()
  .max(64)
  .regex(VOCAB_KEY, 'must be lowercase snake_case, e.g. clause_type');

/** A tag serialized as `dimensionKey:tagKey` (§7.1), e.g. `clause_type:severability`. */
export const tagRefSchema = z
  .string()
  .regex(
    /^[a-z][a-z0-9_]*:[a-z][a-z0-9_]*$/,
    'must be dimensionKey:tagKey, e.g. clause_type:severability',
  );

export function formatTagRef(dimensionKey: string, tagKey: string): string {
  return `${dimensionKey}:${tagKey}`;
}

/** Page slugs in URLs (`/wiki/:slug`): lowercase words joined by single hyphens. */
export const pageSlugSchema = z
  .string()
  .max(200)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'must be lowercase words joined by hyphens');

// --- Classifier (§5.2) ---

/** Longest `reason` the classifier may return. */
export const CLASSIFIER_REASON_MAX_CHARS = 200;

/**
 * Classifier output (§5.2). Tags are plain strings here: tags that are malformed or not in the
 * vocabulary are dropped in code with a warning, not treated as invalid output.
 */
export const classifierOutputSchema = z.strictObject({
  intent: intentSchema,
  tags: z.array(z.string()).describe('Vocabulary tags that apply, as dimensionKey:tagKey'),
  reason: z
    .string()
    .max(CLASSIFIER_REASON_MAX_CHARS)
    .describe('Why this intent and these tags; for logs only, never shown to users'),
});
export type ClassifierOutput = z.infer<typeof classifierOutputSchema>;

// --- POST /api/query (§5.7) ---

export const sessionIdSchema = z.string().min(1).max(128);

/**
 * Body of POST /api/query. The maximum `text` length is `query.maxTextChars` in config, checked by
 * the server (QUERY_TOO_LONG).
 */
export const queryRequestSchema = z.strictObject({
  sessionId: sessionIdSchema.optional(),
  source: querySourceSchema,
  text: z.string().refine((t) => t.trim().length > 0, 'must not be empty'),
});
export type QueryRequest = z.infer<typeof queryRequestSchema>;

export const QUERY_ACTIONS = ['wiki', 'generated', 'redirect_message', 'rickroll'] as const;
export type QueryAction = (typeof QUERY_ACTIONS)[number];

/**
 * 200 response of POST /api/query. Exactly one payload field is present, chosen by `action`.
 * `disclaimerMd` is the admin-edited wiki or generated disclaimer (§10), inserted by code and shown
 * above `markdown`. `message` is the admin-edited redirect message, in Markdown.
 */
export const queryResponseSchema = z.discriminatedUnion('action', [
  z.strictObject({
    requestId: z.string(),
    action: z.literal('wiki'),
    wiki: z.strictObject({
      slug: z.string(),
      title: z.string(),
      sectionAnchor: z.string().nullable(),
      disclaimerMd: z.string(),
      markdown: z.string(),
    }),
  }),
  z.strictObject({
    requestId: z.string(),
    action: z.literal('generated'),
    generated: z.strictObject({ disclaimerMd: z.string(), markdown: z.string(), auditId: z.int() }),
  }),
  z.strictObject({
    requestId: z.string(),
    action: z.literal('redirect_message'),
    message: z.string(),
  }),
  z.strictObject({
    requestId: z.string(),
    action: z.literal('rickroll'),
    url: z.string(),
  }),
]);
export type QueryResponse = z.infer<typeof queryResponseSchema>;

// --- Sessions and documents (§8) ---

/**
 * POST /api/session response. The ID is 128 random bits as 32 hex characters. The client sends a
 * heartbeat every `heartbeatSeconds` (config `session.heartbeatSeconds`).
 */
export const createSessionResponseSchema = z.strictObject({
  sessionId: z.string(),
  heartbeatSeconds: z.int().positive(),
});
export type CreateSessionResponse = z.infer<typeof createSessionResponseSchema>;

/** POST /api/session/heartbeat response, so a reloaded page can resume the heartbeat. */
export const heartbeatResponseSchema = z.strictObject({ heartbeatSeconds: z.int().positive() });
export type HeartbeatResponse = z.infer<typeof heartbeatResponseSchema>;

/** Body of POST /api/session/heartbeat and POST /api/session/close. */
export const sessionRefSchema = z.strictObject({ sessionId: sessionIdSchema });
export type SessionRef = z.infer<typeof sessionRefSchema>;

export const DOCUMENT_KINDS = ['pdf', 'docx'] as const;
export const documentKindSchema = z.enum(DOCUMENT_KINDS);
export type DocumentKind = z.infer<typeof documentKindSchema>;

/**
 * What the server knows about the session's document. Never includes content or the filename.
 * `ocr` is true when the server runs (or ran) OCR; the client then renders the OCR'd PDF from
 * GET /api/session/document instead of the original file.
 */
export const documentInfoSchema = z.strictObject({
  kind: documentKindSchema,
  pageCount: z.int().nonnegative(),
  ocr: z.boolean(),
});
export type DocumentInfo = z.infer<typeof documentInfoSchema>;

/**
 * GET /api/session/status response, also the shape of the upload response.
 * - `empty`: no document. - `processing`: OCR is running; poll again.
 * - `ready`: the document can be queried. - `failed`: OCR failed; `error` says why, with the
 *   upload's requestId.
 */
export const sessionStatusResponseSchema = z.discriminatedUnion('status', [
  z.strictObject({ status: z.literal('empty') }),
  z.strictObject({ status: z.literal('processing'), document: documentInfoSchema }),
  z.strictObject({ status: z.literal('ready'), document: documentInfoSchema }),
  z.strictObject({
    status: z.literal('failed'),
    document: documentInfoSchema,
    error: apiErrorSchema,
  }),
]);
export type SessionStatusResponse = z.infer<typeof sessionStatusResponseSchema>;

/** POST /api/session/document response: 200 when ready, 202 while OCR runs. */
export const uploadResponseSchema = z.discriminatedUnion('status', [
  z.strictObject({ status: z.literal('processing'), document: documentInfoSchema }),
  z.strictObject({ status: z.literal('ready'), document: documentInfoSchema }),
]);
export type UploadResponse = z.infer<typeof uploadResponseSchema>;

// --- Public wiki (§9) ---

export const wikiPageSummarySchema = z.strictObject({ slug: z.string(), title: z.string() });
export type WikiPageSummary = z.infer<typeof wikiPageSummarySchema>;

/**
 * GET /api/wiki: published pages grouped by dimension, then tag (page tags only). A page appears
 * under each of its tags; pages with no page tags are listed in `untagged`. Tags and dimensions
 * with no published pages are left out. Everything is sorted by label, then title.
 */
export const wikiIndexResponseSchema = z.strictObject({
  dimensions: z.array(
    z.strictObject({
      key: z.string(),
      label: z.string(),
      tags: z.array(
        z.strictObject({
          key: z.string(),
          label: z.string(),
          pages: z.array(wikiPageSummarySchema),
        }),
      ),
    }),
  ),
  untagged: z.array(wikiPageSummarySchema),
});
export type WikiIndexResponse = z.infer<typeof wikiIndexResponseSchema>;

/** GET /api/wiki/:slug. `disclaimerMd` is the wiki disclaimer (§10), shown above `markdown`. */
export const wikiPageResponseSchema = z.strictObject({
  slug: z.string(),
  title: z.string(),
  disclaimerMd: z.string(),
  markdown: z.string(),
});
export type WikiPageResponse = z.infer<typeof wikiPageResponseSchema>;
