import type { QueryResponse, QuerySource } from '@legaltl/shared';

/** What the right sidebar shows. Markdown already starts with its disclaimer. */
export type SidebarContent =
  | {
      kind: 'wiki';
      slug: string;
      title: string;
      sectionAnchor: string | null;
      markdown: string;
      requestId: string;
    }
  | { kind: 'generated'; markdown: string; auditId: number; requestId: string };

/** A chat entry produced by a query result. */
export type ResultChatEntry =
  | { kind: 'note'; text: string }
  | { kind: 'markdown'; markdown: string }
  | { kind: 'message'; text: string };

export interface UiTargets {
  sidebar?: SidebarContent;
  chat?: ResultChatEntry;
  /** Leave the app: the client calls `window.location.assign(navigate)`. */
  navigate?: string;
}

/**
 * Where a query result is shown (§5.4):
 *
 * | action           | highlight     | chat                  |
 * | ---------------- | ------------- | --------------------- |
 * | wiki             | sidebar       | sidebar + chat note   |
 * | generated        | sidebar       | chat                  |
 * | redirect_message | chat          | chat                  |
 * | rickroll         | navigate away | navigate away         |
 */
export function routeResult(response: QueryResponse, source: QuerySource): UiTargets {
  const { requestId } = response;
  switch (response.action) {
    case 'wiki': {
      const sidebar: SidebarContent = { kind: 'wiki', ...response.wiki, requestId };
      return source === 'chat'
        ? { sidebar, chat: { kind: 'note', text: `Opened: ${response.wiki.title}.` } }
        : { sidebar };
    }
    case 'generated':
      return source === 'highlight'
        ? { sidebar: { kind: 'generated', ...response.generated, requestId } }
        : { chat: { kind: 'markdown', markdown: response.generated.markdown } };
    case 'redirect_message':
      return { chat: { kind: 'message', text: response.message } };
    case 'rickroll':
      return { navigate: response.url };
  }
}
