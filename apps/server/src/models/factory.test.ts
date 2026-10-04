import type {
  BetaMessage,
  BetaMessageStreamParams,
} from '@anthropic-ai/sdk/resources/beta/messages';
import type OpenAI from 'openai';
import { describe, expect, it, vi } from 'vitest';
import { parseConfig } from '../config';
import { AppError } from '../errors';
import { AnthropicProvider, type AnthropicClient } from './anthropic';
import { createModelProvider, createModelProviders, type ProviderFactoryDeps } from './factory';
import { MockProvider } from './mock';
import { OpenAiCompatibleProvider, type OpenAiClient } from './openaiCompatible';

const config = parseConfig({
  models: {
    classifier: { provider: 'local', model: 'llama3.1', maxOutputTokens: 512 },
    generator: { provider: 'anthropic', model: 'claude-opus-5-5', maxOutputTokens: 4096 },
  },
  providers: {
    anthropic: { type: 'anthropic', apiKeyEnv: 'ANTHROPIC_API_KEY' },
    deepseek: {
      type: 'openai-compatible',
      baseUrl: 'https://api.deepseek.com',
      apiKeyEnv: 'DEEPSEEK_API_KEY',
      structuredOutput: 'json_object',
    },
    local: {
      type: 'openai-compatible',
      baseUrl: 'http://127.0.0.1:11434/v1',
      structuredOutput: 'json_schema',
    },
    mock: { type: 'mock' },
  },
});

const withRole = (role: 'classifier' | 'generator', provider: string, model: string) => ({
  ...config,
  models: { ...config.models, [role]: { provider, model, maxOutputTokens: 512 } },
});

function fakeDeps(env: Record<string, string | undefined> = {}) {
  const anthropicStream = vi.fn((params: BetaMessageStreamParams) => {
    void params;
    return {
      finalMessage: () =>
        Promise.resolve({
          model: 'claude-opus-5-5',
          content: [],
          stop_reason: 'end_turn',
          usage: { input_tokens: 1, output_tokens: 1 },
        } as unknown as BetaMessage),
    };
  });
  const openAiCreate = vi.fn((params: OpenAI.Chat.ChatCompletionCreateParamsNonStreaming) => {
    void params;
    return Promise.resolve({ model: 'm', choices: [] } as unknown as OpenAI.Chat.ChatCompletion);
  });
  const createAnthropicClient = vi.fn((): AnthropicClient => ({
    beta: { messages: { stream: anthropicStream } },
  }));
  const createOpenAiClient = vi.fn((): OpenAiClient => ({
    chat: { completions: { create: openAiCreate } },
  }));
  const deps: ProviderFactoryDeps = { env, createAnthropicClient, createOpenAiClient };
  return { deps, createAnthropicClient, createOpenAiClient, anthropicStream, openAiCreate };
}

const request = {
  system: 's',
  messages: [{ role: 'user' as const, content: 'q' }],
  maxOutputTokens: 9,
};

describe('createModelProvider', () => {
  it('builds an Anthropic provider with the key from env, the role model, and json_schema output by default', async () => {
    const fake = fakeDeps({ ANTHROPIC_API_KEY: 'sk-test' });
    const provider = createModelProvider(config, 'generator', fake.deps);
    expect(provider).toBeInstanceOf(AnthropicProvider);
    expect(fake.createAnthropicClient).toHaveBeenCalledWith({ apiKey: 'sk-test' });

    await provider.complete({ ...request, jsonSchema: { type: 'object' } });
    const params = fake.anthropicStream.mock.calls[0]![0];
    expect(params.model).toBe('claude-opus-5-5');
    expect(params.output_config?.format?.type).toBe('json_schema');
    expect(params.tool_choice).toBeUndefined();
  });

  it('honours structuredOutput: tool for Anthropic', async () => {
    const fake = fakeDeps({ ANTHROPIC_API_KEY: 'sk-test' });
    const toolConfig = parseConfig({
      ...config,
      providers: {
        ...config.providers,
        anthropic: { type: 'anthropic', apiKeyEnv: 'ANTHROPIC_API_KEY', structuredOutput: 'tool' },
      },
    });
    await createModelProvider(toolConfig, 'generator', fake.deps).complete({
      ...request,
      jsonSchema: { type: 'object' },
    });
    expect(fake.anthropicStream.mock.calls[0]![0].tool_choice?.type).toBe('tool');
  });

  it('passes the role effort and the provider refusal fallback to Anthropic', async () => {
    const fake = fakeDeps({ ANTHROPIC_API_KEY: 'sk-test' });
    const configured = parseConfig({
      ...config,
      models: {
        ...config.models,
        generator: { ...config.models.generator, effort: 'xhigh' },
      },
      providers: {
        ...config.providers,
        anthropic: { type: 'anthropic', apiKeyEnv: 'ANTHROPIC_API_KEY', refusalFallback: true },
      },
    });
    await createModelProvider(configured, 'generator', fake.deps).complete(request);
    const params = fake.anthropicStream.mock.calls[0]![0];
    expect(params.output_config).toEqual({ effort: 'xhigh' });
    expect(params.fallbacks).toBe('default');
  });

  it('passes the role effort to an OpenAI-compatible provider as reasoning_effort', async () => {
    const fake = fakeDeps();
    const configured = parseConfig({
      ...config,
      models: { ...config.models, classifier: { ...config.models.classifier, effort: 'low' } },
    });
    await createModelProvider(configured, 'classifier', fake.deps).complete(request);
    expect(fake.openAiCreate.mock.calls[0]![0].reasoning_effort).toBe('low');
  });

  it('builds an OpenAI-compatible provider with baseUrl, API key, model, and mode', async () => {
    const fake = fakeDeps({ DEEPSEEK_API_KEY: 'ds-key' });
    const provider = createModelProvider(
      withRole('classifier', 'deepseek', 'deepseek-chat'),
      'classifier',
      fake.deps,
    );
    expect(provider).toBeInstanceOf(OpenAiCompatibleProvider);
    expect(fake.createOpenAiClient).toHaveBeenCalledWith({
      apiKey: 'ds-key',
      baseURL: 'https://api.deepseek.com',
    });

    await provider.complete({ ...request, jsonSchema: { type: 'object' } });
    const params = fake.openAiCreate.mock.calls[0]![0];
    expect(params.model).toBe('deepseek-chat');
    expect(params.response_format).toEqual({ type: 'json_object' });
  });

  it('uses a placeholder key for an OpenAI-compatible provider without apiKeyEnv', () => {
    const fake = fakeDeps();
    createModelProvider(config, 'classifier', fake.deps);
    expect(fake.createOpenAiClient).toHaveBeenCalledWith({
      apiKey: 'not-needed',
      baseURL: 'http://127.0.0.1:11434/v1',
    });
  });

  it('builds a mock provider that uses the role script and model name', async () => {
    const provider = createModelProvider(
      withRole('classifier', 'mock', 'mock-classifier'),
      'classifier',
      { mockScripts: { classifier: [{ text: 'scripted' }] } },
    );
    expect(provider).toBeInstanceOf(MockProvider);
    expect(await provider.complete(request)).toMatchObject({
      text: 'scripted',
      model: 'mock-classifier',
    });
  });

  it('fails with CONFIG_INVALID when the API key variable is not set', () => {
    const fake = fakeDeps({ ANTHROPIC_API_KEY: '' });
    const err = (() => {
      try {
        createModelProvider(config, 'generator', fake.deps);
      } catch (e) {
        return e;
      }
    })();
    expect(err).toBeInstanceOf(AppError);
    expect((err as AppError).code).toBe('CONFIG_INVALID');
    expect((err as AppError).message).toContain('ANTHROPIC_API_KEY');
    expect(fake.createAnthropicClient).not.toHaveBeenCalled();
  });
});

describe('createModelProviders', () => {
  it('builds each role from its own provider entry', () => {
    const fake = fakeDeps({ ANTHROPIC_API_KEY: 'sk-test' });
    const providers = createModelProviders(config, fake.deps);
    expect(providers.classifier).toBeInstanceOf(OpenAiCompatibleProvider);
    expect(providers.generator).toBeInstanceOf(AnthropicProvider);
  });
});
