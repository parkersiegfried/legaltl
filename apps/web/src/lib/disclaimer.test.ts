import { DISCLAIMER, WIKI_DISCLAIMER } from '@legaltl/shared';
import { describe, expect, it } from 'vitest';
import { splitDisclaimer } from './disclaimer';

describe('splitDisclaimer', () => {
  it.each([WIKI_DISCLAIMER, DISCLAIMER])('separates a leading %s', (disclaimer) => {
    expect(splitDisclaimer(`${disclaimer}\n\n## Heading\n\nText`)).toEqual({
      disclaimer,
      body: '## Heading\n\nText',
    });
  });

  it('treats markdown without a leading disclaimer as all body', () => {
    const markdown = `Intro mentioning ${DISCLAIMER}\n\nMore`;
    expect(splitDisclaimer(markdown)).toEqual({ disclaimer: null, body: markdown });
  });
});
