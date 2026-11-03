import { messageContentSchema, type MessageContent } from '@legaltl/shared';
import type { FastifyPluginAsync } from 'fastify';
import type { Db } from '../../db/client';
import { loadMessageContent, saveMessageContent } from '../../db/messageContent';

/** Admin Messages tab (§10): read and save the disclaimers and redirect messages. */
export const adminMessageRoutes: FastifyPluginAsync<{ db: Db }> = async (app, { db }) => {
  app.get('/messages', async (): Promise<MessageContent> => loadMessageContent(db));

  app.put('/messages', async (request): Promise<MessageContent> => {
    saveMessageContent(db, messageContentSchema.parse(request.body));
    return loadMessageContent(db);
  });
};
