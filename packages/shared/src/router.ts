import { matchWiki, type MatchablePage, type MatchLogger, type WikiMatch } from './matcher';
import type { RedirectReason } from './messageContent';
import type { Intent, Scope } from './schemas';

export interface RouteInput {
  intent: Intent;
  /** Request tags from the classifier, as `dimensionKey:tagKey`. */
  tags: readonly string[];
}

export type RouteDecision =
  | { action: 'rickroll'; url: string }
  | { action: 'redirect_message'; reason: RedirectReason }
  | { action: 'wiki'; match: WikiMatch }
  | { action: 'generated'; scope: Scope };

export interface RouteOptions {
  /** `rickrollUrl` from config. */
  rickrollUrl: string;
  log?: MatchLogger;
}

/**
 * Map a classification to an action (§5.3). General and clause requests go to the matcher. A
 * redirect names its reason; the caller posts the admin-edited message for it (§10).
 */
export function route(
  input: RouteInput,
  pages: readonly MatchablePage[],
  options: RouteOptions,
): RouteDecision {
  switch (input.intent) {
    case 'injection':
      return { action: 'rickroll', url: options.rickrollUrl };
    case 'legal_advice':
      return { action: 'redirect_message', reason: 'legal_advice' };
    case 'off_topic':
      return { action: 'redirect_message', reason: 'off_topic' };
    case 'general':
    case 'clause': {
      const scope = input.intent;
      const match = matchWiki({ scope, tags: input.tags }, pages, options.log);
      return match ? { action: 'wiki', match } : { action: 'generated', scope };
    }
  }
}
