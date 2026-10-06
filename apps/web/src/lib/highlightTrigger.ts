export interface HighlightTriggerOptions {
  /** How long a finished selection must stay unchanged before it is sent. */
  delayMs: number;
  /** The excerpt currently selected in the viewer, or null when nothing there is selected. */
  read: () => string | null;
  send: (excerpt: string) => void;
  /** The delay has passed but sending waits for `setBlocked(false)`. */
  onHeldChange?: (held: boolean) => void;
}

/**
 * Sends a highlight once the user has finished selecting (§3.2): `delayMs` after the pointer is
 * released or the selection last changed, whichever is later. Time with the pointer held down
 * (a drag in progress) does not count. While blocked (another request runs, or pages in the
 * selection are still rendering their text) a due selection is held and sent as soon as the block
 * lifts, reading the selection again so it carries all of its text. Each finished selection is
 * sent at most once.
 */
export class HighlightTrigger {
  private readonly options: HighlightTriggerOptions;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private pointerIsDown = false;
  private blocked = false;
  private due = false;

  constructor(options: HighlightTriggerOptions) {
    this.options = options;
  }

  pointerDown(): void {
    this.pointerIsDown = true;
    this.cancel();
  }

  pointerUp(): void {
    this.pointerIsDown = false;
    this.restart();
  }

  selectionChanged(): void {
    if (this.pointerIsDown) this.cancel();
    else this.restart();
  }

  setBlocked(blocked: boolean): void {
    this.blocked = blocked;
    if (!blocked && this.due) this.fire();
  }

  dispose(): void {
    this.cancel();
  }

  private restart(): void {
    this.cancel();
    if (this.options.read() === null) return;
    this.timer = setTimeout(() => {
      this.timer = null;
      if (this.blocked) this.setDue(true);
      else this.fire();
    }, this.options.delayMs);
  }

  private cancel(): void {
    if (this.timer !== null) clearTimeout(this.timer);
    this.timer = null;
    this.setDue(false);
  }

  private fire(): void {
    this.setDue(false);
    const excerpt = this.options.read();
    if (excerpt !== null) this.options.send(excerpt);
  }

  private setDue(due: boolean): void {
    if (this.due === due) return;
    this.due = due;
    this.options.onHeldChange?.(due);
  }
}
