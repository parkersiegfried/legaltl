import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { appConfigSchema, type AppConfig } from '@legaltl/shared';
import { parse as parseYaml } from 'yaml';
import { z } from 'zod';
import { ConfigError } from './errors';

export const REPO_ROOT = fileURLToPath(new URL('../../../', import.meta.url));

export const DEFAULT_CONFIG_PATH = resolve(REPO_ROOT, 'config/app.yaml');

/** Repo-root .env holding secrets (API keys, ADMIN_PASSWORD, COOKIE_SECRET). Never committed. */
export const DEFAULT_ENV_PATH = resolve(REPO_ROOT, '.env');

/** Absolute path of the SQLite database (`database.path`, relative to the repo root). */
export function resolveDatabasePath(config: AppConfig): string {
  const { path } = config.database;
  return path === ':memory:' ? path : resolve(REPO_ROOT, path);
}

/** Validate an already-parsed config object. Throws ConfigError (CONFIG_INVALID). */
export function parseConfig(raw: unknown, source = 'config'): AppConfig {
  const result = appConfigSchema.safeParse(raw);
  if (!result.success) {
    throw new ConfigError(`Invalid config in ${source}:\n${z.prettifyError(result.error)}`, {
      cause: result.error,
    });
  }
  return result.data;
}

/** Read, parse, and validate config/app.yaml. Throws ConfigError (CONFIG_INVALID) on any problem. */
export function loadConfig(path: string = DEFAULT_CONFIG_PATH): AppConfig {
  let text: string;
  try {
    text = readFileSync(path, 'utf8');
  } catch (err) {
    throw new ConfigError(`Cannot read config file ${path}`, { cause: err });
  }

  let raw: unknown;
  try {
    raw = parseYaml(text);
  } catch (err) {
    const detail = err instanceof Error ? err.message : String(err);
    throw new ConfigError(`Config file ${path} is not valid YAML: ${detail}`, { cause: err });
  }

  return parseConfig(raw, path);
}

const adminSecretsSchema = z.object({
  ADMIN_PASSWORD: z.string().min(1, 'is required (the shared admin password)'),
  COOKIE_SECRET: z
    .string()
    .min(32, 'must be at least 32 characters (a long random string signs the admin cookie)'),
});

/** ADMIN_PASSWORD and COOKIE_SECRET from the environment (.env). Throws ConfigError if missing. */
export function loadAdminSecrets(env: NodeJS.ProcessEnv = process.env): {
  password: string;
  cookieSecret: string;
} {
  const result = adminSecretsSchema.safeParse(env);
  if (!result.success) {
    throw new ConfigError(`Invalid admin settings in .env:\n${z.prettifyError(result.error)}`, {
      cause: result.error,
    });
  }
  return { password: result.data.ADMIN_PASSWORD, cookieSecret: result.data.COOKIE_SECRET };
}
