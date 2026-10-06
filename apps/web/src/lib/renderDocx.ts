import { parseAsync, renderDocument, type Options } from 'docx-preview';
import DOMPurify from 'dompurify';
import {
  LABEL_PROPERTIES,
  listLabelRule,
  markPageNumberFields,
  movePageBreaksToParagraphs,
  PAGE_COUNT_CLASS,
  PAGE_NUMBER_CLASS,
  scopeDocumentCss,
  simpleFieldsToComplex,
  type ModelElement,
} from './docxModel';
import { NOT_EXCERPT_ATTRIBUTE } from './selection';

/** Class of the element holding a rendered document: the document's styles apply only inside it. */
export const DOCX_ROOT_CLASS = 'legaltl-docx';

const OPTIONS: Partial<Options> = {
  className: 'docx',
  inWrapper: true,
  breakPages: true,
  // Word's page markers are moved to paragraph boundaries beforehand (movePageBreaksToParagraphs).
  ignoreLastRenderedPageBreak: true,
  // Images as data: URLs, so the sanitized HTML is self-contained.
  useBase64URL: true,
  // Embedded fonts would be @font-face rules for the whole app; installed fonts stand in.
  ignoreFonts: true,
  // Embedded HTML would need an iframe. Comments and tracked changes: the final text only.
  renderAltChunks: false,
  renderComments: false,
  renderChanges: false,
};

// Links in a contract open in a new tab: navigating the app's tab would close the session (§8.4).
DOMPurify.addHook('afterSanitizeAttributes', (node) => {
  const href = node.getAttribute('href');
  if (node.tagName === 'A' && href && !href.startsWith('#')) {
    node.setAttribute('target', '_blank');
    node.setAttribute('rel', 'noopener noreferrer');
  }
});

/** A part of docx-preview's parsed document (its type is `any`), as far as used here. */
interface ParsedPart {
  path: string;
  rootElement?: ModelElement;
  parseXml?: (root: Element) => void;
  _package?: {
    load(path: string): Promise<string | null>;
    parseXmlDocument(xml: string): Document;
  };
}

interface ParsedDocument {
  documentPart?: { body?: ModelElement };
  parts?: ParsedPart[];
}

const headerFooterParts = (doc: ParsedDocument) =>
  (doc.parts ?? []).filter(
    (p) => p.rootElement?.type === 'header' || p.rootElement?.type === 'footer',
  );

/**
 * Read headers and footers again with their simple fields written out (simpleFieldsToComplex),
 * since docx-preview drops simple fields, page numbers included. Uses docx-preview internals, so
 * a part is left as docx-preview read it if they are missing or its rewritten XML does not parse.
 */
async function rereadSimpleFields(doc: ParsedDocument): Promise<void> {
  for (const part of headerFooterParts(doc)) {
    const pkg = part._package;
    if (!pkg || typeof part.parseXml !== 'function') continue;
    const xml = await pkg.load(part.path);
    if (!xml?.includes('fldSimple')) continue;
    let root: Element | null;
    try {
      root = pkg.parseXmlDocument(simpleFieldsToComplex(xml)).firstElementChild;
    } catch {
      continue;
    }
    if (root) part.parseXml(root);
  }
}

/**
 * Confine the document's style sheets to DOCX_ROOT_CLASS (see scopeDocumentCss), and give list
 * numbers their paragraphs' fonts (see listLabelRule).
 */
function scopeStyles(container: HTMLElement): void {
  for (const style of container.querySelectorAll('style')) {
    const sheet = new CSSStyleSheet();
    // Parsed, never applied: @import rules are ignored and nothing is fetched.
    sheet.replaceSync(style.textContent);
    const rules: string[] = [];
    for (const rule of Array.from(sheet.cssRules)) {
      if (rule instanceof CSSMediaRule) rules.push(rule.cssText);
      if (!(rule instanceof CSSStyleRule)) continue;
      rules.push(rule.cssText);
      const label = LABEL_PROPERTIES.filter((name) => rule.style.getPropertyValue(name))
        .map((name) => {
          const important = rule.style.getPropertyPriority(name) ? ' !important' : '';
          return `${name}: ${rule.style.getPropertyValue(name)}${important};`;
        })
        .join(' ');
      const labelRule = listLabelRule(rule.selectorText, label);
      if (labelRule) rules.push(labelRule);
    }
    style.textContent = scopeDocumentCss(rules, `.${DOCX_ROOT_CLASS}`);
  }
}

/** Page numbers for the placeholders markPageNumberFields left, from the rendered pages. */
function fillPageNumbers(container: HTMLElement): void {
  const pages = container.querySelectorAll('section.docx');
  pages.forEach((page, i) => {
    for (const el of page.querySelectorAll(`.${PAGE_NUMBER_CLASS}`)) el.textContent = String(i + 1);
  });
  for (const el of container.querySelectorAll(`.${PAGE_COUNT_CLASS}`)) {
    el.textContent = String(pages.length);
  }
}

/** Running heads, footers and notes on each page are not part of a passage highlighted across pages. */
function markNotExcerpt(container: HTMLElement): void {
  const parts = 'section.docx > header, section.docx > footer, section.docx > ol';
  for (const el of container.querySelectorAll(parts)) el.setAttribute(NOT_EXCERPT_ATTRIBUTE, '');
}

/**
 * DOCX → HTML for the viewer, in the browser: docx-preview's pages (layout, list numbering,
 * tables, headers and footers), sanitized with DOMPurify (§8.2). The HTML is one element with
 * DOCX_ROOT_CLASS, holding the document's scoped styles and its pages.
 */
export async function renderDocx(file: Blob): Promise<string> {
  const doc = (await parseAsync(file, OPTIONS)) as ParsedDocument;
  await rereadSimpleFields(doc);
  const body = doc.documentPart?.body;
  if (body?.children) movePageBreaksToParagraphs(body.children);
  for (const root of [body, ...headerFooterParts(doc).map((p) => p.rootElement)]) {
    if (root) markPageNumberFields(root);
  }
  const container = document.createElement('div');
  container.className = DOCX_ROOT_CLASS;
  container.append(...(await renderDocument(doc, OPTIONS)));
  scopeStyles(container);
  fillPageNumbers(container);
  markNotExcerpt(container);
  return DOMPurify.sanitize(container, { ADD_ATTR: ['target'] });
}
