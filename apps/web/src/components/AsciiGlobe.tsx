import { useCallback, useEffect, useRef, useState } from 'react';
import {
  advanceView,
  dragView,
  INITIAL_GLOBE_VIEW,
  renderGlobe,
  type GlobeView,
} from '../lib/globe';
import { usePrefersReducedMotion } from '../lib/reducedMotion';
import styles from './AsciiGlobe.module.css';

const ROWS = 34;

/**
 * The landing page's ASCII globe (§13.4): it spins slowly and can be dragged to turn it. With
 * reduced motion it only moves while dragged. Decorative, so hidden from screen readers.
 */
export function AsciiGlobe() {
  const reducedMotion = usePrefersReducedMotion();
  const [frame, setFrame] = useState(() => renderGlobe(INITIAL_GLOBE_VIEW, { rows: ROWS }));
  const view = useRef<GlobeView>(INITIAL_GLOBE_VIEW);
  const drag = useRef<{ x: number; y: number; id: number } | null>(null);
  const pre = useRef<HTMLPreElement>(null);

  const show = useCallback((next: GlobeView) => {
    if (next === view.current) return;
    view.current = next;
    setFrame(renderGlobe(next, { rows: ROWS }));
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
          const radiusPx = (pre.current?.offsetHeight ?? 0) / 2;
          show(dragView(view.current, e.clientX - from.x, e.clientY - from.y, radiusPx));
          drag.current = { ...from, x: e.clientX, y: e.clientY };
        }}
        onPointerUp={end}
        onPointerCancel={end}
      >
        {frame.join('\n')}
      </pre>
      <span className={styles.hint}>↖ drag me</span>
    </div>
  );
}
