/**
 * Deterministic passage locator for chat `clause` questions: finds the part of the contract a
 * question refers to ("section 5", "Article IV", "the indemnification clause") so only that text
 * goes to the generator. No model call. When nothing matches, the generator gets the question
 * alone. Pure functions; never log what they return.
 *
 * Extracted contract text has no reliable structure, so headings are recognized line by line:
 *  - `ARTICLE V`, `Article 5 - Indemnification`                         (kind "article")
 *  - `Section 5.1`, `§ 5`, `5.`, `5)`, `5.1`, each optionally followed by a title and body text
 *                                                                        (kind "numbered")
 *  - a short Title Case or ALL CAPS line such as `INDEMNIFICATION`       (kind "heading")
 */

export type SectionKind = 'article' | 'numbered' | 'heading';

export interface DocumentSection {
  kind: SectionKind;
  /** Numbering, e.g. [5, 1] for "5.1"; empty for unnumbered headings. */
  number: number[];
  /** Heading title, e.g. "Indemnification"; empty when the heading has none. */
  title: string;
  /** Offset of the heading line in the document text. */
  start: number;
  /** Exclusive end of the section, including its subsections. */
  end: number;
  /** Characters of body text after the heading's number and title; 0 for a table-of-contents line. */
  bodyChars: number;
}

/** Sections with less body text than this are table-of-contents entries or stray labels. */
const MIN_BODY_CHARS = 20;
const MAX_TITLE_WORDS = 10;
const MAX_TITLE_CHARS = 100;

const NUMBER = String.raw`\d{1,3}(?:\.\d{1,3})*`;
const ARTICLE_LINE = new RegExp(
  String.raw`^(?:article|art\.)\s+([ivxlc]{1,7}|\d{1,3})\b\.?\s*[-:\u2013\u2014]?\s*(.*)$`,
  'i',
);
const SECTION_LINE = new RegExp(
  String.raw`^(?:section|sec\.|§)\s*(${NUMBER})\.?((?:\([a-z0-9]{1,4}\))*)\s*[-:\u2013\u2014]?\s*(.*)$`,
  'i',
);
// A bare top-level number needs "." or ")" ("5. Rent"); "5.1 Rent" needs nothing.
const BARE_NUMBER_LINE = new RegExp(String.raw`^(\d{1,3}(?:\.\d{1,3})+\.?|\d{1,3}[.)])\s+(.*)$`);
// Dot leaders, a tab, or a run of spaces before a trailing page number.
const TOC_LINE = /(?:\.{3,}|\u2026|\t| {2,})\s*\d{1,4}$/;
const MINOR_WORDS = new Set([
  'a',
  'an',
  'and',
  'as',
  'at',
  'by',
  'for',
  'from',
  'in',
  'of',
  'on',
  'or',
  'per',
  'the',
  'to',
  'under',
  'upon',
  'with',
]);
/** Labels of signature blocks and party names, which are not headings on their own. */
const LABEL_WORDS = new Set([
  'address',
  'borrower',
  'buyer',
  'client',
  'company',
  'contractor',
  'customer',
  'date',
  'email',
  'employee',
  'employer',
  'guarantor',
  'landlord',
  'lender',
  'lessee',
  'lessor',
  'licensee',
  'licensor',
  'name',
  'owner',
  'parties',
  'party',
  'phone',
  'seller',
  'signature',
  'signed',
  'tenant',
  'title',
  'vendor',
  'witness',
]);

export function romanToInt(roman: string): number | null {
  const values: Record<string, number> = { i: 1, v: 5, x: 10, l: 50, c: 100 };
  const chars = roman.toLowerCase();
  let total = 0;
  for (let i = 0; i < chars.length; i += 1) {
    const value = values[chars[i]!];
    if (value === undefined) return null;
    const next = values[chars[i + 1] ?? ''] ?? 0;
    total += value < next ? -value : value;
  }
  return total > 0 && intToRoman(total) === chars ? total : null;
}

function intToRoman(n: number): string {
  const table: [number, string][] = [
    [100, 'c'],
    [90, 'xc'],
    [50, 'l'],
    [40, 'xl'],
    [10, 'x'],
    [9, 'ix'],
    [5, 'v'],
    [4, 'iv'],
    [1, 'i'],
  ];
  let out = '';
  for (const [value, numeral] of table) {
    while (n >= value) {
      out += numeral;
      n -= value;
    }
  }
  return out;
}

function parseNumber(text: string): number[] {
  return text
    .split('.')
    .filter((part) => part.length > 0)
    .map(Number);
}

/** True for a short heading-like phrase: Title Case or ALL CAPS words, no sentence. */
export function isTitleLike(text: string): boolean {
  const phrase = text.replace(/[.:]$/, '').trim();
  if (phrase.length === 0 || phrase.length > MAX_TITLE_CHARS) return false;
  if (!/\p{L}/u.test(phrase)) return false;
  const words = phrase.split(/\s+/);
  if (words.length > MAX_TITLE_WORDS) return false;
  let capitalized = 0;
  for (const word of words) {
    const core = word.replace(/^[("'\u2018\u201C]+|[)"'\u2019\u201D,;]+$/g, '');
    if (core.length === 0 || core === '&' || core === '-' || core === '\u2013') continue;
    if (/^\p{Lu}/u.test(core)) capitalized += 1;
    else if (!/^\d/.test(core) && !MINOR_WORDS.has(core)) return false;
  }
  return capitalized > 0;
}

interface TitleSplit {
  title: string;
  /** Length of the line consumed by the title, including its trailing punctuation. */
  consumed: number;
}

/** Split "Severability. If any provision..." into its title and body. */
function splitTitle(rest: string): TitleSplit {
  const inline = /^(.+?)[.:]\s+\S/.exec(rest);
  if (inline && isTitleLike(inline[1]!)) {
    return { title: inline[1]!.trim(), consumed: inline[0].length - 1 };
  }
  if (isTitleLike(rest)) return { title: rest.replace(/[.:]$/, '').trim(), consumed: rest.length };
  return { title: '', consumed: 0 };
}

interface Line {
  text: string;
  start: number;
}

function splitLines(text: string): Line[] {
  const lines: Line[] = [];
  const pattern = /[^\r\n]*(?:\r\n|\r|\n|$)/g;
  for (const match of text.matchAll(pattern)) {
    if (match[0].length === 0) break;
    lines.push({ text: match[0].replace(/[\r\n]+$/, ''), start: match.index });
  }
  return lines;
}

interface Heading {
  kind: SectionKind;
  number: number[];
  title: string;
  start: number;
  /** Offset where body text begins (after the number and title). */
  bodyStart: number;
  /** A bare number such as "5." with no "Section" keyword: possibly a list item. */
  bare: boolean;
}

function headingAt(line: Line, repeatedLines: ReadonlySet<string>): Heading | null {
  const leading = line.text.length - line.text.trimStart().length;
  const text = line.text.trim();
  if (text.length === 0 || TOC_LINE.test(text)) return null;
  const at = line.start + leading;

  const heading = (
    kind: SectionKind,
    number: number[],
    rest: string,
    bare = false,
  ): Heading | null => {
    const { title, consumed } = splitTitle(rest);
    // A heading's number must be followed by nothing, a title, or the start of a paragraph, not
    // by the middle of a sentence ("Article 5 shall survive termination").
    if (kind === 'article' && rest.length > 0 && title.length === 0) return null;
    const restOffset = text.length - rest.length;
    return { kind, number, title, start: at, bodyStart: at + restOffset + consumed, bare };
  };

  const article = ARTICLE_LINE.exec(text);
  if (article) {
    const token = article[1]!;
    const value = /^\d/.test(token) ? Number(token) : romanToInt(token);
    if (value !== null) return heading('article', [value], article[2]!);
  }
  const section = SECTION_LINE.exec(text);
  if (section) {
    const rest = section[3]!;
    // "Section 5 hereof" in running text: a lowercase word follows the number.
    if (rest.length > 0 && /^\p{Ll}/u.test(rest)) return null;
    return heading('numbered', parseNumber(section[1]!), rest);
  }
  const bare = BARE_NUMBER_LINE.exec(text);
  if (bare) return heading('numbered', parseNumber(bare[1]!.replace(/\)$/, '')), bare[2]!, true);

  if (
    isTitleLike(text) &&
    !text.endsWith(':') &&
    !repeatedLines.has(text.toLowerCase()) &&
    !text
      .toLowerCase()
      .split(/[^\p{L}]+/u)
      .filter(Boolean)
      .every((w) => LABEL_WORDS.has(w) || MINOR_WORDS.has(w))
  ) {
    return {
      kind: 'heading',
      number: [],
      title: text.replace(/\.$/, ''),
      start: at,
      bodyStart: at + text.length,
      bare: false,
    };
  }
  return null;
}

/**
 * A heading must start a paragraph: the previous line is blank, ends a sentence, is a running
 * header or footer, or is a heading with nothing after its title.
 */
function startsParagraph(
  previous: Line | undefined,
  previousWasTitleOnly: boolean,
  repeatedLines: ReadonlySet<string>,
): boolean {
  if (!previous || previousWasTitleOnly) return true;
  const text = previous.text.trim();
  return text.length === 0 || /[.:;)\]]$/.test(text) || repeatedLines.has(text.toLowerCase());
}

/** Whether `next` ends the section that `heading` starts. */
function closes(heading: Heading, next: Heading): boolean {
  switch (heading.kind) {
    case 'article':
      return next.kind === 'article';
    case 'heading':
      return next.kind !== 'numbered';
    case 'numbered':
      return next.kind !== 'numbered' || next.number.length <= heading.number.length;
  }
}

function withExtents(text: string, headings: readonly Heading[]): DocumentSection[] {
  return headings.map((heading, i) => {
    const next = headings.slice(i + 1).find((h) => closes(heading, h));
    const end = next ? next.start : text.length;
    return {
      kind: heading.kind,
      number: heading.number,
      title: heading.title,
      start: heading.start,
      end,
      bodyChars: text.slice(Math.min(heading.bodyStart, end), end).trim().length,
    };
  });
}

/**
 * Drop bare top-level numbers that do not continue the section sequence: "1." after "5." starts a
 * numbered list inside section 5. Articles and unnumbered headings restart the sequence.
 * Table-of-contents entries (too little body text) neither count nor get dropped here.
 */
function dropListItems(text: string, headings: readonly Heading[]): Heading[] {
  const sections = withExtents(text, headings);
  let outer: number | null = null;
  return headings.filter((heading, i) => {
    if (heading.kind !== 'numbered') {
      outer = null;
      return true;
    }
    if (heading.number.length !== 1 || sections[i]!.bodyChars < MIN_BODY_CHARS) return true;
    const n = heading.number[0]!;
    if (heading.bare && outer !== null && n <= outer) return false;
    outer = n;
    return true;
  });
}

/** Recognize the headings in extracted contract text and the extent of each section. */
export function parseDocumentSections(text: string): DocumentSection[] {
  const lines = splitLines(text);

  // Lines repeated on several pages are running headers or footers, not headings.
  const counts = new Map<string, number>();
  for (const line of lines) {
    const key = line.text.trim().toLowerCase();
    if (key) counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  const repeated = new Set([...counts].filter(([, n]) => n > 1).map(([key]) => key));

  const headings: Heading[] = [];
  let previousWasTitleOnly = false;
  lines.forEach((line, i) => {
    const heading = startsParagraph(lines[i - 1], previousWasTitleOnly, repeated)
      ? headingAt(line, repeated)
      : null;
    if (heading) headings.push(heading);
    const lineEnd = line.start + line.text.trimEnd().length;
    if (line.text.trim().length > 0)
      previousWasTitleOnly = !!heading && heading.bodyStart >= lineEnd;
  });

  return withExtents(text, dropListItems(text, headings));
}

// --- References in the question ---

export interface NumberReference {
  kind: 'article' | 'section';
  number: number[];
}

const REF_NUMBER = String.raw`(?:${NUMBER}(?:\([a-z0-9]{1,4}\))*|[ivxlc]{1,7}\b)`;
const REFERENCE = new RegExp(
  String.raw`(?<![\p{L}\p{N}])(sub-?sections?|sections?|sec\.|§§?|clauses?|paragraphs?|paras?\.|articles?|art\.)\s*(${REF_NUMBER}(?:\s*(?:,|and|or|&)\s*${REF_NUMBER})*)`,
  'giu',
);

/** Numbered references in a question: "section 5", "§§ 3 and 4", "Article IV", "clause 7.2(a)". */
export function findNumberReferences(question: string): NumberReference[] {
  const refs: NumberReference[] = [];
  for (const match of question.matchAll(REFERENCE)) {
    const keyword = match[1]!.toLowerCase();
    const kind = keyword.startsWith('art') ? 'article' : 'section';
    for (const token of match[2]!.split(/\s*(?:,|\band\b|\bor\b|&)\s*/i)) {
      const value = token.trim().toLowerCase();
      if (/^\d/.test(value)) {
        refs.push({ kind, number: parseNumber(value.replace(/\(.*$/, '')) });
      } else if (kind === 'article') {
        // Roman numerals only after "article": "clause I highlighted" is a pronoun.
        const n = romanToInt(value);
        if (n !== null) refs.push({ kind, number: [n] });
      }
    }
  }
  return refs;
}

// --- Heading words in the question ---

/** Words that say "a part of the contract" rather than which part. */
const REFERENCE_NOUNS = new Set([
  'article',
  'clause',
  'paragraph',
  'part',
  'provision',
  'section',
  'term',
]);

function stem(word: string): string {
  let w = word;
  if (w.length > 4 && w.endsWith('ies')) w = `${w.slice(0, -3)}y`;
  else if (w.length > 3 && w.endsWith('s') && !w.endsWith('ss')) w = w.slice(0, -1);
  return w.length > 6 ? w.slice(0, 6) : w;
}

function wordStems(text: string): string[] {
  return text
    .normalize('NFKC')
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((w) => w.length > 1)
    .map(stem);
}

/** Stems of a heading's significant words; a question must contain all of them to match. */
export function titleStems(title: string): string[] {
  const minor = new Set([...MINOR_WORDS].map(stem));
  const nouns = new Set([...REFERENCE_NOUNS].map(stem));
  return [...new Set(wordStems(title))].filter((s) => !minor.has(s) && !nouns.has(s));
}

// --- Locating passages ---

export interface LocatedPassages {
  /** Passage texts in document order. */
  passages: string[];
  matchedBy: 'number' | 'title';
  /** True when passages were cut to fit `maxChars`. */
  truncated: boolean;
}

function sameNumber(a: readonly number[], b: readonly number[]): boolean {
  return a.length === b.length && a.every((n, i) => n === b[i]);
}

function contains(outer: DocumentSection, inner: DocumentSection): boolean {
  return outer !== inner && outer.start <= inner.start && inner.end <= outer.end;
}

function findNumbered(
  sections: readonly DocumentSection[],
  ref: NumberReference,
): DocumentSection | undefined {
  const first = (kind: SectionKind, number: readonly number[]) =>
    sections.find((s) => s.kind === kind && sameNumber(s.number, number));
  const preferred: SectionKind = ref.kind === 'article' ? 'article' : 'numbered';
  const other: SectionKind = ref.kind === 'article' ? 'numbered' : 'article';
  const found = first(preferred, ref.number);
  if (found) return found;
  // "Section 5.3" when the contract numbers only top-level sections: fall back to section 5.
  for (let depth = ref.number.length - 1; depth >= 1 && ref.kind === 'section'; depth -= 1) {
    const parent = first('numbered', ref.number.slice(0, depth));
    if (parent) return parent;
  }
  // Contracts differ on "Article 5" vs. "Section 5" for top-level parts.
  return ref.number.length === 1 ? first(other, ref.number) : undefined;
}

/**
 * Find the passages of `documentText` that a chat question refers to. Numbered references win
 * over heading words. Returns null when nothing matches. Passages are cut to `maxChars` in total.
 */
export function locatePassages(
  documentText: string,
  question: string,
  maxChars: number,
): LocatedPassages | null {
  // Table-of-contents entries and empty headings repeat real sections; skip them.
  const sections = parseDocumentSections(documentText).filter((s) => s.bodyChars >= MIN_BODY_CHARS);

  let matched: DocumentSection[] = [];
  let matchedBy: LocatedPassages['matchedBy'] = 'number';
  for (const ref of findNumberReferences(question)) {
    const section = findNumbered(sections, ref);
    if (section && !matched.includes(section)) matched.push(section);
  }
  // A referenced section already includes its referenced subsections.
  matched = matched.filter((s) => !matched.some((other) => contains(other, s)));

  if (matched.length === 0) {
    matchedBy = 'title';
    const questionStems = new Set(wordStems(question));
    matched = sections.filter((s) => {
      const stems = titleStems(s.title);
      return stems.length > 0 && stems.every((st) => questionStems.has(st));
    });
    // The most specific heading wins: drop sections that contain another match.
    matched = matched.filter((s) => !matched.some((other) => contains(s, other)));
  }
  if (matched.length === 0) return null;

  matched.sort((a, b) => a.start - b.start);
  const passages: string[] = [];
  let remaining = maxChars;
  let truncated = false;
  for (const section of matched) {
    const text = documentText.slice(section.start, section.end).trim();
    if (text.length > remaining) {
      if (remaining > 0) passages.push(`${text.slice(0, remaining)} [...]`);
      truncated = true;
      break;
    }
    passages.push(text);
    remaining -= text.length;
  }
  return { passages, matchedBy, truncated };
}
