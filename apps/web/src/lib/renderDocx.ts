import DOMPurify from 'dompurify';
import mammoth from 'mammoth';

// Links in a contract open in a new tab: navigating the app's tab would close the session (§8.4).
DOMPurify.addHook('afterSanitizeAttributes', (node) => {
  const href = node.getAttribute('href');
  if (node.tagName === 'A' && href && !href.startsWith('#')) {
    node.setAttribute('target', '_blank');
    node.setAttribute('rel', 'noopener noreferrer');
  }
});

/** DOCX → HTML for the viewer, in the browser (mammoth), sanitized with DOMPurify (§8.2). */
export async function renderDocx(file: Blob): Promise<string> {
  const { value } = await mammoth.convertToHtml({ arrayBuffer: await file.arrayBuffer() });
  return DOMPurify.sanitize(value, { ADD_ATTR: ['target'] });
}
