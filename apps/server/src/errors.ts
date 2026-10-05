import type { ApiError, ErrorCode } from '@legaltl/shared';
import { ZodError, z } from 'zod';

const STATUS_BY_CODE: Record<ErrorCode, number> = {
  BAD_REQUEST: 400,
  NOT_FOUND: 404,
  INTERNAL_ERROR: 500,
  CONFIG_INVALID: 500,
  UPLOAD_TOO_LARGE: 413,
  UPLOAD_TOO_MANY_PAGES: 422,
  UPLOAD_BAD_TYPE: 415,
  PDF_NO_TEXT_LAYER: 422,
  SESSION_NOT_FOUND: 404,
  CLASSIFIER_INVALID_OUTPUT: 502,
  MODEL_PROVIDER_ERROR: 502,
  QUERY_TOO_LONG: 413,
  GENERATOR_REFUSED: 502,
  GENERATOR_OUTPUT_TRUNCATED: 502,
  OCR_FAILED: 422,
  UNAUTHORIZED: 401,
  IN_USE: 409,
  ALREADY_EXISTS: 409,
  ORPHANED_SECTION_TAGS: 422,
};

/**
 * Base class for every error the app raises on purpose. `code` is stable and shown to the user;
 * `message` must be safe to show to the user (never document text).
 */
export class AppError extends Error {
  readonly code: ErrorCode;
  readonly statusCode: number;

  constructor(code: ErrorCode, message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = new.target.name;
    this.code = code;
    this.statusCode = STATUS_BY_CODE[code];
  }
}

export class ConfigError extends AppError {
  constructor(message: string, options?: ErrorOptions) {
    super('CONFIG_INVALID', message, options);
  }
}

export class BadRequestError extends AppError {
  constructor(message: string, options?: ErrorOptions) {
    super('BAD_REQUEST', message, options);
  }
}

export class NotFoundError extends AppError {
  constructor(message: string, options?: ErrorOptions) {
    super('NOT_FOUND', message, options);
  }
}

/** A model provider call failed (network, auth, rate limit, bad request, ...). */
export class ModelProviderError extends AppError {
  constructor(message: string, options?: ErrorOptions) {
    super('MODEL_PROVIDER_ERROR', message, options);
  }
}

/**
 * A model kept returning output that failed schema validation. The caller picks the code
 * (e.g. CLASSIFIER_INVALID_OUTPUT) because the meaning depends on which model role failed.
 */
export class InvalidModelOutputError extends AppError {}

export interface HttpErrorResponse {
  statusCode: number;
  body: ApiError;
}

/** Map any thrown value to the API error shape `{ requestId, code, message }`. */
export function toHttpError(err: unknown, requestId: string): HttpErrorResponse {
  if (err instanceof AppError) {
    return {
      statusCode: err.statusCode,
      body: { requestId, code: err.code, message: err.message },
    };
  }
  if (err instanceof ZodError) {
    return {
      statusCode: 400,
      body: { requestId, code: 'BAD_REQUEST', message: z.prettifyError(err) },
    };
  }
  // Fastify's own client errors (malformed JSON, unsupported media type, body too large, ...).
  if (err instanceof Error && 'statusCode' in err) {
    const { statusCode } = err;
    if (typeof statusCode === 'number' && statusCode >= 400 && statusCode < 500) {
      return { statusCode, body: { requestId, code: 'BAD_REQUEST', message: err.message } };
    }
  }
  return {
    statusCode: 500,
    body: { requestId, code: 'INTERNAL_ERROR', message: 'Internal server error' },
  };
}

/** The abort signal's reason as an Error (the default reason is an AbortError DOMException). */
export function abortReason(signal: AbortSignal | undefined): Error {
  const reason: unknown = signal?.reason;
  return reason instanceof Error ? reason : new Error('Aborted', { cause: reason });
}
