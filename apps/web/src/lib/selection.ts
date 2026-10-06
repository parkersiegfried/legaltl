/** Characters that render as a space (no-break and typographic spaces). */
const SPACE_LIKE = /[\u00A0\u1680\u2000-\u200A\u202F\u205F\u3000]/g;
/** Invisible characters that text layers and Word documents leave in selections. */
const INVISIBLE = /[\u00AD\u200B-\u200D\u2060\uFEFF]/g;

/**
 * Turn selected document text into the excerpt sent to POST /api/query. Text layers split a
 * selection across spans and lines, so all whitespace runs collapse to one space, matching the
 * server's normalized-whitespace search (§5.6). Soft hyphens and zero-width characters are
 * removed; visible hyphens are kept. Returns "" when nothing meaningful is selected.
 */
export function normalizeExcerpt(selected: string): string {
  return selected.replace(INVISIBLE, '').replace(SPACE_LIKE, ' ').replace(/\s+/g, ' ').trim();
}

/**
 * Marks parts of a rendered document that a selection passing through them leaves out of the
 * excerpt: running heads, footers and notes between the pages of a highlighted passage.
 */
export const NOT_EXCERPT_ATTRIBUTE = 'data-no-excerpt';

/** The parts of DOM nodes and ranges that selectionText reads, so it runs without a browser. */
export interface TextNode {
  nodeType: number;
  nodeName: string;
  nodeValue: string | null;
  childNodes: ArrayLike<TextNode>;
}

export interface TextRange {
  commonAncestorContainer: TextNode;
  startContainer: TextNode;
  startOffset: number;
  endContainer: TextNode;
  endOffset: number;
  intersectsNode(node: TextNode): boolean;
}

const TEXT_NODE = 3;
/** Elements that start a new line in Selection.toString() (and in normalizeExcerpt, a space). */
const BLOCK_ELEMENTS = new Set([
  'ADDRESS',
  'ARTICLE',
  'ASIDE',
  'BLOCKQUOTE',
  'BR',
  'DD',
  'DIV',
  'DL',
  'DT',
  'FIGCAPTION',
  'FIGURE',
  'FOOTER',
  'H1',
  'H2',
  'H3',
  'H4',
  'H5',
  'H6',
  'HEADER',
  'HR',
  'LI',
  'MAIN',
  'OL',
  'P',
  'PRE',
  'SECTION',
  'TABLE',
  'TD',
  'TH',
  'TR',
  'UL',
]);
const NEVER_TEXT = new Set(['STYLE', 'SCRIPT', 'TEMPLATE']);

/**
 * The text of `range`, leaving out the `skip` nodes (and everything in them), with a line break
 * around block elements as Selection.toString() has. Used instead of it when a selection passes
 * through parts marked with NOT_EXCERPT_ATTRIBUTE, which toString() keeps even when they are
 * not selectable.
 */
export function rangeText(range: TextRange, skip: ReadonlySet<TextNode>): string {
  let out = '';
  const visit = (node: TextNode) => {
    if (skip.has(node) || NEVER_TEXT.has(node.nodeName) || !range.intersectsNode(node)) return;
    if (node.nodeType === TEXT_NODE) {
      let text = node.nodeValue ?? '';
      if (node === range.endContainer) text = text.slice(0, range.endOffset);
      if (node === range.startContainer) text = text.slice(range.startOffset);
      out += text;
      return;
    }
    const block = BLOCK_ELEMENTS.has(node.nodeName);
    if (block) out += '\n';
    for (const child of Array.from(node.childNodes)) visit(child);
    if (block) out += '\n';
  };
  visit(range.commonAncestorContainer);
  return out;
}

/**
 * The text of a selection in `container`: Selection.toString(), unless the selection passes
 * through parts marked with NOT_EXCERPT_ATTRIBUTE (without starting or ending in one), which are
 * then left out.
 */
export function selectionText(selection: Selection, range: Range, container: HTMLElement): string {
  const passed = Array.from(container.querySelectorAll(`[${NOT_EXCERPT_ATTRIBUTE}]`)).filter(
    (el) =>
      range.intersectsNode(el) &&
      !el.contains(range.startContainer) &&
      !el.contains(range.endContainer),
  );
  return passed.length === 0 ? selection.toString() : rangeText(range, new Set(passed));
}
