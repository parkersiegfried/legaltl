import ReactMarkdown, { defaultUrlTransform, type Components } from 'react-markdown';
import rehypeSanitize from 'rehype-sanitize';
import rehypeSlug from 'rehype-slug';
import styles from './WikiRenderer.module.css';

const SAME_ORIGIN_BASE = 'https://same-origin.invalid';

/**
 * URLs in rendered markdown: react-markdown's safe-protocol filter for links, and images only from
 * this site. Generated explanations are model output, and a document with hidden instructions
 * could make the model emit an image whose URL carries document text to another server the moment
 * it renders (index.html also sets a CSP img-src).
 */
export function markdownUrl(url: string, key: string): string | null | undefined {
  if (key === 'src') {
    try {
      return new URL(url, SAME_ORIGIN_BASE).origin === SAME_ORIGIN_BASE ? url : undefined;
    } catch {
      return undefined;
    }
  }
  return defaultUrlTransform(url);
}

/** An image whose source was blocked is shown as its description, not as a broken image. */
const BLOCKED_IMAGES: Components = {
  img: ({ src, alt, title }) =>
    src ? (
      <img src={src} alt={alt} title={title} />
    ) : (
      <span className={styles.blockedImage} title="Image from another site, not loaded">
        [image{alt ? `: ${alt}` : ''}]
      </span>
    ),
};

// Sanitize first, then add heading ids: rehype-sanitize would otherwise prefix the ids
// ("user-content-…"), and they must equal the anchors from `parseSections` (§7.2).
const REHYPE_PLUGINS = [rehypeSanitize, rehypeSlug];
// The disclaimer gets no heading ids, so a heading in it cannot clash with a section anchor.
const DISCLAIMER_REHYPE_PLUGINS = [rehypeSanitize];

/** Links leave the app in a new tab: navigating this tab would close the session (§8.4). */
const NEW_TAB_LINKS: Components = {
  ...BLOCKED_IMAGES,
  a: ({ href, title, children }) =>
    href?.startsWith('#') ? (
      <a href={href} title={title}>
        {children}
      </a>
    ) : (
      <a href={href} title={title} target="_blank" rel="noopener noreferrer">
        {children}
      </a>
    ),
};

export interface WikiRendererProps {
  /**
   * The admin-edited disclaimer (§10) the server sent with this content, in Markdown, or null for
   * content that has none (tutorial text, redirect messages, landing page).
   */
  disclaimerMd: string | null;
  /** The content itself, in Markdown. */
  markdown: string;
  /** Keep the disclaimer visible at the top of the nearest scrolling container. */
  stickyDisclaimer?: boolean;
  /** Open links in a new tab (in the main app, where leaving the page ends the session). */
  newTabLinks?: boolean;
}

/**
 * Renders wiki pages and generated explanations (react-markdown + rehype-sanitize + rehype-slug).
 * The disclaimer is shown as a notice above the content, never dropped.
 */
export function WikiRenderer({
  disclaimerMd,
  markdown,
  stickyDisclaimer = false,
  newTabLinks = false,
}: WikiRendererProps) {
  const components = newTabLinks ? NEW_TAB_LINKS : BLOCKED_IMAGES;
  return (
    <div className={styles.renderer}>
      {disclaimerMd !== null && (
        <div
          role="note"
          className={`${styles.disclaimer} ${stickyDisclaimer ? styles.sticky : ''}`}
        >
          <ReactMarkdown
            rehypePlugins={DISCLAIMER_REHYPE_PLUGINS}
            urlTransform={markdownUrl}
            components={components}
          >
            {disclaimerMd}
          </ReactMarkdown>
        </div>
      )}
      <div className={styles.markdown}>
        <ReactMarkdown
          rehypePlugins={REHYPE_PLUGINS}
          urlTransform={markdownUrl}
          components={components}
        >
          {markdown}
        </ReactMarkdown>
      </div>
    </div>
  );
}
