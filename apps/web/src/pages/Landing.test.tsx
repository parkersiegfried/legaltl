import { DEFAULT_SITE_CONTENT, type LandingContent } from '@legaltl/shared';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { describe, expect, it } from 'vitest';
import { LandingView } from './Landing';

const render = (landing: LandingContent) =>
  renderToStaticMarkup(
    <MemoryRouter>
      <LandingView landing={landing} />
    </MemoryRouter>,
  );

describe('LandingView', () => {
  it('shows the placeholders before an admin saves, with both ways in', () => {
    const html = render(DEFAULT_SITE_CONTENT.landing);
    expect(html).toContain('<h1');
    expect(html).toContain('[LANDING_HEADLINE]');
    expect(html).toContain('[LANDING_INTRO]');
    expect(html).toContain('[LANDING_FOOTER]');
    expect(html).toMatch(/href="\/translate"[^>]*>\[LANDING_TRANSLATOR_BUTTON\]</);
    expect(html).toMatch(/href="\/tutorial"[^>]*>\[LANDING_TUTORIAL_BUTTON\]</);
  });

  it('renders the intro and footer as sanitized Markdown', () => {
    const html = render({
      ...DEFAULT_SITE_CONTENT.landing,
      introMd: 'Plain **English** for contracts.<script>alert(1)</script>',
      footerMd: 'Educational only. See the [wiki](/wiki).',
    });
    expect(html).toContain('<strong>English</strong>');
    expect(html).not.toContain('<script');
    expect(html).toContain('href="/wiki"');
  });

  it('hides the third button until both its label and link are set', () => {
    const count = (html: string) => html.match(/<a /g)?.length;
    expect(count(render(DEFAULT_SITE_CONTENT.landing))).toBe(2);
    expect(
      count(
        render({ ...DEFAULT_SITE_CONTENT.landing, thirdButtonLabel: 'Wiki', thirdButtonLink: '' }),
      ),
    ).toBe(2);
  });

  it('opens an app path in place and another site in a new tab', () => {
    const inApp = render({
      ...DEFAULT_SITE_CONTENT.landing,
      thirdButtonLabel: 'Browse the wiki',
      thirdButtonLink: '/wiki',
    });
    expect(inApp).toMatch(/<a [^>]*href="\/wiki"[^>]*>Browse the wiki</);
    expect(inApp).not.toContain('target="_blank"');

    const external = render({
      ...DEFAULT_SITE_CONTENT.landing,
      thirdButtonLabel: 'Our clinic',
      thirdButtonLink: 'https://example.com/clinic',
    });
    expect(external).toMatch(
      /<a href="https:\/\/example.com\/clinic" target="_blank" rel="noopener noreferrer"[^>]*>Our clinic</,
    );
  });

  it('shows `*text*` in the headline as accent words, with no HTML passing through', () => {
    const html = render({
      ...DEFAULT_SITE_CONTENT.landing,
      headline: 'Contracts in *plain* English <img src=x onerror=alert(1)>',
    });
    expect(html).toMatch(/<h1[^>]*>Contracts in <em class="[^"]*">plain<\/em> English &lt;img/);
    expect(html).not.toContain('<img');
  });

  it('shows the globe, hidden from screen readers', () => {
    const html = render(DEFAULT_SITE_CONTENT.landing);
    expect(html).toMatch(/<div class="[^"]*" aria-hidden="true"><pre/);
    expect(html).toMatch(/<pre[^>]*>[ .:\-=+*#%@\n]+<\/pre>/);
  });

  it('leaves out an empty intro and footer', () => {
    const html = render({ ...DEFAULT_SITE_CONTENT.landing, introMd: '', footerMd: ' ' });
    expect(html).not.toContain('<footer');
    expect(html).not.toContain('[LANDING_INTRO]');
  });
});
