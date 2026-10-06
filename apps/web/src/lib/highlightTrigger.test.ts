import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { HighlightTrigger } from './highlightTrigger';

const DELAY = 1000;

let selected: string | null;
let sent: string[];
let held: boolean[];
let trigger: HighlightTrigger;

beforeEach(() => {
  vi.useFakeTimers();
  selected = null;
  sent = [];
  held = [];
  trigger = new HighlightTrigger({
    delayMs: DELAY,
    read: () => selected,
    send: (excerpt) => {
      sent.push(excerpt);
      // As the viewer does: the selection is cleared once sent.
      selected = null;
      trigger.selectionChanged();
    },
    onHeldChange: (h) => held.push(h),
  });
});

afterEach(() => {
  trigger.dispose();
  vi.useRealTimers();
});

/** A mouse drag that ends with `text` selected. */
function drag(text: string) {
  trigger.pointerDown();
  selected = text;
  trigger.selectionChanged();
  trigger.pointerUp();
}

describe('HighlightTrigger', () => {
  it('sends the selection one delay after the pointer is released, not before', () => {
    drag('This Agreement is severable.');
    vi.advanceTimersByTime(DELAY - 1);
    expect(sent).toEqual([]);
    vi.advanceTimersByTime(1);
    expect(sent).toEqual(['This Agreement is severable.']);
  });

  it('does not count time while the pointer is held down', () => {
    trigger.pointerDown();
    selected = 'The Tenant';
    trigger.selectionChanged();
    vi.advanceTimersByTime(5 * DELAY);
    selected = 'The Tenant shall pay rent';
    trigger.selectionChanged();
    vi.advanceTimersByTime(5 * DELAY);
    expect(sent).toEqual([]);
    trigger.pointerUp();
    vi.advanceTimersByTime(DELAY);
    expect(sent).toEqual(['The Tenant shall pay rent']);
  });

  it('restarts the delay when the selection changes again (keyboard)', () => {
    selected = 'The Tenant';
    trigger.selectionChanged();
    vi.advanceTimersByTime(800);
    selected = 'The Tenant shall';
    trigger.selectionChanged();
    vi.advanceTimersByTime(800);
    expect(sent).toEqual([]);
    vi.advanceTimersByTime(200);
    expect(sent).toEqual(['The Tenant shall']);
  });

  it('cancels when the selection is cleared before the delay passes', () => {
    drag('Governing law');
    vi.advanceTimersByTime(500);
    selected = null;
    trigger.selectionChanged();
    vi.advanceTimersByTime(5 * DELAY);
    expect(sent).toEqual([]);
  });

  it('cancels when a new drag starts before the delay passes', () => {
    drag('Governing law');
    vi.advanceTimersByTime(500);
    trigger.pointerDown();
    vi.advanceTimersByTime(5 * DELAY);
    expect(sent).toEqual([]);
  });

  it('ignores clicks and releases with nothing selected in the viewer', () => {
    trigger.pointerDown();
    trigger.pointerUp();
    trigger.selectionChanged();
    vi.advanceTimersByTime(5 * DELAY);
    expect(sent).toEqual([]);
    expect(held).toEqual([]);
  });

  it('sends each finished selection once', () => {
    selected = 'Indemnification';
    trigger.pointerUp();
    vi.advanceTimersByTime(DELAY);
    trigger.setBlocked(true);
    trigger.setBlocked(false);
    vi.advanceTimersByTime(5 * DELAY);
    expect(sent).toEqual(['Indemnification']);
  });

  it('holds a due selection while blocked and sends it, read again, when the block lifts', () => {
    trigger.setBlocked(true);
    drag('Section 4 begins');
    vi.advanceTimersByTime(DELAY);
    expect(sent).toEqual([]);
    expect(held).toEqual([true]);
    vi.advanceTimersByTime(10 * DELAY);
    // The pages in the selection finished rendering their text.
    selected = 'Section 4 begins and continues onto the next page.';
    trigger.setBlocked(false);
    expect(sent).toEqual(['Section 4 begins and continues onto the next page.']);
    expect(held).toEqual([true, false]);
  });

  it('does not send early when a block lifts before the delay passes', () => {
    trigger.setBlocked(true);
    drag('Termination');
    vi.advanceTimersByTime(500);
    trigger.setBlocked(false);
    expect(sent).toEqual([]);
    vi.advanceTimersByTime(500);
    expect(sent).toEqual(['Termination']);
    expect(held).toEqual([]);
  });

  it('restarts the delay when a held selection changes', () => {
    trigger.setBlocked(true);
    drag('Termination');
    vi.advanceTimersByTime(DELAY);
    drag('Termination for cause');
    expect(held).toEqual([true, false]);
    trigger.setBlocked(false);
    expect(sent).toEqual([]);
    vi.advanceTimersByTime(DELAY);
    expect(sent).toEqual(['Termination for cause']);
  });

  it('sends nothing once disposed', () => {
    drag('Assignment');
    trigger.dispose();
    vi.advanceTimersByTime(5 * DELAY);
    expect(sent).toEqual([]);
  });
});
