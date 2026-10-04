import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import mammoth from 'mammoth';
import { getDocument, VerbosityLevel } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { AppError } from '../errors';

/** Below this many non-whitespace characters per page on average, a PDF is treated as scanned. */
export const SCANNED_PDF_CHARS_PER_PAGE = 20;

const STANDARD_FONT_DATA_URL =
  join(
    dirname(createRequire(import.meta.url).resolve('pdfjs-dist/package.json')),
    'standard_fonts',
  ) + '/';

export interface OpenPdf {
  numPages: number;
  /** Text of every page. Line ends are kept; pages are separated by a blank line. */
  extractText(): Promise<string>;
  close(): Promise<void>;
}

/** Parse a PDF with pdf.js. Throws UPLOAD_BAD_TYPE when it can't be read. Call `close()` after. */
export async function openPdf(bytes: Uint8Array): Promise<OpenPdf> {
  const task = getDocument({
    // pdf.js may take ownership of the buffer, so give it a copy.
    data: new Uint8Array(bytes),
    standardFontDataUrl: STANDARD_FONT_DATA_URL,
    disableFontFace: true,
    useSystemFonts: false,
    verbosity: VerbosityLevel.ERRORS,
  });
  let pdf;
  try {
    pdf = await task.promise;
  } catch (err) {
    await task.destroy();
    const encrypted = err instanceof Error && err.name === 'PasswordException';
    throw new AppError(
      'UPLOAD_BAD_TYPE',
      encrypted
        ? 'This PDF is password-protected. Remove the password and upload it again.'
        : 'This file could not be read as a PDF.',
      { cause: err },
    );
  }
  return {
    numPages: pdf.numPages,
    async extractText() {
      const pages: string[] = [];
      for (let n = 1; n <= pdf.numPages; n++) {
        const page = await pdf.getPage(n);
        const content = await page.getTextContent();
        let text = '';
        for (const item of content.items) {
          if (!('str' in item)) continue;
          text += item.str;
          if (item.hasEOL) text += '\n';
        }
        pages.push(text.trimEnd());
        page.cleanup();
      }
      return pages.join('\n\n');
    },
    close: () => task.destroy(),
  };
}

/** §8.2: fewer than 20 extractable characters per page on average means no usable text layer. */
export function looksScanned(text: string, pageCount: number): boolean {
  if (pageCount === 0) return true;
  const chars = text.replace(/\s/g, '').length;
  return chars / pageCount < SCANNED_PDF_CHARS_PER_PAGE;
}

/** Raw text of a .docx (mammoth). Throws UPLOAD_BAD_TYPE when it can't be read. */
export async function extractDocxText(bytes: Uint8Array): Promise<string> {
  try {
    const result = await mammoth.extractRawText({ buffer: Buffer.from(bytes) });
    return result.value;
  } catch (err) {
    throw new AppError('UPLOAD_BAD_TYPE', 'This Word document could not be read.', { cause: err });
  }
}
