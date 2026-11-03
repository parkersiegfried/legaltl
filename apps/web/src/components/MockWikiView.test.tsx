import type { WikiIndexResponse } from '@legaltl/shared';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { describe, expect, it } from 'vitest';
import { UiError } from '../lib/api';
import { MockWikiView } from './MockWikiView';

const index: WikiIndexResponse = {
  dimensions: [
    {
      key: 'clause_type',
      label: 'Clause type',
      tags: [
        {
          key: 'severability',
          label: 'Severability',
          pages: [{ slug: 'sev', title: 'Severability' }],
        },
      ],
    },
  ],
  untagged: [{ slug: 'other', title: 'Another page' }],
};

const render = (state: Parameters<typeof MockWikiView>[0]['index']) =>
  renderToStaticMarkup(
    <MemoryRouter>
      <MockWikiView index={state} />
    </MemoryRouter>,
  );

describe('MockWikiView', () => {
  it('shows the live wiki index, grouped by dimension and tag, with no links', () => {
    const html = render({ status: 'ok', data: index });
    expect(html).toContain('data-tutorial-area="wiki"');
    expect(html).toContain('inert');
    expect(html).toContain('Clause type');
    expect(html).toContain('<li>Severability</li>');
    expect(html).toContain('<li>Another page</li>');
    expect(html).not.toContain('<a');
  });

  it('shows loading, empty, and error states', () => {
    expect(render({ status: 'loading' })).toContain('Loading…');
    expect(render({ status: 'ok', data: { dimensions: [], untagged: [] } })).toContain(
      'No pages have been published yet.',
    );
    const html = render({ status: 'error', error: new UiError('Down', 'INTERNAL_ERROR', 'r1') });
    expect(html).toContain('Down');
    expect(html).toContain('INTERNAL_ERROR');
  });
});
