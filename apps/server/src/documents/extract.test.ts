import type { ErrorCode } from '@legaltl/shared';
import { AlignmentType, Document as DocxDocument, LevelFormat, Packer, Paragraph } from 'docx';
import JSZip from 'jszip';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { describe, expect, it } from 'vitest';
import { AppError } from '../errors';
import { locatePassages } from '../pipeline/locate';
import { makePdf, testConfig } from '../testSupport';
import { extractDocument } from './extract';

const limits = testConfig().uploads;

async function expectCode(promise: Promise<unknown>, code: ErrorCode) {
  const err: unknown = await promise.then(
    () => undefined,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(AppError);
  expect((err as AppError).code).toBe(code);
}

const W_NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';

/** A minimal .docx built from raw WordprocessingML, for numbering cases the docx package can't express. */
async function rawDocx({
  body,
  numbering,
  styles = '',
}: {
  body: string;
  numbering?: string;
  styles?: string;
}): Promise<Uint8Array> {
  const zip = new JSZip();
  zip.file(
    '_rels/.rels',
    '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
  );
  zip.file(
    'word/_rels/document.xml.rels',
    '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
      '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>' +
      (numbering === undefined
        ? ''
        : '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/numbering" Target="numbering.xml"/>') +
      '</Relationships>',
  );
  zip.file(
    'word/document.xml',
    `<?xml version="1.0"?><w:document xmlns:w="${W_NS}"><w:body>${body}</w:body></w:document>`,
  );
  zip.file(
    'word/styles.xml',
    `<?xml version="1.0"?><w:styles xmlns:w="${W_NS}">${styles}</w:styles>`,
  );
  if (numbering !== undefined) {
    zip.file(
      'word/numbering.xml',
      `<?xml version="1.0"?><w:numbering xmlns:w="${W_NS}">${numbering}</w:numbering>`,
    );
  }
  return zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' });
}

const para = (text: string, pPr = '') =>
  `<w:p>${pPr ? `<w:pPr>${pPr}</w:pPr>` : ''}<w:r><w:t xml:space="preserve">${text}</w:t></w:r></w:p>`;
const numPr = (numId: number, ilvl = 0) =>
  `<w:numPr><w:ilvl w:val="${ilvl}"/><w:numId w:val="${numId}"/></w:numPr>`;
const level = (ilvl: number, numFmt: string, lvlText: string, extra = '') =>
  `<w:lvl w:ilvl="${ilvl}"><w:start w:val="1"/><w:numFmt w:val="${numFmt}"/><w:lvlText w:val="${lvlText}"/>${extra}</w:lvl>`;

const docxText = async (bytes: Uint8Array) =>
  (await extractDocument('docx', bytes, { limits })).text;

describe('extractDocument: DOCX automatic numbering', () => {
  it('writes Word list numbers into the text so "section 2" can be found', async () => {
    const docx = new DocxDocument({
      numbering: {
        config: [
          {
            reference: 'sections',
            levels: [
              {
                level: 0,
                format: LevelFormat.DECIMAL,
                text: '%1.',
                alignment: AlignmentType.START,
              },
              {
                level: 1,
                format: LevelFormat.DECIMAL,
                text: '%1.%2',
                alignment: AlignmentType.START,
              },
            ],
          },
        ],
      },
      sections: [
        {
          children: [
            new Paragraph({
              text: 'Rent. Tenant shall pay rent monthly.',
              numbering: { reference: 'sections', level: 0 },
            }),
            new Paragraph({
              text: 'Late fees apply after five days.',
              numbering: { reference: 'sections', level: 1 },
            }),
            new Paragraph({
              text: 'Severability. If any provision is held invalid, the rest of this Lease stays in force.',
              numbering: { reference: 'sections', level: 0 },
            }),
            new Paragraph({
              text: 'Governing Law. This Lease is governed by the laws of the State.',
              numbering: { reference: 'sections', level: 0 },
            }),
          ],
        },
      ],
    });
    const text = await docxText(await Packer.toBuffer(docx));
    expect(text).toContain('1. Rent.');
    expect(text).toContain('1.1 Late fees');
    expect(text).toContain('2. Severability.');
    expect(text).toContain('3. Governing Law.');
    const located = locatePassages(text, 'What does section 2 mean?', 10_000);
    expect(located?.passages).toEqual([
      '2. Severability. If any provision is held invalid, the rest of this Lease stays in force.',
    ]);
  });

  it('handles roman and letter formats, start overrides, bullets, and style-linked numbering', async () => {
    const numbering =
      `<w:abstractNum w:abstractNumId="0">${level(0, 'upperRoman', 'Article %1')}${level(1, 'lowerLetter', '(%2)')}</w:abstractNum>` +
      `<w:abstractNum w:abstractNumId="1">${level(0, 'bullet', '•')}</w:abstractNum>` +
      `<w:abstractNum w:abstractNumId="2">${level(0, 'decimal', '%1.', '<w:pStyle w:val="Clause"/>')}</w:abstractNum>` +
      '<w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num>' +
      '<w:num w:numId="2"><w:abstractNumId w:val="1"/></w:num>' +
      '<w:num w:numId="3"><w:abstractNumId w:val="2"/></w:num>' +
      '<w:num w:numId="4"><w:abstractNumId w:val="2"/><w:lvlOverride w:ilvl="0"><w:startOverride w:val="7"/></w:lvlOverride></w:num>';
    const styles =
      `<w:style w:type="paragraph" w:styleId="ClauseBase"><w:pPr><w:numPr><w:numId w:val="3"/></w:numPr></w:pPr></w:style>` +
      `<w:style w:type="paragraph" w:styleId="Clause"><w:basedOn w:val="ClauseBase"/></w:style>`;
    const body =
      para('Definitions', numPr(1)) +
      para('Lease means this agreement.', numPr(1, 1)) +
      para('Premises means the apartment.', numPr(1, 1)) +
      para('Obligations', numPr(1)) +
      para('a bullet point', numPr(2)) +
      para('Notices. Send notices in writing.', '<w:pStyle w:val="Clause"/>') +
      para('Assignment. No assignment without consent.', '<w:pStyle w:val="Clause"/>') +
      para('Restarted list item.', numPr(4)) +
      para('Not numbered.', numPr(0));
    const text = await docxText(await rawDocx({ body, numbering, styles }));
    const lines = text.split('\n').filter(Boolean);
    expect(lines).toEqual([
      'Article I Definitions',
      '(a) Lease means this agreement.',
      '(b) Premises means the apartment.',
      'Article II Obligations',
      'a bullet point',
      '1. Notices. Send notices in writing.',
      '2. Assignment. No assignment without consent.',
      '7. Restarted list item.',
      'Not numbered.',
    ]);
  });

  it('leaves documents without numbering.xml unchanged', async () => {
    const text = await docxText(await rawDocx({ body: para('1. Typed number. Body text.') }));
    expect(text.trim()).toBe('1. Typed number. Body text.');
  });
});

describe('extractDocument: PDF page numbers', () => {
  it('drops page-number lines so a section continues across a page break', async () => {
    const doc = await PDFDocument.create();
    const font = await doc.embedFont(StandardFonts.Helvetica);
    const p1 = doc.addPage([612, 792]);
    const p2 = doc.addPage([612, 792]);
    const line = (page: typeof p1, text: string, y: number) =>
      page.drawText(text, { x: 72, y, size: 11, font });
    line(p1, '1. Rent. Tenant shall pay rent of $1,000 on the first day of each month.', 700);
    line(p1, '2. Severability. If any provision of this Lease is held invalid,', 670);
    line(p1, 'the remaining provisions shall continue in full force and', 655);
    line(p1, 'Page 1 of 2', 30);
    line(p2, '- 2 -', 760);
    line(p2, 'effect and the invalid provision shall be enforced to the maximum extent.', 700);
    line(p2, '3. Notices. Notices must be in writing.', 670);
    line(p2, 'Page 2 of 2', 30);
    const { text } = await extractDocument('pdf', await doc.save(), { limits });
    expect(text).not.toMatch(/Page \d of 2|- 2 -/);
    const passages = locatePassages(text, 'What does section 2 mean?', 10_000)?.passages ?? [];
    expect(passages.join(' ')).toContain('enforced to the maximum extent.');
    expect(passages.join(' ')).not.toContain('Notices');
  });

  it('keeps numbers that are part of the text', async () => {
    const pdf = await makePdf({ lines: ['12', 'Rent is due on day 12 of each month.', '400'] });
    const { text } = await extractDocument('pdf', pdf, { limits });
    expect(text).toBe('Rent is due on day 12 of each month.');
    const body = await makePdf({
      lines: ['Intro line.', '12', 'Rent is due monthly.', 'Closing.'],
    });
    expect((await extractDocument('pdf', body, { limits })).text).toContain('\n12\n');
  });
});

/** Rewrite a PDF's bytes (pdf-lib output without object streams is plain text). */
async function patchedPdf(patch: (source: string) => string): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  doc.addPage().drawText('1. Rent. Tenant shall pay rent on time every month.', {
    x: 50,
    y: 700,
    font,
    size: 11,
  });
  const source = Buffer.from(await doc.save({ useObjectStreams: false })).toString('latin1');
  const patched = patch(source);
  expect(patched).not.toBe(source);
  return Buffer.from(patched, 'latin1');
}

describe('extractDocument: damaged and hostile files', () => {
  it('UPLOAD_BAD_TYPE (not a 500) for a page tree pointing at a missing object', async () => {
    const pdf = await patchedPdf((s) => s.replace(/\/Kids \[ (\d+) 0 R \]/, '/Kids [ 999 0 R ]'));
    await expectCode(extractDocument('pdf', pdf, { limits }), 'UPLOAD_BAD_TYPE');
  });

  it('UPLOAD_BAD_TYPE for a negative page count', async () => {
    const pdf = await patchedPdf((s) => s.replace('/Count 1', '/Count -5'));
    await expectCode(extractDocument('pdf', pdf, { limits }), 'UPLOAD_BAD_TYPE');
  });

  const bigXml = () => para('x'.repeat(100)).repeat(30_000); // ~3.4 MB of XML, compresses to a few KB
  const smallMemory = { ...limits, extractMemoryMB: 64 }; // XML cap: 2 MB

  it('UPLOAD_TOO_LARGE for XML that decompresses past the cap', async () => {
    const bytes = await rawDocx({ body: bigXml() });
    expect(bytes.length).toBeLessThan(100_000);
    await expectCode(extractDocument('docx', bytes, { limits: smallMemory }), 'UPLOAD_TOO_LARGE');
  });

  it('UPLOAD_TOO_LARGE when the ZIP lies about the decompressed size', async () => {
    const bytes = Buffer.from(await rawDocx({ body: bigXml() }));
    const name = Buffer.from('word/document.xml');
    // Local file header: uncompressed size at +22; central directory entry: at +24.
    for (const [signature, sizeAt, nameAt] of [
      [0x04034b50, 22, 30],
      [0x02014b50, 24, 46],
    ] as const) {
      for (let i = 0; i < bytes.length - 4; i++) {
        if (bytes.readUInt32LE(i) !== signature) continue;
        if (bytes.subarray(i + nameAt, i + nameAt + name.length).equals(name)) {
          bytes.writeUInt32LE(1000, i + sizeAt);
        }
      }
    }
    await expectCode(extractDocument('docx', bytes, { limits: smallMemory }), 'UPLOAD_TOO_LARGE');
  });

  it('UPLOAD_TOO_LARGE when extraction runs past extractTimeoutSeconds', async () => {
    const pdf = await makePdf({ pages: 5 });
    await expectCode(
      extractDocument('pdf', pdf, { limits: { ...limits, extractTimeoutSeconds: 0.001 } }),
      'UPLOAD_TOO_LARGE',
    );
  });

  it('stops when the signal aborts, rejecting with its reason', async () => {
    const controller = new AbortController();
    const stop = new Error('upload superseded');
    const pending = extractDocument('pdf', await makePdf({ pages: 20 }), {
      limits,
      signal: controller.signal,
    });
    controller.abort(stop);
    await expect(pending).rejects.toBe(stop);
  });

  it('does not block the event loop while it works', async () => {
    let ticks = 0;
    const timer = setInterval(() => ticks++, 5);
    await extractDocument('pdf', await makePdf({ pages: 60 }), { limits });
    clearInterval(timer);
    expect(ticks).toBeGreaterThan(3);
  });
});
