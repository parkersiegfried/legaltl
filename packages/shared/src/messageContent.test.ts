import { describe, expect, it } from 'vitest';
import { messageContentSchema, redirectMessage, type MessageContent } from './messageContent';
import {
  DEFAULT_MESSAGE_CONTENT,
  DISCLAIMER,
  LEGAL_ADVICE_REDIRECT_MESSAGE,
  OFF_TOPIC_REDIRECT_MESSAGE,
  WIKI_DISCLAIMER,
} from './messages';

const content: MessageContent = {
  disclaimerMd: 'Generated, **not** legal advice.',
  wikiDisclaimerMd: 'Educational only.',
  legalAdviceRedirectMd: 'See [a lawyer](https://example.org).',
  offTopicRedirectMd: 'Ask about contracts.',
};

describe('messageContentSchema (§10)', () => {
  it('accepts the placeholder defaults', () => {
    expect(messageContentSchema.parse(DEFAULT_MESSAGE_CONTENT)).toEqual({
      disclaimerMd: DISCLAIMER,
      wikiDisclaimerMd: WIKI_DISCLAIMER,
      legalAdviceRedirectMd: LEGAL_ADVICE_REDIRECT_MESSAGE,
      offTopicRedirectMd: OFF_TOPIC_REDIRECT_MESSAGE,
    });
  });

  it('trims each message', () => {
    expect(messageContentSchema.parse({ ...content, disclaimerMd: '  Hi.\n' }).disclaimerMd).toBe(
      'Hi.',
    );
  });

  it.each(Object.keys(content) as (keyof MessageContent)[])('rejects an empty %s', (key) => {
    expect(messageContentSchema.safeParse({ ...content, [key]: ' \n ' }).success).toBe(false);
  });

  it('rejects a message over the length limit, a missing field, and an unknown field', () => {
    expect(
      messageContentSchema.safeParse({ ...content, disclaimerMd: 'x'.repeat(10_001) }).success,
    ).toBe(false);
    const missing: Partial<MessageContent> = { ...content };
    delete missing.offTopicRedirectMd;
    expect(messageContentSchema.safeParse(missing).success).toBe(false);
    expect(messageContentSchema.safeParse({ ...content, extra: 'x' }).success).toBe(false);
  });
});

describe('redirectMessage', () => {
  it('picks the message for each reason', () => {
    expect(redirectMessage(content, 'legal_advice')).toBe(content.legalAdviceRedirectMd);
    expect(redirectMessage(content, 'off_topic')).toBe(content.offTopicRedirectMd);
  });
});
