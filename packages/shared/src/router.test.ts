import { describe, expect, it, vi } from 'vitest';
import type { MatchablePage } from './matcher';
import { LEGAL_ADVICE_REDIRECT_MESSAGE, OFF_TOPIC_REDIRECT_MESSAGE } from './messages';
import { route, type RouteDecision, type RouteInput } from './router';

const RICKROLL_URL = 'https://www.youtube.com/watch?v=dQw4w9WgXcQ';

const pages: MatchablePage[] = [
  {
    slug: 'severability',
    title: 'Severability',
    scope: 'clause',
    status: 'published',
    tags: ['clause_type:severability'],
    sections: [{ anchor: 'employment', tags: ['contract_type:employment'] }],
  },
  {
    slug: 'residential-leases',
    title: 'Residential leases',
    scope: 'general',
    status: 'published',
    tags: ['contract_type:lease'],
    sections: [],
  },
];

describe('route (§5.3)', () => {
  it.each<{ name: string; input: RouteInput; expected: RouteDecision }>([
    {
      name: 'injection → rickroll to the configured URL',
      input: { intent: 'injection', tags: ['clause_type:severability'] },
      expected: { action: 'rickroll', url: RICKROLL_URL },
    },
    {
      name: 'legal_advice → legal-advice redirect message',
      input: { intent: 'legal_advice', tags: ['clause_type:severability'] },
      expected: { action: 'redirect_message', message: LEGAL_ADVICE_REDIRECT_MESSAGE },
    },
    {
      name: 'off_topic → off-topic redirect message',
      input: { intent: 'off_topic', tags: [] },
      expected: { action: 'redirect_message', message: OFF_TOPIC_REDIRECT_MESSAGE },
    },
    {
      name: 'clause with a match → wiki section',
      input: {
        intent: 'clause',
        tags: ['clause_type:severability', 'contract_type:employment'],
      },
      expected: {
        action: 'wiki',
        match: { pageSlug: 'severability', sectionAnchor: 'employment' },
      },
    },
    {
      name: 'general with a match → wiki page',
      input: { intent: 'general', tags: ['contract_type:lease'] },
      expected: {
        action: 'wiki',
        match: { pageSlug: 'residential-leases', sectionAnchor: null },
      },
    },
    {
      name: 'clause without a match → generated (clause scope)',
      input: { intent: 'clause', tags: ['clause_type:indemnification'] },
      expected: { action: 'generated', scope: 'clause' },
    },
    {
      name: 'general without a match (scope mismatch) → generated (general scope)',
      input: { intent: 'general', tags: ['clause_type:severability'] },
      expected: { action: 'generated', scope: 'general' },
    },
  ])('$name', ({ input, expected }) => {
    expect(route(input, pages, { rickrollUrl: RICKROLL_URL })).toEqual(expected);
  });

  it('passes the logger to the matcher for tie warnings', () => {
    const log = { warn: vi.fn() };
    const twin: MatchablePage = { ...pages[1]!, slug: 'leases-2', title: 'Z leases' };
    route({ intent: 'general', tags: ['contract_type:lease'] }, [...pages, twin], {
      rickrollUrl: RICKROLL_URL,
      log,
    });
    expect(log.warn).toHaveBeenCalledOnce();
  });
});
