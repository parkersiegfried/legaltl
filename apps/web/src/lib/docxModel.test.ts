import { describe, expect, it } from 'vitest';
import {
  listLabelRule,
  markPageNumberFields,
  movePageBreaksToParagraphs,
  PAGE_COUNT_CLASS,
  PAGE_NUMBER_CLASS,
  scopeDocumentCss,
  simpleFieldsToComplex,
  stripRemoteUrls,
  type ModelElement,
} from './docxModel';

// Builders for docx-preview's model, in the shapes its parser produces.
const text = (t: string): ModelElement => ({ type: 'text', text: t });
const marker = (): ModelElement => ({ type: 'break', break: 'lastRenderedPageBreak' });
const run = (...children: ModelElement[]): ModelElement => ({ type: 'run', children });
const para = (...children: ModelElement[]): ModelElement => ({ type: 'paragraph', children });
const fieldChar = (charType: string): ModelElement => ({ type: 'complexField', charType });
const fieldRun = (...children: ModelElement[]): ModelElement => ({
  type: 'run',
  fieldRun: true,
  children,
});
const instr = (t: string): ModelElement => ({ type: 'instruction', text: t });

const hasMarker = (e: ModelElement): boolean =>
  e.type === 'break' && e.break === 'lastRenderedPageBreak'
    ? true
    : (e.children ?? []).some(hasMarker);
const breaks = (body: ModelElement[]) => body.map((e) => e.pageBreakBefore === true);

describe('movePageBreaksToParagraphs', () => {
  it('starts a page before a paragraph that Word started a page with', () => {
    const body = [para(run(text('1.1 Initial Term.'))), para(run(marker(), text('1.2 Renewal.')))];
    movePageBreaksToParagraphs(body);
    expect(breaks(body)).toEqual([false, true]);
    expect(body.some(hasMarker)).toBe(false);
  });

  it('counts only visible content before the marker (bookmarks, blanks, field runs)', () => {
    const body = [
      para(run(text('Before.'))),
      para(
        { type: 'bookmarkStart' },
        run(text('  ')),
        fieldRun(fieldChar('begin'), instr('REF x')),
        run(marker(), text('Starts the page.')),
      ),
    ];
    movePageBreaksToParagraphs(body);
    expect(breaks(body)).toEqual([false, true]);
  });

  it('starts the page at the next paragraph when Word broke the page inside one', () => {
    const body = [
      para(run(text('A long clause that'), marker(), text(' continues on the next page.'))),
      para(run(text('2.2 Next clause.'))),
      para(run(text('2.3 Another.'))),
    ];
    movePageBreaksToParagraphs(body);
    expect(breaks(body)).toEqual([false, true, false]);
    expect(body[0]!.children![0]!.children).toEqual([
      text('A long clause that'),
      text(' continues on the next page.'),
    ]);
  });

  it('keeps a pending break across a table to the next paragraph', () => {
    const table: ModelElement = { type: 'table', children: [para(run(marker(), text('cell')))] };
    const body = [
      para(run(text('Straddles'), marker(), text(' pages.'))),
      table,
      para(run(text('After.'))),
    ];
    movePageBreaksToParagraphs(body);
    expect(breaks(body)).toEqual([false, false, true]);
    expect(hasMarker(table)).toBe(false);
  });

  it('removes markers inside tables without breaking the page', () => {
    const body = [
      para(run(text('Intro.'))),
      { type: 'table', children: [para(run(marker(), text('row on page 2')))] },
      para(run(text('After the table.'))),
    ];
    movePageBreaksToParagraphs(body);
    expect(breaks(body)).toEqual([false, false, false]);
  });

  it('never breaks before the first paragraph, after a section break or after a page break', () => {
    const afterSection = para(run(marker(), text('New section.')));
    const afterPageBreak = para(run(marker(), text('After a page break.')));
    const body = [
      para(run(marker(), text('First.'))),
      { ...para(run(text('Ends a section.'))), sectionProps: {} },
      afterSection,
      para(run(text('Then a page break.')), run({ type: 'break', break: 'page' })),
      afterPageBreak,
    ];
    movePageBreaksToParagraphs(body);
    expect(breaks(body)).toEqual([false, false, false, false, false]);
    expect(body.some(hasMarker)).toBe(false);
  });

  it('removes markers inside field runs and hyperlinks too', () => {
    const body = [
      para(run(text('One.'))),
      para({ type: 'hyperlink', children: [run(marker(), text('Linked start.'))] }),
      para(run(text('Two.')), fieldRun(marker(), fieldChar('begin'))),
    ];
    movePageBreaksToParagraphs(body);
    expect(breaks(body)).toEqual([false, true, false]);
    expect(body.some(hasMarker)).toBe(false);
  });

  it('leaves a document without markers as it was', () => {
    const body = [para(run(text('One.'))), para(run(text('Two.')))];
    const before = structuredClone(body);
    movePageBreaksToParagraphs(body);
    expect(body).toEqual(before);
  });
});

describe('markPageNumberFields', () => {
  const footer = (...children: ModelElement[]): ModelElement => ({
    type: 'footer',
    children: [para(...children)],
  });
  const runsOf = (root: ModelElement) => root.children![0]!.children!;

  it('empties the stored result of PAGE and NUMPAGES and marks where the numbers go', () => {
    const root = footer(
      run(text('Page ')),
      fieldRun(fieldChar('begin')),
      fieldRun(instr(' PAGE  \\* MERGEFORMAT ')),
      fieldRun(fieldChar('separate')),
      { ...run(text('1')), cssStyle: { 'font-weight': 'bold' } },
      fieldRun(fieldChar('end')),
      run(text(' of ')),
      fieldRun(fieldChar('begin'), instr('NUMPAGES'), fieldChar('separate')),
      run(text('1')),
      run(text('2')),
      fieldRun(fieldChar('end')),
    );
    markPageNumberFields(root);
    const runs = runsOf(root);
    expect(runs[4]).toEqual({
      type: 'run',
      className: PAGE_NUMBER_CLASS,
      cssStyle: { 'font-weight': 'bold' },
      children: [text('')],
    });
    expect(runs[8]).toMatchObject({ className: PAGE_COUNT_CLASS, children: [text('')] });
    // A result in several runs: only the first holds the number.
    expect(runs[9]).toEqual({ type: 'run', children: [] });
    expect(runs[0]).toEqual(run(text('Page ')));
  });

  it('adds a placeholder when the field has no stored result', () => {
    const end = { ...fieldRun(fieldChar('end')), cssStyle: { 'font-size': '9pt' } };
    const root = footer(
      fieldRun(fieldChar('begin'), instr('PAGE')),
      fieldRun(fieldChar('separate')),
      end,
    );
    markPageNumberFields(root);
    const runs = runsOf(root);
    expect(runs).toHaveLength(4);
    expect(runs[2]).toEqual({
      type: 'run',
      className: PAGE_NUMBER_CLASS,
      cssStyle: { 'font-size': '9pt' },
      children: [text('')],
    });
    expect(runs[3]).toBe(end);
  });

  it('adds a placeholder for a field with no separator, and for two fields in one run', () => {
    const root = footer(
      fieldRun(fieldChar('begin'), instr('PAGE'), fieldChar('end'), fieldChar('begin')),
      fieldRun(instr('NUMPAGES'), fieldChar('end')),
    );
    markPageNumberFields(root);
    expect(runsOf(root).map((r) => r.className ?? 'field')).toEqual([
      PAGE_NUMBER_CLASS,
      'field',
      PAGE_COUNT_CLASS,
      'field',
    ]);
  });

  it('keeps the stored results of other fields, including ones nested in a PAGE result', () => {
    const root = footer(
      fieldRun(fieldChar('begin'), instr('DATE \\@ "MMMM d, yyyy"'), fieldChar('separate')),
      run(text('January 1, 2026')),
      fieldRun(fieldChar('end')),
      fieldRun(fieldChar('begin'), instr('IF 1 = 1 "yes"'), fieldChar('separate')),
      fieldRun(fieldChar('begin'), instr('PAGE'), fieldChar('separate')),
      run(text('7')),
      fieldRun(fieldChar('end')),
      run(text(' kept')),
      fieldRun(fieldChar('end')),
    );
    markPageNumberFields(root);
    const runs = runsOf(root);
    expect(runs[1]).toEqual(run(text('January 1, 2026')));
    expect(runs[5]).toMatchObject({ className: PAGE_NUMBER_CLASS, children: [text('')] });
    expect(runs[7]).toEqual(run(text(' kept')));
  });

  it('finds results inside hyperlinks and tables', () => {
    const root: ModelElement = {
      type: 'header',
      children: [
        {
          type: 'table',
          children: [
            para(
              fieldRun(fieldChar('begin'), instr('PAGE'), fieldChar('separate')),
              { type: 'hyperlink', children: [run(text('3'))] },
              fieldRun(fieldChar('end')),
            ),
          ],
        },
      ],
    };
    markPageNumberFields(root);
    const link = root.children![0]!.children![0]!.children![1]!;
    expect(link.children![0]).toMatchObject({ className: PAGE_NUMBER_CLASS });
  });

  it('ignores field characters without a matching begin', () => {
    const root = footer(
      fieldRun(fieldChar('separate')),
      run(text('x')),
      fieldRun(fieldChar('end')),
    );
    const before = structuredClone(root);
    markPageNumberFields(root);
    expect(root).toEqual(before);
  });
});

describe('simpleFieldsToComplex', () => {
  const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';

  it('writes a simple field out as begin, instruction, separate, result and end', () => {
    const xml = `<w:ftr ${W}><w:p><w:r><w:t>Page </w:t></w:r><w:fldSimple w:instr=" PAGE   \\* MERGEFORMAT "><w:r><w:t>1</w:t></w:r></w:fldSimple></w:p></w:ftr>`;
    expect(simpleFieldsToComplex(xml)).toBe(
      `<w:ftr ${W}><w:p><w:r><w:t>Page </w:t></w:r>` +
        '<w:r><w:fldChar w:fldCharType="begin"/></w:r>' +
        '<w:r><w:instrText xml:space="preserve"> PAGE   \\* MERGEFORMAT </w:instrText></w:r>' +
        '<w:r><w:fldChar w:fldCharType="separate"/></w:r>' +
        '<w:r><w:t>1</w:t></w:r>' +
        '<w:r><w:fldChar w:fldCharType="end"/></w:r></w:p></w:ftr>',
    );
  });

  it('handles empty, self-closing, single-quoted, other-prefix and nested fields', () => {
    expect(simpleFieldsToComplex(`<w:fldSimple w:instr="NUMPAGES"/>`)).toContain(
      '<w:instrText xml:space="preserve">NUMPAGES</w:instrText>',
    );
    expect(simpleFieldsToComplex(`<x:fldSimple x:dirty="1" x:instr='PAGE'></x:fldSimple>`)).toBe(
      '<x:r><x:fldChar x:fldCharType="begin"/></x:r>' +
        '<x:r><x:instrText xml:space="preserve">PAGE</x:instrText></x:r>' +
        '<x:r><x:fldChar x:fldCharType="separate"/></x:r>' +
        '<x:r><x:fldChar x:fldCharType="end"/></x:r>',
    );
    const nested = simpleFieldsToComplex(
      '<w:fldSimple w:instr="IF"><w:fldSimple w:instr="PAGE"><w:r><w:t>2</w:t></w:r></w:fldSimple></w:fldSimple>',
    );
    expect(nested).not.toContain('fldSimple');
    expect(nested.match(/fldCharType="begin"/g)).toHaveLength(2);
    expect(nested.indexOf('>IF<')).toBeLessThan(nested.indexOf('>PAGE<'));
  });

  it('keeps escaped characters in the instruction and leaves XML without simple fields alone', () => {
    expect(simpleFieldsToComplex('<w:fldSimple w:instr="DATE \\@ &quot;d MMM&quot;"/>')).toContain(
      '>DATE \\@ &quot;d MMM&quot;<',
    );
    const xml = `<w:hdr ${W}><w:p><w:r><w:t>fldSimple is just text here</w:t></w:r></w:p></w:hdr>`;
    expect(simpleFieldsToComplex(xml)).toBe(xml);
  });
});

describe('document CSS', () => {
  it('confines each rule to the viewer container', () => {
    expect(
      scopeDocumentCss(['.docx p { margin: 0pt; }', '.docx-wrapper { --x: 1; }'], '.root'),
    ).toBe(
      ':where(.root) { .docx p { margin: 0pt; } }\n:where(.root) { .docx-wrapper { --x: 1; } }',
    );
  });

  it('removes url() targets that are not inline data', () => {
    const css =
      '.a { background: url("https://example.com/x.png"); } ' +
      ".b { background-image: url('//example.com/y'); } " +
      '.c { cursor: url(http://example.com/c.cur), auto; } ' +
      '.d { --docx-bullet: url("data:image/png;base64,AAAA"); } ' +
      '.e { mask: url( "/local.svg" ); }';
    expect(stripRemoteUrls(css)).toBe(
      '.a { background: none; } .b { background-image: none; } .c { cursor: none, auto; } ' +
        '.d { --docx-bullet: url("data:image/png;base64,AAAA"); } .e { mask: none; }',
    );
    expect(scopeDocumentCss(['.a { background: url("https://x/y"); }'], '.r')).not.toContain(
      'https',
    );
  });
});

describe('listLabelRule', () => {
  it('gives list numbers the formatting of their paragraph style', () => {
    expect(listLabelRule('.docx span', 'font-family: "Times New Roman"; font-size: 12pt;')).toBe(
      '.docx p::before { font-family: "Times New Roman"; font-size: 12pt; }',
    );
    expect(listLabelRule('p.docx_Heading1 span, p.docx_Title span', 'font-weight: bold;')).toBe(
      'p.docx_Heading1::before, p.docx_Title::before { font-weight: bold; }',
    );
    expect(listLabelRule('.docx table p span', 'color: red;')).toBe(
      '.docx table p::before { color: red; }',
    );
    expect(listLabelRule('.docx pre span', 'color: red;')).toBe(
      '.docx pre p::before { color: red; }',
    );
  });

  it('ignores other rules and rules without text formatting', () => {
    expect(listLabelRule('span.docx_Strong', 'font-weight: bold;')).toBeNull();
    expect(listLabelRule('.docx span, .docx p', 'color: red;')).toBeNull();
    expect(listLabelRule('.docx span', '  ')).toBeNull();
  });
});
