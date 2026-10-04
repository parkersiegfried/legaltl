import { describe, expect, it } from 'vitest';
import {
  findNumberReferences,
  isTitleLike,
  locatePassages,
  parseDocumentSections,
  romanToInt,
  titleStems,
} from './locate';

/** A small lease in the shape mammoth's raw text produces: one paragraph per line, blank lines. */
const LEASE = [
  'RESIDENTIAL LEASE AGREEMENT',
  '',
  'Table of Contents',
  '1. Parties\t1',
  '2. Rent\t1',
  '5. Indemnification ........ 2',
  '',
  '1. Parties. This Lease is between Landlord and Tenant for the apartment described below.',
  '',
  '2. Rent. Tenant shall pay rent of $1,000 on the first day of each month.',
  '',
  '2.1 Late Fees. A late fee of $50 applies to rent paid after the fifth day of the month.',
  '',
  '3. Security Deposit',
  'Tenant shall pay a security deposit of $1,000 before moving in.',
  '',
  '4. Repairs. Landlord shall make the following repairs within a reasonable time:',
  '1. Repairs to plumbing and heating systems.',
  '2. Repairs to the roof and exterior walls.',
  '',
  '5. Indemnification. Tenant shall indemnify Landlord against claims arising from',
  'Tenant’s use of the Premises, as further described in',
  'Section 2 of this Lease.',
  '',
  '6. Governing Law. This Lease is governed by the laws of the State of New York.',
  '',
  'LANDLORD',
  'By: ____________',
  '',
  'TENANT',
  'By: ____________',
].join('\n');

const section = (text: string, start: number, end: number) => text.slice(start, end).trim();

describe('romanToInt', () => {
  it('converts canonical numerals and rejects others', () => {
    expect(romanToInt('IV')).toBe(4);
    expect(romanToInt('xii')).toBe(12);
    expect(romanToInt('XC')).toBe(90);
    expect(romanToInt('IIII')).toBeNull();
    expect(romanToInt('VX')).toBeNull();
    expect(romanToInt('abc')).toBeNull();
  });
});

describe('isTitleLike', () => {
  it.each([
    ['Indemnification', true],
    ['GOVERNING LAW', true],
    ['Limitation of Liability.', true],
    ['Indemnification; Limitation of Liability', true],
    ["Tenant's Obligations", true],
    ['Tenant shall pay rent', false],
    ['', false],
    ['12', false],
    ['One Two Three Four Five Six Seven Eight Nine Ten Eleven', false],
  ])('%j -> %s', (text, expected) => {
    expect(isTitleLike(text)).toBe(expected);
  });
});

describe('parseDocumentSections', () => {
  const sections = parseDocumentSections(LEASE);
  const summary = sections.map((s) => ({
    kind: s.kind,
    number: s.number.join('.'),
    title: s.title,
  }));

  it('finds numbered sections with inline and standalone titles', () => {
    expect(summary).toEqual(
      expect.arrayContaining([
        { kind: 'numbered', number: '1', title: 'Parties' },
        { kind: 'numbered', number: '2', title: 'Rent' },
        { kind: 'numbered', number: '2.1', title: 'Late Fees' },
        { kind: 'numbered', number: '3', title: 'Security Deposit' },
        { kind: 'numbered', number: '5', title: 'Indemnification' },
        { kind: 'numbered', number: '6', title: 'Governing Law' },
      ]),
    );
  });

  it('skips table-of-contents lines with page numbers', () => {
    expect(sections.filter((s) => s.title === 'Rent')).toHaveLength(1);
    expect(sections.filter((s) => s.title.startsWith('Indemnification'))).toHaveLength(1);
  });

  it('treats a numbered list restarting at 1 as part of the section', () => {
    const repairs = sections.find((s) => s.number.join('.') === '4')!;
    expect(section(LEASE, repairs.start, repairs.end)).toContain('roof and exterior walls');
    expect(sections.filter((s) => s.number.join('.') === '1')).toHaveLength(1);
  });

  it('includes subsections in their parent section', () => {
    const rent = sections.find((s) => s.title === 'Rent')!;
    const text = section(LEASE, rent.start, rent.end);
    expect(text).toContain('Late Fees');
    expect(text).not.toContain('Security Deposit');
  });

  it('does not treat a cross-reference that wraps onto its own line as a heading', () => {
    const indemnification = sections.find((s) => s.title === 'Indemnification')!;
    expect(section(LEASE, indemnification.start, indemnification.end)).toContain(
      'Section 2 of this Lease.',
    );
  });

  it('ignores signature-block labels but keeps the document title as a heading', () => {
    expect(summary.filter((s) => s.kind === 'heading').map((s) => s.title)).toEqual([
      'RESIDENTIAL LEASE AGREEMENT',
      'Table of Contents',
    ]);
  });

  it('recognizes Article and Section keywords, roman numerals, and titles on the next line', () => {
    const text = [
      'ARTICLE IV',
      'INDEMNIFICATION',
      '',
      'Section 4.1 General. Each party shall indemnify the other against third-party claims.',
      '',
      'Section 4.2. Procedure. The indemnified party shall give prompt written notice.',
      '',
      'ARTICLE V - TERM',
      'This Agreement lasts for one year from the Effective Date.',
    ].join('\n');
    const parsed = parseDocumentSections(text).map((s) => [s.kind, s.number.join('.'), s.title]);
    expect(parsed).toEqual([
      ['article', '4', ''],
      ['heading', '', 'INDEMNIFICATION'],
      ['numbered', '4.1', 'General'],
      ['numbered', '4.2', 'Procedure'],
      ['article', '5', 'TERM'],
    ]);
  });

  it('ignores running headers and footers repeated on every page', () => {
    const text = [
      'CONFIDENTIAL',
      '1. Scope. The Consultant will provide the services listed in Exhibit A.',
      'CONFIDENTIAL',
      '2. Fees. The Client will pay the fees listed in Exhibit B.',
    ].join('\n');
    expect(parseDocumentSections(text).map((s) => s.title)).toEqual(['Scope', 'Fees']);
  });

  it('does not start a heading in the middle of a wrapped sentence', () => {
    const text = [
      '7. Holdover. If Tenant stays after the Lease ends, Tenant shall pay',
      '1.5 times the monthly rent for each month of holdover.',
    ].join('\n');
    expect(parseDocumentSections(text).map((s) => s.number.join('.'))).toEqual(['7']);
  });
});

describe('findNumberReferences', () => {
  it.each([
    ['What does section 5 mean?', [{ kind: 'section', number: [5] }]],
    ['Explain §5.1', [{ kind: 'section', number: [5, 1] }]],
    ['What about clause 7.2(a)?', [{ kind: 'section', number: [7, 2] }]],
    [
      'Compare sections 3 and 4',
      [
        { kind: 'section', number: [3] },
        { kind: 'section', number: [4] },
      ],
    ],
    ['What is Article IV about?', [{ kind: 'article', number: [4] }]],
    ['Explain paragraph 12', [{ kind: 'section', number: [12] }]],
    ['What does the clause I highlighted mean?', []],
    ['What does the clause in section 2 mean?', [{ kind: 'section', number: [2] }]],
    ['What is an indemnity clause?', []],
  ])('%j', (question, expected) => {
    expect(findNumberReferences(question)).toEqual(expected);
  });
});

describe('titleStems', () => {
  it('drops minor words and words that only mean "a part of the contract"', () => {
    expect(titleStems('Limitation of Liability')).toEqual(['limita', 'liabil']);
    expect(titleStems('Term')).toEqual([]);
    expect(titleStems('Miscellaneous Provisions')).toEqual(['miscel']);
  });
});

describe('locatePassages', () => {
  const locate = (question: string, maxChars = 100_000) =>
    locatePassages(LEASE, question, maxChars);

  it('sends only the referenced section, with its subsections', () => {
    const result = locate('What does section 2 of my lease mean?');
    expect(result).toEqual({
      passages: [
        '2. Rent. Tenant shall pay rent of $1,000 on the first day of each month.\n\n' +
          '2.1 Late Fees. A late fee of $50 applies to rent paid after the fifth day of the month.',
      ],
      matchedBy: 'number',
      truncated: false,
    });
  });

  it('finds a subsection, and falls back to the parent of a missing subsection', () => {
    expect(locate('Explain section 2.1')!.passages).toEqual([
      '2.1 Late Fees. A late fee of $50 applies to rent paid after the fifth day of the month.',
    ]);
    expect(locate('Explain section 6.3')!.passages[0]).toMatch(/^6\. Governing Law/);
  });

  it('keeps one copy when a section and its subsection are both referenced', () => {
    const result = locate('How do sections 2 and 2.1 fit together?')!;
    expect(result.passages).toHaveLength(1);
    expect(result.passages[0]).toMatch(/^2\. Rent/);
  });

  it('returns several referenced sections in document order', () => {
    const result = locate('Compare section 6 and section 3')!;
    expect(result.passages.map((p) => p.slice(0, 2))).toEqual(['3.', '6.']);
  });

  it('treats "Article 5" as top-level section 5 when the contract has no articles', () => {
    expect(locate('What does Article 5 say?')!.passages[0]).toMatch(/^5\. Indemnification/);
  });

  it('matches heading words, including different word forms', () => {
    expect(locate('What does the indemnity clause mean?')).toMatchObject({
      matchedBy: 'title',
      passages: [expect.stringMatching(/^5\. Indemnification/)],
    });
    expect(locate('Explain the governing law provision')!.passages[0]).toMatch(/^6\. Governing/);
    expect(locate('What happens with late fees?')!.passages[0]).toMatch(/^2\.1 Late Fees/);
  });

  it('prefers the most specific heading when headings nest', () => {
    const text = [
      'ARTICLE I',
      'TERMINATION',
      '',
      '1.1 Termination by Tenant. Tenant may end this Lease with 60 days written notice.',
      '',
      '1.2 Termination by Landlord. Landlord may end this Lease only for cause.',
    ].join('\n');
    const result = locatePassages(text, 'How does termination by tenant work?', 100_000)!;
    expect(result.passages).toEqual([
      '1.1 Termination by Tenant. Tenant may end this Lease with 60 days written notice.',
    ]);
  });

  it('prefers numbered references over heading words', () => {
    const result = locate('Does section 3 change the indemnification clause?')!;
    expect(result.matchedBy).toBe('number');
    expect(result.passages).toHaveLength(1);
    expect(result.passages[0]).toMatch(/^3\. Security Deposit/);
  });

  it('returns null when nothing matches', () => {
    expect(locate('What is a force majeure clause?')).toBeNull();
    expect(locate('What does section 9 say?')).toBeNull();
    expect(locatePassages('', 'section 1', 100)).toBeNull();
  });

  it('does not match a signature-block label to a question about a party', () => {
    expect(locate('What does the tenant have to do?')).toBeNull();
  });

  it('cuts passages to maxChars and marks the cut', () => {
    const result = locate('Compare section 1 and section 6', 100)!;
    expect(result.truncated).toBe(true);
    expect(result.passages).toHaveLength(2);
    expect(result.passages[1]).toMatch(/ \[\.\.\.\]$/);
    expect(result.passages.join('').length).toBeLessThanOrEqual(100 + ' [...]'.length);
  });
});
