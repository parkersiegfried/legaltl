import { describe, expect, it } from 'vitest';
import { AppError } from '../errors';
import { MockProvider } from './mock';
import type { CompletionRequest } from './provider';

const request: CompletionRequest = {
  system: 'sys',
  messages: [{ role: 'user', content: 'hi' }],
  maxOutputTokens: 100,
};
const jsonRequest: CompletionRequest = { ...request, jsonSchema: { type: 'object' } };

describe('MockProvider', () => {
  it('returns scripted replies in order and records each request', async () => {
    const provider = new MockProvider(
      [{ text: 'first' }, { json: { a: 1 }, usage: { inputTokens: 5 } }],
      'mock-x',
    );
    expect(await provider.complete(request)).toEqual({
      text: 'first',
      usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0 },
      model: 'mock-x',
      stopReason: 'end',
    });
    const second = await provider.complete(jsonRequest);
    expect(second.json).toEqual({ a: 1 });
    expect(second.text).toBe('{"a":1}');
    expect(second.usage.inputTokens).toBe(5);
    expect(provider.calls).toEqual([request, jsonRequest]);
  });

  it('accepts a function script that sees the request and call index', async () => {
    const provider = new MockProvider((req, i) => ({ text: `${req.system}-${i}` }));
    expect((await provider.complete(request)).text).toBe('sys-0');
    expect((await provider.complete(request)).text).toBe('sys-1');
  });

  it('parses text as JSON only for structured requests, like a real adapter', async () => {
    const provider = new MockProvider([{ text: '{"a":1}' }, { text: '{"a":1}' }, { text: 'nope' }]);
    expect((await provider.complete(request)).json).toBeUndefined();
    expect((await provider.complete(jsonRequest)).json).toEqual({ a: 1 });
    expect((await provider.complete(jsonRequest)).json).toBeUndefined();
  });

  it('throws a scripted error', async () => {
    const error = new Error('boom');
    const provider = new MockProvider([{ error }]);
    await expect(provider.complete(request)).rejects.toBe(error);
  });

  it('throws MODEL_PROVIDER_ERROR when the script runs out', async () => {
    const provider = new MockProvider([]);
    const err = await provider.complete(request).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(AppError);
    expect((err as AppError).code).toBe('MODEL_PROVIDER_ERROR');
  });
});
