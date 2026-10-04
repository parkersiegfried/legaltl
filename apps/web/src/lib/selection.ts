/** Characters that render as a space (no-break and typographic spaces). */
const SPACE_LIKE = /[\u00A0\u1680\u2000-\u200A\u202F\u205F\u3000]/g;
/** Invisible characters that text layers and Word documents leave in selections. */
const INVISIBLE = /[\u00AD\u200B-\u200D\u2060\uFEFF]/g;

/**
 * Turn selected document text into the excerpt sent to POST /api/query. Text layers split a
 * selection across spans and lines, so all whitespace runs collapse to one space, matching the
 * server's normalized-whitespace search (§5.6). Soft hyphens and zero-width characters are
 * removed; visible hyphens are kept. Returns "" when nothing meaningful is selected.
 */
export function normalizeExcerpt(selected: string): string {
  return selected.replace(INVISIBLE, '').replace(SPACE_LIKE, ' ').replace(/\s+/g, ' ').trim();
}
