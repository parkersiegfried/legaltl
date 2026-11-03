import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter, Route, Routes } from 'react-router';
import { describe, expect, it } from 'vitest';
import { CrashNotice, NotFound } from './NotFound';

describe('NotFound and CrashNotice', () => {
  it('an unknown address shows a not-found page with ways back', () => {
    const html = renderToStaticMarkup(
      <MemoryRouter initialEntries={['/no-such-page']}>
        <Routes>
          <Route path="/" element={<p>home</p>} />
          <Route path="*" element={<NotFound />} />
        </Routes>
      </MemoryRouter>,
    );
    expect(html).toContain('Page not found');
    expect(html).toContain('href="/translate"');
    expect(html).toContain('href="/wiki"');
  });

  it('a crash shows the error and how to recover instead of a blank page', () => {
    const html = renderToStaticMarkup(<CrashNotice error={new Error('boom')} />);
    expect(html).toContain('Something went wrong');
    expect(html).toContain('boom');
    expect(html).toContain('Reload the page');
  });
});
