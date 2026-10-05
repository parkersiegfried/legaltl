import { describe, expect, it } from 'vitest';
import { findOrphanedAnchors } from './admin';

describe('findOrphanedAnchors (§7.2)', () => {
  const body = '# Title\n\n## Overview\n\nText.\n\n## Employment contracts\n\nMore.';

  it('finds nothing when every anchor is a current H2', () => {
    expect(findOrphanedAnchors(body, ['overview', 'employment-contracts'])).toEqual([]);
  });

  it('flags the old anchor of a renamed heading', () => {
    const renamed = body.replace('## Employment contracts', '## Employment agreements');
    expect(findOrphanedAnchors(renamed, ['overview', 'employment-contracts'])).toEqual([
      'employment-contracts',
    ]);
  });

  it('flags anchors of removed headings and of non-H2 headings', () => {
    const changed = '## Overview\n\n### Employment contracts\n\nNow an H3.';
    expect(findOrphanedAnchors(changed, ['overview', 'employment-contracts', 'title'])).toEqual([
      'employment-contracts',
      'title',
    ]);
  });

  it('uses the same de-duplicated anchors as the renderer', () => {
    const duplicated = '## Notice\n\n## Notice';
    expect(findOrphanedAnchors(duplicated, ['notice', 'notice-1', 'notice-2'])).toEqual([
      'notice-2',
    ]);
  });

  it('reports each orphan once', () => {
    expect(findOrphanedAnchors('', ['gone', 'gone'])).toEqual(['gone']);
  });
});
