import { useEffect, useRef, useState } from 'react';
import { Document, Page } from 'react-pdf';
import 'react-pdf/dist/Page/TextLayer.css';
import '../lib/pdfWorker';
import { installTextLayerSelectionFix } from '../lib/pdfSelection';
import styles from './DocumentViewer.module.css';
import { ErrorBoundary } from './ErrorBoundary';
import { FileDrop, FilePickerButton } from './FileDrop';
import { SelectionPopover } from './SelectionPopover';

/** `id` changes with every opened document, so the viewer remounts even for the same file name. */
export type ViewerDocument = { id: number; name: string } & (
  | { kind: 'pdf'; file: Blob; pageCount: number }
  /** HTML from mammoth, already sanitized with DOMPurify. */
  | { kind: 'docx'; html: string }
);

export type ViewerState =
  | { status: 'empty' }
  | { status: 'loading'; message: string }
  | { status: 'ready'; document: ViewerDocument };

export interface DocumentViewerProps {
  state: ViewerState;
  explainDisabled: boolean;
  onFiles: (files: File[]) => void;
  onExplain: (excerpt: string) => void;
}

/** US Letter aspect ratio, for page placeholders before a page renders. */
const PAGE_RATIO = 11 / 8.5;
const MAX_PAGE_WIDTH = 900;

function useWidth(element: HTMLElement | null): number {
  const [width, setWidth] = useState(0);
  useEffect(() => {
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setWidth(Math.floor(entry.contentRect.width));
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [element]);
  return width;
}

/** How far outside the visible area pages stay rendered. */
const RENDER_MARGIN = '1500px 0px';

/**
 * A PDF page that renders (canvas and text layer) only while it is within RENDER_MARGIN of the
 * visible part of the viewer, and is unmounted again when it scrolls far away, so memory stays
 * bounded on long documents. The placeholder keeps the page's real size so scrolling is stable.
 */
function LazyPage({
  pageNumber,
  width,
  root,
}: {
  pageNumber: number;
  width: number;
  root: HTMLElement;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(false);
  const [ratio, setRatio] = useState(PAGE_RATIO);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const observer = new IntersectionObserver(
      (entries) => {
        const entry = entries.at(-1);
        if (entry) setNear(entry.isIntersecting);
      },
      { root, rootMargin: RENDER_MARGIN },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [root]);
  return (
    <div
      ref={ref}
      className={styles.page}
      style={{ width, height: Math.round(width * ratio) }}
      data-page-number={pageNumber}
    >
      {near && (
        <Page
          pageNumber={pageNumber}
          width={width}
          renderTextLayer
          renderAnnotationLayer={false}
          onLoadSuccess={(page) => setRatio(page.originalHeight / page.originalWidth)}
        />
      )}
    </div>
  );
}

function PdfView({ file, width, root }: { file: Blob; width: number; root: HTMLElement }) {
  const [numPages, setNumPages] = useState(0);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => installTextLayerSelectionFix(root), [root]);
  if (error) return <p className={styles.message}>{error}</p>;
  return (
    <Document
      file={file}
      loading={<p className={styles.message}>Loading PDF…</p>}
      onLoadSuccess={({ numPages: n }) => setNumPages(n)}
      onLoadError={(err) => setError(`This PDF could not be displayed: ${err.message}`)}
    >
      {width > 0 &&
        Array.from({ length: numPages }, (_, i) => (
          <LazyPage key={i + 1} pageNumber={i + 1} width={width} root={root} />
        ))}
    </Document>
  );
}

/** Centre pane: the PDF (pdf.js with a text layer) or DOCX (HTML) viewer, and the drop target. */
export function DocumentViewer({
  state,
  explainDisabled,
  onFiles,
  onExplain,
}: DocumentViewerProps) {
  const [scrollElement, setScrollElement] = useState<HTMLDivElement | null>(null);
  const width = Math.min(useWidth(scrollElement) - 32, MAX_PAGE_WIDTH);

  let content: React.ReactNode;
  if (state.status === 'empty') {
    content = (
      <div className={styles.empty}>
        <p>Drop a contract here (.docx or .pdf), or</p>
        <FilePickerButton onFiles={onFiles} />
      </div>
    );
  } else if (state.status === 'loading') {
    content = <p className={styles.message}>{state.message}</p>;
  } else if (state.document.kind === 'pdf') {
    content = (
      <ErrorBoundary
        key={state.document.id}
        fallback={(err) => (
          <p className={styles.message}>This PDF could not be displayed: {err.message}</p>
        )}
      >
        {scrollElement && <PdfView file={state.document.file} width={width} root={scrollElement} />}
      </ErrorBoundary>
    );
  } else {
    content = (
      <article
        className={styles.docx}
        // Sanitized with DOMPurify when the document was opened.
        dangerouslySetInnerHTML={{ __html: state.document.html }}
      />
    );
  }

  return (
    <FileDrop className={styles.viewer} onFiles={onFiles}>
      {state.status === 'ready' && (
        <div className={styles.toolbar}>
          <span className={styles.name}>{state.document.name}</span>
          <FilePickerButton onFiles={onFiles} label="Replace…" />
        </div>
      )}
      <div className={styles.scroll} ref={setScrollElement}>
        {content}
      </div>
      {state.status === 'ready' && (
        <SelectionPopover
          container={scrollElement}
          disabled={explainDisabled}
          onExplain={onExplain}
        />
      )}
    </FileDrop>
  );
}
