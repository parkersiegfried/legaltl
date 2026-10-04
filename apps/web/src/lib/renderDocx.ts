import DOMPurify from 'dompurify';
import mammoth from 'mammoth';

/** DOCX → HTML for the viewer, in the browser (mammoth), sanitized with DOMPurify (§8.2). */
export async function renderDocx(file: Blob): Promise<string> {
  const { value } = await mammoth.convertToHtml({ arrayBuffer: await file.arrayBuffer() });
  return DOMPurify.sanitize(value);
}
