import Anthropic from '@anthropic-ai/sdk';
import { describe, expect, it, vi } from 'vitest';
import { AppError } from '../errors';
import {
  AnthropicProvider,
  STRUCTURED_OUTPUT_TOOL,
  type AnthropicClient,
  type AnthropicProviderConfig,
} from './anthropic';
import type { CompletionRequest, JSONSchema } from './provider';

const schema: JSONSchema = {
  type: 'object',
  properties: { intent: { type: 'string' } },
  required: ['intent'],
  additionalProperties: false,
};

const baseRequest: CompletionRequest = {
  system: 'You classify queries.',
  messages: [{ role: 'user', content: 'What is severability?' }],
  maxOutputTokens: 512,
};

function message(
  content: Anthropic.ContentBlock[],
  overrides: Partial<Anthropic.Message> = {},
): Anthropic.Message {
  return {
    id: 'msg_1',
    type: 'message',
    role: 'assistant',
    model: 'claude-sonnet-5-5',
    content,
    stop_reason: 'end_turn',
    stop_sequence: null,
    usage: {
      input_tokens: 10,
      output_tokens: 5,
      cache_creation_input_tokens: null,
      cache_read_input_tokens: null,
    },
    ...overrides,
  } as Anthropic.Message;
}

const text = (t: string) => ({ type: 'text', text: t, citations: null }) as Anthropic.TextBlock;

function setup(
  reply: Anthropic.Message | Error,
  structuredOutput: AnthropicProviderConfig['structuredOutput'] = 'json_schema',
) {
  const stream = vi.fn((params: Anthropic.MessageStreamParams) => {
    void params;
    return {
      finalMessage: () => (reply instanceof Error ? Promise.reject(reply) : Promise.resolve(reply)),
    };
  });
  const client: AnthropicClient = { messages: { stream } };
  const provider = new AnthropicProvider({
    name: 'anthropic',
    config: { type: 'anthropic', apiKeyEnv: 'ANTHROPIC_API_KEY', structuredOutput },
    model: 'claude-sonnet-5-5',
    client,
  });
  const params = () => stream.mock.calls[0]![0];
  return { provider, stream, params };
}

describe('AnthropicProvider request shaping', () => {
  it('sends model, max_tokens, system, and messages; no cache breakpoint without a prefix', async () => {
    const { provider, params } = setup(message([text('Severability means...')]));
    await provider.complete(baseRequest);
    expect(params()).toEqual({
      model: 'claude-sonnet-5-5',
      max_tokens: 512,
      system: [{ type: 'text', text: 'You classify queries.' }],
      messages: [{ role: 'user', content: 'What is severability?' }],
    });
  });

  it('puts cache_control on the cacheable prefix block, after the system prompt', async () => {
    const { provider, params } = setup(message([text('ok')]));
    await provider.complete({ ...baseRequest, cacheablePrefix: 'Vocabulary: ...' });
    expect(params().system).toEqual([
      { type: 'text', text: 'You classify queries.' },
      { type: 'text', text: 'Vocabulary: ...', cache_control: { type: 'ephemeral' } },
    ]);
  });

  it('json_schema mode uses output_config.format and no tools', async () => {
    const { provider, params } = setup(message([text('{"intent":"clause"}')]));
    await provider.complete({ ...baseRequest, jsonSchema: schema });
    expect(params().output_config).toEqual({ format: { type: 'json_schema', schema } });
    expect(params().tools).toBeUndefined();
    expect(params().tool_choice).toBeUndefined();
  });

  it('tool mode forces a call to the structured-output tool', async () => {
    const { provider, params } = setup(message([]), 'tool');
    await provider.complete({ ...baseRequest, jsonSchema: schema });
    expect(params().tools).toEqual([
      expect.objectContaining({ name: STRUCTURED_OUTPUT_TOOL, input_schema: schema }),
    ]);
    expect(params().tool_choice).toEqual({ type: 'tool', name: STRUCTURED_OUTPUT_TOOL });
    expect(params().output_config).toBeUndefined();
  });

  it('sends neither output_config nor tools for plain text requests', async () => {
    const { provider, params } = setup(message([text('ok')]), 'tool');
    await provider.complete(baseRequest);
    expect(params().output_config).toBeUndefined();
    expect(params().tools).toBeUndefined();
  });
});

describe('AnthropicProvider response handling', () => {
  it('returns text from text blocks only, plus usage including cache reads', async () => {
    const thinking = {
      type: 'thinking',
      thinking: '',
      signature: 'sig',
    } as Anthropic.ThinkingBlock;
    const { provider } = setup(
      message([thinking, text('Plain '), text('English.')], {
        usage: {
          input_tokens: 10,
          output_tokens: 7,
          cache_creation_input_tokens: 100,
          cache_read_input_tokens: 2000,
        } as Anthropic.Usage,
      }),
    );
    const result = await provider.complete(baseRequest);
    expect(result).toEqual({
      text: 'Plain English.',
      usage: { inputTokens: 2110, outputTokens: 7, cacheReadTokens: 2000 },
      model: 'claude-sonnet-5-5',
      stopReason: 'end',
    });
    expect(result.json).toBeUndefined();
  });

  it('json_schema mode parses the text output as JSON', async () => {
    const { provider } = setup(message([text('{"intent":"clause"}')]));
    const result = await provider.complete({ ...baseRequest, jsonSchema: schema });
    expect(result.json).toEqual({ intent: 'clause' });
  });

  it('tool mode returns the tool input as json and as a JSON string', async () => {
    const toolUse = {
      type: 'tool_use',
      id: 'toolu_1',
      name: STRUCTURED_OUTPUT_TOOL,
      input: { intent: 'general' },
    } as Anthropic.ToolUseBlock;
    const { provider } = setup(message([toolUse], { stop_reason: 'tool_use' }), 'tool');
    const result = await provider.complete({ ...baseRequest, jsonSchema: schema });
    expect(result.json).toEqual({ intent: 'general' });
    expect(result.text).toBe('{"intent":"general"}');
    expect(result.stopReason).toBe('end');
  });

  it('leaves json undefined when the output is not JSON', async () => {
    const { provider } = setup(message([text('{"intent": "cla')], { stop_reason: 'max_tokens' }));
    const result = await provider.complete({ ...baseRequest, jsonSchema: schema });
    expect(result.json).toBeUndefined();
    expect(result.text).toBe('{"intent": "cla');
    expect(result.stopReason).toBe('max_tokens');
  });

  it('maps a refusal stop reason', async () => {
    const { provider } = setup(message([], { stop_reason: 'refusal' }));
    expect((await provider.complete(baseRequest)).stopReason).toBe('refusal');
  });

  it('wraps SDK errors in MODEL_PROVIDER_ERROR with the HTTP status', async () => {
    const sdkError = new Anthropic.RateLimitError(
      429,
      { type: 'error', error: { type: 'rate_limit_error', message: 'Rate limited' } },
      'Rate limited',
      new Headers(),
    );
    const { provider } = setup(sdkError);
    const err = await provider.complete(baseRequest).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(AppError);
    expect((err as AppError).code).toBe('MODEL_PROVIDER_ERROR');
    expect((err as AppError).message).toContain('"anthropic"');
    expect((err as AppError).message).toContain('HTTP 429');
    expect((err as AppError).cause).toBe(sdkError);
  });
});
