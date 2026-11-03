import { describe, expect, it } from 'vitest';
import { locatePassage, nodeOffset } from './textRange';

describe('locatePassage', () => {
  it('finds a passage split over text nodes, with each word end', () => {
    const texts = ['Intro. ', 'If any ', 'provision', ' is held', ' invalid. Next.'];
    const raw = texts.join('');
    const found = locatePassage(texts, 'If any provision is held invalid.')!;
    expect(found.start).toBe(raw.indexOf('If'));
    expect(found.wordEnds.map((end) => raw.slice(found.start, end))).toEqual([
      'If',
      'If any',
      'If any provision',
      'If any provision is',
      'If any provision is held',
      'If any provision is held invalid.',
    ]);
  });

  it('ignores differences in whitespace', () => {
    const texts = ['a\n  b', '\t\tc  d'];
    const found = locatePassage(texts, 'b c d')!;
    const raw = texts.join('');
    expect(raw.slice(found.start, found.wordEnds.at(-1))).toBe('b\t\tc  d');
  });

  it('returns null when the passage is absent or empty', () => {
    expect(locatePassage(['nothing here'], 'missing')).toBeNull();
    expect(locatePassage(['text'], '  ')).toBeNull();
  });
});

describe('nodeOffset', () => {
  const lengths = [5, 3, 4];

  it.each([
    [0, 0, 0],
    [4, 0, 4],
    [5, 1, 0],
    [7, 1, 2],
    [8, 2, 0],
    [12, 2, 4],
  ])('offset %i is node %i, offset %i', (offset, node, within) => {
    expect(nodeOffset(lengths, offset)).toEqual({ node, offset: within });
  });

  it.each([
    [5, 0, 5],
    [8, 1, 3],
    [12, 2, 4],
    [3, 0, 3],
  ])('with an end bias, offset %i is node %i, offset %i', (offset, node, within) => {
    expect(nodeOffset(lengths, offset, { bias: 'end' })).toEqual({ node, offset: within });
  });

  it('clamps past the end', () => {
    expect(nodeOffset(lengths, 99)).toEqual({ node: 2, offset: 4 });
    expect(nodeOffset([], 3)).toEqual({ node: 0, offset: 0 });
  });
});
