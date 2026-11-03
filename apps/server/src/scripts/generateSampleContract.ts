/**
 * `pnpm tutorial:contract`: write the tutorial's sample contract to apps/web/public from the text
 * in packages/shared/src/sampleContract.ts. Run it after changing that text, and commit the file.
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname } from 'node:path';
import { buildSampleContract, SAMPLE_CONTRACT_PATH } from './sampleContract';

const path = fileURLToPath(SAMPLE_CONTRACT_PATH);
await mkdir(dirname(path), { recursive: true });
await writeFile(path, await buildSampleContract());
console.log(`Wrote ${path}`);
