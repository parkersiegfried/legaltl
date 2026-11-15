import { describe, expect, it } from 'vitest';
import { parseHeadline, type HeadlineSegment } from './headline';

const plain = (text: string): HeadlineSegment => ({ text, accent: false });
const accent = (text: string): HeadlineSegment => ({ text, accent: true });

describe('parseHeadline', () => {
  it.each<[string, HeadlineSegment[]]>([
    ['Read your contract', [plain('Read your contract')]],
    [
      'Read your contract in *plain* English',
      [plain('Read your contract in '), accent('plain'), plain(' English')],
    ],
    [
      '*Plain* English, *soft* edges',
      [accent('Plain'), plain(' English, '), accent('soft'), plain(' edges')],
    ],
    ['*whole headline*', [accent('whole headline')]],
    ['', []],
  ])('parses %j', (source, segments) => {
    expect(parseHeadline(source)).toEqual(segments);
  });

  it.each<[string, HeadlineSegment[]]>([
    ['An *unclosed accent', [plain('An *unclosed accent')]],
    ['Two *open *and one* stray', [plain('Two '), accent('open '), plain('and one* stray')]],
    ['Empty ** markers', [plain('Empty ** markers')]],
    ['Trailing *', [plain('Trailing *')]],
  ])('shows unbalanced or empty markers literally: %j', (source, segments) => {
    expect(parseHeadline(source)).toEqual(segments);
  });

  it.each<[string, HeadlineSegment[]]>([
    ['5 \\* 3', [plain('5 * 3')]],
    ['\\*not accent\\*', [plain('*not accent*')]],
    ['*a \\* b*', [accent('a * b')]],
    ['C:\\\\*path*', [plain('C:\\'), accent('path')]],
    ['a \\n b', [plain('a \\n b')]],
  ])('honours escapes: %j', (source, segments) => {
    expect(parseHeadline(source)).toEqual(segments);
  });

  it('keeps markup-looking text as text', () => {
    expect(parseHeadline('<b>*x*</b>')).toEqual([plain('<b>'), accent('x'), plain('</b>')]);
  });
});
