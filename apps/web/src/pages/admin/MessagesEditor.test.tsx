import { DEFAULT_MESSAGE_CONTENT, type MessageContent } from '@legaltl/shared';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { emptyMessageFields, MESSAGE_FIELDS, MessagesForm } from './MessagesEditor';

const EDITED: MessageContent = {
  disclaimerMd: 'Generated: **not** legal advice.',
  wikiDisclaimerMd: 'Wiki: see [terms](https://example.org/terms).',
  legalAdviceRedirectMd: 'We cannot _advise_ you.',
  offTopicRedirectMd: 'Ask about **contracts**.',
};

const render = (saved: MessageContent) => renderToStaticMarkup(<MessagesForm saved={saved} />);

describe('MessagesForm', () => {
  it('has one field per message, in the shared schema’s order', () => {
    expect(MESSAGE_FIELDS.map((f) => f.key)).toEqual(Object.keys(DEFAULT_MESSAGE_CONTENT));
  });

  it('shows each saved message in its textarea and in its live Markdown preview', () => {
    const html = render(EDITED);
    for (const field of MESSAGE_FIELDS) {
      expect(html).toContain(`aria-label="${field.label} preview"`);
      expect(html).toContain(`>${EDITED[field.key]}</textarea>`);
    }
    expect(html).toContain('Generated: <strong>not</strong> legal advice.');
    expect(html).toContain('We cannot <em>advise</em> you.');
    expect(html).toContain('Ask about <strong>contracts</strong>.');
  });

  it('previews disclaimers as the notice above content, and redirect messages without one', () => {
    const html = render(EDITED);
    expect(html.match(/role="note"/g)).toHaveLength(2);
    expect(html).toMatch(/role="note"[^>]*><p>Generated: <strong>not<\/strong>/);
    expect(html).toMatch(/role="note"[^>]*><p>Wiki: see <a href="https:\/\/example.org\/terms"/);
  });

  it('shows the placeholder defaults before anything is saved', () => {
    const html = render(DEFAULT_MESSAGE_CONTENT);
    for (const value of Object.values(DEFAULT_MESSAGE_CONTENT)) {
      expect(html).toContain(`>${value}</textarea>`);
    }
    expect(html).not.toContain('role="alert"');
  });

  it('warns about empty messages and disables Save', () => {
    const html = render({ ...EDITED, offTopicRedirectMd: '  ' });
    expect(html.match(/role="alert"/g)).toHaveLength(1);
    expect(html.match(/<button type="submit"[^>]*disabled=""/g)).toHaveLength(2);
    expect(render(EDITED)).not.toMatch(/<button type="submit"[^>]*disabled/);
  });
});

describe('emptyMessageFields', () => {
  it('lists the fields with only whitespace', () => {
    expect(emptyMessageFields(EDITED)).toEqual([]);
    expect(
      emptyMessageFields({ ...EDITED, disclaimerMd: '', legalAdviceRedirectMd: '\n' }),
    ).toEqual(['disclaimerMd', 'legalAdviceRedirectMd']);
  });
});
