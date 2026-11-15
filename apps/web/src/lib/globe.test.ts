import { describe, expect, it } from 'vitest';
import {
  advanceView,
  dragView,
  INITIAL_GLOBE_VIEW,
  MAX_TILT,
  renderGlobe,
  SPIN_RADIANS_PER_MS,
  visibleGlobeRows,
} from './globe';
import { isLand } from './worldMask';

describe('worldMask', () => {
  it.each<[string, number, number, boolean]>([
    ['central Africa', 0, 20, true],
    ['the middle of the Pacific', 0, -150, false],
    ['Brazil', -10, -50, true],
    ['the Atlantic', 30, -40, false],
    ['the South Pole', -90, 0, true],
    ['a longitude past 180°', 0, 20 + 360, true],
  ])('knows %s', (_name, lat, lon, land) => expect(isLand(lat, lon)).toBe(land));
});

describe('renderGlobe', () => {
  const frame = (view = INITIAL_GLOBE_VIEW, rows = 30) => renderGlobe(view, { rows });

  it('is `rows` lines of round(rows × aspect) characters', () => {
    for (const rows of [10, 24, 31]) {
      const lines = renderGlobe(INITIAL_GLOBE_VIEW, { rows, aspect: 2 });
      expect(lines).toHaveLength(rows);
      expect(new Set(lines.map((l) => l.length))).toEqual(new Set([rows * 2]));
    }
    expect(frame()[0]).toHaveLength(Math.round(30 / 0.6));
  });

  it('is blank outside the globe and drawn inside it', () => {
    const lines = frame();
    expect(lines[0]!.startsWith('     ')).toBe(true);
    expect(lines.at(-1)!.endsWith('     ')).toBe(true);
    expect(lines[15]!.trim().length).toBeGreaterThan(40);
  });

  it('draws only the top-left crop, matching the same part of the whole frame', () => {
    const whole = renderGlobe(INITIAL_GLOBE_VIEW, { rows: 60 });
    const crop = renderGlobe(INITIAL_GLOBE_VIEW, { rows: 60, crop: { rows: 21, cols: 67 } });
    expect(crop).toHaveLength(21);
    expect(crop).toEqual(whole.slice(0, 21).map((line) => line.slice(0, 67)));
    expect(renderGlobe(INITIAL_GLOBE_VIEW, { rows: 10, crop: { rows: 99, cols: 99 } })).toEqual(
      renderGlobe(INITIAL_GLOBE_VIEW, { rows: 10 }),
    );
  });

  it('is the same for the same view', () => {
    expect(frame()).toEqual(frame());
  });

  it('changes with rotation and with tilt', () => {
    const base = frame().join('\n');
    expect(frame({ ...INITIAL_GLOBE_VIEW, rotation: 1 }).join('\n')).not.toBe(base);
    expect(frame({ ...INITIAL_GLOBE_VIEW, tilt: -0.4 }).join('\n')).not.toBe(base);
  });

  it('draws land and sea from the mask it is given', () => {
    const allSea = renderGlobe(INITIAL_GLOBE_VIEW, { rows: 12, isLand: () => false }).join('');
    expect(allSea.replace(/[ .]/g, '')).toBe('');
    const allLand = renderGlobe(INITIAL_GLOBE_VIEW, { rows: 12, isLand: () => true }).join('');
    expect(allLand).not.toContain('.');
  });

  it('shades land brighter facing the light (front) than at the edge', () => {
    const lines = renderGlobe(
      { rotation: 0, tilt: 0 },
      { rows: 20, aspect: 2, isLand: () => true },
    );
    const ramp = ':-=+*#%@';
    const at = (r: number, c: number) => ramp.indexOf(lines[r]![c]!);
    expect(at(9, 22)).toBeGreaterThan(at(2, 8));
  });

  it('keeps only plain ASCII', () => {
    expect(frame().join('')).toMatch(/^[ .:\-=+*#%@]*$/);
  });
});

describe('advanceView', () => {
  const still = { reducedMotion: false, dragging: false };

  it('spins slowly on its own', () => {
    const next = advanceView(INITIAL_GLOBE_VIEW, 1000, still);
    expect(next.rotation).toBeCloseTo(INITIAL_GLOBE_VIEW.rotation - SPIN_RADIANS_PER_MS * 1000);
    expect(next.tilt).toBe(INITIAL_GLOBE_VIEW.tilt);
  });

  it('does not spin on its own with reduced motion', () => {
    expect(advanceView(INITIAL_GLOBE_VIEW, 5000, { ...still, reducedMotion: true })).toBe(
      INITIAL_GLOBE_VIEW,
    );
  });

  it('does not spin while being dragged', () => {
    expect(advanceView(INITIAL_GLOBE_VIEW, 5000, { ...still, dragging: true })).toBe(
      INITIAL_GLOBE_VIEW,
    );
  });

  it('keeps the rotation within one turn', () => {
    const next = advanceView({ rotation: -Math.PI + 0.001, tilt: 0 }, 1000, still);
    expect(next.rotation).toBeGreaterThan(0);
    expect(next.rotation).toBeLessThanOrEqual(Math.PI);
  });
});

describe('dragView', () => {
  it('turns with a horizontal drag and tips with a vertical one, even with reduced motion', () => {
    const next = dragView({ rotation: 0, tilt: 0 }, 50, 20, 100);
    expect(next.rotation).toBeCloseTo(-0.5);
    expect(next.tilt).toBeCloseTo(0.2);
  });

  it('stops tipping short of the poles', () => {
    expect(dragView({ rotation: 0, tilt: 0 }, 0, 10_000, 100).tilt).toBe(MAX_TILT);
    expect(dragView({ rotation: 0, tilt: 0 }, 0, -10_000, 100).tilt).toBe(-MAX_TILT);
  });

  it('ignores a globe with no size yet', () => {
    const view = { rotation: 1, tilt: 0.2 };
    expect(dragView(view, 10, 10, 0)).toBe(view);
  });
});

describe('visibleGlobeRows', () => {
  it('draws down to the bottom of the window, plus one line for rounding', () => {
    // 600px of a globe whose lines are 8.8px tall: 68.2 lines, so 69, plus one.
    expect(visibleGlobeRows(150, 600, 8.8, 76)).toBe(70);
  });

  it('never draws more than the whole globe', () => {
    expect(visibleGlobeRows(150, 5000, 4, 76)).toBe(150);
  });

  it('falls back before layout gives it a size', () => {
    expect(visibleGlobeRows(150, 0, 8.8, 76)).toBe(76);
    expect(visibleGlobeRows(150, 600, 0, 76)).toBe(76);
    expect(visibleGlobeRows(150, Number.NaN, 8.8, 200)).toBe(150);
  });
});
