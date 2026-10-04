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
