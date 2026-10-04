import ReactMarkdown from 'react-markdown';
import rehypeSanitize from 'rehype-sanitize';
import rehypeSlug from 'rehype-slug';
import { splitDisclaimer } from '../lib/disclaimer';
import styles from './WikiRenderer.module.css';

// Sanitize first, then add heading ids: rehype-sanitize would otherwise prefix the ids
// ("user-content-…"), and they must equal the anchors from `parseSections` (§7.2).
const REHYPE_PLUGINS = [rehypeSanitize, rehypeSlug];

export interface WikiRendererProps {
  /** Markdown from the server, starting with its code-inserted disclaimer. */
  markdown: string;
  /** Keep the disclaimer visible at the top of the nearest scrolling container. */
  stickyDisclaimer?: boolean;
}

/**
 * Renders wiki pages and generated explanations (react-markdown + rehype-sanitize + rehype-slug).
 * The disclaimer is shown as a notice above the content, never dropped.
 */
export function WikiRenderer({ markdown, stickyDisclaimer = false }: WikiRendererProps) {
  const { disclaimer, body } = splitDisclaimer(markdown);
  return (
    <div className={styles.renderer}>
      {disclaimer !== null && (
        <p role="note" className={`${styles.disclaimer} ${stickyDisclaimer ? styles.sticky : ''}`}>
          {disclaimer}
        </p>
      )}
      <div className={styles.markdown}>
        <ReactMarkdown rehypePlugins={REHYPE_PLUGINS}>{body}</ReactMarkdown>
      </div>
    </div>
  );
}
