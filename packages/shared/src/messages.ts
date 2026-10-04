/**
 * User-facing placeholder text (§10). The client will supply approved wording later; until then
 * each value is its own literal placeholder. Code inserts these, never a model.
 */

/** Shown with every generated explanation, above the explanation. */
export const DISCLAIMER = '[DISCLAIMER]';

/** Shown with every wiki page view (sidebar and /wiki/:slug). */
export const WIKI_DISCLAIMER = '[WIKI_DISCLAIMER]';

/** Posted in chat when the classifier labels a query `legal_advice`. */
export const LEGAL_ADVICE_REDIRECT_MESSAGE = '[LEGAL_ADVICE_REDIRECT_MESSAGE]';

/** Posted in chat when the classifier labels a query `off_topic`. */
export const OFF_TOPIC_REDIRECT_MESSAGE = '[OFF_TOPIC_REDIRECT_MESSAGE]';

/**
 * Put a disclaimer above Markdown content, as its own paragraph. The server uses this for every
 * generated explanation (`DISCLAIMER`) and wiki page (`WIKI_DISCLAIMER`) it returns.
 */
export function withDisclaimer(disclaimer: string, markdown: string): string {
  return `${disclaimer}\n\n${markdown}`;
}
