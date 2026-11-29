import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  DEFAULT_CONFIG_PATH,
  loadConfig,
  parseConfig,
  resolveListenHost,
  resolveWebRoot,
} from './config';
import { ConfigError } from './errors';

const minimal = () => ({
  models: {
    classifier: { provider: 'anthropic', model: 'claude-sonnet-5-5', maxOutputTokens: 512 },
    generator: { provider: 'anthropic', model: 'claude-opus-5-5', maxOutputTokens: 4096 },
  },
  providers: { anthropic: { type: 'anthropic', apiKeyEnv: 'ANTHROPIC_API_KEY' } },
});

function expectConfigError(fn: () => unknown, messagePart: string): void {
  try {
    fn();
  } catch (err) {
    expect(err).toBeInstanceOf(ConfigError);
    expect((err as ConfigError).code).toBe('CONFIG_INVALID');
    expect((err as ConfigError).message).toContain(messagePart);
    return;
  }
  expect.fail('expected a ConfigError');
}

describe('loadConfig', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'legaltl-config-'));
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  const writeConfig = (text: string): string => {
    const path = join(dir, 'app.yaml');
    writeFileSync(path, text);
    return path;
  };

  it('loads the committed config/app.yaml', () => {
    const config = loadConfig(DEFAULT_CONFIG_PATH);
    expect(config.models.classifier).toEqual({
      provider: 'anthropic',
      model: 'claude-sonnet-5-5',
      maxOutputTokens: 512,
      effort: 'low',
    });
    expect(config.models.generator.effort).toBeUndefined();
    expect(config.providers.anthropic).toEqual({
      type: 'anthropic',
      apiKeyEnv: 'ANTHROPIC_API_KEY',
      structuredOutput: 'json_schema',
      refusalFallback: true,
    });
    expect(config.server).toEqual({ host: '127.0.0.1', port: 8787 });
    expect(config.ocr.enabled).toBe('auto');
    expect(config.rickrollUrl).toBe('https://www.youtube.com/watch?v=dQw4w9WgXcQ');
  });

  it('loads a valid YAML file with an openai-compatible provider', () => {
    const path = writeConfig(`
models:
  classifier: { provider: deepseek, model: deepseek-chat, maxOutputTokens: 512 }
  generator: { provider: local, model: llama, maxOutputTokens: 4096 }
providers:
  deepseek: { type: openai-compatible, baseUrl: https://api.deepseek.com, apiKeyEnv: DEEPSEEK_API_KEY, structuredOutput: json_object }
  local: { type: openai-compatible, baseUrl: http://127.0.0.1:11434/v1, structuredOutput: tool }
`);
    const config = loadConfig(path);
    expect(config.providers.deepseek).toMatchObject({ structuredOutput: 'json_object' });
    expect(config.providers.local).toMatchObject({ structuredOutput: 'tool' });
  });

  it('accepts structuredOutput: tool for an anthropic provider', () => {
    const path = writeConfig(`
models:
  classifier: { provider: anthropic, model: claude-haiku-4-5, maxOutputTokens: 512 }
  generator: { provider: anthropic, model: claude-haiku-4-5, maxOutputTokens: 4096 }
providers:
  anthropic: { type: anthropic, apiKeyEnv: ANTHROPIC_API_KEY, structuredOutput: tool }
`);
    expect(loadConfig(path).providers.anthropic).toMatchObject({ structuredOutput: 'tool' });
  });

  it('rejects a missing file', () => {
    expectConfigError(() => loadConfig(join(dir, 'nope.yaml')), 'Cannot read config file');
  });

  it('rejects malformed YAML', () => {
    const path = writeConfig('models: { classifier: [unclosed\n');
    expectConfigError(() => loadConfig(path), 'is not valid YAML');
  });

  it('rejects an empty file', () => {
    expectConfigError(() => loadConfig(writeConfig('')), 'Invalid config');
  });

  it('rejects a schema violation and names the offending path', () => {
    const path = writeConfig(`
models:
  classifier: { provider: anthropic, model: m, maxOutputTokens: -1 }
  generator: { provider: anthropic, model: m, maxOutputTokens: 4096 }
providers:
  anthropic: { type: anthropic, apiKeyEnv: ANTHROPIC_API_KEY }
`);
    expectConfigError(() => loadConfig(path), 'models.classifier.maxOutputTokens');
  });
});

describe('parseConfig', () => {
  it('applies §6.2 defaults to omitted sections', () => {
    const config = parseConfig(minimal());
    expect(config.classifier).toEqual({ documentHeadChars: 8000 });
    expect(config.query).toEqual({ maxTextChars: 20000 });
    expect(config.generator).toEqual({
      excerptContextChars: 3000,
      maxDocumentTokens: 150000,
      chunkTokens: 20000,
      fallbackMaxWords: 400,
    });
    expect(config.uploads).toEqual({
      maxFileSizeMB: 100,
      maxPages: 400,
      docxWordsPerPageFallback: 500,
      extractTimeoutSeconds: 60,
      extractMemoryMB: 2048,
    });
    expect(config.session).toEqual({
      heartbeatSeconds: 30,
      expireAfterSeconds: 90,
      closeGraceSeconds: 10,
    });
    expect(config.server).toEqual({ host: '127.0.0.1', port: 8787 });
    expect(config.database).toEqual({ path: 'data/legaltl.sqlite' });
  });

  it('leaves effort unset and refusal fallback off unless configured', () => {
    const config = parseConfig(minimal());
    expect(config.models.classifier.effort).toBeUndefined();
    expect(config.providers.anthropic).toMatchObject({ refusalFallback: false });
  });

  it('accepts every effort level', () => {
    for (const effort of ['low', 'medium', 'high', 'xhigh', 'max']) {
      const raw = minimal();
      const config = parseConfig({
        ...raw,
        models: { ...raw.models, classifier: { ...raw.models.classifier, effort } },
      });
      expect(config.models.classifier.effort).toBe(effort);
    }
  });

  it.each<[string, (c: Record<string, unknown>) => void, string]>([
    ['missing models', (c) => delete c.models, 'models'],
    [
      'model referencing an undefined provider',
      (c) => {
        c.models = {
          ...minimal().models,
          generator: { provider: 'nope', model: 'm', maxOutputTokens: 1 },
        };
      },
      'provider "nope" is not defined',
    ],
    ['unknown top-level key (typo)', (c) => (c.sesion = {}), 'sesion'],
    ['non-loopback host', (c) => (c.server = { host: '0.0.0.0' }), 'server.host'],
    ['port out of range', (c) => (c.server = { port: 70000 }), 'server.port'],
    ['non-http rickroll URL', (c) => (c.rickrollUrl = 'javascript:alert(1)'), 'rickrollUrl'],
    ['bad ocr.enabled value', (c) => (c.ocr = { enabled: 'yes' }), 'ocr.enabled'],
    [
      'unknown effort level',
      (c) =>
        (c.models = {
          ...minimal().models,
          classifier: { ...minimal().models.classifier, effort: 'minimal' },
        }),
      'models.classifier.effort',
    ],
    [
      'non-boolean refusalFallback',
      (c) =>
        (c.providers = {
          anthropic: { type: 'anthropic', apiKeyEnv: 'K', refusalFallback: 'default' },
        }),
      'providers.anthropic.refusalFallback',
    ],
    [
      'session timer beyond setTimeout range (would fire after 1 ms)',
      (c) => (c.session = { expireAfterSeconds: 3_000_000 }),
      'session.expireAfterSeconds',
    ],
    [
      'extraction memory below the floor',
      (c) => (c.uploads = { extractMemoryMB: 16 }),
      'uploads.extractMemoryMB',
    ],
    [
      'expiry not longer than heartbeat',
      (c) => (c.session = { heartbeatSeconds: 30, expireAfterSeconds: 30 }),
      'expireAfterSeconds must be greater than heartbeatSeconds',
    ],
    [
      'openai-compatible provider without structuredOutput',
      (c) =>
        (c.providers = { anthropic: { type: 'openai-compatible', baseUrl: 'https://x.test' } }),
      'providers.anthropic.structuredOutput',
    ],
    [
      'anthropic provider with an unsupported structuredOutput mode',
      (c) =>
        (c.providers = {
          anthropic: { type: 'anthropic', apiKeyEnv: 'K', structuredOutput: 'json_object' },
        }),
      'providers.anthropic.structuredOutput',
    ],
    [
      'unknown provider type',
      (c) => (c.providers = { anthropic: { type: 'bedrock' } }),
      'providers.anthropic.type',
    ],
    [
      'invalid apiKeyEnv name',
      (c) => (c.providers = { anthropic: { type: 'anthropic', apiKeyEnv: 'sk-ant-123' } }),
      'environment variable name',
    ],
  ])('rejects %s', (_name, mutate, messagePart) => {
    const raw: Record<string, unknown> = minimal();
    mutate(raw);
    expectConfigError(() => parseConfig(raw), messagePart);
  });
});

describe('resolveListenHost', () => {
  const config = parseConfig(minimal());
  const inContainer = () => true;
  const onHost = () => false;

  it('listens on 127.0.0.1 without LEGALTL_CONTAINER, even inside a container', () => {
    expect(resolveListenHost(config, {}, inContainer)).toBe('127.0.0.1');
    expect(resolveListenHost(config, { LEGALTL_CONTAINER: '' }, inContainer)).toBe('127.0.0.1');
  });

  it('listens on every interface with LEGALTL_CONTAINER=1 inside a container', () => {
    expect(resolveListenHost(config, { LEGALTL_CONTAINER: '1' }, inContainer)).toBe('0.0.0.0');
  });

  it('refuses LEGALTL_CONTAINER=1 outside a container', () => {
    expectConfigError(
      () => resolveListenHost(config, { LEGALTL_CONTAINER: '1' }, onHost),
      'not running in a container',
    );
  });

  it('refuses values other than 1', () => {
    expectConfigError(
      () => resolveListenHost(config, { LEGALTL_CONTAINER: 'true' }, inContainer),
      'LEGALTL_CONTAINER must be 1 or unset',
    );
  });
});

describe('resolveWebRoot', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(join(tmpdir(), 'legaltl-web-'));
  });
  afterEach(() => {
    rmSync(dir, { recursive: true, force: true });
  });

  it('serves no web app unless LEGALTL_SERVE_WEB=1', () => {
    expect(resolveWebRoot({}, dir)).toBeNull();
  });

  it('returns the build directory when it has an index.html', () => {
    writeFileSync(join(dir, 'index.html'), '<!doctype html>');
    expect(resolveWebRoot({ LEGALTL_SERVE_WEB: '1' }, dir)).toBe(dir);
  });

  it('fails fast when the web app has not been built', () => {
    expectConfigError(() => resolveWebRoot({ LEGALTL_SERVE_WEB: '1' }, dir), 'no index.html');
  });

  it('refuses values other than 1', () => {
    expectConfigError(() => resolveWebRoot({ LEGALTL_SERVE_WEB: 'yes' }, dir), 'must be 1');
  });
});
