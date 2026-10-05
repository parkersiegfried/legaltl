import { ModelProviderError } from '../errors';

/**
 * Provider-neutral model interface (CLAUDE.md §6.1). Each adapter is bound to one configured model;
 * the pipeline only ever talks to this interface, so swapping a model is a config change.
 */

/** Root JSON Schema for structured output. Providers require the root to describe an object. */
export interface JSONSchema {
  type: 'object';
  [key: string]: unknown;
}

export interface Msg {
  role: 'user' | 'assistant';
  content: string;
}

export interface CompletionRequest {
  system: string;
  /**
   * Stable text that follows `system` (e.g. the tag vocabulary). Providers that support prompt
   * caching cache everything up to and including this prefix.
   */
  cacheablePrefix?: string;
  messages: Msg[];
  maxOutputTokens: number;
  /** When set, the provider must return schema-shaped JSON (parsed into `json` when valid). */
  jsonSchema?: JSONSchema;
}

export interface CompletionUsage {
  /** All prompt tokens, including those read from or written to the prompt cache. */
  inputTokens: number;
  outputTokens: number;
  /** Prompt tokens served from the provider's cache; 0 when the provider doesn't report it. */
  cacheReadTokens: number;
}

/**
 * Why generation stopped, normalized across providers. `max_tokens` means the output was cut off;
 * `refusal` means the provider declined (safety classifier or content filter).
 */
export type StopReason = 'end' | 'max_tokens' | 'refusal' | 'other';

export interface CompletionResult {
  /** Raw output text. For tool-call structured output, the tool arguments as a JSON string. */
  text: string;
  /** Parsed JSON; set only when `jsonSchema` was requested and the output parsed as JSON. */
  json?: unknown;
  usage: CompletionUsage;
  /** The model that actually served the request, as reported by the provider. */
  model: string;
  stopReason: StopReason;
  /**
   * True when the requested model declined and the provider's refusal fallback produced this
   * result; `model` then names the fallback model.
   */
  servedByFallback?: boolean;
}

export interface ModelProvider {
  complete(req: CompletionRequest): Promise<CompletionResult>;
}

export type JsonParseResult = { ok: true; value: unknown } | { ok: false; error: string };

const FENCED_JSON = /^```(?:json)?\s*\n([\s\S]*?)\n?```$/;

/**
 * Parse model output as JSON. Tolerates surrounding whitespace and a single Markdown code fence,
 * which some models add in prompt-only JSON modes.
 */
export function parseJsonOutput(text: string): JsonParseResult {
  const trimmed = text.trim();
  const body = FENCED_JSON.exec(trimmed)?.[1] ?? trimmed;
  try {
    return { ok: true, value: JSON.parse(body) as unknown };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

/**
 * The class name of an error (SDK error classes leave `name` as "Error"), e.g. APIConnectionError.
 */
export function errorClassName(err: unknown): string {
  if (!(err instanceof Error)) return typeof err;
  const constructorName = err.constructor.name;
  return constructorName && constructorName !== 'Error' ? constructorName : err.name;
}

/**
 * The API's error type from an SDK error body (e.g. overloaded_error), when it has one. A fixed
 * vocabulary from the API, so safe to show and log, unlike free-text messages.
 */
export function apiErrorType(err: unknown): string | null {
  if (typeof err !== 'object' || err === null || !('error' in err)) return null;
  const body = err.error as { type?: unknown; error?: { type?: unknown } } | null | undefined;
  const type = body?.error?.type ?? body?.type;
  return typeof type === 'string' && /^[a-z][a-z_]{0,63}$/.test(type) && type !== 'error'
    ? type
    : null;
}

/**
 * Wrap an SDK failure in a ModelProviderError. The message names the provider and, for HTTP
 * errors, the status and the API's own error description. Other failures (network, a stream
 * error event, or the SDK failing to parse model output) give only the error class and the API
 * error type: their messages can quote model output, which can quote the document.
 */
export function toModelProviderError(providerName: string, err: unknown): ModelProviderError {
  const status =
    typeof err === 'object' && err !== null && 'status' in err && typeof err.status === 'number'
      ? err.status
      : null;
  let detail: string;
  if (status !== null && err instanceof Error) {
    detail = ` (HTTP ${status}): ${err.message}`;
  } else {
    const type = apiErrorType(err);
    detail = `: ${errorClassName(err)}${type ? ` (${type})` : ''}`;
  }
  return new ModelProviderError(`Model provider "${providerName}" request failed${detail}`, {
    cause: err,
  });
}
