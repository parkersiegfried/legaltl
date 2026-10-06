import { describe, expect, it } from 'vitest';
import { normalizeExcerpt, rangeText, type TextNode, type TextRange } from './selection';

describe('normalizeExcerpt', () => {
  it.each<[string, string, string]>([
    ['plain text is unchanged', 'Tenant shall pay rent.', 'Tenant shall pay rent.'],
    ['trims the ends', '  Tenant shall pay.\n', 'Tenant shall pay.'],
    [
      'joins text-layer lines with one space',
      'If any provision\nof this Lease\r\nis held',
      'If any provision of this Lease is held',
    ],
    ['collapses runs of spaces and tabs', 'Section  5.\t\tIndemnity', 'Section 5. Indemnity'],
    [
      'turns no-break and typographic spaces into spaces',
      'Section\u00A05\u2009and\u30006',
      'Section 5 and 6',
    ],
    ['removes soft hyphens', 'indem\u00ADnification', 'indemnification'],
    [
      'removes zero-width characters',
      'sever\u200Bability\uFEFF clause\u200D',
      'severability clause',
    ],
    ['keeps visible hyphens across a line break', 'non-\ncompete', 'non- compete'],
    ['keeps punctuation and quotes', '“Lessee” (the “Tenant”);', '“Lessee” (the “Tenant”);'],
    ['returns empty for whitespace only', ' \n\t\u00A0', ''],
    ['returns empty for invisible characters only', '\u200B\u00AD', ''],
  ])('%s', (_name, input, expected) => {
    expect(normalizeExcerpt(input)).toBe(expected);
  });
});

// A small stand-in for the DOM: elements and text nodes in document order, and a range over them.
interface FakeNode extends TextNode {
  childNodes: FakeNode[];
  first: number;
  last: number;
}
const el = (nodeName: string, ...childNodes: FakeNode[]): FakeNode => ({
  nodeType: 1,
  nodeName,
  nodeValue: null,
  childNodes,
  first: 0,
  last: 0,
});
const tx = (value: string): FakeNode => ({
  nodeType: 3,
  nodeName: '#text',
  nodeValue: value,
  childNodes: [],
  first: 0,
  last: 0,
});
function number(root: FakeNode, next = 0): number {
  root.first = next++;
  for (const child of root.childNodes) next = number(child, next);
  root.last = next - 1;
  return next;
}
function range(
  root: FakeNode,
  start: FakeNode,
  startOffset: number,
  end: FakeNode,
  endOffset: number,
): TextRange {
  number(root);
  return {
    commonAncestorContainer: root,
    startContainer: start,
    startOffset,
    endContainer: end,
    endOffset,
    intersectsNode: (n) => {
      const node = n as FakeNode;
      return node.first <= end.first && node.last >= start.first;
    },
  };
}

describe('rangeText', () => {
  it('leaves out the skipped parts between two pages and separates paragraphs', () => {
    const start = tx('A clause that runs');
    const end = tx('onto the next page. More.');
    const footer = el('FOOTER', el('P', tx('Page 1 of 2')));
    const header = el('HEADER', el('P', tx('CONFIDENTIAL')));
    const root = el(
      'DIV',
      el('STYLE', tx('.docx p { margin: 0 }')),
      el(
        'SECTION',
        el('HEADER', el('P', tx('CONFIDENTIAL'))),
        el('ARTICLE', el('P', start)),
        footer,
      ),
      el('SECTION', header, el('ARTICLE', el('P', end), el('P', tx('Not selected.')))),
    );
    const text = rangeText(range(root, start, 2, end, 18), new Set([footer, header]));
    expect(text).toMatch(/runs\n+onto/);
    expect(normalizeExcerpt(text)).toBe('clause that runs onto the next page');
  });

  it('reads a selection within one text node, inline elements and line breaks', () => {
    const only = tx('Tenant shall pay rent.');
    expect(rangeText(range(el('P', only), only, 7, only, 17), new Set())).toBe('\nshall pay \n');
    expect(rangeText(range(only, only, 7, only, 17), new Set())).toBe('shall pay ');
    const a = tx('Section 5.');
    const b = tx('Indemnity');
    const root = el('P', el('SPAN', a), el('BR'), el('SPAN', el('B', b)));
    expect(normalizeExcerpt(rangeText(range(root, a, 0, b, 9), new Set()))).toBe(
      'Section 5. Indemnity',
    );
  });
});
