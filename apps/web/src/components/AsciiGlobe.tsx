import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import {
  advanceView,
  dragView,
  INITIAL_GLOBE_VIEW,
  MONO_ASPECT,
  renderGlobe,
  type GlobeView,
  visibleGlobeRows,
} from '../lib/globe';
import { usePrefersReducedMotion } from '../lib/reducedMotion';
import styles from './AsciiGlobe.module.css';

/** Lines across the whole globe; its size on screen is set in CSS (AsciiGlobe.module.css). */
export const GLOBE_ROWS = 150;
const GLOBE_COLS = Math.round(GLOBE_ROWS * MONO_ASPECT);
/**
 * The part on screen (§13.4): the left two thirds, plus a little to spare for rounding, and the
 * lines from the globe's top (a third of the way down the window) to the bottom of the window,
 * measured once laid out (visibleGlobeRows). The rest is off the page, so it is never drawn.
 */
const CROP_COLS = Math.ceil((GLOBE_COLS * 2) / 3) + 2;
/** Lines drawn before the window has been measured: about the top half. */
const FALLBACK_ROWS = Math.ceil(GLOBE_ROWS / 2) + 2;

const frameFor = (view: GlobeView, rows: number) =>
  renderGlobe(view, { rows: GLOBE_ROWS, crop: { rows, cols: CROP_COLS } }).join('\n');

/**
 * The landing page's ASCII globe (§13.4): large, running off the bottom-right corner of the
 * page. It spins slowly and can be dragged to turn it; with reduced motion it only moves while
 * dragged. Decorative, so hidden from screen readers.
 */
export function AsciiGlobe() {
  const reducedMotion = usePrefersReducedMotion();
  const [frame, setFrame] = useState(() => frameFor(INITIAL_GLOBE_VIEW, FALLBACK_ROWS));
  const view = useRef<GlobeView>(INITIAL_GLOBE_VIEW);
  const rows = useRef(FALLBACK_ROWS);
  const linePx = useRef(0);
  const drag = useRef<{ x: number; y: number; id: number } | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const pre = useRef<HTMLPreElement>(null);

  const show = useCallback((next: GlobeView) => {
    if (next === view.current) return;
    view.current = next;
    setFrame(frameFor(next, rows.current));
  }, []);

  // Draw down to the bottom of the window, however tall it is; measured again when it resizes.
  useLayoutEffect(() => {
    const outer = box.current;
    const inner = pre.current;
    if (!outer || !inner) return;
    const measure = () => {
      linePx.current = parseFloat(getComputedStyle(inner).fontSize);
      const next = visibleGlobeRows(
        GLOBE_ROWS,
        outer.clientHeight - inner.offsetTop,
        linePx.current,
        FALLBACK_ROWS,
      );
      if (next === rows.current) return;
      rows.current = next;
      setFrame(frameFor(view.current, next));
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(outer);
    return () => observer.disconnect();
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
    <div ref={box} className={styles.globe} aria-hidden="true">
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
          // One line is linePx tall (line-height 1); the globe is GLOBE_ROWS lines across.
          show(
            dragView(
              view.current,
              e.clientX - from.x,
              e.clientY - from.y,
              (linePx.current * GLOBE_ROWS) / 2,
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
