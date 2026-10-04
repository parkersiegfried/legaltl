import type { ErrorCode } from '@legaltl/shared';
import { z } from 'zod';
import { InvalidModelOutputError } from '../errors';
import type { Logger } from '../logger';
import {
  parseJsonOutput,
  type CompletionRequest,
  type CompletionResult,
  type JSONSchema,
  type ModelProvider,
} from './provider';

type SchemaNode = Record<string, unknown>;

/** Keywords every structured-output provider accepts; anything else is moved into `description`. */
const PORTABLE_KEYWORDS = new Set([
  'type',
  'description',
  'title',
  'enum',
  'const',
  'required',
  '$ref',
]);

function mapNodes(value: unknown, fn: (node: SchemaNode) => SchemaNode): SchemaNode {
  return Object.fromEntries(
    Object.entries(value as Record<string, SchemaNode>).map(([key, node]) => [key, fn(node)]),
  );
}

function portableNode(node: SchemaNode): SchemaNode {
  const out: SchemaNode = {};
  const constraints: SchemaNode = {};
  for (const [key, value] of Object.entries(node)) {
    if (key === '$schema' || key === 'additionalProperties') continue;
    if (key === 'properties' || key === '$defs') out[key] = mapNodes(value, portableNode);
    else if (key === 'items') out.items = portableNode(value as SchemaNode);
    else if (key === 'anyOf' || key === 'oneOf')
      out.anyOf = (value as SchemaNode[]).map(portableNode);
    else if (key === 'allOf') out.allOf = (value as SchemaNode[]).map(portableNode);
    else if (PORTABLE_KEYWORDS.has(key)) out[key] = value;
    else constraints[key] = value;
  }
  if (out.type === 'object') out.additionalProperties = false;
  if (Object.keys(constraints).length > 0) {
    const note = `Constraints: ${JSON.stringify(constraints)}`;
    out.description = typeof out.description === 'string' ? `${out.description}\n\n${note}` : note;
  }
  return out;
}

/**
 * Convert a Zod schema to a JSON Schema every provider's structured-output mode accepts: objects
 * are closed (`additionalProperties: false`), and keywords some providers reject (maxLength,
 * pattern, format, minItems, ...) become a note in `description`. Zod still enforces them.
 */
export function toPortableJsonSchema(schema: z.ZodType): JSONSchema {
  const node = portableNode(z.toJSONSchema(schema));
  if (node.type !== 'object') {
    throw new TypeError('Structured output schemas must describe a JSON object');
  }
  return node as JSONSchema;
}

type Check<T> =
  | { ok: true; value: T }
  | { ok: false; feedback: string; issues: { path: string; code: string }[] };

function check<T extends z.ZodType>(result: CompletionResult, schema: T): Check<z.output<T>> {
  const truncated =
    result.stopReason === 'max_tokens'
      ? ' Your response was cut off at the output limit; keep it shorter.'
      : '';
  let candidate = result.json;
  if (candidate === undefined) {
    const parsed = parseJsonOutput(result.text);
    if (!parsed.ok) {
      return {
        ok: false,
        feedback: `Your response was not valid JSON (${parsed.error}).${truncated}`,
        issues: [{ path: '', code: 'invalid_json' }],
      };
    }
    candidate = parsed.value;
  }
  const validated = schema.safeParse(candidate);
  if (validated.success) return { ok: true, value: validated.data };
  return {
    ok: false,
    feedback: `Your response did not match the required schema:\n${z.prettifyError(validated.error)}${truncated}`,
    // Paths and codes only: issue messages could echo model output into the logs.
    issues: validated.error.issues.map((i) => ({
      path: i.path.map(String).join('.'),
      code: i.code,
    })),
  };
}

export interface CompleteStructuredOptions<T extends z.ZodType> {
  provider: ModelProvider;
  request: Omit<CompletionRequest, 'jsonSchema'>;
  schema: T;
  /** Code of the error thrown when the retry also fails, e.g. CLASSIFIER_INVALID_OUTPUT. */
  errorCode: ErrorCode;
  log?: Pick<Logger, 'warn'>;
}

export interface StructuredResult<T> {
  value: T;
  /** Every provider response, in order (one, or two after a retry), for usage logging. */
  responses: CompletionResult[];
}

/**
 * Ask for schema-shaped JSON and validate it with Zod. On invalid output, retry once with the
 * validation error fed back to the model; if that also fails, throw InvalidModelOutputError.
 * Provider errors (network, auth, ...) propagate unchanged and are not retried here.
 */
export async function completeStructured<T extends z.ZodType>(
  options: CompleteStructuredOptions<T>,
): Promise<StructuredResult<z.output<T>>> {
  const { provider, request, schema, errorCode, log } = options;
  const jsonSchema = toPortableJsonSchema(schema);

  const first = await provider.complete({ ...request, jsonSchema });
  const firstCheck = check(first, schema);
  if (firstCheck.ok) return { value: firstCheck.value, responses: [first] };
  log?.warn(
    { attempt: 1, model: first.model, stopReason: first.stopReason, issues: firstCheck.issues },
    'model returned invalid structured output; retrying',
  );

  // Echo the bad output as an assistant turn so roles keep alternating (some chat templates on
  // OpenAI-compatible servers reject two user turns in a row).
  const second = await provider.complete({
    ...request,
    jsonSchema,
    messages: [
      ...request.messages,
      { role: 'assistant', content: first.text || '(empty response)' },
      {
        role: 'user',
        content: `${firstCheck.feedback}\n\nRespond again with only a JSON object that matches the required schema.`,
      },
    ],
  });
  const secondCheck = check(second, schema);
  if (secondCheck.ok) return { value: secondCheck.value, responses: [first, second] };
  log?.warn(
    { attempt: 2, model: second.model, stopReason: second.stopReason, issues: secondCheck.issues },
    'model returned invalid structured output after retry',
  );
  // No `cause`: the feedback can quote model output, and errors are logged.
  throw new InvalidModelOutputError(
    errorCode,
    'The model returned output that failed validation twice.',
  );
}
