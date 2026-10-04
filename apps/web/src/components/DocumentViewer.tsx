import { useEffect, useRef, useState } from 'react';
import { Document, Page } from 'react-pdf';
import 'react-pdf/dist/Page/TextLayer.css';
import '../lib/pdfWorker';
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

function useWidth(ref: React.RefObject<HTMLElement | null>): number {
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setWidth(Math.floor(entry.contentRect.width));
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [ref]);
  return width;
}

/** Renders a PDF page (with its text layer) once it comes near the viewport. */
function LazyPage({ pageNumber, width }: { pageNumber: number; width: number }) {
  const ref = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || visible) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) setVisible(true);
      },
      { rootMargin: '1500px 0px' },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [visible]);
  return (
    <div
      ref={ref}
      className={styles.page}
      style={visible ? undefined : { width, height: Math.round(width * PAGE_RATIO) }}
    >
      {visible && (
        <Page pageNumber={pageNumber} width={width} renderTextLayer renderAnnotationLayer={false} />
      )}
    </div>
  );
}

function PdfView({ file, width }: { file: Blob; width: number }) {
  const [numPages, setNumPages] = useState(0);
  const [error, setError] = useState<string | null>(null);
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
          <LazyPage key={i + 1} pageNumber={i + 1} width={width} />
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
  const scrollRef = useRef<HTMLDivElement>(null);
  const width = Math.min(useWidth(scrollRef) - 32, MAX_PAGE_WIDTH);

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
        <PdfView file={state.document.file} width={width} />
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
      <div className={styles.scroll} ref={scrollRef}>
        {content}
      </div>
      {state.status === 'ready' && (
        <SelectionPopover
          containerRef={scrollRef}
          disabled={explainDisabled}
          onExplain={onExplain}
        />
      )}
    </FileDrop>
  );
}
