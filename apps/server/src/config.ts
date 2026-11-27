import { existsSync, readFileSync } from 'node:fs';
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

/**
 * Set to `1` by the Docker image only. Inside a container the server must listen on every
 * interface for a published port to reach it; docker-compose publishes that port on the host's
 * 127.0.0.1 only, so the app stays reachable from this machine alone (§11).
 */
export const CONTAINER_ENV = 'LEGALTL_CONTAINER';

/** Files Docker (`/.dockerenv`) and Podman (`/run/.containerenv`) create inside a container. */
const CONTAINER_MARKERS = ['/.dockerenv', '/run/.containerenv'];

function isInContainer(): boolean {
  return CONTAINER_MARKERS.some((path) => existsSync(path));
}

function flag(env: NodeJS.ProcessEnv, name: string): boolean {
  const value = env[name];
  if (value === undefined || value === '') return false;
  if (value === '1') return true;
  throw new ConfigError(`${name} must be 1 or unset, not "${value}"`);
}

/**
 * The address the server listens on: `server.host` (always 127.0.0.1), or 0.0.0.0 when
 * LEGALTL_CONTAINER=1 inside a container. Outside a container that variable is refused, so it
 * can never expose the server on a real network interface. Throws ConfigError.
 */
export function resolveListenHost(
  config: AppConfig,
  env: NodeJS.ProcessEnv = process.env,
  inContainer: () => boolean = isInContainer,
): string {
  if (!flag(env, CONTAINER_ENV)) return config.server.host;
  if (!inContainer()) {
    throw new ConfigError(
      `${CONTAINER_ENV}=1 is set, but the server is not running in a container. Unset it: ` +
        'outside Docker the server listens on 127.0.0.1 only.',
    );
  }
  return '0.0.0.0';
}

/** Set to `1` to serve the built web app (`pnpm --filter @legaltl/web build`) from the server. */
export const SERVE_WEB_ENV = 'LEGALTL_SERVE_WEB';

/** Where `vite build` writes the web app. */
export const DEFAULT_WEB_DIST = resolve(REPO_ROOT, 'apps/web/dist');

/**
 * The built web app's directory when LEGALTL_SERVE_WEB=1, else null (the web app is then served
 * by Vite through `pnpm dev`). Throws ConfigError if the build is missing.
 */
export function resolveWebRoot(
  env: NodeJS.ProcessEnv = process.env,
  dist: string = DEFAULT_WEB_DIST,
): string | null {
  if (!flag(env, SERVE_WEB_ENV)) return null;
  if (!existsSync(resolve(dist, 'index.html'))) {
    throw new ConfigError(
      `${SERVE_WEB_ENV}=1 is set, but ${dist} has no index.html. ` +
        'Build the web app first: pnpm --filter @legaltl/web build',
    );
  }
  return dist;
}
