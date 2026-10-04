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
