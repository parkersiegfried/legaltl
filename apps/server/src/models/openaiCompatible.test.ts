import type { Effort } from '@legaltl/shared';
import OpenAI from 'openai';
import { describe, expect, it, vi } from 'vitest';
import { AppError } from '../errors';
import {
  jsonObjectInstruction,
  OpenAiCompatibleProvider,
  STRUCTURED_OUTPUT_NAME,
  type OpenAiClient,
  type OpenAiCompatibleProviderConfig,
} from './openaiCompatible';
import type { CompletionRequest, JSONSchema } from './provider';

type Mode = OpenAiCompatibleProviderConfig['structuredOutput'];
type ChatParams = OpenAI.Chat.ChatCompletionCreateParamsNonStreaming;

const schema: JSONSchema = {
  type: 'object',
  properties: { intent: { type: 'string' } },
  required: ['intent'],
  additionalProperties: false,
};

const baseRequest: CompletionRequest = {
  system: 'You classify queries.',
  cacheablePrefix: 'Vocabulary: ...',
  messages: [{ role: 'user', content: 'What is severability?' }],
  maxOutputTokens: 512,
};

function completion(
  message: Partial<OpenAI.Chat.ChatCompletionMessage>,
  finishReason: string = 'stop',
  usage: Record<string, unknown> = { prompt_tokens: 20, completion_tokens: 4, total_tokens: 24 },
): OpenAI.Chat.ChatCompletion {
  return {
    id: 'cmpl_1',
    object: 'chat.completion',
    created: 0,
    model: 'deepseek-chat',
    choices: [
      {
        index: 0,
        finish_reason: finishReason,
        logprobs: null,
        message: { role: 'assistant', content: null, refusal: null, ...message },
      },
    ],
    usage,
  } as unknown as OpenAI.Chat.ChatCompletion;
}

function setup(
  reply: OpenAI.Chat.ChatCompletion | Error,
  mode: Mode = 'json_schema',
  effort?: Effort,
) {
  const create = vi.fn((params: ChatParams) => {
    void params;
    return reply instanceof Error ? Promise.reject(reply) : Promise.resolve(reply);
  });
  const client: OpenAiClient = { chat: { completions: { create } } };
  const provider = new OpenAiCompatibleProvider({
    name: 'deepseek',
    config: {
      type: 'openai-compatible',
      baseUrl: 'https://api.example.com',
      apiKeyEnv: 'DEEPSEEK_API_KEY',
      structuredOutput: mode,
    },
    model: 'deepseek-chat',
    effort,
    client,
  });
  const params = () => create.mock.calls[0]![0];
  return { provider, params };
}

describe('OpenAiCompatibleProvider request shaping', () => {
  it('sends model, max_tokens, and one system message with the cacheable prefix after the prompt', async () => {
    const { provider, params } = setup(completion({ content: 'ok' }));
    await provider.complete(baseRequest);
    expect(params()).toEqual({
      model: 'deepseek-chat',
      max_tokens: 512,
      messages: [
        { role: 'system', content: 'You classify queries.\n\nVocabulary: ...' },
        { role: 'user', content: 'What is severability?' },
      ],
    });
  });

  it('sends the configured effort as reasoning_effort', async () => {
    const { provider, params } = setup(completion({ content: 'ok' }), 'json_schema', 'low');
    await provider.complete(baseRequest);
    expect(params().reasoning_effort).toBe('low');
  });

  it('json_schema mode sends a strict response_format', async () => {
    const { provider, params } = setup(completion({ content: '{"intent":"clause"}' }));
    await provider.complete({ ...baseRequest, jsonSchema: schema });
    expect(params().response_format).toEqual({
      type: 'json_schema',
      json_schema: { name: STRUCTURED_OUTPUT_NAME, schema, strict: true },
    });
    expect(params().tools).toBeUndefined();
  });

  it('json_object mode sends json_object and puts the schema in the system prompt', async () => {
    const { provider, params } = setup(
      completion({ content: '{"intent":"clause"}' }),
      'json_object',
    );
    await provider.complete({ ...baseRequest, jsonSchema: schema });
    expect(params().response_format).toEqual({ type: 'json_object' });
    expect(params().messages[0]).toEqual({
      role: 'system',
      content: `You classify queries.\n\nVocabulary: ...\n\n${jsonObjectInstruction(schema)}`,
    });
    expect(jsonObjectInstruction(schema)).toContain(JSON.stringify(schema));
  });

  it('tool mode forces a call to the structured-output function', async () => {
    const { provider, params } = setup(completion({ content: null }), 'tool');
    await provider.complete({ ...baseRequest, jsonSchema: schema });
    expect(params().tools).toEqual([
      {
        type: 'function',
        function: expect.objectContaining({
          name: STRUCTURED_OUTPUT_NAME,
          parameters: schema,
        }) as unknown,
      },
    ]);
    expect(params().tool_choice).toEqual({
      type: 'function',
      function: { name: STRUCTURED_OUTPUT_NAME },
    });
    expect(params().response_format).toBeUndefined();
  });

  it('sends no structured-output fields for plain text requests', async () => {
    const { provider, params } = setup(completion({ content: 'ok' }), 'tool');
    await provider.complete(baseRequest);
    expect(params().response_format).toBeUndefined();
    expect(params().tools).toBeUndefined();
    expect(params().messages[0]?.content).toBe('You classify queries.\n\nVocabulary: ...');
  });
});

describe('OpenAiCompatibleProvider JSON extraction', () => {
  it('json_schema mode parses message content', async () => {
    const { provider } = setup(completion({ content: '{"intent":"clause"}' }));
    const result = await provider.complete({ ...baseRequest, jsonSchema: schema });
    expect(result.json).toEqual({ intent: 'clause' });
    expect(result.stopReason).toBe('end');
  });

  it('json_object mode tolerates a fenced JSON block', async () => {
    const { provider } = setup(
      completion({ content: '```json\n{"intent":"general"}\n```' }),
      'json_object',
    );
    const result = await provider.complete({ ...baseRequest, jsonSchema: schema });
    expect(result.json).toEqual({ intent: 'general' });
  });

  it('tool mode parses the function arguments', async () => {
    const { provider } = setup(
      completion(
        {
          content: null,
          tool_calls: [
            {
              id: 'call_1',
              type: 'function',
              function: { name: STRUCTURED_OUTPUT_NAME, arguments: '{"intent":"clause"}' },
            },
          ],
        },
        'tool_calls',
      ),
      'tool',
    );
    const result = await provider.complete({ ...baseRequest, jsonSchema: schema });
    expect(result.json).toEqual({ intent: 'clause' });
    expect(result.text).toBe('{"intent":"clause"}');
    expect(result.stopReason).toBe('end');
  });

  it('leaves json undefined for invalid JSON and maps finish_reason length', async () => {
    const { provider } = setup(completion({ content: '{"intent": "cl' }, 'length'));
    const result = await provider.complete({ ...baseRequest, jsonSchema: schema });
    expect(result.json).toBeUndefined();
    expect(result.text).toBe('{"intent": "cl');
    expect(result.stopReason).toBe('max_tokens');
  });

  it('maps a refusal message to the refusal stop reason', async () => {
    const { provider } = setup(completion({ content: null, refusal: 'I cannot help with that.' }));
    const result = await provider.complete(baseRequest);
    expect(result.stopReason).toBe('refusal');
    expect(result.text).toBe('');
  });

  it('reports usage, reading cached tokens from either the standard or the DeepSeek field', async () => {
    const standard = setup(
      completion({ content: 'ok' }, 'stop', {
        prompt_tokens: 3000,
        completion_tokens: 9,
        total_tokens: 3009,
        prompt_tokens_details: { cached_tokens: 2048 },
      }),
    );
    expect((await standard.provider.complete(baseRequest)).usage).toEqual({
      inputTokens: 3000,
      outputTokens: 9,
      cacheReadTokens: 2048,
    });

    const deepSeek = setup(
      completion({ content: 'ok' }, 'stop', {
        prompt_tokens: 3000,
        completion_tokens: 9,
        total_tokens: 3009,
        prompt_cache_hit_tokens: 1024,
      }),
    );
    const result = await deepSeek.provider.complete(baseRequest);
    expect(result.usage.cacheReadTokens).toBe(1024);
    expect(result.model).toBe('deepseek-chat');
  });

  it('wraps SDK errors in MODEL_PROVIDER_ERROR with the HTTP status', async () => {
    const sdkError = new OpenAI.AuthenticationError(
      401,
      { message: 'Invalid API key' },
      'Invalid API key',
      new Headers(),
    );
    const { provider } = setup(sdkError);
    const err = await provider.complete(baseRequest).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(AppError);
    expect((err as AppError).code).toBe('MODEL_PROVIDER_ERROR');
    expect((err as AppError).message).toContain('"deepseek"');
    expect((err as AppError).message).toContain('HTTP 401');
    expect((err as AppError).cause).toBe(sdkError);
  });
});
