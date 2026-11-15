import type { MessageContent } from './messageContent';
import type { SiteContent } from './siteContent';

/**
 * Default user-facing text (§10), served until an admin saves the Messages tab. Each value is its
 * own literal placeholder. Code inserts these, never a model.
 */

/** Shown with every generated explanation, above the explanation. */
export const DISCLAIMER = '[DISCLAIMER]';

/** Shown with every wiki page view (sidebar and /wiki/:slug). */
export const WIKI_DISCLAIMER = '[WIKI_DISCLAIMER]';

/** Posted in chat when the classifier labels a query `legal_advice`. */
export const LEGAL_ADVICE_REDIRECT_MESSAGE = '[LEGAL_ADVICE_REDIRECT_MESSAGE]';

/** Posted in chat when the classifier labels a query `off_topic`. */
export const OFF_TOPIC_REDIRECT_MESSAGE = '[OFF_TOPIC_REDIRECT_MESSAGE]';

/** Disclaimers and redirect messages served until an admin saves the Messages tab (§10). */
export const DEFAULT_MESSAGE_CONTENT: MessageContent = {
  disclaimerMd: DISCLAIMER,
  wikiDisclaimerMd: WIKI_DISCLAIMER,
  legalAdviceRedirectMd: LEGAL_ADVICE_REDIRECT_MESSAGE,
  offTopicRedirectMd: OFF_TOPIC_REDIRECT_MESSAGE,
};

/**
 * Landing page and tutorial text served until an admin saves the Tutorial tab (§12). Each value is
 * its own literal placeholder, like the constants above.
 */
export const DEFAULT_SITE_CONTENT: SiteContent = {
  landing: {
    headline: '[LANDING_HEADLINE]',
    introMd: '[LANDING_INTRO]',
    translatorButtonLabel: '[LANDING_TRANSLATOR_BUTTON]',
    tutorialButtonLabel: '[LANDING_TUTORIAL_BUTTON]',
    // The third button is hidden until an admin sets both (§12.5), so these have no placeholder.
    thirdButtonLabel: '',
    thirdButtonLink: '',
    footerMd: '[LANDING_FOOTER]',
  },
  tutorial: {
    steps: {
      welcome: { title: '[TUTORIAL_STEP_1_TITLE]', bodyMd: '[TUTORIAL_STEP_1_BODY]' },
      contract: { title: '[TUTORIAL_STEP_2_TITLE]', bodyMd: '[TUTORIAL_STEP_2_BODY]' },
      chat: { title: '[TUTORIAL_STEP_3_TITLE]', bodyMd: '[TUTORIAL_STEP_3_BODY]' },
      sidebar: { title: '[TUTORIAL_STEP_4_TITLE]', bodyMd: '[TUTORIAL_STEP_4_BODY]' },
      wiki: { title: '[TUTORIAL_STEP_5_TITLE]', bodyMd: '[TUTORIAL_STEP_5_BODY]' },
    },
    generatedDemo: {
      question: '[TUTORIAL_GENERATED_DEMO_QUESTION]',
      answerMd: '[TUTORIAL_GENERATED_DEMO_ANSWER]',
    },
    wikiDemo: { question: '[TUTORIAL_WIKI_DEMO_QUESTION]', pageId: null, sectionAnchor: null },
  },
};
