import { ModelProviderError } from '../errors';
import {
  parseJsonOutput,
  type CompletionRequest,
  type CompletionResult,
  type CompletionUsage,
  type ModelProvider,
  type StopReason,
} from './provider';

/**
 * One scripted reply. Give `json` for well-formed structured output, `text` for raw output
 * (e.g. invalid JSON), or `error` to make the call fail.
 */
export interface MockReply {
  text?: string;
  json?: unknown;
  usage?: Partial<CompletionUsage>;
  stopReason?: StopReason;
  error?: Error;
}

/** Replies consumed in order, or a function of the request and the zero-based call index. */
export type MockScript =
  | readonly MockReply[]
  | ((req: CompletionRequest, callIndex: number) => MockReply | Promise<MockReply>);

/** Scripted provider for unit tests. Makes no network calls and records every request. */
export class MockProvider implements ModelProvider {
  readonly calls: CompletionRequest[] = [];

  constructor(
    private readonly script: MockScript = [],
    private readonly model = 'mock-model',
  ) {}

  async complete(req: CompletionRequest): Promise<CompletionResult> {
    const callIndex = this.calls.length;
    this.calls.push(req);

    const reply =
      typeof this.script === 'function'
        ? await this.script(req, callIndex)
        : this.script[callIndex];
    if (!reply) {
      throw new ModelProviderError(`Mock provider has no scripted reply for call ${callIndex + 1}`);
    }
    if (reply.error) throw reply.error;

    const text = reply.text ?? (reply.json === undefined ? '' : JSON.stringify(reply.json));
    const result: CompletionResult = {
      text,
      usage: { inputTokens: 0, outputTokens: 0, cacheReadTokens: 0, ...reply.usage },
      model: this.model,
      stopReason: reply.stopReason ?? 'end',
    };
    if (req.jsonSchema) {
      const parsed = parseJsonOutput(text);
      if (parsed.ok) result.json = parsed.value;
    }
    return result;
  }
}
