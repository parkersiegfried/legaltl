import { chmod, mkdir, mkdtemp, readdir, readFile, rm, utimes, writeFile } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppError, ConfigError } from '../errors';
import { captureLogs } from '../testSupport';
import {
  createOcrEngine,
  defaultExec,
  detectOcr,
  OCR_BINARY,
  sweepStaleOcrDirs,
  type ExecFn,
} from './ocr';

let tmpRoot: string;
beforeEach(async () => {
  // Not the OCR_DIR_PREFIX: a server starting meanwhile must not sweep these.
  tmpRoot = await mkdtemp(join(tmpdir(), 'ocr-test-root-'));
});
afterEach(async () => {
  await rm(tmpRoot, { recursive: true, force: true });
});

const INPUT = new Uint8Array([1, 2, 3]);
const OUTPUT = new Uint8Array([4, 5, 6]);

describe('createOcrEngine', () => {
  it('runs ocrmypdf --skip-text on a temp copy and returns the output', async () => {
    let seenInput: Buffer | undefined;
    const exec = vi.fn<ExecFn>(async (_file, args) => {
      seenInput = await readFile(args.at(-2)!);
      await writeFile(args.at(-1)!, OUTPUT);
    });
    const result = await createOcrEngine({ exec, tmpRoot }).run(INPUT);
    expect(result).toEqual(OUTPUT);
    expect(seenInput).toEqual(Buffer.from(INPUT));
    expect(exec).toHaveBeenCalledWith(
      OCR_BINARY,
      expect.arrayContaining(['--skip-text']),
      expect.anything(),
    );
    expect(await readdir(tmpRoot)).toEqual([]);
  });

  it('deletes the temp directory when the subprocess fails, and throws OCR_FAILED', async () => {
    let tempDir: string | undefined;
    const exec: ExecFn = async (_file, args) => {
      tempDir = join(args.at(-1)!, '..');
      expect(await readdir(tempDir)).toEqual(['input.pdf']);
      throw Object.assign(new Error('Command failed: ocrmypdf ... secret stderr'), { code: 2 });
    };
    const err: unknown = await createOcrEngine({ exec, tmpRoot })
      .run(INPUT)
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(AppError);
    expect((err as AppError).code).toBe('OCR_FAILED');
    expect((err as AppError).message).not.toContain('stderr');
    expect(tempDir).toBeDefined();
    expect(await readdir(tmpRoot)).toEqual([]);
  });

  it('deletes the temp directory when the output is missing', async () => {
    const exec: ExecFn = async () => undefined;
    await expect(createOcrEngine({ exec, tmpRoot }).run(INPUT)).rejects.toMatchObject({
      code: 'OCR_FAILED',
    });
    expect(await readdir(tmpRoot)).toEqual([]);
  });

  it('passes the abort signal to the subprocess', async () => {
    const controller = new AbortController();
    const exec = vi.fn<ExecFn>(async () => {
      controller.abort();
      throw new Error('aborted');
    });
    await expect(
      createOcrEngine({ exec, tmpRoot }).run(INPUT, controller.signal),
    ).rejects.toMatchObject({ code: 'OCR_FAILED' });
    expect(exec.mock.calls[0]?.[2].signal).toBe(controller.signal);
    expect(await readdir(tmpRoot)).toEqual([]);
  });
});

describe('detectOcr', () => {
  const found: ExecFn = async () => undefined;
  const missing: ExecFn = async () => {
    throw Object.assign(new Error('spawn ocrmypdf ENOENT'), { code: 'ENOENT' });
  };

  it('auto: available when ocrmypdf runs', async () => {
    const { logger, lines } = captureLogs();
    expect(await detectOcr('auto', { log: logger, exec: found })).not.toBeNull();
    expect(lines).toContainEqual(expect.objectContaining({ ocr: true }));
  });

  it('auto: unavailable when ocrmypdf is missing, and says so in the log', async () => {
    const { logger, lines } = captureLogs();
    expect(await detectOcr('auto', { log: logger, exec: missing })).toBeNull();
    expect(lines).toContainEqual(expect.objectContaining({ ocr: false }));
  });

  it('true: fails fast with CONFIG_INVALID when ocrmypdf is missing', async () => {
    const { logger } = captureLogs();
    await expect(detectOcr(true, { log: logger, exec: missing })).rejects.toBeInstanceOf(
      ConfigError,
    );
  });

  it('false: disabled without probing', async () => {
    const { logger } = captureLogs();
    const exec = vi.fn(found);
    expect(await detectOcr(false, { log: logger, exec })).toBeNull();
    expect(exec).not.toHaveBeenCalled();
  });
});

describe('OCR process handling', () => {
  it("points ocrmypdf's own temp files (TMPDIR) at the per-run directory", async () => {
    const exec = vi.fn<ExecFn>(async (_file, args) => {
      await writeFile(args.at(-1)!, OUTPUT);
    });
    await createOcrEngine({ exec, tmpRoot }).run(INPUT);
    const [, args, options] = exec.mock.calls[0]!;
    const runDir = dirname(args.at(-1)!);
    expect(dirname(runDir)).toBe(tmpRoot);
    expect(options.env).toMatchObject({ TMPDIR: runDir, TMP: runDir, TEMP: runDir });
  });

  /** A fake program that starts a long-running child and records its pid. */
  async function fakeProgram(body: string): Promise<string> {
    const path = join(tmpRoot, 'fake-ocr.sh');
    await writeFile(path, `#!/bin/sh\n${body}\n`);
    await chmod(path, 0o755);
    return path;
  }
  /** Running, not merely a zombie waiting to be reaped (some container inits never reap). */
  const alive = (pid: number) => {
    try {
      process.kill(pid, 0);
    } catch {
      return false;
    }
    if (!existsSync(`/proc/${pid}/status`)) return true;
    return !/^State:\s+Z/m.test(readFileSync(`/proc/${pid}/status`, 'utf8'));
  };

  it('cancelling kills the whole process group and settles only after it exits', async () => {
    const pidFile = join(tmpRoot, 'child.pid');
    const program = await fakeProgram(`sleep 30 & echo $! > ${pidFile}\nwait`);
    const controller = new AbortController();
    const reason = new Error('cancelled');
    const run = defaultExec(program, [], { signal: controller.signal });
    await vi.waitFor(async () => expect(await readFile(pidFile, 'utf8')).toMatch(/\d+/));
    const childPid = Number(await readFile(pidFile, 'utf8'));
    expect(alive(childPid)).toBe(true);
    controller.abort(reason);
    await expect(run).rejects.toBe(reason);
    await vi.waitFor(() => expect(alive(childPid)).toBe(false));
  });

  it('lots of output does not fail the run', async () => {
    const program = await fakeProgram('head -c 3000000 /dev/zero >&2; head -c 3000000 /dev/zero');
    await expect(defaultExec(program, [], {})).resolves.toBeUndefined();
  });

  it('rejects on a non-zero exit and on a missing program', async () => {
    await expect(defaultExec(await fakeProgram('exit 3'), [], {})).rejects.toThrow(/exited with 3/);
    await expect(defaultExec(join(tmpRoot, 'missing'), [], {})).rejects.toThrow(/ENOENT/);
  });

  it('detectOcr needs tesseract as well as ocrmypdf', async () => {
    const noTesseract: ExecFn = async (file) => {
      if (file === 'tesseract') throw new Error('ENOENT');
    };
    const { logger, lines } = captureLogs();
    expect(await detectOcr('auto', { log: logger, exec: noTesseract })).toBeNull();
    expect(lines).toContainEqual(expect.objectContaining({ ocr: false, missing: ['tesseract'] }));
    await expect(detectOcr(true, { log: logger, exec: noTesseract })).rejects.toThrow(/tesseract/);
  });

  it('detectOcr does not require Ghostscript (current ocrmypdf works without it)', async () => {
    const noGhostscript: ExecFn = async (file) => {
      if (file === 'gs') throw new Error('ENOENT');
    };
    expect(
      await detectOcr('auto', { log: captureLogs().logger, exec: noGhostscript }),
    ).not.toBeNull();
  });

  it('a probe that hangs counts as missing instead of blocking startup', async () => {
    vi.useFakeTimers();
    try {
      const hangs: ExecFn = (file, _args, { signal }) =>
        file === 'tesseract'
          ? new Promise((_resolve, reject) =>
              signal?.addEventListener('abort', () => reject(new Error('timed out'))),
            )
          : Promise.resolve();
      const { logger, lines } = captureLogs();
      const detected = detectOcr('auto', { log: logger, exec: hangs });
      await vi.advanceTimersByTimeAsync(10_000);
      expect(await detected).toBeNull();
      expect(lines).toContainEqual(expect.objectContaining({ missing: ['tesseract'] }));
    } finally {
      vi.useRealTimers();
    }
  });

  it('sweepStaleOcrDirs removes leftover run directories only', async () => {
    await mkdir(join(tmpRoot, 'legaltl-ocr-abc123'));
    await writeFile(join(tmpRoot, 'legaltl-ocr-abc123', 'input.pdf'), 'x');
    await writeFile(join(tmpRoot, 'legaltl-ocr-not-a-dir'), 'x');
    await mkdir(join(tmpRoot, 'unrelated'));
    await sweepStaleOcrDirs(captureLogs().logger, tmpRoot);
    expect((await readdir(tmpRoot)).sort()).toEqual(['legaltl-ocr-not-a-dir', 'unrelated']);
  });

  it('sweepStaleOcrDirs keeps directories of other running servers, and removes the rest', async () => {
    const exited = spawn(process.execPath, ['-e', '']);
    await once(exited, 'exit');
    const running = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 60_000)']);
    try {
      await mkdir(join(tmpRoot, `legaltl-ocr-${running.pid}-live`));
      await mkdir(join(tmpRoot, `legaltl-ocr-${running.pid}-ancient`));
      const dayAgo = new Date(Date.now() - 25 * 60 * 60 * 1000);
      await utimes(join(tmpRoot, `legaltl-ocr-${running.pid}-ancient`), dayAgo, dayAgo);
      await mkdir(join(tmpRoot, `legaltl-ocr-${exited.pid}-dead`));
      // Same ID as this process: left by an earlier process with that ID (restarted container).
      await mkdir(join(tmpRoot, `legaltl-ocr-${process.pid}-previous`));
      await writeFile(join(tmpRoot, `legaltl-ocr-${process.pid}-previous`, 'input.pdf'), 'x');
      await sweepStaleOcrDirs(captureLogs().logger, tmpRoot);
      expect(await readdir(tmpRoot)).toEqual([`legaltl-ocr-${running.pid}-live`]);
    } finally {
      running.kill();
    }
  });

  it('sweepStaleOcrDirs never throws (startup must not depend on the temp directory)', async () => {
    const { logger, lines } = captureLogs();
    await expect(sweepStaleOcrDirs(logger, join(tmpRoot, 'missing'))).resolves.toBeUndefined();
    expect(lines).toContainEqual(expect.objectContaining({ code: 'ENOENT' }));
  });
});
