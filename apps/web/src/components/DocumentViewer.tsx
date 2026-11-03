import { memo, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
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
  /** HTML from docx-preview (lib/renderDocx.ts), already sanitized with DOMPurify. */
  | { kind: 'docx'; html: string }
);

export type ViewerState =
  | { status: 'empty' }
  | { status: 'loading'; message: string }
  | { status: 'ready'; document: ViewerDocument };

export interface DocumentViewerProps {
  state: ViewerState;
  /** A request is running: highlights wait for it before they are sent. */
  explainBusy: boolean;
  onFiles: (files: File[]) => void;
  onExplain: (excerpt: string) => void;
  /**
   * Explain the user's highlights (default). Off in the tutorial (§12.3), whose highlight is
   * scripted and never sent.
   */
  highlighting?: boolean;
}

/** US Letter aspect ratio, for page placeholders before a page renders. */
const PAGE_RATIO = 11 / 8.5;
const MAX_PAGE_WIDTH = 900;
/** Pages never get narrower than this; a narrower viewer scrolls sideways instead. */
const MIN_PAGE_WIDTH = 240;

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
 * A `pinned` page (part of the current selection) keeps its text layer wherever it is, so a long
 * highlight never loses the text it started in; only its canvas is dropped when far away.
 * `onTextReady` reports whether the page's text layer is on screen (or the page failed to load,
 * so waiting for it is pointless).
 */
const LazyPage = memo(function LazyPage({
  pageNumber,
  width,
  root,
  pinned,
  onTextReady,
}: {
  pageNumber: number;
  width: number;
  root: HTMLElement;
  pinned: boolean;
  onTextReady: (pageNumber: number, ready: boolean) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [near, setNear] = useState(false);
  const [ratio, setRatio] = useState(PAGE_RATIO);
  const mounted = near || pinned;
  // Stable: react-pdf renders the text layer again whenever this callback changes, which would
  // drop a selection being made in it (this page re-renders when the selection pins it).
  const onTextLayerDone = useCallback(
    () => onTextReady(pageNumber, true),
    [pageNumber, onTextReady],
  );
  // Not ready until its text layer renders again: after mounting, and after a width change.
  useEffect(() => {
    onTextReady(pageNumber, false);
  }, [mounted, width, pageNumber, onTextReady]);
  useEffect(() => () => onTextReady(pageNumber, false), [pageNumber, onTextReady]);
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
      {mounted && (
        // Each page waits for its own data: many pages mounting at once (a long selection) must
        // not suspend the whole viewer.
        <Suspense fallback={null}>
          <Page
            pageNumber={pageNumber}
            width={width}
            renderMode={near ? 'canvas' : 'none'}
            renderTextLayer
            renderAnnotationLayer={false}
            onLoadSuccess={(page) => setRatio(page.originalHeight / page.originalWidth)}
            onLoadError={onTextLayerDone}
            onRenderTextLayerSuccess={onTextLayerDone}
            onRenderTextLayerError={onTextLayerDone}
          />
        </Suspense>
      )}
    </div>
  );
});

type PageRange = readonly [first: number, last: number];

/**
 * The pages the current selection starts and ends in, and every page between, while the
 * selection is in `root`. Those pages stay mounted so the selected text stays in the document.
 */
function useSelectedPages(root: HTMLElement): PageRange | null {
  const [range, setRange] = useState<PageRange | null>(null);
  useEffect(() => {
    const pageOf = (node: Node | null): number | null => {
      const element = node instanceof Element ? node : (node?.parentElement ?? null);
      const page = element?.closest<HTMLElement>('[data-page-number]');
      return page && root.contains(page) ? Number(page.dataset.pageNumber) : null;
    };
    const onSelectionChange = () => {
      const selection = document.getSelection();
      const ends = [
        pageOf(selection?.anchorNode ?? null),
        pageOf(selection?.focusNode ?? null),
      ].filter((n) => n !== null);
      const next: PageRange | null =
        ends.length === 0 ? null : [Math.min(...ends), Math.max(...ends)];
      setRange((prev) => (prev?.[0] === next?.[0] && prev?.[1] === next?.[1] ? prev : next));
    };
    document.addEventListener('selectionchange', onSelectionChange);
    return () => document.removeEventListener('selectionchange', onSelectionChange);
  }, [root]);
  return range;
}

function PdfView({
  file,
  width,
  root,
  onSelectionPending,
}: {
  file: Blob;
  width: number;
  root: HTMLElement;
  /** Whether pages inside the current selection are still rendering their text. */
  onSelectionPending: (pending: boolean) => void;
}) {
  const [numPages, setNumPages] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const selected = useSelectedPages(root);
  const [textReady, setTextReady] = useState<ReadonlySet<number>>(() => new Set());
  const onTextReady = useCallback((pageNumber: number, ready: boolean) => {
    setTextReady((prev) => {
      if (prev.has(pageNumber) === ready) return prev;
      const next = new Set(prev);
      if (ready) next.add(pageNumber);
      else next.delete(pageNumber);
      return next;
    });
  }, []);
  let pending = false;
  for (let n = selected?.[0] ?? 1; selected && n <= selected[1] && !pending; n++) {
    pending = !textReady.has(n);
  }
  useEffect(() => onSelectionPending(pending), [pending, onSelectionPending]);
  useEffect(() => () => onSelectionPending(false), [onSelectionPending]);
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
          <LazyPage
            key={i + 1}
            pageNumber={i + 1}
            width={width}
            root={root}
            pinned={selected !== null && i + 1 >= selected[0] && i + 1 <= selected[1]}
            onTextReady={onTextReady}
          />
        ))}
    </Document>
  );
}

/**
 * A .docx rendered by docx-preview (sanitized HTML), zoomed so its pages are as wide as PDF pages
 * are shown. Landscape pages fit too: the widest page sets the zoom.
 */
function DocxView({ html, width }: { html: string; width: number }) {
  const ref = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const article = ref.current;
    if (!article || width <= 0) return;
    article.style.zoom = '';
    const pages = article.querySelectorAll('section.docx');
    const natural = Math.max(0, ...Array.from(pages, (p) => p.getBoundingClientRect().width));
    if (natural > 0) article.style.zoom = String(width / natural);
  }, [html, width]);
  return (
    <article
      ref={ref}
      className={styles.docx}
      // Sanitized with DOMPurify when the document was opened.
      dangerouslySetInnerHTML={{ __html: html }}
    />
  );
}

/** Centre pane: the PDF (pdf.js with a text layer) or DOCX (HTML) viewer, and the drop target. */
export function DocumentViewer({
  state,
  explainBusy,
  onFiles,
  onExplain,
  highlighting = true,
}: DocumentViewerProps) {
  const [scrollElement, setScrollElement] = useState<HTMLDivElement | null>(null);
  const [selectionPending, setSelectionPending] = useState(false);
  const measured = useWidth(scrollElement);
  // 0 until measured, so pages are not laid out at a guessed width.
  const width =
    measured > 0 ? Math.max(Math.min(measured - 32, MAX_PAGE_WIDTH), MIN_PAGE_WIDTH) : 0;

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
        {scrollElement && (
          <PdfView
            file={state.document.file}
            width={width}
            root={scrollElement}
            onSelectionPending={setSelectionPending}
          />
        )}
      </ErrorBoundary>
    );
  } else {
    content = <DocxView html={state.document.html} width={width} />;
  }

  return (
    <FileDrop className={styles.viewer} onFiles={onFiles} area="viewer">
      {state.status === 'ready' && (
        <div className={styles.toolbar}>
          <span className={styles.name}>{state.document.name}</span>
          <FilePickerButton onFiles={onFiles} label="Replace…" disabled={!highlighting} />
        </div>
      )}
      <div className={styles.scroll} ref={setScrollElement} data-viewer-scroll>
        {content}
      </div>
      {state.status === 'ready' && highlighting && (
        <SelectionPopover
          container={scrollElement}
          busy={explainBusy}
          preparing={selectionPending}
          onExplain={onExplain}
        />
      )}
    </FileDrop>
  );
}
