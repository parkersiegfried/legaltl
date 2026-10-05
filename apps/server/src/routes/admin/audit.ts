import {
  auditListQuerySchema,
  type AuditDetail,
  type AuditList,
  type PromoteResponse,
} from '@legaltl/shared';
import type { FastifyPluginAsync } from 'fastify';
import { z } from 'zod';
import { listAudit, loadAudit, promoteAudit } from '../../db/admin';
import type { Db } from '../../db/client';

const idParams = z.object({ id: z.coerce.number().int().positive() });

/** Audit log (§9): list with date and intent filters, detail, and "Promote to draft". */
export const adminAuditRoutes: FastifyPluginAsync<{ db: Db }> = async (app, { db }) => {
  app.get('/audit', async (request): Promise<AuditList> =>
    listAudit(db, auditListQuerySchema.parse(request.query)),
  );

  app.get('/audit/:id', async (request): Promise<AuditDetail> =>
    loadAudit(db, idParams.parse(request.params).id),
  );

  app.post('/audit/:id/promote', async (request, reply): Promise<PromoteResponse> => {
    const auditId = idParams.parse(request.params).id;
    const result = promoteAudit(db, auditId);
    request.log.info({ stage: 'admin', auditId, ...result }, 'audit promoted');
    void reply.status(result.created ? 201 : 200);
    return result;
  });
};
