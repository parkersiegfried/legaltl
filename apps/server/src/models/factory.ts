import Anthropic from '@anthropic-ai/sdk';
import type { AppConfig } from '@legaltl/shared';
import OpenAI from 'openai';
import { ConfigError } from '../errors';
import { AnthropicProvider, type AnthropicClient } from './anthropic';
import { MockProvider, type MockScript } from './mock';
import { OpenAiCompatibleProvider, type OpenAiClient } from './openaiCompatible';
import type { ModelProvider } from './provider';

export const MODEL_ROLES = ['classifier', 'generator'] as const;
export type ModelRole = (typeof MODEL_ROLES)[number];

export interface ProviderFactoryDeps {
  /** Where API keys are read from; defaults to process.env. */
  env?: Record<string, string | undefined>;
  /** Scripted replies for roles whose provider has `type: mock`. */
  mockScripts?: Partial<Record<ModelRole, MockScript>>;
  /** SDK client constructors, overridable so tests never touch the network. */
  createAnthropicClient?: (options: { apiKey: string }) => AnthropicClient;
  createOpenAiClient?: (options: { apiKey: string; baseURL: string }) => OpenAiClient;
}

// Local servers (vLLM, Ollama) ignore the key, but the OpenAI SDK requires a non-empty one and
// would otherwise fall back to OPENAI_API_KEY.
const NO_API_KEY = 'not-needed';

function requireEnv(
  env: Record<string, string | undefined>,
  variable: string,
  providerName: string,
): string {
  const value = env[variable];
  if (!value) {
    throw new ConfigError(
      `Environment variable ${variable} (providers.${providerName}.apiKeyEnv) is not set`,
    );
  }
  return value;
}

/** Build the provider configured for one model role. Throws ConfigError on a missing API key. */
export function createModelProvider(
  config: AppConfig,
  role: ModelRole,
  deps: ProviderFactoryDeps = {},
): ModelProvider {
  const env = deps.env ?? process.env;
  const { provider: name, model, effort } = config.models[role];
  const providerConfig = config.providers[name];
  if (!providerConfig) {
    throw new ConfigError(`models.${role}.provider "${name}" is not defined under providers`);
  }

  switch (providerConfig.type) {
    case 'anthropic': {
      const apiKey = requireEnv(env, providerConfig.apiKeyEnv, name);
      const createClient = deps.createAnthropicClient ?? ((o) => new Anthropic(o));
      return new AnthropicProvider({
        name,
        config: providerConfig,
        model,
        effort,
        client: createClient({ apiKey }),
      });
    }
    case 'openai-compatible': {
      const apiKey = providerConfig.apiKeyEnv
        ? requireEnv(env, providerConfig.apiKeyEnv, name)
        : NO_API_KEY;
      const createClient = deps.createOpenAiClient ?? ((o) => new OpenAI(o));
      return new OpenAiCompatibleProvider({
        name,
        config: providerConfig,
        model,
        effort,
        client: createClient({ apiKey, baseURL: providerConfig.baseUrl }),
      });
    }
    case 'mock':
      // Scripted replies don't think, so `effort` has nothing to control.
      return new MockProvider(deps.mockScripts?.[role], model);
  }
}

/** Build the classifier and generator providers. */
export function createModelProviders(
  config: AppConfig,
  deps: ProviderFactoryDeps = {},
): Record<ModelRole, ModelProvider> {
  return {
    classifier: createModelProvider(config, 'classifier', deps),
    generator: createModelProvider(config, 'generator', deps),
  };
}
