/** Geometry for the tutorial's spotlight and text box (§12.3). All in viewport pixels. */

export interface Rect {
  top: number;
  left: number;
  width: number;
  height: number;
}

export interface Size {
  width: number;
  height: number;
}

/** Space between the spotlighted area and the edge of its hole. */
export const HOLE_PADDING = 6;
/** Space between the hole and the text box. */
export const BOX_GAP = 16;
/** The text box keeps this far from the viewport edges. */
export const VIEWPORT_MARGIN = 12;

/** The undimmed hole around `target`: padded, and clipped to the viewport. */
export function spotlightHole(target: Rect, viewport: Size, padding = HOLE_PADDING): Rect {
  const left = Math.max(0, target.left - padding);
  const top = Math.max(0, target.top - padding);
  const right = Math.min(viewport.width, target.left + target.width + padding);
  const bottom = Math.min(viewport.height, target.top + target.height + padding);
  return { top, left, width: Math.max(0, right - left), height: Math.max(0, bottom - top) };
}

export type BoxSide = 'right' | 'left' | 'below' | 'above' | 'inside' | 'center';

export interface BoxPlacement {
  top: number;
  left: number;
  side: BoxSide;
}

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(value, max));

/**
 * Where the text box goes: beside the hole (right, then left), else below or above it, so it never
 * covers the spotlighted area. A hole with no room around it (such as the document viewer, which
 * fills the middle of the screen) gets the box inside its bottom edge. No hole: centred.
 */
export function placeTextBox(hole: Rect | null, box: Size, viewport: Size): BoxPlacement {
  const m = VIEWPORT_MARGIN;
  const maxLeft = Math.max(m, viewport.width - box.width - m);
  const maxTop = Math.max(m, viewport.height - box.height - m);
  if (!hole) {
    return {
      side: 'center',
      left: clamp((viewport.width - box.width) / 2, m, maxLeft),
      top: clamp((viewport.height - box.height) / 2, m, maxTop),
    };
  }
  const right = hole.left + hole.width;
  const bottom = hole.top + hole.height;
  const fitsX = (left: number) => left >= m && left + box.width <= viewport.width - m;
  const fitsY = (top: number) => top >= m && top + box.height <= viewport.height - m;

  const besideTop = clamp(hole.top, m, maxTop);
  if (fitsX(right + BOX_GAP)) return { side: 'right', left: right + BOX_GAP, top: besideTop };
  const leftOf = hole.left - BOX_GAP - box.width;
  if (fitsX(leftOf)) return { side: 'left', left: leftOf, top: besideTop };

  const alignedLeft = clamp(hole.left, m, maxLeft);
  if (fitsY(bottom + BOX_GAP)) return { side: 'below', left: alignedLeft, top: bottom + BOX_GAP };
  const above = hole.top - BOX_GAP - box.height;
  if (fitsY(above)) return { side: 'above', left: alignedLeft, top: above };

  return {
    side: 'inside',
    left: clamp(hole.left + (hole.width - box.width) / 2, m, maxLeft),
    top: clamp(bottom - BOX_GAP - box.height, m, maxTop),
  };
}

export function sameRect(a: Rect | null, b: Rect | null): boolean {
  if (a === null || b === null) return a === b;
  return a.top === b.top && a.left === b.left && a.width === b.width && a.height === b.height;
}
