/**
 * Pure helpers that pick which document text goes to the generator (§5.6): the excerpt window for
 * highlights, chunking for map-reduce, and the token estimate. Never log what these return.
 */

/** Rough token count used for the full-document vs. map-reduce decision (§5.6: chars ÷ 4). */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 4);
}

/**
 * Neutralize angle brackets in user or document text before it goes inside the XML-style tags of
 * a prompt, so the text cannot close a tag and pose as instructions.
 */
export function escapeForPrompt(text: string): string {
  return text.replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

const SINGLE_QUOTES = /[\u2018\u2019\u201A\u201B\u2032]/;
const DOUBLE_QUOTES = /[\u201C\u201D\u201E\u201F\u2033]/;
const DASHES = /[\u2010-\u2015\u2212]/;
// Soft hyphen, zero-width space/joiners, and BOM: present in extracted text, absent in selections.
const INVISIBLE = /[\u00AD\u200B-\u200D\u2060\uFEFF]/;
const WHITESPACE = /\s/;

interface NormalizedText {
  text: string;
  /** For each UTF-16 unit of `text`, the original index where its source character starts. */
  starts: number[];
  /** For each UTF-16 unit of `text`, the original index just past its source character. */
  ends: number[];
}

/**
 * Normalize text for excerpt search and keep a map back to the original. Whitespace runs collapse
 * to one space; case, Unicode compatibility forms (ligatures, full-width), curly quotes, dashes,
 * and invisible characters are folded, since a browser selection and server-side extraction
 * disagree on all of them.
 */
function normalizeForSearch(original: string): NormalizedText {
  let text = '';
  const starts: number[] = [];
  const ends: number[] = [];
  let index = 0;
  let previousWasSpace = false;

  for (const char of original) {
    const start = index;
    index += char.length;
    if (INVISIBLE.test(char)) continue;

    if (WHITESPACE.test(char)) {
      if (previousWasSpace) {
        ends[ends.length - 1] = index;
      } else {
        text += ' ';
        starts.push(start);
        ends.push(index);
        previousWasSpace = true;
      }
      continue;
    }
    previousWasSpace = false;

    let folded: string;
    if (SINGLE_QUOTES.test(char)) folded = "'";
    else if (DOUBLE_QUOTES.test(char)) folded = '"';
    else if (DASHES.test(char)) folded = '-';
    else folded = char.normalize('NFKC').toLowerCase();

    for (let i = 0; i < folded.length; i += 1) {
      starts.push(start);
      ends.push(index);
    }
    text += folded;
  }
  return { text, starts, ends };
}

export interface TextRange {
  /** Inclusive start index in the original text. */
  start: number;
  /** Exclusive end index in the original text. */
  end: number;
}

/**
 * Find a highlighted excerpt in the extracted document text by normalized-whitespace search
 * (§5.6). Returns the first occurrence as a range of the original text, or null.
 */
export function findExcerpt(documentText: string, excerpt: string): TextRange | null {
  const needle = normalizeForSearch(excerpt).text.trim();
  if (needle.length === 0) return null;
  const haystack = normalizeForSearch(documentText);
  const at = haystack.text.indexOf(needle);
  if (at === -1) return null;
  return { start: haystack.starts[at]!, end: haystack.ends[at + needle.length - 1]! };
}

export interface ExcerptWindow {
  /** Up to `contextChars` characters of document text before the excerpt. */
  before: string;
  /** The excerpt as it appears in the document text. */
  excerpt: string;
  /** Up to `contextChars` characters of document text after the excerpt. */
  after: string;
}

/** The excerpt plus `contextChars` characters on each side, or null if the excerpt isn't found. */
export function excerptWindow(
  documentText: string,
  excerpt: string,
  contextChars: number,
): ExcerptWindow | null {
  const range = findExcerpt(documentText, excerpt);
  if (!range) return null;
  return {
    before: documentText.slice(Math.max(0, range.start - contextChars), range.start),
    excerpt: documentText.slice(range.start, range.end),
    after: documentText.slice(range.end, range.end + contextChars),
  };
}

/** Last index in `window` where `pattern` matches, if it falls in the back half; otherwise -1. */
function lastBreak(window: string, pattern: RegExp): number {
  let found = -1;
  for (const match of window.matchAll(pattern)) found = match.index + match[0].length;
  return found >= window.length / 2 ? found : -1;
}

/**
 * Split text into chunks of at most `maxChars` characters for the map step of map-reduce (§5.6).
 * Prefers to break after a blank line, then after a line break, then after whitespace, as long as
 * the chunk stays at least half full; otherwise cuts hard. Chunks are trimmed; empty ones dropped.
 */
export function chunkText(text: string, maxChars: number): string[] {
  if (maxChars < 1) throw new RangeError('maxChars must be at least 1');
  const chunks: string[] = [];
  let position = 0;
  while (position < text.length) {
    let cut = text.length - position;
    if (cut > maxChars) {
      const window = text.slice(position, position + maxChars);
      cut = lastBreak(window, /\n\s*\n/g);
      if (cut === -1) cut = lastBreak(window, /\n/g);
      if (cut === -1) cut = lastBreak(window, /\s+/g);
      if (cut === -1) {
        cut = maxChars;
        // Never split a surrogate pair.
        const code = text.charCodeAt(position + cut - 1);
        if (code >= 0xd800 && code <= 0xdbff && cut > 1) cut -= 1;
      }
    }
    const chunk = text.slice(position, position + cut).trim();
    if (chunk.length > 0) chunks.push(chunk);
    position += cut;
  }
  return chunks;
}
