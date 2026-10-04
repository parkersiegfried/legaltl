import type Anthropic from '@anthropic-ai/sdk';
import type { ProviderConfig } from '@legaltl/shared';
import {
  parseJsonOutput,
  toModelProviderError,
  type CompletionRequest,
  type CompletionResult,
  type ModelProvider,
  type StopReason,
} from './provider';

export type AnthropicProviderConfig = Extract<ProviderConfig, { type: 'anthropic' }>;
type AnthropicStructuredOutput = AnthropicProviderConfig['structuredOutput'];

/** The slice of the SDK client this adapter uses, so tests can pass a fake. */
export interface AnthropicClient {
  messages: {
    stream(params: Anthropic.MessageStreamParams): { finalMessage(): Promise<Anthropic.Message> };
  };
}

/** Name of the tool the model is forced to call in `tool` structured-output mode. */
export const STRUCTURED_OUTPUT_TOOL = 'structured_output';

export function buildAnthropicParams(
  req: CompletionRequest,
  model: string,
  structuredOutput: AnthropicStructuredOutput,
): Anthropic.MessageStreamParams {
  // Render order is tools -> system -> messages, so the breakpoint on the last system block caches
  // the tool definition (tool mode), the system prompt, and the cacheable prefix.
  const system: Anthropic.TextBlockParam[] = [{ type: 'text', text: req.system }];
  if (req.cacheablePrefix) {
    system.push({
      type: 'text',
      text: req.cacheablePrefix,
      cache_control: { type: 'ephemeral' },
    });
  }

  const params: Anthropic.MessageStreamParams = {
    model,
    max_tokens: req.maxOutputTokens,
    system,
    messages: req.messages.map((m) => ({ role: m.role, content: m.content })),
  };

  if (req.jsonSchema) {
    if (structuredOutput === 'json_schema') {
      params.output_config = { format: { type: 'json_schema', schema: req.jsonSchema } };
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
  return params;
}

function toStopReason(reason: Anthropic.StopReason | null): StopReason {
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

export function parseAnthropicMessage(
  message: Anthropic.Message,
  req: CompletionRequest,
): CompletionResult {
  const { usage } = message;
  const cacheReadTokens = usage.cache_read_input_tokens ?? 0;
  const result: CompletionResult = {
    // Only text blocks: thinking blocks (empty by default on current models) are not output.
    text: message.content
      .filter((b): b is Anthropic.TextBlock => b.type === 'text')
      .map((b) => b.text)
      .join(''),
    usage: {
      inputTokens: usage.input_tokens + (usage.cache_creation_input_tokens ?? 0) + cacheReadTokens,
      outputTokens: usage.output_tokens,
      cacheReadTokens,
    },
    model: message.model,
    stopReason: toStopReason(message.stop_reason),
  };

  if (req.jsonSchema) {
    const toolUse = message.content.find(
      (b): b is Anthropic.ToolUseBlock =>
        b.type === 'tool_use' && b.name === STRUCTURED_OUTPUT_TOOL,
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
  client: AnthropicClient;
}

export class AnthropicProvider implements ModelProvider {
  constructor(private readonly options: AnthropicProviderOptions) {}

  async complete(req: CompletionRequest): Promise<CompletionResult> {
    const { name, config, model, client } = this.options;
    const params = buildAnthropicParams(req, model, config.structuredOutput);
    let message: Anthropic.Message;
    try {
      // Streaming avoids HTTP timeouts on long generator inputs and outputs.
      message = await client.messages.stream(params).finalMessage();
    } catch (err) {
      throw toModelProviderError(name, err);
    }
    return parseAnthropicMessage(message, req);
  }
}
