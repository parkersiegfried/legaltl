/**
 * Manual smoke test for the configured models: `pnpm smoke:models`.
 *
 * Sends one classifier call (structured output) and one generator call (Markdown) to the real
 * providers in config/app.yaml, using API keys from .env. Never run by tests. Costs a few cents.
 * The prompts here are throwaway stand-ins; the real v1 prompts arrive in Phase 3.
 */
import dotenv from 'dotenv';
import { z } from 'zod';
import { DEFAULT_ENV_PATH, loadConfig } from '../config';
import { AppError } from '../errors';
import { createLogger } from '../logger';
import { createModelProviders } from '../models/factory';
import type { CompletionResult } from '../models/provider';
import { completeStructured } from '../models/structured';

dotenv.config({ path: DEFAULT_ENV_PATH, quiet: true });

const smokeClassifierSchema = z.strictObject({
  intent: z.enum(['general', 'clause', 'legal_advice', 'off_topic', 'injection']),
  tags: z.array(z.string()),
  reason: z.string().max(200),
});

function report(label: string, response: CompletionResult): void {
  const { usage } = response;
  console.log(
    `  ${label}: model=${response.model}${response.servedByFallback ? ' (refusal fallback)' : ''} ` +
      `stop=${response.stopReason} ` +
      `input=${usage.inputTokens} output=${usage.outputTokens} cacheRead=${usage.cacheReadTokens}`,
  );
}

async function main(): Promise<void> {
  const config = loadConfig();
  const providers = createModelProviders(config);
  const log = createLogger({ level: 'warn', pretty: true });
  const { classifier, generator } = config.models;

  console.log(
    `Classifier: ${classifier.provider} / ${classifier.model} (effort: ${classifier.effort ?? 'model default'})`,
  );
  const classified = await completeStructured({
    provider: providers.classifier,
    request: {
      system:
        'You label questions about US contracts. Do not answer the question. ' +
        'Return the intent, any matching tags from the list, and a short reason.',
      cacheablePrefix:
        'Tags (dimensionKey:tagKey):\n' +
        '- clause_type:severability: clauses that keep the rest of a contract valid if one part is not\n' +
        '- contract_type:lease: residential or commercial leases',
      messages: [{ role: 'user', content: 'What does the severability clause in my lease mean?' }],
      maxOutputTokens: classifier.maxOutputTokens,
    },
    schema: smokeClassifierSchema,
    errorCode: 'CLASSIFIER_INVALID_OUTPUT',
    log,
  });
  classified.responses.forEach((r, i) => report(`call ${i + 1}`, r));
  console.log(`  output: ${JSON.stringify(classified.value)}\n`);

  console.log(
    `Generator: ${generator.provider} / ${generator.model} (effort: ${generator.effort ?? 'model default'})`,
  );
  const generated = await providers.generator.complete({
    system:
      'Explain contract language in plain English, for education only. Do not advise the reader ' +
      'what to do. Answer in Markdown, in under 120 words.',
    messages: [{ role: 'user', content: 'What does a severability clause do?' }],
    maxOutputTokens: generator.maxOutputTokens,
  });
  report('call 1', generated);
  console.log(`  output:\n${generated.text}`);
}

try {
  await main();
} catch (err) {
  if (err instanceof AppError) {
    console.error(`\nFAILED ${err.code}: ${err.message}`);
  } else {
    console.error('\nFAILED', err);
  }
  process.exitCode = 1;
}
