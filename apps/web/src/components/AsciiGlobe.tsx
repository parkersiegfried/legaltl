import { useCallback, useEffect, useRef, useState } from 'react';
import {
  advanceView,
  dragView,
  INITIAL_GLOBE_VIEW,
  MONO_ASPECT,
  renderGlobe,
  type GlobeView,
} from '../lib/globe';
import { usePrefersReducedMotion } from '../lib/reducedMotion';
import styles from './AsciiGlobe.module.css';

/** Lines across the whole globe; its size on screen is set in CSS (AsciiGlobe.module.css). */
export const GLOBE_ROWS = 150;
const GLOBE_COLS = Math.round(GLOBE_ROWS * MONO_ASPECT);
/**
 * The part on screen (§13.4): about the top third and the left two thirds, plus a little to spare
 * for rounding. The rest is off the bottom and right of the page, so it is never drawn.
 */
const CROP = { rows: Math.ceil(GLOBE_ROWS / 3) + 2, cols: Math.ceil((GLOBE_COLS * 2) / 3) + 2 };

const frameFor = (view: GlobeView) =>
  renderGlobe(view, { rows: GLOBE_ROWS, crop: CROP }).join('\n');

/**
 * The landing page's ASCII globe (§13.4): large, running off the bottom-right corner of the
 * page. It spins slowly and can be dragged to turn it; with reduced motion it only moves while
 * dragged. Decorative, so hidden from screen readers.
 */
export function AsciiGlobe() {
  const reducedMotion = usePrefersReducedMotion();
  const [frame, setFrame] = useState(() => frameFor(INITIAL_GLOBE_VIEW));
  const view = useRef<GlobeView>(INITIAL_GLOBE_VIEW);
  const drag = useRef<{ x: number; y: number; id: number } | null>(null);
  const pre = useRef<HTMLPreElement>(null);

  const show = useCallback((next: GlobeView) => {
    if (next === view.current) return;
    view.current = next;
    setFrame(frameFor(next));
  }, []);

  useEffect(() => {
    if (reducedMotion) return;
    let last = performance.now();
    let id = requestAnimationFrame(function tick(now) {
      show(
        advanceView(view.current, now - last, { reducedMotion, dragging: drag.current !== null }),
      );
      last = now;
      id = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(id);
  }, [reducedMotion, show]);

  const end = (e: React.PointerEvent) => {
    if (drag.current?.id === e.pointerId) drag.current = null;
  };

  return (
    <div className={styles.globe} aria-hidden="true">
      <pre
        ref={pre}
        className={styles.frame}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          drag.current = { x: e.clientX, y: e.clientY, id: e.pointerId };
        }}
        onPointerMove={(e) => {
          const from = drag.current;
          if (!from || from.id !== e.pointerId) return;
          // One line is (height / lines drawn) pixels; the globe is GLOBE_ROWS lines across.
          const linePx = (pre.current?.offsetHeight ?? 0) / CROP.rows;
          show(
            dragView(
              view.current,
              e.clientX - from.x,
              e.clientY - from.y,
              (linePx * GLOBE_ROWS) / 2,
            ),
          );
          drag.current = { ...from, x: e.clientX, y: e.clientY };
        }}
        onPointerUp={end}
        onPointerCancel={end}
      >
        {frame}
      </pre>
      <span className={styles.hint}>↙ drag me</span>
    </div>
  );
}
