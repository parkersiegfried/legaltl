import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import type { AppConfig } from '@legaltl/shared';
import { AppError, ConfigError } from '../errors';
import type { PipelineLogger } from '../pipeline/stageLog';

export const OCR_BINARY = 'ocrmypdf';

/** Runs a binary; rejects on a non-zero exit. Injected so tests never spawn a process. */
export type ExecFn = (
  file: string,
  args: string[],
  options: { signal?: AbortSignal },
) => Promise<unknown>;

const execFileAsync = promisify(execFile);
export const defaultExec: ExecFn = (file, args, { signal }) =>
  execFileAsync(file, args, { signal, maxBuffer: 1024 * 1024 });

export interface OcrEngine {
  /** OCR a scanned PDF and return the PDF with a text layer. Throws OCR_FAILED. */
  run(pdf: Uint8Array, signal?: AbortSignal): Promise<Uint8Array>;
}

export interface OcrEngineOptions {
  exec?: ExecFn;
  /** Parent of the per-run temp directory. Defaults to the OS temp directory. */
  tmpRoot?: string;
}

/**
 * OCR with `ocrmypdf --skip-text` (§8.3). The PDF is written to a fresh `mkdtemp` directory — the
 * only place a document ever touches disk — which is deleted in `finally`, whatever happens.
 */
export function createOcrEngine({ exec = defaultExec, tmpRoot }: OcrEngineOptions = {}): OcrEngine {
  return {
    async run(pdf, signal) {
      const dir = await mkdtemp(join(tmpRoot ?? tmpdir(), 'legaltl-ocr-'));
      try {
        const input = join(dir, 'input.pdf');
        const output = join(dir, 'output.pdf');
        await writeFile(input, pdf, { mode: 0o600 });
        await exec(OCR_BINARY, ['--skip-text', '--quiet', input, output], { signal });
        return new Uint8Array(await readFile(output));
      } catch (err) {
        // ocrmypdf's stderr is not passed on: keep the cause for debugging, but out of the message.
        throw new AppError('OCR_FAILED', 'Text recognition (OCR) failed on this PDF.', {
          cause: err,
        });
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    },
  };
}

/**
 * Decide at startup whether OCR is available (§8.3). `auto` uses ocrmypdf when installed; `true`
 * requires it (CONFIG_INVALID otherwise); `false` disables OCR. Logs the outcome.
 */
export async function detectOcr(
  mode: AppConfig['ocr']['enabled'],
  { log, exec = defaultExec, tmpRoot }: OcrEngineOptions & { log: PipelineLogger },
): Promise<OcrEngine | null> {
  if (mode === false) {
    log.info({ ocr: false }, 'OCR disabled in config');
    return null;
  }
  let installed = true;
  try {
    await exec(OCR_BINARY, ['--version'], {});
  } catch {
    installed = false;
  }
  if (!installed) {
    if (mode === true) {
      throw new ConfigError(`ocr.enabled is true but ${OCR_BINARY} was not found on PATH`);
    }
    log.info({ ocr: false }, `OCR unavailable: ${OCR_BINARY} not found; scanned PDFs are rejected`);
    return null;
  }
  log.info({ ocr: true }, 'OCR available');
  return createOcrEngine({ exec, tmpRoot });
}
