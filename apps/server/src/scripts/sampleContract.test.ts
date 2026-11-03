import { readFile } from 'node:fs/promises';
import { SAMPLE_CLAUSE, SAMPLE_CONTRACT } from '@legaltl/shared';
import mammoth from 'mammoth';
import { describe, expect, it } from 'vitest';
import { buildSampleContract, SAMPLE_CONTRACT_PATH } from './sampleContract';

const text = async (buffer: Buffer) => (await mammoth.extractRawText({ buffer })).value;

describe('tutorial sample contract', () => {
  it('the committed .docx is up to date with the text in @legaltl/shared', async () => {
    const committed = await text(await readFile(SAMPLE_CONTRACT_PATH));
    // If this fails, run `pnpm tutorial:contract` and commit the file.
    expect(committed).toBe(await text(await buildSampleContract()));
  });

  it('contains the highlighted clause exactly once, as its own paragraph', async () => {
    const paragraphs = (await text(await buildSampleContract())).split(/\n+/);
    expect(paragraphs.filter((p) => p === SAMPLE_CLAUSE)).toHaveLength(1);
    expect(paragraphs.join('\n').split(SAMPLE_CLAUSE)).toHaveLength(2);
  });

  it('is clearly marked as a sample', async () => {
    const body = await text(await buildSampleContract());
    expect(body.startsWith(SAMPLE_CONTRACT.title)).toBe(true);
    expect(SAMPLE_CONTRACT.title).toContain('[SAMPLE]');
    expect(SAMPLE_CONTRACT.header).toContain('[SAMPLE]');
  });
});
