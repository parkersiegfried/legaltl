import {
  TUTORIAL_STEP_KEYS,
  type SiteContentResponse,
  type TutorialStepKey,
} from '@legaltl/shared';
import type { ChatEntry } from '../components/ChatPanel';
import { routeResult, type SidebarContent } from './routeResult';

/** What each tutorial step explains (§12.3), for the admin tab and the step indicator. */
export const TUTORIAL_STEP_NAMES: Record<TutorialStepKey, string> = {
  welcome: 'Welcome',
  contract: 'Contract and highlighting',
  chat: 'Questions (chat window)',
  sidebar: 'Answers from the wiki (right sidebar)',
  wiki: 'The wiki',
};

export type TutorialDemo = SiteContentResponse['tutorial'];

// --- Step machine ---

export interface TutorialState {
  /** Index into TUTORIAL_STEP_KEYS. */
  index: number;
  /** Changes whenever the current step's animation should start again from the beginning. */
  run: number;
  /** The tutorial was finished or exited: leave for the translator. */
  finished: boolean;
}

export type TutorialAction = 'next' | 'back' | 'replay' | 'exit';

export const INITIAL_TUTORIAL_STATE: TutorialState = { index: 0, run: 0, finished: false };

export function tutorialReducer(state: TutorialState, action: TutorialAction): TutorialState {
  if (state.finished) return state;
  const last = TUTORIAL_STEP_KEYS.length - 1;
  switch (action) {
    case 'next':
      return state.index === last
        ? { ...state, finished: true }
        : { ...state, index: state.index + 1, run: state.run + 1 };
    case 'back':
      return state.index === 0 ? state : { ...state, index: state.index - 1, run: state.run + 1 };
    case 'replay':
      return { ...state, run: state.run + 1 };
    case 'exit':
      return { ...state, finished: true };
  }
}

/** Whether a step has an animation to play (and so a Replay button). */
export function stepIsAnimated(
  key: TutorialStepKey,
  demo: Pick<TutorialDemo, 'wikiDemo'>,
): boolean {
  switch (key) {
    case 'contract':
    case 'chat':
      return true;
    case 'sidebar':
      return demo.wikiDemo !== null;
    case 'welcome':
    case 'wiki':
      return false;
  }
}

export interface StepView {
  key: TutorialStepKey;
  /** 1-based, for "Step n of total". */
  number: number;
  total: number;
  canGoBack: boolean;
  isLast: boolean;
  showReplay: boolean;
}

export function describeStep(
  state: TutorialState,
  demo: Pick<TutorialDemo, 'wikiDemo'>,
  { reducedMotion }: { reducedMotion: boolean },
): StepView {
  const key = TUTORIAL_STEP_KEYS[state.index]!;
  return {
    key,
    number: state.index + 1,
    total: TUTORIAL_STEP_KEYS.length,
    canGoBack: state.index > 0,
    isLast: state.index === TUTORIAL_STEP_KEYS.length - 1,
    showReplay: stepIsAnimated(key, demo) && !reducedMotion,
  };
}

// --- Scenes: what the translator shows at each moment of the tutorial ---

/** The interface areas a step can spotlight (`data-tutorial-area` attributes). */
export type TutorialArea = 'chat' | 'viewer' | 'sidebar' | 'wiki';

export interface Scene {
  /** The area left undimmed; null dims the whole screen. */
  spotlight: TutorialArea | null;
  /**
   * The chat window is open (§13.2). Collapsed in steps 1–2, since the sample contract is open,
   * and opened at the start of step 3 (§12.3).
   */
  chatOpen: boolean;
  chat: ChatEntry[];
  /** Text in the chat's question box. */
  draft: string;
  /** The chat's "Working…" line. */
  pending: boolean;
  sidebar: SidebarContent | null;
  /** How many words of the sample clause are highlighted (0: none). */
  selectedWords: number;
  /** The "…" marker next to the highlight. */
  marker: boolean;
  /** The mock wiki view (step 5). */
  wikiView: boolean;
}

export interface Frame {
  /** Delay after the previous frame. */
  afterMs: number;
  scene: Scene;
}

export const BASE_SCENE: Scene = {
  spotlight: null,
  chatOpen: false,
  chat: [],
  draft: '',
  pending: false,
  sidebar: null,
  selectedWords: 0,
  marker: false,
  wikiView: false,
};

const TYPING_MS = 35;
/** Long questions type faster, so typing never takes much longer than this. */
const MAX_TYPING_MS = 2500;
const WORD_MS = 70;
const MAX_SELECTING_MS = 3000;
const PAUSE_MS = 500;
const WORKING_MS = 900;
const DEMO_REQUEST_ID = 'tutorial';

/** Evenly spaced counts 1..total, at most about maxMs / stepMs of them, ending at total. */
function counts(
  total: number,
  stepMs: number,
  maxMs: number,
): { count: number; afterMs: number }[] {
  if (total <= 0) return [];
  const frames = Math.max(1, Math.min(total, Math.floor(maxMs / stepMs)));
  const per = total / frames;
  const afterMs = Math.round(Math.min(stepMs, maxMs / frames));
  return Array.from({ length: frames }, (_, i) => ({
    count: i === frames - 1 ? total : Math.round(per * (i + 1)),
    afterMs,
  }));
}

/** Frames that type `text` into the chat box, then send it as a question. */
function askFrames(from: Scene, text: string): { frames: Frame[]; sent: Scene } {
  const frames: Frame[] = counts(text.length, TYPING_MS, MAX_TYPING_MS).map(
    ({ count, afterMs }) => ({
      afterMs,
      scene: { ...from, draft: text.slice(0, count) },
    }),
  );
  const chat = [...from.chat, { id: from.chat.length + 1, kind: 'user' as const, text }];
  const sent: Scene = { ...from, draft: '', pending: true, chat };
  frames.push({ afterMs: PAUSE_MS, scene: sent });
  return { frames, sent };
}

function withChat(scene: Scene, entry: ReturnType<typeof routeResult>['chat']): Scene {
  if (!entry) return scene;
  return { ...scene, chat: [...scene.chat, { ...entry, id: scene.chat.length + 1 }] };
}

function contractFrames(clauseWords: number): Frame[] {
  const start: Scene = { ...BASE_SCENE, spotlight: 'viewer' };
  const frames: Frame[] = [{ afterMs: 0, scene: start }];
  const words = counts(clauseWords, WORD_MS, MAX_SELECTING_MS);
  words.forEach(({ count, afterMs }, i) =>
    frames.push({
      afterMs: i === 0 ? PAUSE_MS : afterMs,
      scene: { ...start, selectedWords: count },
    }),
  );
  frames.push({
    afterMs: PAUSE_MS,
    scene: { ...start, selectedWords: clauseWords, marker: clauseWords > 0 },
  });
  return frames;
}

function chatFrames(demo: TutorialDemo): Frame[] {
  const start: Scene = { ...BASE_SCENE, spotlight: 'chat', chatOpen: true };
  const { frames, sent } = askFrames(start, demo.generatedDemo.question);
  // The same display rules as a real answer to a chat question (§5.4): in the chat.
  const answer = routeResult(
    {
      requestId: DEMO_REQUEST_ID,
      action: 'generated',
      generated: {
        disclaimerMd: demo.generatedDemo.disclaimerMd,
        markdown: demo.generatedDemo.markdown,
        auditId: 0,
      },
    },
    'chat',
  );
  return [
    { afterMs: 0, scene: start },
    ...frames.map((f, i) => (i === 0 ? { ...f, afterMs: PAUSE_MS } : f)),
    { afterMs: WORKING_MS, scene: withChat({ ...sent, pending: false }, answer.chat) },
  ];
}

function sidebarFrames(demo: TutorialDemo): Frame[] {
  const after = last(chatFrames(demo));
  const wiki = demo.wikiDemo;
  if (!wiki) return [{ afterMs: 0, scene: { ...after, spotlight: 'sidebar' } }];
  const start: Scene = { ...after, spotlight: 'chat' };
  const { frames, sent } = askFrames(start, wiki.question);
  // A wiki match for a chat question: the page in the sidebar plus a note in the chat (§5.4).
  const targets = routeResult(
    {
      requestId: DEMO_REQUEST_ID,
      action: 'wiki',
      wiki: {
        slug: wiki.slug,
        title: wiki.title,
        sectionAnchor: wiki.sectionAnchor,
        disclaimerMd: wiki.disclaimerMd,
        markdown: wiki.markdown,
      },
    },
    'chat',
  );
  const opened: Scene = {
    ...withChat({ ...sent, pending: false }, targets.chat),
    sidebar: targets.sidebar ?? null,
  };
  return [
    { afterMs: 0, scene: start },
    ...frames.map((f, i) => (i === 0 ? { ...f, afterMs: PAUSE_MS } : f)),
    { afterMs: WORKING_MS, scene: opened },
    { afterMs: PAUSE_MS, scene: { ...opened, spotlight: 'sidebar' } },
  ];
}

function last(frames: Frame[]): Scene {
  return frames.at(-1)!.scene;
}

/**
 * The frames of a step's animation (§12.3), from its start to its end. A step without an
 * animation, or any step with reduced motion, is one frame: its end state.
 */
export function stepFrames(
  key: TutorialStepKey,
  demo: TutorialDemo,
  { clauseWords, reducedMotion }: { clauseWords: number; reducedMotion: boolean },
): Frame[] {
  let frames: Frame[];
  switch (key) {
    case 'welcome':
      frames = [{ afterMs: 0, scene: BASE_SCENE }];
      break;
    case 'contract':
      frames = contractFrames(clauseWords);
      break;
    case 'chat':
      frames = chatFrames(demo);
      break;
    case 'sidebar':
      frames = sidebarFrames(demo);
      break;
    case 'wiki':
      frames = [
        {
          afterMs: 0,
          scene: { ...last(sidebarFrames(demo)), spotlight: 'wiki', wikiView: true },
        },
      ];
      break;
  }
  return reducedMotion ? [{ afterMs: 0, scene: last(frames) }] : frames;
}

/**
 * Show `frames` in order, waiting each frame's `afterMs` first. Stops as soon as `signal` aborts
 * (the step changed or is replayed): no frame is shown after that.
 */
export function playFrames(
  frames: readonly Frame[],
  show: (scene: Scene) => void,
  signal: AbortSignal,
): Promise<void> {
  return new Promise((resolve) => {
    let i = 0;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const stop = () => {
      if (timer) clearTimeout(timer);
      resolve();
    };
    const step = () => {
      timer = null;
      if (signal.aborted) return stop();
      const frame = frames[i];
      if (!frame) {
        signal.removeEventListener('abort', stop);
        return resolve();
      }
      i++;
      show(frame.scene);
      schedule();
    };
    const schedule = () => {
      const frame = frames[i];
      if (frame && frame.afterMs > 0) timer = setTimeout(step, frame.afterMs);
      else step();
    };
    if (signal.aborted) return resolve();
    signal.addEventListener('abort', stop, { once: true });
    schedule();
  });
}
