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
    disclaimerMd: WIKI_DISCLAIMER,
    markdown: '## Body',
  },
};
const generated: QueryResponse = {
  requestId,
  action: 'generated',
  generated: { disclaimerMd: DISCLAIMER, markdown: 'Explanation', auditId: 7 },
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
  [
    generated,
    'chat',
    { chat: { kind: 'markdown', disclaimerMd: DISCLAIMER, markdown: 'Explanation' } },
  ],
  [redirect, 'highlight', { chat: { kind: 'message', markdown: LEGAL_ADVICE_REDIRECT_MESSAGE } }],
  [redirect, 'chat', { chat: { kind: 'message', markdown: LEGAL_ADVICE_REDIRECT_MESSAGE } }],
  [rickroll, 'highlight', { navigate: rickroll.url }],
  [rickroll, 'chat', { navigate: rickroll.url }],
];

describe('routeResult (§5.4)', () => {
  it.each(TABLE)('%# %o from %s', (response, source, expected) => {
    expect(routeResult(response, source)).toEqual(expected);
  });

  it('keeps the server-sent disclaimer with every wiki and generated target', () => {
    expect(routeResult(wiki, 'chat').sidebar?.disclaimerMd).toBe(WIKI_DISCLAIMER);
    expect(routeResult(wiki, 'highlight').sidebar?.disclaimerMd).toBe(WIKI_DISCLAIMER);
    expect(routeResult(generated, 'highlight').sidebar?.disclaimerMd).toBe(DISCLAIMER);
    const chat = routeResult(generated, 'chat').chat;
    expect(chat?.kind === 'markdown' && chat.disclaimerMd).toBe(DISCLAIMER);
  });

  it('keeps a null section anchor (page top)', () => {
    const top: QueryResponse = { ...wiki, wiki: { ...wiki.wiki, sectionAnchor: null } };
    expect(routeResult(top, 'highlight').sidebar).toMatchObject({ sectionAnchor: null });
  });
});
