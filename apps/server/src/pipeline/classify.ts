import {
  classifierOutputSchema,
  formatTagRef,
  tagRefSchema,
  type ClassifierOutput,
  type ModelRoleConfig,
  type QuerySource,
} from '@legaltl/shared';
import type { VocabularyDimension } from '../db/vocabulary';
import type { ModelProvider } from '../models/provider';
import { completeStructured } from '../models/structured';
import { PROMPTS } from '../prompts';
import { escapeForPrompt } from './context';
import { elapsedMs, modelCallFields, type PipelineLogger } from './stageLog';

export interface ClassifyInput {
  source: QuerySource;
  /** The typed question or the highlighted excerpt. */
  text: string;
  /** The first `classifier.documentHeadChars` characters of the document, if one is loaded. */
  documentHead: string | null;
}

export interface ClassifyOptions {
  provider: ModelProvider;
  /** `models.classifier` from config. */
  modelConfig: ModelRoleConfig;
  vocabulary: readonly VocabularyDimension[];
  input: ClassifyInput;
  log: PipelineLogger;
}

export interface ClassifyResult {
  /** Classifier output with unknown tags dropped and duplicates removed. */
  classification: ClassifierOutput;
  /** The model that produced the accepted output (the fallback model after a refusal fallback). */
  model: string;
  promptVersion: string;
}

/**
 * The tag vocabulary as the classifier sees it (§5.1). It goes in the cacheable prompt prefix, so
 * it must render identically for an unchanged vocabulary.
 */
export function renderVocabulary(vocabulary: readonly VocabularyDimension[]): string {
  const dimensions = vocabulary.filter((d) => d.tags.length > 0);
  if (dimensions.length === 0) {
    return '## Tag vocabulary\n\nThe vocabulary is empty. Always return an empty `tags` list.';
  }
  const blocks = dimensions.map((d) => {
    const lines = d.tags.map((t) => {
      const description = t.description.trim();
      return `- \`${formatTagRef(d.key, t.key)}\`: ${t.label}${description ? `. ${description}` : ''}`;
    });
    return `### ${d.key} (${d.label})\n\n${lines.join('\n')}`;
  });
  return [
    '## Tag vocabulary',
    'Each tag is listed as `dimensionKey:tagKey`, followed by its label and description.',
    ...blocks,
  ].join('\n\n');
}

/** The user turn sent to the classifier. Query and document text are escaped (see escapeForPrompt). */
export function renderClassifierMessage(input: ClassifyInput): string {
  const parts = [`<source>${input.source}</source>`];
  parts.push(
    input.documentHead === null
      ? 'No contract is loaded.'
      : `<document_head>\n${escapeForPrompt(input.documentHead)}\n</document_head>`,
  );
  parts.push(`<query>\n${escapeForPrompt(input.text)}\n</query>`);
  return parts.join('\n\n');
}

/**
 * Label a query with an intent and vocabulary tags (§5.1-5.2). Invalid output is retried once; a
 * second failure throws CLASSIFIER_INVALID_OUTPUT. Tags not in the vocabulary are dropped with a
 * warn. Never answers the query and never falls back to the generator.
 */
export async function classify(options: ClassifyOptions): Promise<ClassifyResult> {
  const { provider, modelConfig, vocabulary, input, log } = options;
  const prompt = PROMPTS.classifier;
  const startedAt = performance.now();

  let structured;
  try {
    structured = await completeStructured({
      provider,
      request: {
        system: prompt.text,
        cacheablePrefix: renderVocabulary(vocabulary),
        messages: [{ role: 'user', content: renderClassifierMessage(input) }],
        maxOutputTokens: modelConfig.maxOutputTokens,
      },
      schema: classifierOutputSchema,
      errorCode: 'CLASSIFIER_INVALID_OUTPUT',
      log,
    });
  } catch (err) {
    log.warn(
      { stage: 'classify', durationMs: elapsedMs(startedAt), promptVersion: prompt.version },
      'classification failed',
    );
    throw err;
  }
  const { value, responses } = structured;

  const known = new Set(vocabulary.flatMap((d) => d.tags.map((t) => formatTagRef(d.key, t.key))));
  const returned = [...new Set(value.tags)];
  const tags = returned.filter((t) => known.has(t));
  const unknown = returned.filter((t) => !known.has(t));
  if (unknown.length > 0) {
    // Well-formed refs are key-shaped and safe to log; anything else could echo query text.
    const unknownRefs = unknown.filter((t) => tagRefSchema.safeParse(t).success);
    log.warn(
      {
        stage: 'classify',
        unknownTags: unknownRefs,
        malformedTags: unknown.length - unknownRefs.length,
      },
      'classifier returned tags that are not in the vocabulary; dropping them',
    );
  }

  const accepted = responses.at(-1)!;
  log.info(
    {
      stage: 'classify',
      durationMs: elapsedMs(startedAt),
      ...modelCallFields(responses),
      promptVersion: prompt.version,
      intent: value.intent,
      tagCount: tags.length,
    },
    'query classified',
  );
  // The reason may paraphrase the query, so it is treated like query text: debug only, and never
  // for highlights, whose text is a document excerpt (§11).
  if (input.source === 'chat') {
    log.debug({ stage: 'classify', reason: value.reason }, 'classifier reason');
  }

  return {
    classification: { ...value, tags },
    model: accepted.model,
    promptVersion: prompt.version,
  };
}
