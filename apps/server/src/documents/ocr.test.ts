import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AppError, ConfigError } from '../errors';
import { captureLogs } from '../testSupport';
import { createOcrEngine, detectOcr, OCR_BINARY, type ExecFn } from './ocr';

let tmpRoot: string;
beforeEach(async () => {
  tmpRoot = await mkdtemp(join(tmpdir(), 'legaltl-ocr-test-'));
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
