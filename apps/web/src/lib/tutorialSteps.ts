import type { TutorialStepKey } from '@legaltl/shared';

/** What each tutorial step explains (§12.3), for the admin tab and the step indicator. */
export const TUTORIAL_STEP_NAMES: Record<TutorialStepKey, string> = {
  welcome: 'Welcome',
  contract: 'Contract and highlighting',
  chat: 'Questions (left sidebar)',
  sidebar: 'Answers from the wiki (right sidebar)',
  wiki: 'The wiki',
};
