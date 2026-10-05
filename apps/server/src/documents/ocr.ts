import { spawn } from 'node:child_process';
import { lstat, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { AppConfig } from '@legaltl/shared';
import { abortReason, AppError, ConfigError } from '../errors';
import type { PipelineLogger } from '../pipeline/stageLog';

export const OCR_BINARY = 'ocrmypdf';

export interface ExecOptions {
  signal?: AbortSignal;
  env?: NodeJS.ProcessEnv;
}

/** Runs a binary to completion; rejects on a non-zero exit. Injected so tests can fake it. */
export type ExecFn = (file: string, args: string[], options: ExecOptions) => Promise<void>;

/** Time between SIGINT (ocrmypdf cleans up on it) and SIGKILL when a job is cancelled. */
const KILL_GRACE_MS = 5000;

/**
 * Spawn `file` in its own process group with no stdio, so cancelling stops ocrmypdf and the
 * tesseract/ghostscript processes it starts, and chatty output cannot fail the run. Settles only
 * after the process has exited, so the caller can then delete the files it used.
 */
export const defaultExec: ExecFn = (file, args, { signal, env }) =>
  new Promise<void>((resolve, reject) => {
    if (signal?.aborted) {
      reject(abortReason(signal));
      return;
    }
    const child = spawn(file, args, { env, detached: true, stdio: 'ignore' });
    let killTimer: NodeJS.Timeout | undefined;
    const killGroup = (sig: NodeJS.Signals) => {
      if (child.pid === undefined) return;
      try {
        process.kill(-child.pid, sig);
      } catch {
        // The group has already exited.
      }
    };
    const onAbort = () => {
      killGroup('SIGINT');
      killTimer = setTimeout(() => killGroup('SIGKILL'), KILL_GRACE_MS);
    };
    const cleanup = () => {
      clearTimeout(killTimer);
      signal?.removeEventListener('abort', onAbort);
    };
    signal?.addEventListener('abort', onAbort, { once: true });
    child.once('error', (err) => {
      cleanup();
      reject(err);
    });
    child.once('close', (code, sig) => {
      cleanup();
      if (signal?.aborted) {
        killGroup('SIGKILL'); // anything in the group that outlived ocrmypdf
        reject(abortReason(signal));
      } else if (code === 0) {
        resolve();
      } else {
        reject(new Error(`${file} exited with ${code ?? sig}`));
      }
    });
  });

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
 * Prefix of the per-run temp directories, followed by the server's process ID, so
 * `sweepStaleOcrDirs` can tell leftovers from directories a running server is still using.
 */
export const OCR_DIR_PREFIX = 'legaltl-ocr-';
const OCR_DIR_NAME = /^legaltl-ocr-(?:(\d+)-)?/;

/** Whether a process with this ID exists (EPERM: it exists but belongs to another user). */
function processExists(pid: number): boolean {
  try {
    process.kill(pid, 0);
    return true;
  } catch (err) {
    return (err as NodeJS.ErrnoException).code === 'EPERM';
  }
}

/**
 * OCR with `ocrmypdf --skip-text` (§8.3). The PDF is written to a fresh `mkdtemp` directory — the
 * only place a document ever touches disk — which is deleted in `finally`, whatever happens.
 * ocrmypdf's own work files (page images, OCR text) go there too, via TMPDIR.
 */
export function createOcrEngine({ exec = defaultExec, tmpRoot }: OcrEngineOptions = {}): OcrEngine {
  return {
    async run(pdf, signal) {
      const dir = await mkdtemp(join(tmpRoot ?? tmpdir(), `${OCR_DIR_PREFIX}${process.pid}-`));
      try {
        const input = join(dir, 'input.pdf');
        const output = join(dir, 'output.pdf');
        await writeFile(input, pdf, { mode: 0o600 });
        const env = { ...process.env, TMPDIR: dir, TMP: dir, TEMP: dir };
        await exec(OCR_BINARY, ['--skip-text', '--quiet', input, output], { signal, env });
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

/** No OCR run takes this long, so an older directory is stale whatever process ID it carries. */
const STALE_OCR_DIR_MS = 24 * 60 * 60 * 1000;

/**
 * Delete per-run OCR directories left by server processes that stopped mid-OCR. Call it at startup,
 * before this server can start any OCR: a directory carrying this process's own ID is then left
 * over from an earlier process that had the same ID (as in a restarted container). A directory
 * of another process that is still running (a second instance, say on another port) is kept,
 * unless it is more than a day old (its ID now belongs to some other process). Best effort: only
 * directories owned by this user are removed, and a failure is logged, never thrown (startup
 * must not depend on the shared temp directory).
 */
export async function sweepStaleOcrDirs(
  log: PipelineLogger,
  tmpRoot: string = tmpdir(),
  now = Date.now(),
): Promise<void> {
  let names: string[];
  try {
    names = (await readdir(tmpRoot)).filter((name) => OCR_DIR_NAME.test(name));
  } catch (err) {
    log.warn({ code: (err as NodeJS.ErrnoException).code }, 'could not list the temp directory');
    return;
  }
  const uid = process.getuid?.();
  let removed = 0;
  let failed = 0;
  for (const name of names) {
    const path = join(tmpRoot, name);
    try {
      const info = await lstat(path);
      if (!info.isDirectory() || (uid !== undefined && info.uid !== uid)) continue;
      const pid = OCR_DIR_NAME.exec(name)?.[1];
      const inUse =
        pid !== undefined &&
        Number(pid) !== process.pid &&
        processExists(Number(pid)) &&
        now - info.mtimeMs < STALE_OCR_DIR_MS;
      if (inUse) continue;
      await rm(path, { recursive: true, force: true });
      removed += 1;
    } catch {
      failed += 1;
    }
  }
  if (removed > 0) log.info({ count: removed }, 'removed stale OCR temp directories');
  if (failed > 0) log.warn({ count: failed }, 'could not remove some stale OCR temp directories');
}

/**
 * Programs OCR needs: ocrmypdf and the OCR engine it runs. (Ghostscript is optional for current
 * ocrmypdf versions, so a missing `gs` is not checked here; a real failure surfaces as OCR_FAILED.)
 */
export const OCR_PROGRAMS = [OCR_BINARY, 'tesseract'] as const;

/** How long each `--version` probe may take before the program counts as unavailable. */
const PROBE_TIMEOUT_MS = 10_000;

/**
 * Decide at startup whether OCR is available (§8.3): ocrmypdf and tesseract must run. `auto` uses
 * OCR when they do; `true` requires them (CONFIG_INVALID otherwise); `false` disables OCR. Logs
 * the outcome.
 */
export async function detectOcr(
  mode: AppConfig['ocr']['enabled'],
  { log, exec = defaultExec, tmpRoot }: OcrEngineOptions & { log: PipelineLogger },
): Promise<OcrEngine | null> {
  if (mode === false) {
    log.info({ ocr: false }, 'OCR disabled in config');
    return null;
  }
  const missing: string[] = [];
  for (const program of OCR_PROGRAMS) {
    const probe = new AbortController();
    const timer = setTimeout(() => probe.abort(new Error('timed out')), PROBE_TIMEOUT_MS);
    try {
      await exec(program, ['--version'], { signal: probe.signal });
    } catch {
      missing.push(program);
    } finally {
      clearTimeout(timer);
    }
  }
  if (missing.length > 0) {
    const detail = `${missing.join(', ')} did not run (not installed or not on PATH)`;
    if (mode === true) throw new ConfigError(`ocr.enabled is true but ${detail}`);
    log.info({ ocr: false, missing }, `OCR unavailable: ${detail}; scanned PDFs are rejected`);
    return null;
  }
  log.info({ ocr: true }, 'OCR available');
  return createOcrEngine({ exec, tmpRoot });
}
