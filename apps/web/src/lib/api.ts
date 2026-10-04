import {
  apiErrorSchema,
  createSessionResponseSchema,
  heartbeatResponseSchema,
  queryResponseSchema,
  sessionStatusResponseSchema,
  uploadResponseSchema,
  wikiIndexResponseSchema,
  wikiPageResponseSchema,
  type QueryRequest,
} from '@legaltl/shared';
import type { z } from 'zod';

/**
 * An error to show the user: always the message, plus the code and requestId when the server sent
 * them (§11). Network failures have neither.
 */
export class UiError extends Error {
  readonly code: string | null;
  readonly requestId: string | null;

  constructor(message: string, code: string | null = null, requestId: string | null = null) {
    super(message);
    this.name = 'UiError';
    this.code = code;
    this.requestId = requestId;
  }

  static from(err: unknown): UiError {
    if (err instanceof UiError) return err;
    return new UiError(err instanceof Error ? err.message : String(err));
  }
}

async function request<S extends z.ZodType>(
  path: string,
  init: RequestInit,
  schema: S,
): Promise<z.infer<S>> {
  let res: Response;
  try {
    res = await fetch(path, init);
  } catch (err) {
    if (init.signal?.aborted) throw err;
    throw new UiError('Could not reach the server. Check that it is running and try again.');
  }
  const body: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    const parsed = apiErrorSchema.safeParse(body);
    if (parsed.success) {
      const { message, code, requestId } = parsed.data;
      throw new UiError(message, code, requestId);
    }
    throw new UiError(`The server returned an unexpected error (HTTP ${res.status}).`);
  }
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    throw new UiError(
      'The server returned an unexpected response.',
      null,
      res.headers.get('x-request-id'),
    );
  }
  return parsed.data;
}

const json = (body: unknown): RequestInit => ({
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify(body),
});

const sessionQuery = (sessionId: string) => `sessionId=${encodeURIComponent(sessionId)}`;

export const api = {
  createSession: () => request('/api/session', { method: 'POST' }, createSessionResponseSchema),

  heartbeat: (sessionId: string) =>
    request('/api/session/heartbeat', json({ sessionId }), heartbeatResponseSchema),

  /** Fire-and-forget close for `pagehide`; a string body is sent as text/plain. */
  closeBeacon: (sessionId: string) =>
    navigator.sendBeacon('/api/session/close', JSON.stringify({ sessionId })),

  upload: (sessionId: string, file: File) => {
    const form = new FormData();
    form.append('file', file);
    return request(
      `/api/session/document?${sessionQuery(sessionId)}`,
      { method: 'POST', body: form },
      uploadResponseSchema,
    );
  },

  status: (sessionId: string) =>
    request(`/api/session/status?${sessionQuery(sessionId)}`, {}, sessionStatusResponseSchema),

  /** The bytes the server holds for the session's document (used after OCR). */
  documentBlob: async (sessionId: string): Promise<Blob> => {
    const res = await fetch(`/api/session/document?${sessionQuery(sessionId)}`).catch(() => {
      throw new UiError('Could not reach the server. Check that it is running and try again.');
    });
    if (!res.ok) {
      const parsed = apiErrorSchema.safeParse(await res.json().catch(() => null));
      if (parsed.success) {
        throw new UiError(parsed.data.message, parsed.data.code, parsed.data.requestId);
      }
      throw new UiError(`Could not load the document (HTTP ${res.status}).`);
    }
    return res.blob();
  },

  query: (body: QueryRequest) => request('/api/query', json(body), queryResponseSchema),

  wikiIndex: (signal?: AbortSignal) => request('/api/wiki', { signal }, wikiIndexResponseSchema),

  wikiPage: (slug: string, signal?: AbortSignal) =>
    request(`/api/wiki/${encodeURIComponent(slug)}`, { signal }, wikiPageResponseSchema),
};
