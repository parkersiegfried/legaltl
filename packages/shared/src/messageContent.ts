import { z } from 'zod';

/**
 * Admin-editable disclaimers and redirect messages (§10), all Markdown. One shared copy, stored as
 * JSON in the `message_content` table; saving it in the admin Messages tab makes it live
 * immediately. Until an admin saves, `DEFAULT_MESSAGE_CONTENT` (bracketed placeholders,
 * messages.ts) is served. Code inserts these, never a model.
 */

const messageMarkdown = z.string().trim().min(1).max(10_000);

/** GET/PUT /api/admin/messages body and response, and the stored JSON. */
export const messageContentSchema = z.strictObject({
  /** Shown with every generated explanation, above the explanation. */
  disclaimerMd: messageMarkdown,
  /** Shown with every wiki page view (sidebar and /wiki/:slug). */
  wikiDisclaimerMd: messageMarkdown,
  /** Posted in chat when the classifier labels a query `legal_advice`. */
  legalAdviceRedirectMd: messageMarkdown,
  /** Posted in chat when the classifier labels a query `off_topic`. */
  offTopicRedirectMd: messageMarkdown,
});
export type MessageContent = z.infer<typeof messageContentSchema>;

/** Why a query got a redirect message instead of an explanation (§5.3). */
export type RedirectReason = 'legal_advice' | 'off_topic';

/** The redirect message posted in chat for `reason`. */
export function redirectMessage(content: MessageContent, reason: RedirectReason): string {
  return reason === 'legal_advice' ? content.legalAdviceRedirectMd : content.offTopicRedirectMd;
}
