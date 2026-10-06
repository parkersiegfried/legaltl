/**
 * Adjustments to docx-preview's parsed document model (and to header and footer XML) before it is
 * rendered. docx-preview 0.4.1 does not expose types for its model, so the shapes used here are
 * declared below; keep them in step with the pinned version.
 */

/** An element of docx-preview's parsed model (its `OpenXmlElement`), as far as used here. */
export interface ModelElement {
  /** docx-preview's `DomType` value, e.g. "paragraph", "run", "text". */
  type: string;
  children?: ModelElement[];
  className?: string;
  cssStyle?: Record<string, string>;
  /** Paragraph: starts a new page. */
  pageBreakBefore?: boolean;
  /** Paragraph: ends a section (a section break follows it). */
  sectionProps?: unknown;
  /** Run: holds field characters or instructions, so docx-preview does not render it. */
  fieldRun?: boolean;
  /** Break: "page", "column", "textWrapping" or "lastRenderedPageBreak". */
  break?: string;
  /** Text and instruction. */
  text?: string;
  /** Complex field character: "begin", "separate" or "end". */
  charType?: string;
}

/** Elements that put something on the page: anything before a page marker means it is mid-paragraph. */
const CONTENT_TYPES = new Set([
  'tab',
  'symbol',
  'drawing',
  'image',
  'vmlPicture',
  'mmlMath',
  'noBreakHyphen',
  'footnoteReference',
  'endnoteReference',
]);

const isPageMarker = (e: ModelElement) => e.type === 'break' && e.break === 'lastRenderedPageBreak';

const isContent = (e: ModelElement) =>
  (e.type === 'text' && !!e.text?.trim()) || e.type === 'break' || CONTENT_TYPES.has(e.type);

/** A field run is not rendered, so its characters and instructions are not content. */
const isRendered = (e: ModelElement) => !(e.type === 'run' && e.fieldRun);

/**
 * Removes Word's page markers (`lastRenderedPageBreak`) from `element`, at any depth. Returns
 * where the first one was: "start" when nothing visible precedes it in the element, "inside"
 * otherwise, or null when there was none.
 */
function removePageMarkers(element: ModelElement): 'start' | 'inside' | null {
  let found: 'start' | 'inside' | null = null;
  let seenContent = false;
  const visit = (e: ModelElement, rendered: boolean) => {
    if (!e.children) return;
    e.children = e.children.filter((c) => {
      if (isPageMarker(c)) {
        found ??= seenContent ? 'inside' : 'start';
        return false;
      }
      if (rendered && isContent(c)) seenContent = true;
      visit(c, rendered && isRendered(c));
      return true;
    });
  };
  visit(element, true);
  return found;
}

/** Whether a page already ends after `element`: a section break, or an explicit page break last. */
function endsPage(element: ModelElement | undefined): boolean {
  if (!element) return true;
  if (element.sectionProps) return true;
  let last: ModelElement | undefined;
  const visit = (e: ModelElement) => {
    for (const c of e.children ?? []) {
      if (isContent(c)) last = c;
      if (isRendered(c)) visit(c);
    }
  };
  visit(element);
  return last?.type === 'break' && last.break === 'page';
}

/**
 * Follow Word's pagination without splitting paragraphs. Word records where each page started
 * when the file was last saved (`lastRenderedPageBreak`). docx-preview can break pages there, but
 * it splits the paragraph and gives both halves the paragraph's list number, which renumbers
 * every clause after it. Instead, a page that starts at a paragraph starts before that paragraph,
 * and a page that starts inside a paragraph starts at the next one. Markers inside tables are
 * dropped (tables are not split). `body` is the document body's top-level elements.
 */
export function movePageBreaksToParagraphs(body: ModelElement[]): void {
  let breakAtNextParagraph = false;
  let previous: ModelElement | undefined;
  for (const element of body) {
    const marker = removePageMarkers(element);
    if (element.type !== 'paragraph') {
      previous = element;
      continue;
    }
    const breakHere = breakAtNextParagraph || marker === 'start';
    // Never at the very start, or where a page already ends: that would add an empty page.
    if (breakHere && !endsPage(previous)) element.pageBreakBefore = true;
    breakAtNextParagraph = marker === 'inside';
    previous = element;
  }
}

/** Classes of the page-number placeholders, filled in after rendering. */
export const PAGE_NUMBER_CLASS = 'legaltl-page-number';
export const PAGE_COUNT_CLASS = 'legaltl-page-count';

function fieldClass(instruction: string): string | null {
  const name = /^\s*([A-Za-z]+)/.exec(instruction)?.[1]?.toUpperCase();
  if (name === 'PAGE') return PAGE_NUMBER_CLASS;
  if (name === 'NUMPAGES') return PAGE_COUNT_CLASS;
  return null;
}

interface OpenField {
  instruction: string;
  inResult: boolean;
  placed: boolean;
}

/**
 * Replace the results of PAGE and NUMPAGES fields with empty placeholders (see PAGE_NUMBER_CLASS),
 * so the real numbers can be filled in per rendered page. Word stores the result from its last
 * layout (often the same number on every page, and nothing when another program wrote the file).
 * Other fields keep their stored results.
 */
export function markPageNumberFields(root: ModelElement): void {
  const open: OpenField[] = [];
  const placeholder = (className: string, from: ModelElement): ModelElement => ({
    type: 'run',
    className,
    ...(from.cssStyle && { cssStyle: { ...from.cssStyle } }),
    children: [{ type: 'text', text: '' }],
  });
  const visit = (children: ModelElement[]) => {
    for (let i = 0; i < children.length; i++) {
      const node = children[i]!;
      if (node.type === 'run' && node.fieldRun) {
        for (const c of node.children ?? []) {
          const field = open.at(-1);
          if (c.type === 'instruction' && field && !field.inResult)
            field.instruction += c.text ?? '';
          if (c.type !== 'complexField') continue;
          if (c.charType === 'begin')
            open.push({ instruction: '', inResult: false, placed: false });
          else if (c.charType === 'separate' && field) field.inResult = true;
          else if (c.charType === 'end' && field) {
            open.pop();
            const className = fieldClass(field.instruction);
            // No stored result: put the placeholder where the result would be.
            if (className && !field.placed) children.splice(i++, 0, placeholder(className, node));
          }
        }
        continue;
      }
      const field = open.at(-1);
      const className = field?.inResult ? fieldClass(field.instruction) : null;
      if (field && className && node.type === 'run') {
        if (field.placed) {
          node.children = [];
        } else {
          node.className = node.className ? `${node.className} ${className}` : className;
          node.children = [{ type: 'text', text: '' }];
          field.placed = true;
        }
        continue;
      }
      if (node.children) visit(node.children);
    }
  };
  if (root.children) visit(root.children);
}

/** A field written in its short form, with no simple field nested inside it. */
const SIMPLE_FIELD =
  /<(\w+):fldSimple\b((?:[^>"']|"[^"]*"|'[^']*')*?)(?:\/>|>((?:(?!<\w+:fldSimple\b)[\s\S])*?)<\/\1:fldSimple>)/;
const INSTR_ATTRIBUTE = /\b\w+:instr\s*=\s*(?:"([^"]*)"|'([^']*)')/;

/**
 * Rewrite simple fields (`<w:fldSimple w:instr="PAGE">…</w:fldSimple>`) in header or footer XML
 * as complex fields (begin, instruction, separate, result, end), which docx-preview reads (it
 * drops simple fields with their results). Innermost fields are rewritten first.
 */
export function simpleFieldsToComplex(xml: string): string {
  let out = xml;
  for (let match = SIMPLE_FIELD.exec(out); match; match = SIMPLE_FIELD.exec(out)) {
    const [whole, prefix = 'w', attributes = '', content = ''] = match;
    const attr = INSTR_ATTRIBUTE.exec(attributes);
    const instruction = attr?.[1] ?? attr?.[2] ?? '';
    const char = (type: string) =>
      `<${prefix}:r><${prefix}:fldChar ${prefix}:fldCharType="${type}"/></${prefix}:r>`;
    const replacement =
      char('begin') +
      `<${prefix}:r><${prefix}:instrText xml:space="preserve">${instruction}</${prefix}:instrText></${prefix}:r>` +
      char('separate') +
      content +
      char('end');
    out = out.slice(0, match.index) + replacement + out.slice(match.index + whole.length);
  }
  return out;
}

/** Text formatting a list number takes from its paragraph's style. */
export const LABEL_PROPERTIES = [
  'font-family',
  'font-size',
  'font-weight',
  'font-style',
  'font-variant',
  'color',
  'letter-spacing',
  'text-transform',
];

/**
 * docx-preview puts the text formatting of the document defaults and of paragraph styles on the
 * paragraphs' spans (`X span { … }`) but draws list numbers as the paragraph's ::before, which
 * would then take the app's font. Word formats a number like its paragraph, so for a rule
 * `X span` this returns the same `declarations` (see LABEL_PROPERTIES) for `X::before`, or null
 * for any other rule.
 */
export function listLabelRule(selectorText: string, declarations: string): string | null {
  const selectors = selectorText.split(',').map((s) => s.trim());
  if (!declarations.trim() || !selectors.every((s) => /\sspan$/.test(s))) return null;
  const labels = selectors.map((s) => {
    const owner = s.replace(/\s+span$/, '');
    // `p.docx_Heading1 span` → the paragraph's number; `.docx span` → every paragraph's.
    const isParagraph = /(^|[\s>+~])p(?=[.#[:]|$)[^\s>+~]*$/.test(owner);
    return isParagraph ? `${owner}::before` : `${owner} p::before`;
  });
  return `${labels.join(', ')} { ${declarations} }`;
}

/**
 * CSS rules of a document, as serialized by the browser's CSS parser, wrapped so they apply only
 * inside the viewer's `.legaltl-docx` container and cannot restyle the app (`:where` keeps their
 * specificity). Any `url()` other than inline data is removed, so styles never fetch from
 * another server.
 */
export function scopeDocumentCss(ruleTexts: string[], scope: string): string {
  return ruleTexts.map((rule) => `:where(${scope}) { ${stripRemoteUrls(rule)} }`).join('\n');
}

/** Replaces every `url(…)` that is not a `data:` URL with `none`. Expects browser-serialized CSS. */
export function stripRemoteUrls(css: string): string {
  return css.replace(
    /url\(\s*(?:"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)'|([^)]*))\s*\)/gi,
    (whole, d, s, bare) => {
      const target = String(d ?? s ?? bare ?? '').trim();
      return /^data:/i.test(target) ? whole : 'none';
    },
  );
}
