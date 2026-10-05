import { useCallback, useEffect, useState } from 'react';
import { normalizeExcerpt } from '../lib/selection';
import styles from './SelectionPopover.module.css';

export interface SelectionPopoverProps {
  /** Only selections inside this element count. */
  container: HTMLElement | null;
  disabled: boolean;
  /**
   * Pages inside the selection are still rendering their text, so the selection does not hold
   * all of it yet: the button waits instead of sending part of the passage.
   */
  preparing?: boolean;
  onExplain: (excerpt: string) => void;
}

interface Anchor {
  top: number;
  left: number;
  excerpt: string;
}

const BUTTON_SIZE = 32;

/**
 * The excerpt and viewport position for the current selection, if it is inside `container` (and,
 * unless `anywhere`, its end is in view).
 */
function readSelection(container: HTMLElement | null, { anywhere = false } = {}): Anchor | null {
  const selection = document.getSelection();
  if (!container || !selection || selection.isCollapsed || selection.rangeCount === 0) return null;
  const range = selection.getRangeAt(0);
  if (!container.contains(range.commonAncestorContainer)) return null;
  const excerpt = normalizeExcerpt(selection.toString());
  if (!excerpt) return null;
  const rects = [...range.getClientRects()].filter((r) => r.width > 0 || r.height > 0);
  const last = rects.at(-1) ?? range.getBoundingClientRect();
  const bounds = container.getBoundingClientRect();
  // Hidden while the end of the selection is scrolled out of the viewer.
  if (!anywhere && (last.bottom < bounds.top || last.top > bounds.bottom)) return null;
  // Just after the end of the selection, kept inside the viewer.
  const top = Math.min(Math.max(last.bottom + 4, bounds.top), bounds.bottom - BUTTON_SIZE);
  const left = Math.min(Math.max(last.right + 4, bounds.left), bounds.right - BUTTON_SIZE - 8);
  return { top, left, excerpt };
}

/** A check-mark button next to the user's selection in the viewer (§3.2). */
export function SelectionPopover({
  container,
  disabled,
  preparing = false,
  onExplain,
}: SelectionPopoverProps) {
  const [anchor, setAnchor] = useState<Anchor | null>(null);

  const update = useCallback(() => setAnchor(readSelection(container)), [container]);

  useEffect(() => {
    // Show once the selection is finished (mouse or keyboard); hide as soon as it collapses.
    const onSelectionChange = () => {
      const selection = document.getSelection();
      if (!selection || selection.isCollapsed) setAnchor(null);
    };
    document.addEventListener('selectionchange', onSelectionChange);
    document.addEventListener('mouseup', update);
    document.addEventListener('keyup', update);
    container?.addEventListener('scroll', update, { passive: true });
    window.addEventListener('resize', update);
    return () => {
      document.removeEventListener('selectionchange', onSelectionChange);
      document.removeEventListener('mouseup', update);
      document.removeEventListener('keyup', update);
      container?.removeEventListener('scroll', update);
      window.removeEventListener('resize', update);
    };
  }, [container, update]);

  if (!anchor) return null;
  return (
    <button
      type="button"
      className={styles.check}
      style={{ top: anchor.top, left: anchor.left }}
      disabled={disabled || preparing}
      title={preparing ? 'Preparing the selected text…' : 'Explain the selected text'}
      aria-label={preparing ? 'Preparing the selected text' : 'Explain the selected text'}
      // Keep the selection while clicking.
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => {
        // Read the selection again: pages it spans may have rendered their text since it ended.
        onExplain(readSelection(container, { anywhere: true })?.excerpt ?? anchor.excerpt);
        document.getSelection()?.removeAllRanges();
        setAnchor(null);
      }}
    >
      {preparing ? '…' : '✓'}
    </button>
  );
}
