import { describe, expect, it } from 'vitest';
import type { ChatEntry } from '../components/ChatPanel';
import { chatWindowReducer, initialChatWindow, type ChatWindowState } from './chatWindow';

const open: ChatWindowState = { open: true };
const collapsed: ChatWindowState = { open: false };
const added = (...kinds: ChatEntry['kind'][]) => ({ type: 'entriesAdded' as const, kinds });

describe('chatWindowReducer', () => {
  it('starts open with no document and collapsed with one', () => {
    expect(initialChatWindow({ hasDocument: false })).toEqual(open);
    expect(initialChatWindow({ hasDocument: true })).toEqual(collapsed);
  });

  it('toggles both ways', () => {
    expect(chatWindowReducer(open, { type: 'toggle' })).toEqual(collapsed);
    expect(chatWindowReducer(collapsed, { type: 'toggle' })).toEqual(open);
  });

  it('collapses when a document is opened, and stays collapsed for a replacement', () => {
    expect(chatWindowReducer(open, { type: 'documentOpened' })).toEqual(collapsed);
    expect(chatWindowReducer(collapsed, { type: 'documentOpened' })).toBe(collapsed);
  });

  it.each<ChatEntry['kind']>(['markdown', 'message', 'error'])(
    'opens when a %s entry arrives while collapsed',
    (kind) => {
      expect(chatWindowReducer(collapsed, added(kind))).toEqual(open);
      expect(chatWindowReducer(collapsed, added('user', kind))).toEqual(open);
    },
  );

  it.each<ChatEntry['kind']>(['user', 'note', 'status'])(
    'stays collapsed when only a %s entry arrives',
    (kind) => {
      expect(chatWindowReducer(collapsed, added(kind))).toBe(collapsed);
    },
  );

  it('leaves an open window open whatever arrives', () => {
    for (const kind of ['markdown', 'note', 'status'] as const) {
      expect(chatWindowReducer(open, added(kind))).toBe(open);
    }
    expect(chatWindowReducer(open, added())).toBe(open);
  });
});
