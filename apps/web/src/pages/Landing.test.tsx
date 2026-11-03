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

  it('leaves out an empty intro and footer', () => {
    const html = render({ ...DEFAULT_SITE_CONTENT.landing, introMd: '', footerMd: ' ' });
    expect(html).not.toContain('<footer');
    expect(html).not.toContain('[LANDING_INTRO]');
  });
});
