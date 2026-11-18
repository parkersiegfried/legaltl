import type { AppConfig, QuerySource, Scope } from '@legaltl/shared';
import { eq } from 'drizzle-orm';
import type { Db } from '../db/client';
import { auditExplanations, pages } from '../db/schema';
import { AppError, ModelProviderError } from '../errors';
import type { CompletionResult, ModelProvider } from '../models/provider';
import { PROMPTS, type PromptVersions } from '../prompts';
import {
  chunkText,
  escapeForPrompt,
  estimateTokens,
  excerptWindow,
  type ExcerptWindow,
} from './context';
import { locatePassages } from './locate';
import { elapsedMs, modelCallFields, type PipelineLogger } from './stageLog';

/** Map-step calls in flight at once, to stay clear of provider rate limits. */
const MAP_CONCURRENCY = 4;

/** The contract text the generator gets for one request (§5.6). */
export type DocumentContext =
  | { kind: 'none'; reason: 'no_document' | 'excerpt_not_found' | 'no_matching_passage' }
  | ({ kind: 'excerpt' } & ExcerptWindow)
  | { kind: 'passages'; passages: string[]; truncated: boolean }
  | { kind: 'full'; text: string }
  | { kind: 'summaries'; summaries: string[] };

export interface GenerateInput {
  requestId: string;
  source: QuerySource;
  /** Only `general` and `clause` requests reach the generator. */
  intent: Scope;
  /** The typed question or the highlighted excerpt. */
  text: string;
  /** Request tags from the classifier, for the audit log. */
  tags: readonly string[];
  /** The session document's extracted text, or null when no document is loaded. */
  documentText: string | null;
  classifierModel: string;
  classifierPromptVersion: string;
}

export interface GenerateDeps {
  provider: ModelProvider;
  config: AppConfig;
  db: Db;
  log: PipelineLogger;
}

export interface GenerateResult {
  /** The explanation as the model wrote it, without the disclaimer. */
  markdown: string;
  auditId: number;
}

function requestBlock(source: QuerySource, text: string): string {
  return source === 'highlight'
    ? `The user highlighted this excerpt in their contract and wants it explained:\n<excerpt>\n${escapeForPrompt(text)}\n</excerpt>`
    : `The user asked:\n<question>\n${escapeForPrompt(text)}\n</question>`;
}

const NO_CONTEXT_NOTES: Record<Extract<DocumentContext, { kind: 'none' }>['reason'], string> = {
  no_document: 'No contract is loaded, so no contract text is included.',
  excerpt_not_found:
    'The text around the excerpt could not be found in the contract, so only the excerpt is included.',
  no_matching_passage:
    "No part of the user's contract matched the question, so no contract text is included.",
};

function contextBlock(context: DocumentContext): string {
  switch (context.kind) {
    case 'none':
      return NO_CONTEXT_NOTES[context.reason];
    case 'excerpt':
      return (
        'The excerpt in its place in the contract, with the text before and after it:\n' +
        `<contract_text>\n${escapeForPrompt(context.before)}<excerpt>${escapeForPrompt(context.excerpt)}</excerpt>${escapeForPrompt(context.after)}\n</contract_text>`
      );
    case 'passages': {
      const lines = [
        "The parts of the user's contract that the question refers to:",
        ...context.passages.map((p) => `<passage>\n${escapeForPrompt(p)}\n</passage>`),
      ];
      if (context.truncated) {
        lines.push('The passages were cut to fit; "[...]" marks where text is missing.');
      }
      return lines.join('\n');
    }
    case 'full':
      return `The full text of the user's contract:\n<contract>\n${escapeForPrompt(context.text)}\n</contract>`;
    case 'summaries':
      return [
        `The contract is too long to include in full. Summaries of its ${context.summaries.length} parts, in order:`,
        ...context.summaries.map(
          (s, i) => `<summary part="${i + 1}">\n${escapeForPrompt(s)}\n</summary>`,
        ),
      ].join('\n');
  }
}

/**
 * Words in a Markdown text: whitespace-separated tokens with at least one letter or digit, so
 * Markdown markers such as `##`, `-` and `|` are not counted.
 */
export function countWords(markdown: string): number {
  return markdown.split(/\s+/).filter((token) => /[\p{L}\p{N}]/u.test(token)).length;
}

export interface WordLimit {
  maxWords: number;
  /** `wiki`: the longest published page; `fallback`: no page is published. */
  from: 'wiki' | 'fallback';
}

/**
 * An explanation may be no longer than the longest published wiki page. Measured on each
 * request, so it follows wiki edits.
 */
export function generatedWordLimit(db: Db, config: AppConfig): WordLimit {
  const bodies = db
    .select({ bodyMd: pages.bodyMd })
    .from(pages)
    .where(eq(pages.status, 'published'))
    .all();
  const longest = Math.max(0, ...bodies.map((p) => countWords(p.bodyMd)));
  return longest > 0
    ? { maxWords: longest, from: 'wiki' }
    : { maxWords: config.generator.fallbackMaxWords, from: 'fallback' };
}

/** The user turn sent to the generator. */
export function renderGeneratorMessage(
  input: Pick<GenerateInput, 'source' | 'intent' | 'text'>,
  context: DocumentContext,
  maxWords: number,
): string {
  const scope =
    input.intent === 'general'
      ? 'The request is about the contract as a whole.'
      : 'The request is about a specific clause, excerpt, or term.';
  return [
    requestBlock(input.source, input.text),
    scope,
    contextBlock(context),
    `Word limit: your answer must be no longer than ${maxWords} words.`,
  ].join('\n\n');
}

/** The user turn for one map-step call: the request plus one part of the contract. */
export function renderMapMessage(
  input: Pick<GenerateInput, 'source' | 'text'>,
  chunk: string,
  index: number,
  count: number,
): string {
  return [
    requestBlock(input.source, input.text),
    `Part ${index + 1} of ${count} of the contract:\n<contract_part>\n${escapeForPrompt(chunk)}\n</contract_part>`,
  ].join('\n\n');
}

/**
 * Return the model's text, or throw when it is not a full answer: a refusal that survived any
 * refusal fallback (GENERATOR_REFUSED), or output cut off at the limit (GENERATOR_OUTPUT_TRUNCATED).
 */
function acceptAnswer(response: CompletionResult, stage: string, log: PipelineLogger): string {
  const fields = { stage, model: response.model, stopReason: response.stopReason };
  if (response.stopReason === 'refusal') {
    log.warn(fields, 'generator declined the request');
    throw new AppError(
      'GENERATOR_REFUSED',
      'The model declined to explain this request, so there is no explanation to show.',
    );
  }
  if (response.stopReason === 'max_tokens') {
    log.warn(fields, 'generator output was cut off at the output limit');
    throw new AppError(
      'GENERATOR_OUTPUT_TRUNCATED',
      'The explanation was cut off at the length limit, so it was not shown. Try a narrower question.',
    );
  }
  const text = response.text.trim();
  if (text.length === 0) {
    throw new ModelProviderError('The model returned an empty explanation.');
  }
  if (response.stopReason === 'other') {
    log.warn(fields, 'generator stopped for an unrecognized reason; using its output');
  }
  return text;
}

async function mapWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  fn: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results: R[] = [];
  let next = 0;
  let failed = false;
  const worker = async () => {
    while (!failed && next < items.length) {
      const index = next;
      next += 1;
      try {
        results[index] = await fn(items[index]!, index);
      } catch (err) {
        failed = true;
        throw err;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}

/** Map step of map-reduce: summarize each chunk of a document too long to send whole (§5.6). */
async function summarizeChunks(
  deps: GenerateDeps,
  input: GenerateInput,
  documentText: string,
): Promise<string[]> {
  const { provider, config, log } = deps;
  const prompt = PROMPTS.generator_map;
  const chunks = chunkText(documentText, config.generator.chunkTokens * 4);
  const startedAt = performance.now();
  const responses = await mapWithConcurrency(chunks, MAP_CONCURRENCY, (chunk, i) =>
    provider.complete({
      system: prompt.text,
      messages: [{ role: 'user', content: renderMapMessage(input, chunk, i, chunks.length) }],
      maxOutputTokens: config.models.generator.maxOutputTokens,
    }),
  );
  log.info(
    {
      stage: 'generate.map',
      durationMs: elapsedMs(startedAt),
      ...modelCallFields(responses),
      promptVersion: prompt.version,
      chunkCount: chunks.length,
    },
    'document chunks summarized',
  );
  return responses.map((r) => acceptAnswer(r, 'generate.map', log));
}

/**
 * Pick the contract text for the generator (§5.6). Highlighted clauses get the excerpt and its
 * surroundings; chat clause questions get only the passages they refer to; general requests get
 * the full text, or chunk summaries when it is over `generator.maxDocumentTokens`.
 */
async function buildContext(
  deps: GenerateDeps,
  input: GenerateInput,
  promptVersions: PromptVersions,
): Promise<DocumentContext> {
  const { config, log } = deps;
  const { documentText } = input;
  if (documentText === null) return { kind: 'none', reason: 'no_document' };
  const startedAt = performance.now();

  if (input.intent === 'clause' && input.source === 'highlight') {
    const window = excerptWindow(documentText, input.text, config.generator.excerptContextChars);
    if (!window) {
      log.warn(
        { stage: 'context', durationMs: elapsedMs(startedAt) },
        'highlighted excerpt not found in the document text; using the excerpt alone',
      );
      return { kind: 'none', reason: 'excerpt_not_found' };
    }
    log.info(
      { stage: 'context', durationMs: elapsedMs(startedAt), contextKind: 'excerpt' },
      'context built',
    );
    return { kind: 'excerpt', ...window };
  }

  if (input.intent === 'clause') {
    const located = locatePassages(
      documentText,
      input.text,
      config.generator.maxDocumentTokens * 4,
    );
    const fields = { stage: 'context', durationMs: elapsedMs(startedAt) };
    if (!located) {
      log.info(
        { ...fields, contextKind: 'none' },
        'no passage matched the question; using the question alone',
      );
      return { kind: 'none', reason: 'no_matching_passage' };
    }
    const passageFields = {
      ...fields,
      contextKind: 'passages',
      matchedBy: located.matchedBy,
      passageCount: located.passages.length,
    };
    if (located.truncated) log.warn(passageFields, 'matched passages were cut to fit');
    else log.info(passageFields, 'context built');
    return { kind: 'passages', passages: located.passages, truncated: located.truncated };
  }

  const tokens = estimateTokens(documentText);
  if (tokens <= config.generator.maxDocumentTokens) {
    log.info(
      {
        stage: 'context',
        durationMs: elapsedMs(startedAt),
        contextKind: 'full',
        estimatedTokens: tokens,
      },
      'context built',
    );
    return { kind: 'full', text: documentText };
  }
  const summaries = await summarizeChunks(deps, input, documentText);
  promptVersions.generator_map = PROMPTS.generator_map.version;
  return { kind: 'summaries', summaries };
}

/**
 * Explain a `general` or `clause` request that matched no wiki page (§5.6), then write the audit
 * record (§7.3). The returned Markdown has no disclaimer; the caller adds it. Nothing is audited
 * when the generator fails.
 */
export async function generate(deps: GenerateDeps, input: GenerateInput): Promise<GenerateResult> {
  const { provider, config, db, log } = deps;
  const prompt = PROMPTS.generator;
  const promptVersions: PromptVersions = {
    classifier: input.classifierPromptVersion,
    generator: prompt.version,
  };
  const context = await buildContext(deps, input, promptVersions);
  const wordLimit = generatedWordLimit(db, config);

  const startedAt = performance.now();
  let response: CompletionResult;
  try {
    response = await provider.complete({
      system: prompt.text,
      messages: [
        { role: 'user', content: renderGeneratorMessage(input, context, wordLimit.maxWords) },
      ],
      maxOutputTokens: config.models.generator.maxOutputTokens,
    });
  } catch (err) {
    log.warn({ stage: 'generate', durationMs: elapsedMs(startedAt) }, 'generator call failed');
    throw err;
  }
  log.info(
    {
      stage: 'generate',
      durationMs: elapsedMs(startedAt),
      ...modelCallFields([response]),
      promptVersion: prompt.version,
      contextKind: context.kind,
      maxWords: wordLimit.maxWords,
      maxWordsFrom: wordLimit.from,
      stopReason: response.stopReason,
    },
    'generator call finished',
  );
  const markdown = acceptAnswer(response, 'generate', log);

  // Only the user's own text is kept: never the document, its name, or its head (§7.3).
  const { id: auditId } = db
    .insert(auditExplanations)
    .values({
      requestId: input.requestId,
      source: input.source,
      intent: input.intent,
      queryText: input.text,
      excerpt: input.source === 'highlight' ? input.text : null,
      tagsJson: JSON.stringify(input.tags),
      classifierModel: input.classifierModel,
      generatorModel: response.model,
      promptVersionsJson: JSON.stringify(promptVersions),
      outputMd: markdown,
    })
    .returning({ id: auditExplanations.id })
    .get();
  log.info({ stage: 'audit', auditId }, 'explanation audited');

  return { markdown, auditId };
}
