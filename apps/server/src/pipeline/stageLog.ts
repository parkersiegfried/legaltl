import type { Logger } from '../logger';
import type { CompletionResult } from '../models/provider';

/** The logger methods the pipeline uses; pino loggers and Fastify's `request.log` both fit. */
export type PipelineLogger = Pick<Logger, 'debug' | 'info' | 'warn'>;

/** Milliseconds since `startedAt` (a `performance.now()` value), rounded. */
export function elapsedMs(startedAt: number): number {
  return Math.round(performance.now() - startedAt);
}

/**
 * Log fields for the model calls of one pipeline stage (§11): the serving model and summed token
 * usage. Never includes prompt or output text.
 */
export function modelCallFields(responses: readonly CompletionResult[]) {
  const sum = (pick: (r: CompletionResult) => number) =>
    responses.reduce((total, r) => total + pick(r), 0);
  return {
    model: responses.at(-1)?.model,
    calls: responses.length,
    inputTokens: sum((r) => r.usage.inputTokens),
    outputTokens: sum((r) => r.usage.outputTokens),
    cacheReadTokens: sum((r) => r.usage.cacheReadTokens),
    ...(responses.some((r) => r.servedByFallback) && { servedByFallback: true }),
  };
}
