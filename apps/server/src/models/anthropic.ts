import type {
  BetaMessage as Message,
  BetaMessageStreamParams as StreamParams,
  BetaOutputConfig,
  BetaTextBlock,
  BetaTextBlockParam,
  BetaToolUseBlock,
} from '@anthropic-ai/sdk/resources/beta/messages';
import type { Effort, ProviderConfig } from '@legaltl/shared';
import {
  parseJsonOutput,
  toModelProviderError,
  type CompletionRequest,
  type CompletionResult,
  type ModelProvider,
  type StopReason,
} from './provider';

export type AnthropicProviderConfig = Extract<ProviderConfig, { type: 'anthropic' }>;

/**
 * The slice of the SDK client this adapter uses, so tests can pass a fake. Requests go through
 * the beta Messages endpoint because server-side refusal fallback (`fallbacks`) is a beta
 * parameter; without beta headers it behaves like the standard endpoint.
 */
export interface AnthropicClient {
  beta: {
    messages: {
      stream(params: StreamParams): { finalMessage(): Promise<Message> };
    };
  };
}

/** Name of the tool the model is forced to call in `tool` structured-output mode. */
export const STRUCTURED_OUTPUT_TOOL = 'structured_output';

/** Beta header for `fallbacks: "default"` (the array form uses a different header). */
export const REFUSAL_FALLBACK_BETA = 'server-side-fallback-2026-07-01';

export interface AnthropicRequestSettings {
  structuredOutput: AnthropicProviderConfig['structuredOutput'];
  refusalFallback: boolean;
  effort?: Effort;
}

export function buildAnthropicParams(
  req: CompletionRequest,
  model: string,
  settings: AnthropicRequestSettings,
): StreamParams {
  // Render order is tools -> system -> messages, so the breakpoint on the last system block caches
  // the tool definition (tool mode), the system prompt, and the cacheable prefix.
  const system: BetaTextBlockParam[] = [{ type: 'text', text: req.system }];
  if (req.cacheablePrefix) {
    system.push({
      type: 'text',
      text: req.cacheablePrefix,
      cache_control: { type: 'ephemeral' },
    });
  }

  const params: StreamParams = {
    model,
    max_tokens: req.maxOutputTokens,
    system,
    messages: req.messages.map((m) => ({ role: m.role, content: m.content })),
  };

  const outputConfig: BetaOutputConfig = {};
  if (settings.effort) outputConfig.effort = settings.effort;

  if (req.jsonSchema) {
    if (settings.structuredOutput === 'json_schema') {
      outputConfig.format = { type: 'json_schema', schema: req.jsonSchema };
    } else {
      params.tools = [
        {
          name: STRUCTURED_OUTPUT_TOOL,
          description: 'Return your response as the input to this tool.',
          input_schema: req.jsonSchema,
        },
      ];
      params.tool_choice = { type: 'tool', name: STRUCTURED_OUTPUT_TOOL };
    }
  }
  if (Object.keys(outputConfig).length > 0) params.output_config = outputConfig;

  if (settings.refusalFallback) {
    params.betas = [REFUSAL_FALLBACK_BETA];
    params.fallbacks = 'default';
  }
  return params;
}

function toStopReason(reason: Message['stop_reason']): StopReason {
  switch (reason) {
    case 'end_turn':
    case 'stop_sequence':
    case 'tool_use':
      return 'end';
    case 'max_tokens':
    case 'model_context_window_exceeded':
      return 'max_tokens';
    case 'refusal':
      return 'refusal';
    default:
      return 'other';
  }
}

export function parseAnthropicMessage(message: Message, req: CompletionRequest): CompletionResult {
  // Top-level usage covers the attempt that produced the message (the fallback model's, after a
  // fallback); usage.iterations would list each attempt.
  const { usage } = message;
  const cacheReadTokens = usage.cache_read_input_tokens ?? 0;
  const result: CompletionResult = {
    // Only text blocks: thinking blocks (empty by default on current models) are not output. After
    // a mid-stream refusal fallback, the fallback model continues the declined model's partial
    // text, so the text blocks on both sides of the `fallback` block form one answer.
    text: message.content
      .filter((b): b is BetaTextBlock => b.type === 'text')
      .map((b) => b.text)
      .join(''),
    usage: {
      inputTokens: usage.input_tokens + (usage.cache_creation_input_tokens ?? 0) + cacheReadTokens,
      outputTokens: usage.output_tokens,
      cacheReadTokens,
    },
    // After a fallback this names the fallback model that served the request.
    model: message.model,
    stopReason: toStopReason(message.stop_reason),
  };
  // A fallback_message iteration is the served-by signal; sticky-routed turns carry no
  // `fallback` content block, so the block alone is not enough.
  if (usage.iterations?.some((i) => i.type === 'fallback_message')) {
    result.servedByFallback = true;
  }

  if (req.jsonSchema) {
    const toolUse = message.content.find(
      (b): b is BetaToolUseBlock => b.type === 'tool_use' && b.name === STRUCTURED_OUTPUT_TOOL,
    );
    if (toolUse) {
      result.text = JSON.stringify(toolUse.input);
      result.json = toolUse.input;
    } else {
      const parsed = parseJsonOutput(result.text);
      if (parsed.ok) result.json = parsed.value;
    }
  }
  return result;
}

export interface AnthropicProviderOptions {
  /** Provider key from config, used in error messages. */
  name: string;
  config: AnthropicProviderConfig;
  model: string;
  /** `effort` from the model role config; omitted means the model's default. */
  effort?: Effort;
  client: AnthropicClient;
}

export class AnthropicProvider implements ModelProvider {
  constructor(private readonly options: AnthropicProviderOptions) {}

  async complete(req: CompletionRequest): Promise<CompletionResult> {
    const { name, config, model, effort, client } = this.options;
    const params = buildAnthropicParams(req, model, {
      structuredOutput: config.structuredOutput,
      refusalFallback: config.refusalFallback,
      effort,
    });
    let message: Message;
    try {
      // Streaming avoids HTTP timeouts on long generator inputs and outputs.
      message = await client.beta.messages.stream(params).finalMessage();
    } catch (err) {
      throw toModelProviderError(name, err);
    }
    return parseAnthropicMessage(message, req);
  }
}
