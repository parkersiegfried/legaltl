import type { Effort, ProviderConfig } from '@legaltl/shared';
import type OpenAI from 'openai';
import {
  parseJsonOutput,
  toModelProviderError,
  type CompletionRequest,
  type CompletionResult,
  type JSONSchema,
  type ModelProvider,
  type StopReason,
} from './provider';

export type OpenAiCompatibleProviderConfig = Extract<ProviderConfig, { type: 'openai-compatible' }>;
type StructuredOutputMode = OpenAiCompatibleProviderConfig['structuredOutput'];

type ChatParams = OpenAI.Chat.ChatCompletionCreateParamsNonStreaming;

/** The slice of the SDK client this adapter uses, so tests can pass a fake. */
export interface OpenAiClient {
  chat: {
    completions: {
      create(params: ChatParams): PromiseLike<OpenAI.Chat.ChatCompletion>;
    };
  };
}

/** Name of the schema (json_schema mode) or function (tool mode) used for structured output. */
export const STRUCTURED_OUTPUT_NAME = 'structured_output';

/** Prompt text used in `json_object` mode, where the API only guarantees syntactically valid JSON. */
export function jsonObjectInstruction(schema: JSONSchema): string {
  return (
    'Respond with only a JSON object (no prose, no code fences) that matches this JSON Schema:\n' +
    JSON.stringify(schema)
  );
}

export function buildOpenAiParams(
  req: CompletionRequest,
  model: string,
  mode: StructuredOutputMode,
  effort?: Effort,
): ChatParams {
  // OpenAI-compatible servers cache prompt prefixes automatically, so the cacheable prefix just
  // needs to come first and stay stable; per-request text goes in the user messages.
  const systemParts = [req.system];
  if (req.cacheablePrefix) systemParts.push(req.cacheablePrefix);
  if (req.jsonSchema && mode === 'json_object')
    systemParts.push(jsonObjectInstruction(req.jsonSchema));

  const params: ChatParams = {
    model,
    // `max_tokens` rather than `max_completion_tokens`: it is the field compatible servers
    // (vLLM, Ollama, DeepSeek) accept.
    max_tokens: req.maxOutputTokens,
    messages: [
      { role: 'system', content: systemParts.join('\n\n') },
      ...req.messages.map((m) => ({ role: m.role, content: m.content })),
    ],
  };
  // Only when configured: servers whose models don't reason may reject the field.
  if (effort) params.reasoning_effort = effort;

  if (req.jsonSchema) {
    switch (mode) {
      case 'json_schema':
        params.response_format = {
          type: 'json_schema',
          json_schema: { name: STRUCTURED_OUTPUT_NAME, schema: req.jsonSchema, strict: true },
        };
        break;
      case 'json_object':
        params.response_format = { type: 'json_object' };
        break;
      case 'tool':
        params.tools = [
          {
            type: 'function',
            function: {
              name: STRUCTURED_OUTPUT_NAME,
              description: 'Return your response as the arguments to this function.',
              parameters: req.jsonSchema,
            },
          },
        ];
        params.tool_choice = { type: 'function', function: { name: STRUCTURED_OUTPUT_NAME } };
        break;
    }
  }
  return params;
}

function toStopReason(reason: string | null | undefined, refused: boolean): StopReason {
  if (refused) return 'refusal';
  switch (reason) {
    case 'stop':
    case 'tool_calls':
    case 'function_call':
      return 'end';
    case 'length':
      return 'max_tokens';
    case 'content_filter':
      return 'refusal';
    default:
      return 'other';
  }
}

export function parseOpenAiCompletion(
  completion: OpenAI.Chat.ChatCompletion,
  req: CompletionRequest,
  mode: StructuredOutputMode,
): CompletionResult {
  const choice = completion.choices[0];
  const message = choice?.message;
  const usage = completion.usage;
  // DeepSeek reports cache hits in a non-standard field.
  const deepSeekHits = (usage as { prompt_cache_hit_tokens?: number } | undefined)
    ?.prompt_cache_hit_tokens;

  let text = message?.content ?? '';
  if (req.jsonSchema && mode === 'tool') {
    const call = message?.tool_calls?.find(
      (c) => c.type === 'function' && c.function.name === STRUCTURED_OUTPUT_NAME,
    );
    if (call?.type === 'function') text = call.function.arguments;
  }

  const result: CompletionResult = {
    text,
    usage: {
      inputTokens: usage?.prompt_tokens ?? 0,
      outputTokens: usage?.completion_tokens ?? 0,
      cacheReadTokens: usage?.prompt_tokens_details?.cached_tokens ?? deepSeekHits ?? 0,
    },
    model: completion.model,
    stopReason: toStopReason(choice?.finish_reason, Boolean(message?.refusal)),
  };

  if (req.jsonSchema) {
    const parsed = parseJsonOutput(text);
    if (parsed.ok) result.json = parsed.value;
  }
  return result;
}

export interface OpenAiCompatibleProviderOptions {
  /** Provider key from config, used in error messages. */
  name: string;
  config: OpenAiCompatibleProviderConfig;
  model: string;
  /** `effort` from the model role config, sent as `reasoning_effort`. */
  effort?: Effort;
  client: OpenAiClient;
}

export class OpenAiCompatibleProvider implements ModelProvider {
  constructor(private readonly options: OpenAiCompatibleProviderOptions) {}

  async complete(req: CompletionRequest): Promise<CompletionResult> {
    const { name, config, model, effort, client } = this.options;
    const params = buildOpenAiParams(req, model, config.structuredOutput, effort);
    let completion: OpenAI.Chat.ChatCompletion;
    try {
      completion = await client.chat.completions.create(params);
    } catch (err) {
      throw toModelProviderError(name, err);
    }
    return parseOpenAiCompletion(completion, req, config.structuredOutput);
  }
}
