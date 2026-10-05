import { describe, expect, it } from 'vitest';
import { normalizeExcerpt } from './selection';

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
