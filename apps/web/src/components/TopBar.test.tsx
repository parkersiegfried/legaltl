import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { describe, expect, it } from 'vitest';
import { activeTab, TopBar, type TabKey } from './TopBar';

const render = (path: string, translator = false) =>
  renderToStaticMarkup(
    <MemoryRouter initialEntries={[path]}>
      <TopBar translator={translator}>
        <button type="button">Open file…</button>
      </TopBar>
    </MemoryRouter>,
  );

describe('activeTab', () => {
  it.each<[string, TabKey | null]>([
    ['/', 'home'],
    ['/translate', 'translator'],
    ['/translate/', 'translator'],
    ['/tutorial', 'tutorial'],
    ['/wiki', 'wiki'],
    ['/wiki/sample-severability', 'wiki'],
    ['/wikipedia', null],
    ['/admin/pages', null],
    ['/nowhere', null],
  ])('marks %s as %s', (path, tab) => expect(activeTab(path)).toBe(tab));
});

describe('TopBar', () => {
  it('shows the four tabs in order, the current one marked', () => {
    const html = render('/wiki/sample-severability');
    const labels = [...html.matchAll(/<a [^>]*>([^<]+)<\/a>/g)].map((m) => m[1]);
    expect(labels).toEqual(['Home', 'Translator', 'Tutorial', 'Wiki']);
    expect(html).toMatch(/<a [^>]*aria-current="page"[^>]*>Wiki</);
    expect(html.match(/aria-current/g)).toHaveLength(1);
    expect(html).toContain('Open file…');
  });

  it('keeps the translator’s document: the wiki opens in a new tab', () => {
    const html = render('/translate', true);
    expect(html).toMatch(/<a href="\/wiki"[^>]*target="_blank"[^>]*>Wiki</);
    expect(html).toMatch(/<a href="\/"(?![^>]*target)[^>]*>Home</);
    expect(html).toMatch(/aria-current="page"[^>]*>Translator</);
  });

  it('opens every tab in place elsewhere', () => {
    expect(render('/')).not.toContain('target="_blank"');
  });
});
