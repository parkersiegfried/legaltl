import { describe, expect, it, vi } from 'vitest';
import { matchWiki, type MatchablePage, type WikiMatch } from './matcher';
import type { Scope } from './schemas';

function page(overrides: Partial<MatchablePage> & Pick<MatchablePage, 'slug'>): MatchablePage {
  return {
    title: overrides.slug,
    scope: 'clause',
    status: 'published',
    tags: [],
    sections: [],
    ...overrides,
  };
}

const top = (pageSlug: string): WikiMatch => ({ pageSlug, sectionAnchor: null });
const section = (pageSlug: string, sectionAnchor: string): WikiMatch => ({
  pageSlug,
  sectionAnchor,
});

// The §5.5 setup.
const severability = page({
  slug: 'severability',
  title: 'Severability',
  scope: 'clause',
  tags: ['clause_type:severability'],
  sections: [
    { anchor: 'severability-in-employment-contracts', tags: ['contract_type:employment'] },
  ],
});
const residentialLeases = page({
  slug: 'residential-leases',
  title: 'Residential leases',
  scope: 'general',
  tags: ['contract_type:lease'],
});
const specPages = [severability, residentialLeases];

interface Case {
  name: string;
  scope: Scope;
  tags: string[];
  pages: MatchablePage[];
  expected: WikiMatch | null;
  /** Pages or sections the warn log must name as tied with the winner; omitted means no warn. */
  tiedWith?: WikiMatch[];
}

function runCases(cases: Case[]) {
  it.each(cases)('$name', ({ scope, tags, pages, expected, tiedWith }) => {
    const log = { warn: vi.fn() };
    expect(matchWiki({ scope, tags }, pages, log)).toEqual(expected);
    if (tiedWith) {
      expect(log.warn).toHaveBeenCalledOnce();
      expect(log.warn).toHaveBeenCalledWith(
        expect.objectContaining({ winner: expected, tiedWith }),
        expect.any(String),
      );
    } else {
      expect(log.warn).not.toHaveBeenCalled();
    }
  });
}

describe('matchWiki: §5.5 worked examples', () => {
  runCases([
    {
      name: 'severability + employment → the employment section (2 tags beats 1)',
      scope: 'clause',
      tags: ['clause_type:severability', 'contract_type:employment'],
      pages: specPages,
      expected: section('severability', 'severability-in-employment-contracts'),
    },
    {
      name: 'severability + lease → the Severability page top (section ineligible)',
      scope: 'clause',
      tags: ['clause_type:severability', 'contract_type:lease'],
      pages: specPages,
      expected: top('severability'),
    },
    {
      name: 'severability with intent general → null (scope mismatch)',
      scope: 'general',
      tags: ['clause_type:severability'],
      pages: specPages,
      expected: null,
    },
    {
      name: 'lease with intent general → the general-scope Residential leases page',
      scope: 'general',
      tags: ['contract_type:lease'],
      pages: specPages,
      expected: top('residential-leases'),
    },
  ]);
});

describe('matchWiki: eligibility', () => {
  const draftGoverningLaw = page({
    slug: 'governing-law',
    title: 'Governing law',
    status: 'draft',
    tags: ['clause_type:governing_law'],
  });
  const untaggedWithSection = page({
    slug: 'notices',
    title: 'Notices',
    tags: [],
    sections: [{ anchor: 'email-notices', tags: ['clause_type:notices'] }],
  });

  runCases([
    {
      name: 'empty request tags → null',
      scope: 'clause',
      tags: [],
      pages: specPages,
      expected: null,
    },
    {
      name: 'empty request tags with general intent → null',
      scope: 'general',
      tags: [],
      pages: specPages,
      expected: null,
    },
    {
      name: 'no pages → null',
      scope: 'clause',
      tags: ['clause_type:severability'],
      pages: [],
      expected: null,
    },
    {
      name: 'draft page is excluded',
      scope: 'clause',
      tags: ['clause_type:governing_law'],
      pages: [draftGoverningLaw],
      expected: null,
    },
    {
      name: 'draft page is excluded even when it would be more specific',
      scope: 'clause',
      tags: ['clause_type:severability', 'contract_type:employment'],
      pages: [
        page({
          slug: 'draft-severability-employment',
          title: 'A draft',
          status: 'draft',
          tags: ['clause_type:severability', 'contract_type:employment'],
          sections: [
            { anchor: 'more', tags: ['contract_type:employment', 'clause_type:severability'] },
          ],
        }),
        page({ slug: 'severability', title: 'Severability', tags: ['clause_type:severability'] }),
      ],
      expected: top('severability'),
    },
    {
      name: 'general page does not serve a clause request (scope mismatch)',
      scope: 'clause',
      tags: ['contract_type:lease'],
      pages: specPages,
      expected: null,
    },
    {
      name: 'a page with no tags never matches',
      scope: 'clause',
      tags: ['clause_type:notices'],
      pages: [page({ slug: 'empty', tags: [] })],
      expected: null,
    },
    {
      name: 'an untagged page is ineligible but its tagged section is eligible',
      scope: 'clause',
      tags: ['clause_type:notices'],
      pages: [untaggedWithSection],
      expected: section('notices', 'email-notices'),
    },
    {
      name: 'a page whose tags are not all requested is ineligible',
      scope: 'clause',
      tags: ['clause_type:severability'],
      pages: [
        page({
          slug: 'severability-employment',
          tags: ['clause_type:severability', 'contract_type:employment'],
        }),
      ],
      expected: null,
    },
  ]);
});

describe('matchWiki: unknown tags', () => {
  runCases([
    {
      name: 'an unknown tag alongside known ones does not block a match',
      scope: 'clause',
      tags: ['clause_type:severability', 'clause_type:does_not_exist'],
      pages: specPages,
      expected: top('severability'),
    },
    {
      name: 'only unknown tags → null',
      scope: 'clause',
      tags: ['nope:nothing', 'contract_type:spaceship'],
      pages: specPages,
      expected: null,
    },
    {
      name: 'malformed tag strings are ignored',
      scope: 'clause',
      tags: ['', 'severability', ':', 'clause_type:severability'],
      pages: specPages,
      expected: top('severability'),
    },
  ]);
});

describe('matchWiki: multiple sections on one page', () => {
  const multi = page({
    slug: 'severability',
    title: 'Severability',
    tags: ['clause_type:severability'],
    sections: [
      { anchor: 'employment', tags: ['contract_type:employment'] },
      { anchor: 'leases', tags: ['contract_type:lease'] },
      { anchor: 'california-employment', tags: ['contract_type:employment', 'jurisdiction:ca'] },
    ],
  });

  runCases([
    {
      name: 'picks the section whose tags match',
      scope: 'clause',
      tags: ['clause_type:severability', 'contract_type:lease'],
      pages: [multi],
      expected: section('severability', 'leases'),
    },
    {
      name: 'picks the most specific of several eligible sections',
      scope: 'clause',
      tags: ['clause_type:severability', 'contract_type:employment', 'jurisdiction:ca'],
      pages: [multi],
      expected: section('severability', 'california-employment'),
    },
    {
      name: 'falls back to the page top when no section is eligible',
      scope: 'clause',
      tags: ['clause_type:severability', 'contract_type:nda'],
      pages: [multi],
      expected: top('severability'),
    },
    {
      name: 'two eligible sections with equal tag counts → lowest anchor, with a warn',
      scope: 'clause',
      tags: ['clause_type:severability', 'contract_type:employment', 'contract_type:lease'],
      pages: [multi],
      expected: section('severability', 'employment'),
      tiedWith: [section('severability', 'leases')],
    },
  ]);
});

describe('matchWiki: ranking and tie-breaking', () => {
  const indemnity = ['clause_type:indemnification'];

  runCases([
    {
      name: 'more effective tags wins without a warn',
      scope: 'clause',
      tags: ['clause_type:indemnification', 'contract_type:lease'],
      pages: [
        page({ slug: 'a', title: 'A', tags: indemnity }),
        page({ slug: 'z', title: 'Z', tags: [...indemnity, 'contract_type:lease'] }),
      ],
      expected: top('z'),
    },
    {
      name: 'a section beats its own page on equal tags, without a warn',
      scope: 'clause',
      tags: indemnity,
      pages: [
        page({
          slug: 'indemnification',
          title: 'Indemnification',
          tags: indemnity,
          sections: [{ anchor: 'overview', tags: indemnity }],
        }),
      ],
      expected: section('indemnification', 'overview'),
    },
    {
      name: 'equal pages → lowest title, with a warn naming the other page',
      scope: 'clause',
      tags: indemnity,
      pages: [
        page({ slug: 'beta', title: 'Beta indemnity', tags: indemnity }),
        page({ slug: 'alpha', title: 'Alpha indemnity', tags: indemnity }),
      ],
      expected: top('alpha'),
      tiedWith: [top('beta')],
    },
    {
      name: 'titles compare alphabetically, not by character code',
      scope: 'clause',
      tags: indemnity,
      pages: [
        page({ slug: 'banana', title: 'Banana', tags: indemnity }),
        page({ slug: 'apple', title: 'apple', tags: indemnity }),
      ],
      expected: top('apple'),
      tiedWith: [top('banana')],
    },
    {
      name: "a section does not beat another page's top: lowest title wins, with a warn",
      scope: 'clause',
      tags: ['clause_type:indemnification', 'contract_type:lease'],
      pages: [
        page({
          slug: 'zeta',
          title: 'Zeta',
          tags: indemnity,
          sections: [{ anchor: 'leases', tags: ['contract_type:lease'] }],
        }),
        page({ slug: 'alpha', title: 'Alpha', tags: [...indemnity, 'contract_type:lease'] }),
      ],
      expected: top('alpha'),
      tiedWith: [section('zeta', 'leases')],
    },
    {
      name: 'identical titles fall back to slug order, with a warn',
      scope: 'clause',
      tags: indemnity,
      pages: [
        page({ slug: 'indemnity-b', title: 'Indemnity', tags: indemnity }),
        page({ slug: 'indemnity-a', title: 'Indemnity', tags: indemnity }),
      ],
      expected: top('indemnity-a'),
      tiedWith: [top('indemnity-b')],
    },
    {
      name: 'the warn lists every candidate tied with the winner',
      scope: 'clause',
      tags: indemnity,
      pages: [
        page({ slug: 'c', title: 'C', tags: indemnity }),
        page({ slug: 'b', title: 'B', tags: indemnity }),
        page({ slug: 'a', title: 'A', tags: indemnity }),
      ],
      expected: top('a'),
      tiedWith: [top('b'), top('c')],
    },
    {
      name: 'a tie below the winner is not logged',
      scope: 'clause',
      tags: ['clause_type:indemnification', 'contract_type:lease'],
      pages: [
        page({ slug: 'winner', title: 'Z', tags: [...indemnity, 'contract_type:lease'] }),
        page({ slug: 'a', title: 'A', tags: indemnity }),
        page({ slug: 'b', title: 'B', tags: indemnity }),
      ],
      expected: top('winner'),
    },
    {
      name: 'duplicate tags do not inflate the tag count',
      scope: 'clause',
      tags: ['clause_type:indemnification', 'clause_type:indemnification', 'contract_type:lease'],
      pages: [
        page({
          slug: 'dupes',
          title: 'A dupes',
          tags: ['clause_type:indemnification', 'clause_type:indemnification'],
        }),
        page({ slug: 'two', title: 'Z two', tags: [...indemnity, 'contract_type:lease'] }),
      ],
      expected: top('two'),
    },
  ]);

  it('the result does not depend on page order', () => {
    const pages = [
      page({ slug: 'b', title: 'B', tags: indemnity }),
      page({
        slug: 'a',
        title: 'A',
        tags: indemnity,
        sections: [{ anchor: 'x', tags: indemnity }],
      }),
      page({ slug: 'c', title: 'C', tags: indemnity }),
    ];
    const expected = section('a', 'x');
    expect(matchWiki({ scope: 'clause', tags: indemnity }, pages)).toEqual(expected);
    expect(matchWiki({ scope: 'clause', tags: indemnity }, [...pages].reverse())).toEqual(expected);
  });

  it('the warn carries no page content', () => {
    const log = { warn: vi.fn() };
    matchWiki(
      { scope: 'clause', tags: indemnity },
      [
        page({ slug: 'a', title: 'Secret title A', tags: indemnity }),
        page({ slug: 'b', title: 'Secret title B', tags: indemnity }),
      ],
      log,
    );
    expect(JSON.stringify(log.warn.mock.calls)).not.toContain('Secret title');
  });
});
