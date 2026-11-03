import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { HighlightTrigger } from '../lib/highlightTrigger';
import { normalizeExcerpt, selectionText } from '../lib/selection';
import styles from './SelectionPopover.module.css';

/** How long a finished selection must stay unchanged before it is explained (§3.2). */
export const HIGHLIGHT_DELAY_MS = 1000;

export interface SelectionPopoverProps {
  /** Only selections inside this element count. */
  container: HTMLElement | null;
  /** Another request is running: a finished selection waits for it. */
  busy: boolean;
  /**
   * Pages inside the selection are still rendering their text, so the selection does not hold
   * all of it yet: it waits instead of sending part of the passage.
   */
  preparing?: boolean;
  onExplain: (excerpt: string) => void;
}

interface Anchor {
  top: number;
  left: number;
  excerpt: string;
}

const MARKER_SIZE = 32;

/**
 * The excerpt and viewport position for the current selection, if it is inside `container` (and,
 * unless `anywhere`, its end is in view).
 */
function readSelection(container: HTMLElement | null, { anywhere = false } = {}): Anchor | null {
  const selection = document.getSelection();
  if (!container || !selection || selection.isCollapsed || selection.rangeCount === 0) return null;
  const range = selection.getRangeAt(0);
  if (!container.contains(range.commonAncestorContainer)) return null;
  const excerpt = normalizeExcerpt(selectionText(selection, range, container));
  if (!excerpt) return null;
  const rects = [...range.getClientRects()].filter((r) => r.width > 0 || r.height > 0);
  const last = rects.at(-1) ?? range.getBoundingClientRect();
  const bounds = container.getBoundingClientRect();
  // Hidden while the end of the selection is scrolled out of the viewer.
  if (!anywhere && (last.bottom < bounds.top || last.top > bounds.bottom)) return null;
  // Just after the end of the selection, kept inside the viewer.
  return { ...markerPosition(last, bounds), excerpt };
}

/**
 * Explains the user's selection in the viewer on its own, HIGHLIGHT_DELAY_MS after they finish
 * selecting (§3.2), then clears the selection. When a finished selection has to wait (another
 * request is running, or its pages are still rendering their text), a "…" marker next to it says
 * so until it is sent.
 */
export function SelectionPopover({
  container,
  busy,
  preparing = false,
  onExplain,
}: SelectionPopoverProps) {
  const [marker, setMarker] = useState<Anchor | null>(null);
  const trigger = useRef<HighlightTrigger | null>(null);
  const blocked = busy || preparing;
  const explain = useEffectEvent((excerpt: string) => onExplain(excerpt));
  const isBlocked = useEffectEvent(() => blocked);

  useEffect(() => {
    let held = false;
    const position = () => setMarker(held ? readSelection(container) : null);
    const current = new HighlightTrigger({
      delayMs: HIGHLIGHT_DELAY_MS,
      read: () => readSelection(container, { anywhere: true })?.excerpt ?? null,
      send: (excerpt) => {
        document.getSelection()?.removeAllRanges();
        explain(excerpt);
      },
      onHeldChange: (h) => {
        held = h;
        position();
      },
    });
    current.setBlocked(isBlocked());
    trigger.current = current;
    const controller = new AbortController();
    const { signal } = controller;
    const released = () => current.pointerUp();
    // A drag in progress does not count towards the delay; releasing the pointer starts it.
    document.addEventListener('pointerdown', () => current.pointerDown(), { signal });
    document.addEventListener('pointerup', released, { signal });
    document.addEventListener('pointercancel', released, { signal });
    window.addEventListener('blur', released, { signal });
    document.addEventListener('selectionchange', () => current.selectionChanged(), { signal });
    container?.addEventListener('scroll', position, { passive: true, signal });
    window.addEventListener('resize', position, { signal });
    return () => {
      controller.abort();
      current.dispose();
      trigger.current = null;
    };
  }, [container]);

  useEffect(() => trigger.current?.setBlocked(blocked), [blocked]);

  if (!marker) return null;
  const label = preparing ? 'Preparing the selected text' : 'Waiting for the current request';
  return <SelectionMarker top={marker.top} left={marker.left} label={label} />;
}

/** The "…" marker shown next to a selection that is waiting to be sent (viewport position). */
export function SelectionMarker({
  top,
  left,
  label,
}: {
  top: number;
  left: number;
  label: string;
}) {
  return (
    <div
      className={styles.marker}
      style={{ top, left }}
      role="status"
      title={`${label}…`}
      aria-label={label}
      // Keep the selection when the marker is clicked.
      onMouseDown={(e) => e.preventDefault()}
    >
      …
    </div>
  );
}

/** Where the marker goes for a selection whose last line box is `last`, inside `bounds`. */
export function markerPosition(last: DOMRect, bounds: DOMRect): { top: number; left: number } {
  return {
    top: Math.min(Math.max(last.bottom + 4, bounds.top), bounds.bottom - MARKER_SIZE),
    left: Math.min(Math.max(last.right + 4, bounds.left), bounds.right - MARKER_SIZE - 8),
  };
}
