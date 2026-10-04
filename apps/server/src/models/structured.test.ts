import { Writable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { AppError, ModelProviderError } from '../errors';
import { createLogger } from '../logger';
import { MockProvider, type MockReply } from './mock';
import { completeStructured, toPortableJsonSchema } from './structured';

const outputSchema = z.strictObject({
  intent: z.enum(['general', 'clause']),
  tags: z.array(z.string()),
  reason: z.string().max(200),
});

const request = {
  system: 'Classify the query.',
  cacheablePrefix: 'Vocabulary: clause_type:severability',
  messages: [{ role: 'user' as const, content: 'SECRET-QUERY-TEXT' }],
  maxOutputTokens: 512,
};

const valid = {
  intent: 'clause',
  tags: ['clause_type:severability'],
  reason: 'asks about a clause',
};

function setup(replies: MockReply[]) {
  const output: string[] = [];
  const destination = new Writable({
    write(chunk: Buffer, _encoding, callback) {
      output.push(chunk.toString());
      callback();
    },
  });
  const provider = new MockProvider(replies);
  const run = () =>
    completeStructured({
      provider,
      request,
      schema: outputSchema,
      errorCode: 'CLASSIFIER_INVALID_OUTPUT',
      log: createLogger({ level: 'debug', destination }),
    });
  const logs = () => output.join('');
  return { provider, run, logs };
}

describe('toPortableJsonSchema', () => {
  it('closes objects, drops $schema, and moves unsupported keywords into description', () => {
    const json = toPortableJsonSchema(
      z.object({
        reason: z.string().max(200).describe('Why'),
        nested: z.object({ list: z.array(z.string().min(1)).min(2) }),
      }),
    );
    expect(json).toEqual({
      type: 'object',
      properties: {
        reason: { type: 'string', description: 'Why\n\nConstraints: {"maxLength":200}' },
        nested: {
          type: 'object',
          properties: {
            list: {
              type: 'array',
              items: { type: 'string', description: 'Constraints: {"minLength":1}' },
              description: 'Constraints: {"minItems":2}',
            },
          },
          required: ['list'],
          additionalProperties: false,
        },
      },
      required: ['reason', 'nested'],
      additionalProperties: false,
    });
  });

  it('keeps enums', () => {
    const json = toPortableJsonSchema(outputSchema);
    expect(json.properties).toMatchObject({
      intent: { type: 'string', enum: ['general', 'clause'] },
    });
  });

  it('rejects a non-object root', () => {
    expect(() => toPortableJsonSchema(z.string())).toThrow(TypeError);
  });
});

describe('completeStructured', () => {
  it('returns validated output from a single call and passes the JSON schema', async () => {
    const { provider, run } = setup([{ json: valid }]);
    const result = await run();
    expect(result.value).toEqual(valid);
    expect(result.responses).toHaveLength(1);
    expect(provider.calls).toHaveLength(1);
    expect(provider.calls[0]).toEqual({
      ...request,
      jsonSchema: toPortableJsonSchema(outputSchema),
    });
  });

  it('retries once with the parse error fed back, then succeeds', async () => {
    const { provider, run, logs } = setup([{ text: 'not json at all' }, { json: valid }]);
    const result = await run();
    expect(result.value).toEqual(valid);
    expect(result.responses).toHaveLength(2);

    const retry = provider.calls[1]!;
    expect(retry.system).toBe(request.system);
    expect(retry.cacheablePrefix).toBe(request.cacheablePrefix);
    expect(retry.jsonSchema).toEqual(provider.calls[0]!.jsonSchema);
    expect(retry.messages.slice(0, 2)).toEqual([
      request.messages[0],
      { role: 'assistant', content: 'not json at all' },
    ]);
    expect(retry.messages[2]?.role).toBe('user');
    expect(retry.messages[2]?.content).toContain('not valid JSON');

    expect(logs()).toContain('retrying');
    expect(logs()).toContain('invalid_json');
  });

  it('feeds schema violations back to the model', async () => {
    const { provider, run } = setup([
      { json: { intent: 'shrug', tags: [], reason: 'x'.repeat(201) } },
      { json: valid },
    ]);
    await run();
    const feedback = provider.calls[1]!.messages[2]!.content;
    expect(feedback).toContain('did not match the required schema');
    expect(feedback).toContain('intent');
    expect(feedback).toContain('reason');
  });

  it('tells the model when its output was cut off', async () => {
    const { provider, run } = setup([
      { text: '{"intent": "cla', stopReason: 'max_tokens' },
      { json: valid },
    ]);
    await run();
    expect(provider.calls[1]!.messages[2]!.content).toContain('cut off');
  });

  it('throws the caller-chosen typed error after the retry also fails', async () => {
    const { provider, run, logs } = setup([
      { text: 'MODEL-OUTPUT-ONE' },
      { json: { intent: 'clause', tags: 'MODEL-OUTPUT-TWO', reason: 'r' } },
    ]);
    const err = await run().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(AppError);
    expect((err as AppError).code).toBe('CLASSIFIER_INVALID_OUTPUT');
    expect((err as AppError).statusCode).toBe(502);
    expect(provider.calls).toHaveLength(2);

    // Two warnings with issue paths/codes, and no query text or model output.
    expect(logs().match(/"level":40/g)).toHaveLength(2);
    expect(logs()).toContain('"path":"tags"');
    expect(logs()).not.toContain('SECRET-QUERY-TEXT');
    expect(logs()).not.toContain('MODEL-OUTPUT');
  });

  it('does not retry provider errors', async () => {
    const error = new ModelProviderError('down');
    const { provider, run } = setup([{ error }, { json: valid }]);
    await expect(run()).rejects.toBe(error);
    expect(provider.calls).toHaveLength(1);
  });
});
