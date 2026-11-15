import cookie from '@fastify/cookie';
import type { FastifyPluginAsync } from 'fastify';
import type { Db } from '../../db/client';
import { adminAuditRoutes } from './audit';
import { adminAuthRoutes, AdminSessions, type AdminSecrets } from './auth';
import { adminMessageRoutes } from './messages';
import { adminPageRoutes } from './pages';
import { adminSiteContentRoutes } from './siteContent';
import { adminVocabularyRoutes } from './vocabulary';

export interface AdminRoutesOptions {
  db: Db;
  secrets: AdminSecrets;
}

/**
 * Admin API under /api/admin (§9). Login is public; every other route needs the signed admin
 * cookie (checked in one hook, so a new route cannot forget it).
 */
export const adminRoutes: FastifyPluginAsync<AdminRoutesOptions> = async (app, { db, secrets }) => {
  await app.register(cookie, { secret: secrets.cookieSecret });
  const sessions = new AdminSessions(secrets);
  await app.register(adminAuthRoutes, { secrets, sessions });
  await app.register(async (protectedApp) => {
    protectedApp.addHook('preHandler', sessions.requireAdmin);
    await protectedApp.register(adminVocabularyRoutes, { db });
    await protectedApp.register(adminPageRoutes, { db });
    await protectedApp.register(adminAuditRoutes, { db });
    await protectedApp.register(adminSiteContentRoutes, { db });
    await protectedApp.register(adminMessageRoutes, { db });
  });
};
