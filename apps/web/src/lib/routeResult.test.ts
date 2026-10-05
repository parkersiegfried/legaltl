import {
  DISCLAIMER,
  LEGAL_ADVICE_REDIRECT_MESSAGE,
  WIKI_DISCLAIMER,
  type QueryResponse,
  type QuerySource,
} from '@legaltl/shared';
import { describe, expect, it } from 'vitest';
import { routeResult, type UiTargets } from './routeResult';

const requestId = 'req-1';
const wiki: QueryResponse = {
  requestId,
  action: 'wiki',
  wiki: {
    slug: 'sample-severability',
    title: '[SAMPLE] Severability',
    sectionAnchor: 'severability-in-employment-contracts',
    markdown: `${WIKI_DISCLAIMER}\n\n## Body`,
  },
};
const generated: QueryResponse = {
  requestId,
  action: 'generated',
  generated: { markdown: `${DISCLAIMER}\n\nExplanation`, auditId: 7 },
};
const redirect: QueryResponse = {
  requestId,
  action: 'redirect_message',
  message: LEGAL_ADVICE_REDIRECT_MESSAGE,
};
const rickroll: QueryResponse = {
  requestId,
  action: 'rickroll',
  url: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ',
};

const wikiSidebar = { kind: 'wiki', ...wiki.wiki, requestId } as const;
const generatedSidebar = { kind: 'generated', ...generated.generated, requestId } as const;

// Every row of the §5.4 table: (action, source) -> display targets.
const TABLE: [QueryResponse, QuerySource, UiTargets][] = [
  [wiki, 'highlight', { sidebar: wikiSidebar }],
  [
    wiki,
    'chat',
    { sidebar: wikiSidebar, chat: { kind: 'note', text: 'Opened: [SAMPLE] Severability.' } },
  ],
  [generated, 'highlight', { sidebar: generatedSidebar }],
  [generated, 'chat', { chat: { kind: 'markdown', markdown: generated.generated.markdown } }],
  [redirect, 'highlight', { chat: { kind: 'message', text: LEGAL_ADVICE_REDIRECT_MESSAGE } }],
  [redirect, 'chat', { chat: { kind: 'message', text: LEGAL_ADVICE_REDIRECT_MESSAGE } }],
  [rickroll, 'highlight', { navigate: rickroll.url }],
  [rickroll, 'chat', { navigate: rickroll.url }],
];

describe('routeResult (§5.4)', () => {
  it.each(TABLE)('%# %o from %s', (response, source, expected) => {
    expect(routeResult(response, source)).toEqual(expected);
  });

  it('keeps the server-inserted disclaimer in every markdown target', () => {
    expect(routeResult(wiki, 'chat').sidebar?.markdown.startsWith(WIKI_DISCLAIMER)).toBe(true);
    expect(routeResult(generated, 'highlight').sidebar?.markdown.startsWith(DISCLAIMER)).toBe(true);
    const chat = routeResult(generated, 'chat').chat;
    expect(chat?.kind === 'markdown' && chat.markdown.startsWith(DISCLAIMER)).toBe(true);
  });

  it('keeps a null section anchor (page top)', () => {
    const top: QueryResponse = { ...wiki, wiki: { ...wiki.wiki, sectionAnchor: null } };
    expect(routeResult(top, 'highlight').sidebar).toMatchObject({ sectionAnchor: null });
  });
});
