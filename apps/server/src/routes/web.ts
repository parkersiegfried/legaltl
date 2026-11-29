import type { FastifyStaticOptions } from '@fastify/static';
import type { FastifyRequest } from 'fastify';

/** Vite puts content-hashed bundles here; their names change whenever their content does. */
const HASHED_ASSETS = /[\\/]assets[\\/]/;

/**
 * Options for @fastify/static to serve the built web app (apps/web/dist) when the server runs
 * without Vite, as in the Docker image. Page routes such as /translate or /wiki/:slug have no
 * file of their own; the not-found handler answers those with index.html (see `isPageRequest`).
 */
export function webAppOptions(root: string): FastifyStaticOptions {
  return {
    root,
    // Every file, index.html included, is revalidated on each load except the hashed bundles.
    setHeaders: (reply, path) => {
      void reply.header(
        'cache-control',
        HASHED_ASSETS.test(path) ? 'public, max-age=31536000, immutable' : 'no-cache',
      );
    },
  };
}

/**
 * A browser navigation to an app page: GET/HEAD, outside /api, asking for HTML. Missing scripts,
 * images, and API routes still get the JSON 404.
 */
export function isPageRequest(request: FastifyRequest): boolean {
  if (request.method !== 'GET' && request.method !== 'HEAD') return false;
  const path = request.url.split('?', 1)[0] ?? '';
  if (path === '/api' || path.startsWith('/api/')) return false;
  return (request.headers.accept ?? '').includes('text/html');
}
