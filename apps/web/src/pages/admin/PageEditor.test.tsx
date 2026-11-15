import type { AdminPage, AdminVocabulary } from '@legaltl/shared';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router';
import { describe, expect, it } from 'vitest';
import { EditorForm } from './PageEditor';

const vocabulary: AdminVocabulary = {
  dimensions: [
    {
      id: 1,
      key: 'contract_type',
      label: 'Contract type',
      tags: [
        {
          id: 1,
          key: 'lease',
          label: 'Lease',
          description: '',
          usage: { pages: [], sections: [] },
        },
      ],
    },
  ],
};

const page = (patch: Partial<AdminPage> = {}): AdminPage => ({
  id: 7,
  slug: 'ctor',
  title: 'Ctor',
  scope: 'clause',
  status: 'published',
  bodyMd: '## Constructor\n\nText.\n\n## To String\n\nText.\n\n## Valueof\n\nText.',
  tags: [],
  sectionTags: {},
  sourceAuditId: null,
  createdAt: 0,
  updatedAt: 0,
  ...patch,
});

const render = (props: { page: AdminPage | null }, state?: unknown) =>
  renderToStaticMarkup(
    <MemoryRouter initialEntries={[{ pathname: '/admin/pages/7', state }]}>
      <EditorForm page={props.page} vocabulary={vocabulary} wikiDisclaimerMd={WIKI_NOTICE} />
    </MemoryRouter>,
  );

const WIKI_NOTICE = 'Edited **wiki** disclaimer.';

describe('EditorForm', () => {
  it('shows the current wiki disclaimer above the preview', () => {
    expect(render({ page: page() })).toContain('Edited <strong>wiki</strong> disclaimer.');
  });

  it('renders sections whose anchors are names of object properties', () => {
    const html = render({ page: page() });
    expect(html).toContain('#constructor');
    expect(html).toContain('#to-string');
    const tagged = render({
      page: page({ sectionTags: { constructor: ['contract_type:lease'] } }),
    });
    expect(tagged).toContain('#constructor');
  });

  it('does not offer tags for a "__proto__" heading (it cannot be sent as a key)', () => {
    const html = render({ page: page({ bodyMd: '## `__proto__`\n\nText.\n\n## Other\n\nText.' }) });
    expect(html).toContain('This heading cannot have section tags');
    expect(html).toContain('Tags for section Other');
    expect(html).not.toContain('Tags for section __proto__');
  });

  it('shows audit tags that promotion could not add', () => {
    const html = render(
      { page: page({ status: 'draft' }) },
      { droppedTags: ['clause_type:severability'] },
    );
    expect(html).toContain('no longer in the vocabulary');
    expect(html).toContain('clause_type:severability');
    expect(render({ page: page() })).not.toContain('no longer in the vocabulary');
  });

  it('shows the confirmation passed on after creating a page', () => {
    expect(render({ page: page() }, { saved: 'Saved 10:00:00.' })).toContain('Saved 10:00:00.');
  });
});
