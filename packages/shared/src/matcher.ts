import type { PageStatus, Scope } from './schemas';

/** A section of a wiki page that carries its own tags. */
export interface MatchableSection {
  /** Anchor of an H2 heading that exists in the page body (see `parseSections`). */
  anchor: string;
  /** Section-level tags only, as `dimensionKey:tagKey`. The page's tags are added on top. */
  tags: readonly string[];
}

/** What the matcher needs to know about a wiki page. */
export interface MatchablePage {
  slug: string;
  title: string;
  scope: Scope;
  status: PageStatus;
  /** Page-level tags, as `dimensionKey:tagKey`. */
  tags: readonly string[];
  sections: readonly MatchableSection[];
}

export interface MatchRequest {
  /** The classifier intent, which must equal the page scope. */
  scope: Scope;
  /** Request tags, as `dimensionKey:tagKey`. Tags no page uses simply never match. */
  tags: readonly string[];
}

export interface WikiMatch {
  pageSlug: string;
  /** null for the top of the page. */
  sectionAnchor: string | null;
}

/** Receives the warning logged when a tie is broken alphabetically. pino's Logger fits. */
export interface MatchLogger {
  warn(details: Record<string, unknown>, message: string): void;
}

interface Candidate {
  page: MatchablePage;
  /** null for the page itself. */
  anchor: string | null;
  /** Number of distinct effective tags. */
  tagCount: number;
}

const collator = new Intl.Collator('en');

function compareText(a: string, b: string): number {
  // The collator orders alphabetically; the code-point fallback keeps the order total.
  return collator.compare(a, b) || (a < b ? -1 : a > b ? 1 : 0);
}

/**
 * Ranking (§5.5): more effective tags first; then lowest page title; then, within one page, a
 * section before the page itself; then lowest section anchor. Pages with identical titles are
 * ordered by slug so the result is always deterministic.
 */
function compareCandidates(a: Candidate, b: Candidate): number {
  return (
    b.tagCount - a.tagCount ||
    compareText(a.page.title, b.page.title) ||
    compareText(a.page.slug, b.page.slug) ||
    Number(a.anchor === null) - Number(b.anchor === null) ||
    compareText(a.anchor ?? '', b.anchor ?? '')
  );
}

/** True when rule 2 (a section beats its own page) separates the two candidates. */
function sectionBeatsOwnPage(a: Candidate, b: Candidate): boolean {
  return a.page.slug === b.page.slug && (a.anchor === null) !== (b.anchor === null);
}

function toMatch(candidate: Candidate): WikiMatch {
  return { pageSlug: candidate.page.slug, sectionAnchor: candidate.anchor };
}

/**
 * Pick the most specific published wiki page or section for a request (§5.5), or null.
 *
 * Candidates are every published page and every section with section-level tags. A page's
 * effective tags are its page tags; a section's are its page's tags plus its own. A candidate is
 * eligible when its page scope equals the request scope and its effective tags are non-empty and
 * a subset of the request tags. A tie that only the alphabetical rule can break is logged at warn
 * so editors can fix the overlap.
 */
export function matchWiki(
  request: MatchRequest,
  pages: readonly MatchablePage[],
  log?: MatchLogger,
): WikiMatch | null {
  const requested = new Set(request.tags);
  const eligible: Candidate[] = [];

  const consider = (page: MatchablePage, anchor: string | null, tags: readonly string[]) => {
    const effective = new Set(tags);
    if (effective.size === 0) return;
    for (const tag of effective) if (!requested.has(tag)) return;
    eligible.push({ page, anchor, tagCount: effective.size });
  };

  for (const page of pages) {
    if (page.status !== 'published' || page.scope !== request.scope) continue;
    consider(page, null, page.tags);
    for (const section of page.sections) {
      if (section.tags.length > 0) consider(page, section.anchor, [...page.tags, ...section.tags]);
    }
  }

  eligible.sort(compareCandidates);
  const [winner] = eligible;
  if (!winner) return null;

  const tiedWith = eligible.filter(
    (c) => c !== winner && c.tagCount === winner.tagCount && !sectionBeatsOwnPage(c, winner),
  );
  if (tiedWith.length > 0) {
    log?.warn(
      {
        stage: 'matcher',
        scope: request.scope,
        tags: [...requested],
        winner: toMatch(winner),
        tiedWith: tiedWith.map(toMatch),
        tagCount: winner.tagCount,
      },
      'wiki match tie broken alphabetically; tags on these pages or sections overlap',
    );
  }
  return toMatch(winner);
}
