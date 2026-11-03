import { describe, expect, it } from 'vitest';
import {
  BOX_GAP,
  HOLE_PADDING,
  placeTextBox,
  sameRect,
  spotlightHole,
  VIEWPORT_MARGIN,
  type Rect,
} from './spotlight';

const viewport = { width: 1280, height: 800 };
const box = { width: 352, height: 220 };
// The translator's columns at 1280 px: chat, viewer, sidebar.
const chat: Rect = { top: 0, left: 0, width: 176, height: 800 };
const viewer: Rect = { top: 0, left: 176, width: 824, height: 800 };
const sidebar: Rect = { top: 0, left: 1000, width: 280, height: 800 };

const inside = (r: { top: number; left: number }) =>
  r.left >= VIEWPORT_MARGIN &&
  r.top >= VIEWPORT_MARGIN &&
  r.left + box.width <= viewport.width - VIEWPORT_MARGIN &&
  r.top + box.height <= viewport.height - VIEWPORT_MARGIN;

const overlaps = (a: Rect, b: { top: number; left: number }) =>
  b.left < a.left + a.width &&
  b.left + box.width > a.left &&
  b.top < a.top + a.height &&
  b.top + box.height > a.top;

describe('spotlightHole', () => {
  it('pads the target', () => {
    expect(spotlightHole({ top: 100, left: 200, width: 50, height: 40 }, viewport)).toEqual({
      top: 100 - HOLE_PADDING,
      left: 200 - HOLE_PADDING,
      width: 50 + 2 * HOLE_PADDING,
      height: 40 + 2 * HOLE_PADDING,
    });
  });

  it('is clipped to the viewport', () => {
    expect(spotlightHole(chat, viewport)).toEqual({ top: 0, left: 0, width: 182, height: 800 });
    expect(spotlightHole(sidebar, viewport)).toEqual({
      top: 0,
      left: 994,
      width: 286,
      height: 800,
    });
  });

  it('is empty for a target outside the viewport', () => {
    const hole = spotlightHole({ top: 900, left: 0, width: 100, height: 100 }, viewport);
    expect(hole.height).toBe(0);
  });
});

describe('placeTextBox', () => {
  it('centres the box when nothing is spotlighted', () => {
    expect(placeTextBox(null, box, viewport)).toEqual({ side: 'center', left: 464, top: 290 });
  });

  it('puts the box to the right of the chat column', () => {
    const hole = spotlightHole(chat, viewport);
    const place = placeTextBox(hole, box, viewport);
    expect(place).toEqual({ side: 'right', left: 182 + BOX_GAP, top: VIEWPORT_MARGIN });
    expect(overlaps(hole, place)).toBe(false);
  });

  it('puts the box to the left of the sidebar', () => {
    const hole = spotlightHole(sidebar, viewport);
    const place = placeTextBox(hole, box, viewport);
    expect(place.side).toBe('left');
    expect(place.left).toBe(994 - BOX_GAP - box.width);
    expect(overlaps(hole, place)).toBe(false);
  });

  it('puts the box below or above a short area', () => {
    const below = placeTextBox({ top: 100, left: 300, width: 900, height: 100 }, box, viewport);
    expect(below).toEqual({ side: 'below', left: 300, top: 200 + BOX_GAP });
    const above = placeTextBox({ top: 500, left: 300, width: 900, height: 290 }, box, viewport);
    expect(above).toEqual({ side: 'above', left: 300, top: 500 - BOX_GAP - box.height });
  });

  it('puts the box inside the bottom of an area with no room around it (the viewer)', () => {
    const hole = spotlightHole(viewer, viewport);
    const place = placeTextBox(hole, box, viewport);
    expect(place.side).toBe('inside');
    expect(place.top).toBe(800 - BOX_GAP - box.height);
    expect(place.left + box.width / 2).toBeCloseTo(hole.left + hole.width / 2);
  });

  it.each([
    ['nothing', null],
    ['the chat', chat],
    ['the viewer', viewer],
    ['the sidebar', sidebar],
    ['a corner', { top: 780, left: 1270, width: 10, height: 10 }],
  ])('keeps the box on screen for %s', (_name, target) => {
    const hole = target && spotlightHole(target, viewport);
    expect(inside(placeTextBox(hole, box, viewport))).toBe(true);
  });

  it('keeps the box at the margin in a viewport smaller than the box', () => {
    const tiny = { width: 300, height: 200 };
    expect(placeTextBox(null, box, tiny)).toMatchObject({
      left: VIEWPORT_MARGIN,
      top: VIEWPORT_MARGIN,
    });
  });
});

describe('sameRect', () => {
  it('compares by value', () => {
    expect(sameRect(chat, { ...chat })).toBe(true);
    expect(sameRect(chat, viewer)).toBe(false);
    expect(sameRect(null, null)).toBe(true);
    expect(sameRect(chat, null)).toBe(false);
  });
});
