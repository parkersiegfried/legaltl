import {
  DEFAULT_MESSAGE_CONTENT,
  messageContentSchema,
  type MessageContent,
} from '@legaltl/shared';
import { eq } from 'drizzle-orm';
import { AppError } from '../errors';
import type { Db } from './client';
import { messageContent } from './schema';

/** The stored disclaimers and redirect messages (§10), or the placeholder defaults if never saved. */
export function loadMessageContent(db: Db): MessageContent {
  const row = db
    .select({ json: messageContent.contentJson })
    .from(messageContent)
    .where(eq(messageContent.id, 1))
    .get();
  if (!row) return DEFAULT_MESSAGE_CONTENT;
  try {
    return messageContentSchema.parse(JSON.parse(row.json));
  } catch (err) {
    throw new AppError('INTERNAL_ERROR', 'The stored disclaimers and messages are invalid.', {
      cause: err,
    });
  }
}

/** Save the disclaimers and redirect messages; they are live immediately. */
export function saveMessageContent(db: Db, content: MessageContent): void {
  const contentJson = JSON.stringify(content);
  db.insert(messageContent)
    .values({ id: 1, contentJson })
    .onConflictDoUpdate({ target: messageContent.id, set: { contentJson, updatedAt: new Date() } })
    .run();
}
