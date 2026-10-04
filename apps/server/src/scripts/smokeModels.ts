/**
 * Manual smoke test for the configured models: `pnpm smoke:models`.
 *
 * Runs the real v1 pipeline stages against the providers in config/app.yaml, using API keys from
 * .env: one classification and one generated explanation (a chat clause question about a short
 * sample lease). Uses an in-memory database with the sample vocabulary. Never run by tests. Costs
 * a few cents.
 */
import dotenv from 'dotenv';
import { DEFAULT_ENV_PATH, loadConfig } from '../config';
import { closeDatabase, openDatabase } from '../db/client';
import { runMigrations } from '../db/migrate';
import { seedDatabase } from '../db/seed';
import { loadVocabulary } from '../db/vocabulary';
import { AppError } from '../errors';
import { createLogger } from '../logger';
import { createModelProviders } from '../models/factory';
import type { CompletionResult, ModelProvider } from '../models/provider';
import { classify } from '../pipeline/classify';
import { generate } from '../pipeline/generate';

dotenv.config({ path: DEFAULT_ENV_PATH, quiet: true });

const SAMPLE_LEASE = [
  'RESIDENTIAL LEASE AGREEMENT (SAMPLE FOR TESTING)',
  '',
  '1. Parties. This Lease is between Sample Landlord LLC and Sample Tenant.',
  '',
  '2. Rent. Tenant shall pay rent of $1,000 on the first day of each month. Rent paid after the ' +
    'fifth day of the month incurs a late fee of $50.',
  '',
  '3. Severability. If any provision of this Lease is held invalid or unenforceable, the ' +
    'remaining provisions continue in full force and effect.',
].join('\n');

/** Wraps a provider to keep every result, so calls can be reported even when a stage throws. */
function recording(provider: ModelProvider): ModelProvider & { results: CompletionResult[] } {
  const results: CompletionResult[] = [];
  return {
    results,
    async complete(req) {
      const result = await provider.complete(req);
      results.push(result);
      return result;
    },
  };
}

function report(results: readonly CompletionResult[]): void {
  results.forEach((response, i) => {
    const { usage } = response;
    console.log(
      `  call ${i + 1}: model=${response.model}${response.servedByFallback ? ' (refusal fallback)' : ''} ` +
        `stop=${response.stopReason} ` +
        `input=${usage.inputTokens} output=${usage.outputTokens} cacheRead=${usage.cacheReadTokens}`,
    );
  });
}

async function stage(label: string, fn: () => Promise<string>, results: CompletionResult[]) {
  try {
    const output = await fn();
    report(results);
    console.log(`  output:\n${output}\n`);
    return true;
  } catch (err) {
    report(results);
    const detail = err instanceof AppError ? `${err.code}: ${err.message}` : String(err);
    console.error(`  ${label} FAILED ${detail}\n`);
    return false;
  }
}

async function main(): Promise<boolean> {
  const config = loadConfig();
  const created = createModelProviders(config);
  const classifier = recording(created.classifier);
  const generator = recording(created.generator);
  const log = createLogger({ level: 'warn', pretty: true });
  const db = openDatabase(':memory:');
  try {
    runMigrations(db);
    seedDatabase(db);
    const models = config.models;

    console.log(
      `Classifier: ${models.classifier.provider} / ${models.classifier.model} (effort: ${models.classifier.effort ?? 'model default'})`,
    );
    const classified = await stage(
      'classifier',
      async () => {
        const result = await classify({
          provider: classifier,
          modelConfig: models.classifier,
          vocabulary: loadVocabulary(db),
          input: {
            source: 'chat',
            text: 'What does the severability clause in my lease mean?',
            documentHead: SAMPLE_LEASE.slice(0, config.classifier.documentHeadChars),
          },
          log,
        });
        return JSON.stringify(result.classification);
      },
      classifier.results,
    );

    console.log(
      `Generator: ${models.generator.provider} / ${models.generator.model} (effort: ${models.generator.effort ?? 'model default'})`,
    );
    const generated = await stage(
      'generator',
      async () => {
        const result = await generate(
          { provider: generator, config, db, log },
          {
            requestId: 'smoke-test',
            source: 'chat',
            intent: 'clause',
            text: 'What does section 2 of my lease mean?',
            tags: [],
            documentText: SAMPLE_LEASE,
            classifierModel: models.classifier.model,
            classifierPromptVersion: 'v1',
          },
        );
        return result.markdown;
      },
      generator.results,
    );
    return classified && generated;
  } finally {
    closeDatabase(db);
  }
}

try {
  if (!(await main())) process.exitCode = 1;
} catch (err) {
  if (err instanceof AppError) {
    console.error(`\nFAILED ${err.code}: ${err.message}`);
  } else {
    console.error('\nFAILED', err);
  }
  process.exitCode = 1;
}
