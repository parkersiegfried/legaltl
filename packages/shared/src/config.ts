import { z } from 'zod';

export const STRUCTURED_OUTPUT_MODES = ['json_schema', 'json_object', 'tool'] as const;
/**
 * Anthropic structured-output modes. `json_schema` uses native structured outputs
 * (`output_config.format`); `tool` forces a tool call. Current models (e.g. claude-sonnet-5-5,
 * claude-opus-5-5) reject forced tool calls, so `json_schema` is the default.
 */
export const ANTHROPIC_STRUCTURED_OUTPUT_MODES = ['json_schema', 'tool'] as const;

/**
 * How much a reasoning model thinks before answering. Sent as `output_config.effort` (Anthropic)
 * or `reasoning_effort` (OpenAI-compatible). Thinking counts toward `maxOutputTokens`.
 */
export const EFFORT_LEVELS = ['low', 'medium', 'high', 'xhigh', 'max'] as const;
export type Effort = (typeof EFFORT_LEVELS)[number];

const envVarName = z
  .string()
  .regex(/^[A-Z_][A-Z0-9_]*$/, 'must be an environment variable name, e.g. ANTHROPIC_API_KEY');

const positiveInt = z.int().positive();

/** Longest delay setTimeout accepts (2^31-1 ms); longer ones fire after 1 ms. */
const MAX_TIMER_SECONDS = Math.floor(2_147_483_647 / 1000);

const anthropicProviderSchema = z.strictObject({
  type: z.literal('anthropic'),
  apiKeyEnv: envVarName,
  structuredOutput: z.enum(ANTHROPIC_STRUCTURED_OUTPUT_MODES).default('json_schema'),
  /**
   * When the model declines a request for policy reasons, have the API re-run it on Anthropic's
   * recommended fallback model (server-side `fallbacks: "default"`). Results then report the
   * fallback model. Claude API only, and only for models that support it.
   */
  refusalFallback: z.boolean().default(false),
});

const openAiCompatibleProviderSchema = z.strictObject({
  type: z.literal('openai-compatible'),
  baseUrl: z.url({ protocol: /^https?$/ }),
  // Optional because local servers (vLLM, Ollama) often need no key.
  apiKeyEnv: envVarName.optional(),
  structuredOutput: z.enum(STRUCTURED_OUTPUT_MODES),
});

const mockProviderSchema = z.strictObject({
  type: z.literal('mock'),
});

export const providerConfigSchema = z.discriminatedUnion('type', [
  anthropicProviderSchema,
  openAiCompatibleProviderSchema,
  mockProviderSchema,
]);
export type ProviderConfig = z.infer<typeof providerConfigSchema>;

export const modelRoleConfigSchema = z.strictObject({
  provider: z.string().min(1),
  model: z.string().min(1),
  maxOutputTokens: positiveInt,
  /** Omit to use the model's own default (e.g. medium on claude-opus-5-5, high on claude-sonnet-5-5). */
  effort: z.enum(EFFORT_LEVELS).optional(),
});
export type ModelRoleConfig = z.infer<typeof modelRoleConfigSchema>;

/** Validated shape of config/app.yaml (CLAUDE.md §6.2). Section defaults match §6.2. */
export const appConfigSchema = z
  .strictObject({
    models: z.strictObject({
      classifier: modelRoleConfigSchema,
      generator: modelRoleConfigSchema,
    }),
    providers: z.record(z.string().min(1), providerConfigSchema),
    classifier: z
      .strictObject({
        documentHeadChars: positiveInt.default(8000),
      })
      .prefault({}),
    query: z
      .strictObject({
        // Longest typed question or highlighted excerpt accepted by POST /api/query; longer ones
        // are rejected with QUERY_TOO_LONG.
        maxTextChars: positiveInt.default(20000),
      })
      .prefault({}),
    generator: z
      .strictObject({
        excerptContextChars: z.int().nonnegative().default(3000),
        maxDocumentTokens: positiveInt.default(150000),
        chunkTokens: positiveInt.default(20000),
        // Explanations may be no longer than the longest published wiki page, measured in words
        // on each request. This is the limit when no page is published.
        fallbackMaxWords: positiveInt.default(400),
      })
      .prefault({}),
    uploads: z
      .strictObject({
        maxFileSizeMB: z.number().positive().default(100),
        maxPages: positiveInt.default(400),
        docxWordsPerPageFallback: positiveInt.default(500),
        // Text extraction runs in a short-lived child process, one upload at a time. It is stopped
        // when it takes longer than extractTimeoutSeconds, or when its memory grows by more than
        // extractMemoryMB once the parsers have loaded (.docx XML is also capped at 1/32 of it);
        // the upload is then rejected as too large or complex (UPLOAD_TOO_LARGE).
        extractTimeoutSeconds: z.number().positive().max(MAX_TIMER_SECONDS).default(60),
        extractMemoryMB: positiveInt.min(64).default(2048),
      })
      .prefault({}),
    ocr: z
      .strictObject({
        enabled: z.union([z.literal('auto'), z.boolean()]).default('auto'),
      })
      .prefault({}),
    session: z
      .strictObject({
        heartbeatSeconds: positiveInt.max(MAX_TIMER_SECONDS).default(30),
        expireAfterSeconds: positiveInt.max(MAX_TIMER_SECONDS).default(90),
        closeGraceSeconds: z.int().nonnegative().max(MAX_TIMER_SECONDS).default(10),
      })
      .refine((s) => s.expireAfterSeconds > s.heartbeatSeconds, {
        message: 'expireAfterSeconds must be greater than heartbeatSeconds',
        path: ['expireAfterSeconds'],
      })
      .prefault({}),
    database: z
      .strictObject({
        // SQLite file for wiki pages, vocabulary, and the audit log; relative paths resolve from
        // the repo root. Documents are never stored here (§8.4).
        path: z.string().min(1).default('data/legaltl.sqlite'),
      })
      .prefault({}),
    rickrollUrl: z
      .url({ protocol: /^https?$/ })
      .default('https://www.youtube.com/watch?v=dQw4w9WgXcQ'),
    server: z
      .strictObject({
        // §11: the server binds to 127.0.0.1 only.
        host: z.literal('127.0.0.1').default('127.0.0.1'),
        port: z.int().min(1).max(65535).default(8787),
      })
      .prefault({}),
  })
  .superRefine((config, ctx) => {
    for (const role of ['classifier', 'generator'] as const) {
      const { provider } = config.models[role];
      if (!Object.hasOwn(config.providers, provider)) {
        ctx.addIssue({
          code: 'custom',
          message: `provider "${provider}" is not defined under providers`,
          path: ['models', role, 'provider'],
        });
      }
    }
  });

export type AppConfig = z.infer<typeof appConfigSchema>;
