import type { QueryResponse, QuerySource } from '@legaltl/shared';

/** What the right sidebar shows: Markdown with the disclaimer the server sent for it. */
export type SidebarContent =
  | {
      kind: 'wiki';
      slug: string;
      title: string;
      sectionAnchor: string | null;
      disclaimerMd: string;
      markdown: string;
      requestId: string;
    }
  | {
      kind: 'generated';
      disclaimerMd: string;
      markdown: string;
      auditId: number;
      requestId: string;
    };

/**
 * A chat entry produced by a query result: a one-line note, a generated explanation with its
 * disclaimer, or a redirect message (Markdown, no disclaimer).
 */
export type ResultChatEntry =
  | { kind: 'note'; text: string }
  | { kind: 'markdown'; disclaimerMd: string; markdown: string }
  | { kind: 'message'; markdown: string };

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
        : {
            chat: {
              kind: 'markdown',
              disclaimerMd: response.generated.disclaimerMd,
              markdown: response.generated.markdown,
            },
          };
    case 'redirect_message':
      return { chat: { kind: 'message', markdown: response.message } };
    case 'rickroll':
      return { navigate: response.url };
  }
}
