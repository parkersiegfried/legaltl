import { DISCLAIMER, WIKI_DISCLAIMER } from '@legaltl/shared';

export interface SplitMarkdown {
  /** The disclaimer the server put first, or null if the markdown does not start with one. */
  disclaimer: string | null;
  body: string;
}

/**
 * Separate the code-inserted disclaimer (`withDisclaimer` on the server) from the content, so the
 * UI can show it as a notice that stays visible. If no known disclaimer comes first, everything is
 * body and nothing is hidden.
 */
export function splitDisclaimer(markdown: string): SplitMarkdown {
  for (const disclaimer of [WIKI_DISCLAIMER, DISCLAIMER]) {
    const prefix = `${disclaimer}\n\n`;
    if (markdown.startsWith(prefix)) {
      return { disclaimer, body: markdown.slice(prefix.length) };
    }
  }
  return { disclaimer: null, body: markdown };
}
