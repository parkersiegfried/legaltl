import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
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

/**
 * Admin logins (§9). The cookie, signed with COOKIE_SECRET, holds when the login happened, a
 * random login ID, and a keyed fingerprint of ADMIN_PASSWORD, so changing the password ends every
 * login. Signing out revokes the login ID on the server as well as clearing the cookie, so a copy
 * of the cookie stops working too. Revocations are kept in memory until the login would have
 * expired anyway; after a server restart only the 12-hour limit applies to them.
 */
export class AdminSessions {
  private readonly fingerprint: string;
  /** Revoked login IDs and when their logins would have expired. */
  private readonly revoked = new Map<string, number>();

  constructor(secrets: AdminSecrets) {
    this.fingerprint = createHmac('sha256', secrets.cookieSecret)
      .update(secrets.password, 'utf8')
      .digest('hex')
      .slice(0, 32);
  }

  /** A new cookie value. */
  issue(now = Date.now()): string {
    return `admin.${now}.${randomBytes(16).toString('hex')}.${this.fingerprint}`;
  }

  /** The current, unrevoked login in the request's cookie, or null. */
  private login(request: FastifyRequest, now: number): { id: string; issuedAt: number } | null {
    const raw = request.cookies[ADMIN_COOKIE];
    if (!raw) return null;
    const unsigned = request.unsignCookie(raw);
    if (!unsigned.valid || unsigned.value === null) return null;
    const match = /^admin\.(\d+)\.([0-9a-f]{32})\.([0-9a-f]{32})$/.exec(unsigned.value);
    if (!match || match[3] !== this.fingerprint) return null;
    const issuedAt = Number(match[1]);
    const id = match[2]!;
    const current = issuedAt <= now && now - issuedAt < ADMIN_SESSION_MS;
    return current && !this.revoked.has(id) ? { id, issuedAt } : null;
  }

  /** Whether the request carries a valid admin login. */
  isAdmin(request: FastifyRequest, now = Date.now()): boolean {
    return this.login(request, now) !== null;
  }

  /** End the request's login on the server. */
  revoke(request: FastifyRequest, now = Date.now()): void {
    for (const [id, expiresAt] of this.revoked) if (expiresAt <= now) this.revoked.delete(id);
    const login = this.login(request, now);
    if (login) this.revoked.set(login.id, login.issuedAt + ADMIN_SESSION_MS);
  }

  /** preHandler for every admin route except login and logout. */
  readonly requireAdmin = async (request: FastifyRequest): Promise<void> => {
    if (!this.isAdmin(request)) throw unauthorized();
  };
}

function setAdminCookie(reply: FastifyReply, value: string) {
  void reply.setCookie(ADMIN_COOKIE, value, {
    signed: true,
    httpOnly: true,
    sameSite: 'strict',
    path: COOKIE_PATH,
    maxAge: ADMIN_SESSION_MS / 1000,
  });
}

/** POST /admin/login, POST /admin/logout, GET /admin/me. */
export const adminAuthRoutes: FastifyPluginAsync<{
  secrets: AdminSecrets;
  sessions: AdminSessions;
}> = async (app, { secrets, sessions }) => {
  app.post('/login', async (request, reply) => {
    const { password } = adminLoginRequestSchema.parse(request.body);
    if (!passwordMatches(password, secrets.password)) {
      request.log.warn({ stage: 'admin' }, 'admin login failed');
      throw unauthorized('Incorrect password.');
    }
    setAdminCookie(reply, sessions.issue());
    request.log.info({ stage: 'admin' }, 'admin login');
    return reply.status(204).send();
  });

  app.post('/logout', async (request, reply) => {
    sessions.revoke(request);
    void reply.clearCookie(ADMIN_COOKIE, { path: COOKIE_PATH });
    return reply.status(204).send();
  });

  app.get('/me', { preHandler: sessions.requireAdmin }, async () => ({ authenticated: true }));
};
