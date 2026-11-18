import { afterEach, describe, expect, it } from 'vitest';
import { closeDatabase, type Db } from '../db/client';
import { auditExplanations, pages } from '../db/schema';
import { AppError } from '../errors';
import { MockProvider, type MockReply, type MockScript } from '../models/mock';
import type { CompletionRequest } from '../models/provider';
import { PROMPTS } from '../prompts';
import { captureLogs, testConfig, testDb } from '../testSupport';
import { countWords, generate, type GenerateInput } from './generate';

const MARKER = 'DOCUMENT-ONLY-MARKER';
const CONTRACT = [
  `RESIDENTIAL LEASE AGREEMENT ${MARKER}`,
  '',
  '1. Parties. This Lease is between Landlord and Tenant for the apartment at 1 Main Street.',
  '',
  '2. Rent. Tenant shall pay rent of $1,000 on the first day of each month.',
  '',
  '3. Severability. If any provision of this Lease is held invalid, the rest remains in force.',
  '',
  '4. Governing Law. This Lease is governed by the laws of the State of New York.',
].join('\n');

let db: Db;
afterEach(() => closeDatabase(db));

function setup(
  script: MockScript,
  input: Partial<GenerateInput> = {},
  overrides: Record<string, unknown> = {},
) {
  db = testDb({ seed: false });
  const provider = new MockProvider(script, 'mock-generator');
  const { logger, lines, raw } = captureLogs();
  const promise = generate(
    { provider, config: testConfig(overrides), db, log: logger },
    {
      requestId: 'req-1',
      source: 'chat',
      intent: 'clause',
      text: 'What does section 2 mean?',
      tags: ['clause_type:severability'],
      documentText: CONTRACT,
      classifierModel: 'mock-classifier',
      classifierPromptVersion: 'v1',
      ...input,
    },
  );
  const lastMessage = () => provider.calls.at(-1)!.messages[0]!.content;
  const auditRows = () => db.select().from(auditExplanations).all();
  return { provider, lines, raw, promise, lastMessage, auditRows };
}

const answer = (text = 'An explanation.'): MockReply => ({ text });

describe('generate: document context', () => {
  it('sends the generator prompt and the configured output limit', async () => {
    const { provider, promise } = setup([answer()]);
    await promise;
    expect(provider.calls[0]).toMatchObject({
      system: PROMPTS.generator.text,
      maxOutputTokens: 4096,
    });
    expect(provider.calls[0]!.jsonSchema).toBeUndefined();
  });

  it('highlight + clause: the excerpt with excerptContextChars on each side', async () => {
    const { promise, lastMessage } = setup(
      [answer()],
      { source: 'highlight', text: 'If any provision of this Lease is held invalid' },
      { generator: { excerptContextChars: 20 } },
    );
    await promise;
    const message = lastMessage();
    expect(message).toContain(
      '<excerpt>\nIf any provision of this Lease is held invalid\n</excerpt>',
    );
    expect(message).toContain(
      '<contract_text>\n.\n\n3. Severability. ' +
        '<excerpt>If any provision of this Lease is held invalid</excerpt>' +
        ', the rest remains i\n</contract_text>',
    );
    expect(message).not.toContain(MARKER);
  });

  it('highlight + clause: the excerpt alone, with a warning, when it is not in the text', async () => {
    const { promise, lastMessage, lines } = setup([answer()], {
      source: 'highlight',
      text: 'Text that is not in the contract',
    });
    await promise;
    expect(lastMessage()).toContain('could not be found in the contract');
    expect(lastMessage()).not.toContain('Rent.');
    expect(lines.find((l) => l.msg?.includes('excerpt not found'))).toMatchObject({
      level: 40,
      stage: 'context',
    });
  });

  it('chat + clause: only the passage the question refers to', async () => {
    const { promise, lastMessage, lines } = setup([answer()]);
    await promise;
    const message = lastMessage();
    expect(message).toContain(
      '<passage>\n2. Rent. Tenant shall pay rent of $1,000 on the first day of each month.\n</passage>',
    );
    expect(message).not.toContain('Severability.');
    expect(message).not.toContain(MARKER);
    expect(lines.find((l) => l.stage === 'context')).toMatchObject({
      contextKind: 'passages',
      matchedBy: 'number',
      passageCount: 1,
    });
  });

  it('chat + clause: the question alone when no passage matches', async () => {
    const { promise, lastMessage } = setup([answer()], { text: 'What is a force majeure clause?' });
    await promise;
    expect(lastMessage()).toContain("No part of the user's contract matched the question");
    expect(lastMessage()).not.toContain('Rent.');
  });

  it('general: the full text when it is within maxDocumentTokens', async () => {
    const { promise, lastMessage } = setup([answer()], {
      intent: 'general',
      text: 'Explain this lease',
    });
    await promise;
    expect(lastMessage()).toContain(`<contract>\n${CONTRACT}\n</contract>`);
    expect(lastMessage()).toContain('The request is about the contract as a whole.');
  });

  it('general: highlights get the full text too', async () => {
    const { promise, lastMessage } = setup([answer()], {
      intent: 'general',
      source: 'highlight',
      text: 'RESIDENTIAL LEASE AGREEMENT',
    });
    await promise;
    expect(lastMessage()).toContain(`<contract>\n${CONTRACT}\n</contract>`);
  });

  it('general: map-reduce over chunks when the text is over maxDocumentTokens', async () => {
    const script = (req: CompletionRequest): MockReply => {
      const part = /Part (\d+) of (\d+)/.exec(req.messages[0]!.content);
      return part ? { text: `summary ${part[1]}/${part[2]}` } : answer('Final.');
    };
    const { provider, promise, lastMessage, auditRows, lines } = setup(
      script,
      { intent: 'general', text: 'Explain this lease' },
      { generator: { maxDocumentTokens: 50, chunkTokens: 25 } },
    );
    await expect(promise).resolves.toMatchObject({ markdown: 'Final.' });

    const mapCalls = provider.calls.slice(0, -1);
    expect(mapCalls.length).toBeGreaterThan(1);
    for (const call of mapCalls) {
      expect(call.system).toBe(PROMPTS.generator_map.text);
      expect(call.messages[0]!.content.length).toBeLessThan(25 * 4 + 300);
    }
    const n = mapCalls.length;
    const message = lastMessage();
    expect(message).not.toContain('<contract>');
    expect(message).toContain(`Summaries of its ${n} parts, in order:`);
    expect(message).toContain(`<summary part="1">\nsummary 1/${n}\n</summary>`);
    expect(message).toContain(`<summary part="${n}">\nsummary ${n}/${n}\n</summary>`);
    expect(JSON.parse(auditRows()[0]!.promptVersionsJson)).toEqual({
      classifier: 'v1',
      generator: 'v1',
      generator_map: 'v1',
    });
    expect(lines.find((l) => l.stage === 'generate.map')).toMatchObject({
      chunkCount: n,
      calls: n,
    });
  });

  it('no document: the question alone', async () => {
    const { promise, lastMessage } = setup([answer()], { documentText: null });
    await promise;
    expect(lastMessage()).toContain('No contract is loaded');
  });
});

describe('generate: audit log', () => {
  it('writes the audit row and returns its id with the explanation', async () => {
    const { promise, auditRows } = setup([answer('  **Rent** explained.  ')]);
    const result = await promise;
    const rows = auditRows();
    expect(rows).toHaveLength(1);
    expect(result).toEqual({ markdown: '**Rent** explained.', auditId: rows[0]!.id });
    expect(rows[0]).toMatchObject({
      requestId: 'req-1',
      source: 'chat',
      intent: 'clause',
      queryText: 'What does section 2 mean?',
      excerpt: null,
      tagsJson: '["clause_type:severability"]',
      classifierModel: 'mock-classifier',
      generatorModel: 'mock-generator',
      outputMd: '**Rent** explained.',
      promotedPageId: null,
    });
    expect(JSON.parse(rows[0]!.promptVersionsJson)).toEqual({ classifier: 'v1', generator: 'v1' });
  });

  it('stores the excerpt for highlights and never stores document text', async () => {
    const text = 'Tenant shall pay rent of $1,000';
    const { promise, auditRows } = setup([answer()], { source: 'highlight', text });
    await promise;
    const row = auditRows()[0]!;
    expect(row).toMatchObject({ source: 'highlight', queryText: text, excerpt: text });
    expect(JSON.stringify(row)).not.toContain(MARKER);
    expect(JSON.stringify(row)).not.toContain('first day of each month');
  });
});

describe('generate: failures', () => {
  it.each([
    ['refusal', 'GENERATOR_REFUSED'],
    ['max_tokens', 'GENERATOR_OUTPUT_TRUNCATED'],
  ] as const)('stopReason %s throws %s and writes no audit row', async (stopReason, code) => {
    const { promise, auditRows, lines } = setup([{ text: 'partial', stopReason }]);
    const error = await promise.catch((err: unknown) => err);
    expect(error).toBeInstanceOf(AppError);
    expect(error).toMatchObject({ code });
    expect(auditRows()).toHaveLength(0);
    expect(lines.find((l) => l.stage === 'generate' && l.level === 40)).toMatchObject({
      stopReason,
    });
  });

  it('throws MODEL_PROVIDER_ERROR on an empty answer', async () => {
    const { promise, auditRows } = setup([{ text: '  ' }]);
    await expect(promise).rejects.toMatchObject({ code: 'MODEL_PROVIDER_ERROR' });
    expect(auditRows()).toHaveLength(0);
  });

  it('propagates provider errors and writes no audit row', async () => {
    const { promise, auditRows } = setup([{ error: new AppError('MODEL_PROVIDER_ERROR', 'boom') }]);
    await expect(promise).rejects.toMatchObject({ code: 'MODEL_PROVIDER_ERROR' });
    expect(auditRows()).toHaveLength(0);
  });

  it('fails the request when a map-step call is refused, without a final call', async () => {
    const script = (req: CompletionRequest): MockReply =>
      req.messages[0]!.content.includes('Part 2 of')
        ? { text: '', stopReason: 'refusal' }
        : { text: 'summary' };
    const { provider, promise, auditRows } = setup(
      script,
      { intent: 'general', text: 'Explain this lease' },
      { generator: { maxDocumentTokens: 50, chunkTokens: 25 } },
    );
    await expect(promise).rejects.toMatchObject({ code: 'GENERATOR_REFUSED' });
    expect(provider.calls.every((c) => c.system === PROMPTS.generator_map.text)).toBe(true);
    expect(auditRows()).toHaveLength(0);
  });
});

describe('generate: word limit from the wiki', () => {
  const words = (n: number) => Array.from({ length: n }, (_, i) => `word${i}`).join(' ');

  async function limitSent(
    wikiPages: { slug: string; status: 'draft' | 'published'; bodyMd: string }[],
    overrides: Record<string, unknown> = {},
  ) {
    db = testDb({ seed: false });
    if (wikiPages.length > 0) {
      db.insert(pages)
        .values(wikiPages.map((p) => ({ ...p, title: p.slug, scope: 'clause' as const })))
        .run();
    }
    const provider = new MockProvider([answer()], 'mock-generator');
    const { logger, lines } = captureLogs();
    await generate(
      { provider, config: testConfig(overrides), db, log: logger },
      {
        requestId: 'req-1',
        source: 'chat',
        intent: 'clause',
        text: 'What is severability?',
        tags: [],
        documentText: null,
        classifierModel: 'mock-classifier',
        classifierPromptVersion: 'v1',
      },
    );
    return { message: provider.calls[0]!.messages[0]!.content, lines };
  }

  it('counts words, not Markdown markers', () => {
    expect(countWords('## (1) Heading\n\n- one item\n- two | three\n\n---')).toBe(6);
  });

  it('caps the answer at the longest published page', async () => {
    const { message, lines } = await limitSent([
      { slug: 'short', status: 'published', bodyMd: words(50) },
      { slug: 'long', status: 'published', bodyMd: `## Heading\n\n${words(120)}` },
      { slug: 'draft', status: 'draft', bodyMd: words(900) },
    ]);
    expect(message).toContain('no longer than 121 words');
    expect(lines).toContainEqual(
      expect.objectContaining({ stage: 'generate', maxWords: 121, maxWordsFrom: 'wiki' }),
    );
  });

  it('uses generator.fallbackMaxWords when no page is published', async () => {
    const { message, lines } = await limitSent(
      [{ slug: 'draft', status: 'draft', bodyMd: words(900) }],
      { generator: { fallbackMaxWords: 250 } },
    );
    expect(message).toContain('no longer than 250 words');
    expect(lines).toContainEqual(
      expect.objectContaining({ stage: 'generate', maxWords: 250, maxWordsFrom: 'fallback' }),
    );
  });
});
