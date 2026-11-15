import type { ChatEntry } from '../components/ChatPanel';

/**
 * Whether the floating chat window is open or collapsed (§13.2), as a pure reducer:
 * - it starts open when no document is loaded
 * - opening a document (including a replacement) collapses it
 * - an answer, a redirect message, or an error in the chat opens it; other entries (the user's
 *   own question, "Opened: …" notes, status lines) leave it as it is
 * - the user can open or collapse it at any time
 */
export interface ChatWindowState {
  open: boolean;
}

export type ChatWindowEvent =
  | { type: 'toggle' }
  | { type: 'documentOpened' }
  | { type: 'entriesAdded'; kinds: readonly ChatEntry['kind'][] };

/** Chat entries that open a collapsed window: answers, redirect messages, and errors. */
export const OPENING_KINDS: ReadonlySet<ChatEntry['kind']> = new Set([
  'markdown',
  'message',
  'error',
]);

export const initialChatWindow = ({ hasDocument }: { hasDocument: boolean }): ChatWindowState => ({
  open: !hasDocument,
});

export function chatWindowReducer(state: ChatWindowState, event: ChatWindowEvent): ChatWindowState {
  switch (event.type) {
    case 'toggle':
      return { open: !state.open };
    case 'documentOpened':
      return state.open ? { open: false } : state;
    case 'entriesAdded':
      return !state.open && event.kinds.some((k) => OPENING_KINDS.has(k)) ? { open: true } : state;
  }
}
