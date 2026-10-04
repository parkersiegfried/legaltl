import { describe, expect, it } from 'vitest';
import { parseSections, slugify } from './slug';

describe('slugify', () => {
  it('slugs like GitHub', () => {
    expect(slugify('[SAMPLE] Severability')).toBe('sample-severability');
    expect(slugify('Section 2.1: Notices & Waivers')).toBe('section-21-notices--waivers');
  });

  it('does not de-duplicate repeated values', () => {
    expect(slugify('Same')).toBe(slugify('Same'));
  });
});

describe('parseSections', () => {
  it('returns H2 headings in order with their anchors', () => {
    const md = [
      'Intro paragraph.',
      '',
      '## What it means',
      '',
      'Text.',
      '',
      '### A sub-heading',
      '',
      '## Severability in employment contracts',
    ].join('\n');
    expect(parseSections(md)).toEqual([
      { anchor: 'what-it-means', heading: 'What it means' },
      {
        anchor: 'severability-in-employment-contracts',
        heading: 'Severability in employment contracts',
      },
    ]);
  });

  it.each([
    { name: 'empty body', md: '', expected: [] },
    { name: 'no H2', md: '# Title\n\n### Deeper\n\nText', expected: [] },
    {
      name: 'repeated H2 gets a numeric suffix',
      md: '## Example\n\n## Example',
      expected: [
        { anchor: 'example', heading: 'Example' },
        { anchor: 'example-1', heading: 'Example' },
      ],
    },
    {
      name: 'other heading levels count toward de-duplication, as in rehype-slug',
      md: '# Overview\n\n### Overview\n\n## Overview',
      expected: [{ anchor: 'overview-2', heading: 'Overview' }],
    },
    {
      name: 'inline formatting is reduced to its text',
      md: '## The **bold** _term_ `code` and [a link](https://example.com)',
      expected: [
        {
          anchor: 'the-bold-term-code-and-a-link',
          heading: 'The bold term code and a link',
        },
      ],
    },
    {
      name: 'image alt text is ignored',
      md: '## Logo ![alt text](logo.png) here',
      expected: [{ anchor: 'logo--here', heading: 'Logo  here' }],
    },
    {
      name: 'setext H2 counts',
      md: 'Setext heading\n---',
      expected: [{ anchor: 'setext-heading', heading: 'Setext heading' }],
    },
    {
      name: 'closing hashes and escapes are not part of the text',
      md: '## Clause \\#4 ##',
      expected: [{ anchor: 'clause-4', heading: 'Clause #4' }],
    },
    {
      name: 'headings inside code blocks are ignored',
      md: '```md\n## Not a heading\n```\n\n    ## Indented code\n\n## Real',
      expected: [{ anchor: 'real', heading: 'Real' }],
    },
    {
      name: 'H2 inside a blockquote still counts',
      md: '> ## Quoted',
      expected: [{ anchor: 'quoted', heading: 'Quoted' }],
    },
  ])('$name', ({ md, expected }) => {
    expect(parseSections(md)).toEqual(expected);
  });
});
