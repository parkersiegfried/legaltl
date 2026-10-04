import Anthropic from '@anthropic-ai/sdk';
import type {
  BetaContentBlock,
  BetaFallbackBlock,
  BetaMessage,
  BetaMessageStreamParams,
  BetaTextBlock,
  BetaThinkingBlock,
  BetaToolUseBlock,
  BetaUsage,
} from '@anthropic-ai/sdk/resources/beta/messages';
import type { Effort } from '@legaltl/shared';
import { describe, expect, it, vi } from 'vitest';
import { AppError } from '../errors';
import {
  AnthropicProvider,
  REFUSAL_FALLBACK_BETA,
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

function message(content: BetaContentBlock[], overrides: Partial<BetaMessage> = {}): BetaMessage {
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
  } as BetaMessage;
}

const text = (t: string) => ({ type: 'text', text: t, citations: null }) as BetaTextBlock;

interface Settings {
  structuredOutput?: AnthropicProviderConfig['structuredOutput'];
  refusalFallback?: boolean;
  effort?: Effort;
}

function setup(reply: BetaMessage | Error, settings: Settings = {}) {
  const stream = vi.fn((params: BetaMessageStreamParams) => {
    void params;
    return {
      finalMessage: () => (reply instanceof Error ? Promise.reject(reply) : Promise.resolve(reply)),
    };
  });
  const client: AnthropicClient = { beta: { messages: { stream } } };
  const provider = new AnthropicProvider({
    name: 'anthropic',
    config: {
      type: 'anthropic',
      apiKeyEnv: 'ANTHROPIC_API_KEY',
      structuredOutput: settings.structuredOutput ?? 'json_schema',
      refusalFallback: settings.refusalFallback ?? false,
    },
    model: 'claude-sonnet-5-5',
    effort: settings.effort,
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
    const { provider, params } = setup(message([]), { structuredOutput: 'tool' });
    await provider.complete({ ...baseRequest, jsonSchema: schema });
    expect(params().tools).toEqual([
      expect.objectContaining({ name: STRUCTURED_OUTPUT_TOOL, input_schema: schema }),
    ]);
    expect(params().tool_choice).toEqual({ type: 'tool', name: STRUCTURED_OUTPUT_TOOL });
    expect(params().output_config).toBeUndefined();
  });

  it('sends neither output_config nor tools for plain text requests', async () => {
    const { provider, params } = setup(message([text('ok')]), { structuredOutput: 'tool' });
    await provider.complete(baseRequest);
    expect(params().output_config).toBeUndefined();
    expect(params().tools).toBeUndefined();
  });

  it('sends the configured effort in output_config', async () => {
    const { provider, params } = setup(message([text('ok')]), { effort: 'low' });
    await provider.complete(baseRequest);
    expect(params().output_config).toEqual({ effort: 'low' });
  });

  it('combines effort with the json_schema output format', async () => {
    const { provider, params } = setup(message([text('{"intent":"clause"}')]), { effort: 'high' });
    await provider.complete({ ...baseRequest, jsonSchema: schema });
    expect(params().output_config).toEqual({
      effort: 'high',
      format: { type: 'json_schema', schema },
    });
  });

  it('sends effort alongside the forced tool in tool mode', async () => {
    const { provider, params } = setup(message([]), { structuredOutput: 'tool', effort: 'low' });
    await provider.complete({ ...baseRequest, jsonSchema: schema });
    expect(params().output_config).toEqual({ effort: 'low' });
    expect(params().tool_choice).toEqual({ type: 'tool', name: STRUCTURED_OUTPUT_TOOL });
  });

  it('opts into the default server-side refusal fallback when enabled', async () => {
    const { provider, params } = setup(message([text('ok')]), { refusalFallback: true });
    await provider.complete(baseRequest);
    expect(params().betas).toEqual([REFUSAL_FALLBACK_BETA]);
    expect(params().fallbacks).toBe('default');
    expect(REFUSAL_FALLBACK_BETA).toBe('server-side-fallback-2026-07-01');
  });

  it('sends no beta header or fallbacks when the fallback is off', async () => {
    const { provider, params } = setup(message([text('ok')]));
    await provider.complete(baseRequest);
    expect(params().betas).toBeUndefined();
    expect(params().fallbacks).toBeUndefined();
  });
});

describe('AnthropicProvider response handling', () => {
  it('returns text from text blocks only, plus usage including cache reads', async () => {
    const thinking = {
      type: 'thinking',
      thinking: '',
      signature: 'sig',
    } as BetaThinkingBlock;
    const { provider } = setup(
      message([thinking, text('Plain '), text('English.')], {
        usage: {
          input_tokens: 10,
          output_tokens: 7,
          cache_creation_input_tokens: 100,
          cache_read_input_tokens: 2000,
        } as BetaUsage,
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
    } as BetaToolUseBlock;
    const { provider } = setup(message([toolUse], { stop_reason: 'tool_use' }), {
      structuredOutput: 'tool',
    });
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

  it('after a mid-stream fallback, joins the text on both sides and reports the fallback model', async () => {
    const fallbackBlock = {
      type: 'fallback',
      from: { model: 'claude-sonnet-5-5' },
      to: { model: 'claude-sonnet-5' },
    } as BetaFallbackBlock;
    const { provider } = setup(
      message([text('{"intent":'), fallbackBlock, text('"clause"}')], {
        model: 'claude-sonnet-5',
        usage: {
          input_tokens: 40,
          output_tokens: 6,
          cache_creation_input_tokens: 0,
          cache_read_input_tokens: 0,
          iterations: [
            { type: 'message', model: 'claude-sonnet-5-5', input_tokens: 40, output_tokens: 3 },
            {
              type: 'fallback_message',
              model: 'claude-sonnet-5',
              input_tokens: 40,
              output_tokens: 6,
            },
          ],
        } as unknown as BetaUsage,
      }),
      { refusalFallback: true },
    );
    const result = await provider.complete({ ...baseRequest, jsonSchema: schema });
    expect(result.text).toBe('{"intent":"clause"}');
    expect(result.json).toEqual({ intent: 'clause' });
    expect(result.model).toBe('claude-sonnet-5');
    expect(result.servedByFallback).toBe(true);
    expect(result.usage).toEqual({ inputTokens: 40, outputTokens: 6, cacheReadTokens: 0 });
  });

  it('flags a sticky-routed fallback turn, which has no fallback block', async () => {
    const { provider } = setup(
      message([text('ok')], {
        model: 'claude-sonnet-5',
        usage: {
          input_tokens: 1,
          output_tokens: 1,
          iterations: [{ type: 'fallback_message', model: 'claude-sonnet-5' }],
        } as unknown as BetaUsage,
      }),
      { refusalFallback: true },
    );
    expect((await provider.complete(baseRequest)).servedByFallback).toBe(true);
  });

  it('reports a refusal when the whole fallback chain declines', async () => {
    const { provider } = setup(message([], { stop_reason: 'refusal' }), { refusalFallback: true });
    const result = await provider.complete(baseRequest);
    expect(result.stopReason).toBe('refusal');
    expect(result.text).toBe('');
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
