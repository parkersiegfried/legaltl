import { createHash, timingSafeEqual } from 'node:crypto';
import { adminLoginRequestSchema } from '@legaltl/shared';
import type { FastifyPluginAsync, FastifyReply, FastifyRequest } from 'fastify';
import { AppError } from '../../errors';

export const ADMIN_COOKIE = 'legaltl_admin';
/** How long an admin login lasts. Checked on the server, not only by the cookie's expiry. */
export const ADMIN_SESSION_MS = 12 * 60 * 60 * 1000;
const COOKIE_PATH = '/api/admin';

export interface AdminSecrets {
  password: string;
  cookieSecret: string;
}

/**
 * Compare a submitted password with ADMIN_PASSWORD in constant time (§9). Both are hashed first
 * so the comparison never depends on, or reveals, the password's length.
 */
export function passwordMatches(
  given: string,
  expected: string,
  compare: (a: Buffer, b: Buffer) => boolean = timingSafeEqual,
): boolean {
  const digest = (text: string) => createHash('sha256').update(text, 'utf8').digest();
  return compare(digest(given), digest(expected)) && expected.length > 0;
}

function unauthorized(message = 'Sign in to use the admin area.'): AppError {
  return new AppError('UNAUTHORIZED', message);
}

/** The cookie value: when the login happened. Signed with COOKIE_SECRET by @fastify/cookie. */
const cookieValue = (issuedAt: number) => `admin.${issuedAt}`;

/** Whether the request carries a valid, unexpired admin cookie. */
export function isAdmin(request: FastifyRequest, now = Date.now()): boolean {
  const raw = request.cookies[ADMIN_COOKIE];
  if (!raw) return false;
  const unsigned = request.unsignCookie(raw);
  if (!unsigned.valid || unsigned.value === null) return false;
  const issuedAt = Number(/^admin\.(\d+)$/.exec(unsigned.value)?.[1]);
  return Number.isFinite(issuedAt) && issuedAt <= now && now - issuedAt < ADMIN_SESSION_MS;
}

/** preHandler for every admin route except login. */
export async function requireAdmin(request: FastifyRequest): Promise<void> {
  if (!isAdmin(request)) throw unauthorized();
}

function setAdminCookie(reply: FastifyReply, issuedAt: number) {
  void reply.setCookie(ADMIN_COOKIE, cookieValue(issuedAt), {
    signed: true,
    httpOnly: true,
    sameSite: 'strict',
    path: COOKIE_PATH,
    maxAge: ADMIN_SESSION_MS / 1000,
  });
}

/** POST /admin/login, POST /admin/logout, GET /admin/me. */
export const adminAuthRoutes: FastifyPluginAsync<{ secrets: AdminSecrets }> = async (
  app,
  { secrets },
) => {
  app.post('/login', async (request, reply) => {
    const { password } = adminLoginRequestSchema.parse(request.body);
    if (!passwordMatches(password, secrets.password)) {
      request.log.warn({ stage: 'admin' }, 'admin login failed');
      throw unauthorized('Incorrect password.');
    }
    setAdminCookie(reply, Date.now());
    request.log.info({ stage: 'admin' }, 'admin login');
    return reply.status(204).send();
  });

  app.post('/logout', async (_request, reply) => {
    void reply.clearCookie(ADMIN_COOKIE, { path: COOKIE_PATH });
    return reply.status(204).send();
  });

  app.get('/me', { preHandler: requireAdmin }, async () => ({ authenticated: true }));
};
