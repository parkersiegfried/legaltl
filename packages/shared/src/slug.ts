import GithubSlugger, { slug } from 'github-slugger';
import type { Nodes } from 'mdast';
import { fromMarkdown } from 'mdast-util-from-markdown';
import { toString } from 'mdast-util-to-string';

/** Slug for a single string, e.g. a suggested page slug from a title. Does not de-duplicate. */
export function slugify(text: string): string {
  return slug(text);
}

export interface Section {
  /** Heading anchor: the `id` that rehype-slug gives this H2 when the page is rendered. */
  anchor: string;
  /** Plain text of the heading. */
  heading: string;
}

/**
 * The sections (H2 headings) of a wiki page body, in document order, with their anchors (§7.2).
 *
 * Anchors must equal the ids the renderer (react-markdown + rehype-slug) assigns, so this mirrors
 * rehype-slug exactly: one github-slugger instance numbers *every* heading (H1-H6) in document
 * order, so a repeated heading gets `-1`, `-2`, ... and an H2 that repeats an earlier H1 is
 * suffixed too. Heading text is the concatenated text of the heading's content, without image alt
 * text (hast-util-to-string ignores it) and without inline HTML (rehype-sanitize removes raw HTML
 * before rehype-slug runs). Parse with the same syntax extensions as the renderer:
 * plain CommonMark today.
 */
export function parseSections(markdown: string): Section[] {
  const slugger = new GithubSlugger();
  const sections: Section[] = [];

  const visit = (node: Nodes): void => {
    if (node.type === 'heading') {
      const heading = toString(node, { includeImageAlt: false, includeHtml: false });
      const anchor = slugger.slug(heading);
      if (node.depth === 2) sections.push({ anchor, heading });
      return;
    }
    if ('children' in node) {
      for (const child of node.children) visit(child);
    }
  };

  visit(fromMarkdown(markdown));
  return sections;
}
