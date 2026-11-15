import { isLand as worldIsLand } from './worldMask';

/**
 * The landing page's ASCII globe (§13.4) as pure functions: one frame of text for a view, and how
 * the view changes over time and with dragging.
 */
export interface GlobeView {
  /** The longitude at the centre of the globe, in radians. */
  rotation: number;
  /** How far the globe is tipped towards the viewer, in radians (north pole visible when > 0). */
  tilt: number;
}

export const INITIAL_GLOBE_VIEW: GlobeView = { rotation: -1.3, tilt: 0.4 };

/** One turn a minute, westward, like the Earth seen from space. */
export const SPIN_RADIANS_PER_MS = (2 * Math.PI) / 60_000;
export const MAX_TILT = 1.1;
/**
 * Light from in front, a little right and above: the part of the globe left on screen (its upper
 * left, §13.4) shades from bright in the middle to dim at the edge, rather than all one tone.
 */
const LIGHT = normalize([0.35, 0.3, 0.9]);
const LAND = ':-=+*#%@';
const SEA = '.';
const AMBIENT = 0.18;

function normalize([x, y, z]: number[]): [number, number, number] {
  const n = Math.hypot(x!, y!, z!);
  return [x! / n, y! / n, z! / n];
}

export interface GlobeFrameOptions {
  /** Lines of text. */
  rows: number;
  /** A character cell's height over its width; columns = round(rows × aspect). */
  aspect?: number;
  /**
   * Draw only this many lines and columns from the top left: the part left on screen when the
   * globe runs off the bottom and right of the page (§13.4). Defaults to the whole globe.
   */
  crop?: { rows: number; cols: number };
  /** For tests: what counts as land. Defaults to the Natural Earth bitmap. */
  isLand?: (latDeg: number, lonDeg: number) => boolean;
}

/**
 * How many of the globe's `rows` lines to draw when `visiblePx` of its height is on screen and
 * one line is `linePx` tall: enough to reach the bottom of the window, plus one to spare for
 * rounding, and never more than the whole globe (§13.4). With no size yet (before layout, or in
 * tests), `fallback` lines.
 */
export function visibleGlobeRows(
  rows: number,
  visiblePx: number,
  linePx: number,
  fallback: number,
): number {
  if (!(visiblePx > 0) || !(linePx > 0)) return Math.min(rows, fallback);
  return Math.min(rows, Math.ceil(visiblePx / linePx) + 1);
}

/** IBM Plex Mono at line-height 1: cells are 0.6em wide and 1em tall. */
export const MONO_ASPECT = 1 / 0.6;

/**
 * One frame: `rows` lines of equal length (or the `crop` of it). Land is shaded from dim to bright by the light; the
 * sea is a dot pattern; outside the globe is blank. Deterministic for a given view.
 */
export function renderGlobe(
  view: GlobeView,
  { rows, aspect = MONO_ASPECT, crop, isLand = worldIsLand }: GlobeFrameOptions,
): string[] {
  const cols = Math.round(rows * aspect);
  const shownRows = Math.min(rows, crop?.rows ?? rows);
  const shownCols = Math.min(cols, crop?.cols ?? cols);
  const radius = rows / 2;
  const sinT = Math.sin(view.tilt);
  const cosT = Math.cos(view.tilt);
  const lines: string[] = [];
  for (let r = 0; r < shownRows; r++) {
    let line = '';
    const y = (rows / 2 - r - 0.5) / radius;
    for (let c = 0; c < shownCols; c++) {
      const x = (c + 0.5 - cols / 2) / (radius * aspect);
      const d = x * x + y * y;
      if (d > 1) {
        line += ' ';
        continue;
      }
      const z = Math.sqrt(1 - d);
      // From the view back to the globe: undo the tilt (about the x axis), then the rotation.
      const gy = y * cosT + z * sinT;
      const gz = -y * sinT + z * cosT;
      const lat = Math.asin(Math.max(-1, Math.min(1, gy)));
      const lon = Math.atan2(x, gz) + view.rotation;
      if (!isLand((lat * 180) / Math.PI, (lon * 180) / Math.PI)) {
        line += SEA;
        continue;
      }
      const lit = Math.max(0, x * LIGHT[0] + y * LIGHT[1] + z * LIGHT[2]);
      const b = AMBIENT + (1 - AMBIENT) * lit;
      line += LAND[Math.min(LAND.length - 1, Math.floor(b * LAND.length))];
    }
    lines.push(line);
  }
  return lines;
}

/** The view after `dtMs` of time: it spins unless the user prefers reduced motion or is dragging. */
export function advanceView(
  view: GlobeView,
  dtMs: number,
  { reducedMotion, dragging }: { reducedMotion: boolean; dragging: boolean },
): GlobeView {
  if (reducedMotion || dragging || dtMs <= 0) return view;
  return { ...view, rotation: wrap(view.rotation - SPIN_RADIANS_PER_MS * dtMs) };
}

/**
 * The view after dragging by `dx`, `dy` pixels on a globe `radiusPx` pixels across: the surface
 * follows the pointer, and the tilt stops short of the poles.
 */
export function dragView(view: GlobeView, dx: number, dy: number, radiusPx: number): GlobeView {
  if (radiusPx <= 0) return view;
  return {
    rotation: wrap(view.rotation - dx / radiusPx),
    tilt: Math.max(-MAX_TILT, Math.min(MAX_TILT, view.tilt + dy / radiusPx)),
  };
}

function wrap(angle: number): number {
  const turn = 2 * Math.PI;
  return ((((angle + Math.PI) % turn) + turn) % turn) - Math.PI;
}
