import { SAMPLE_CONTRACT } from '@legaltl/shared';
import { AlignmentType, Document, Header, HeadingLevel, Packer, Paragraph, TextRun } from 'docx';

/** Where the tutorial's sample contract is served from (§12.3). */
export const SAMPLE_CONTRACT_PATH = new URL(
  `../../../web/public${SAMPLE_CONTRACT.url}`,
  import.meta.url,
);

/** Build the tutorial's sample contract (.docx) from the text in @legaltl/shared. */
export function buildSampleContract(): Promise<Buffer> {
  const c = SAMPLE_CONTRACT;
  const body: Paragraph[] = [
    new Paragraph({ heading: HeadingLevel.TITLE, alignment: AlignmentType.CENTER, text: c.title }),
    new Paragraph({ spacing: { after: 200 }, text: c.preamble }),
  ];
  for (const section of c.sections) {
    body.push(new Paragraph({ heading: HeadingLevel.HEADING_2, text: section.heading }));
    for (const text of section.paragraphs) {
      body.push(new Paragraph({ spacing: { after: 160 }, text }));
    }
  }
  body.push(new Paragraph({ spacing: { before: 400 }, text: 'Signed by the parties:' }));
  for (const line of c.signatures)
    body.push(new Paragraph({ spacing: { before: 300 }, text: line }));

  const doc = new Document({
    creator: 'Legalese Translator tutorial',
    title: c.title,
    styles: { default: { document: { run: { font: 'Calibri', size: 22 } } } },
    sections: [
      {
        headers: {
          default: new Header({
            children: [
              new Paragraph({
                alignment: AlignmentType.RIGHT,
                children: [new TextRun({ text: c.header, italics: true, color: '888888' })],
              }),
            ],
          }),
        },
        children: body,
      },
    ],
  });
  return Packer.toBuffer(doc);
}
