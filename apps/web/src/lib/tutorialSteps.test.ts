import {
  DISCLAIMER,
  TUTORIAL_STEP_KEYS,
  WIKI_DISCLAIMER,
  type TutorialStepKey,
} from '@legaltl/shared';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  BASE_SCENE,
  describeStep,
  INITIAL_TUTORIAL_STATE,
  playFrames,
  stepFrames,
  tutorialReducer,
  type Frame,
  type Scene,
  type TutorialAction,
  type TutorialDemo,
  type TutorialState,
} from './tutorialSteps';

const steps = (count = 5) =>
  Object.fromEntries(
    TUTORIAL_STEP_KEYS.slice(0, count).map((k) => [k, { title: k, bodyMd: k }]),
  ) as TutorialDemo['steps'];

const demo = (wiki = true): TutorialDemo => ({
  steps: steps(),
  generatedDemo: { question: 'What is this?', disclaimerMd: DISCLAIMER, markdown: 'An answer.' },
  wikiDemo: wiki
    ? {
        question: 'What is severability?',
        slug: 'severability',
        title: 'Severability',
        sectionAnchor: 'in-employment',
        disclaimerMd: WIKI_DISCLAIMER,
        markdown: 'Page.',
      }
    : null,
});

const motion = { clauseWords: 30, reducedMotion: false };
const end = (frames: Frame[]): Scene => frames.at(-1)!.scene;

function run(actions: TutorialAction[], from = INITIAL_TUTORIAL_STATE): TutorialState {
  return actions.reduce(tutorialReducer, from);
}

describe('tutorialReducer', () => {
  it('starts at the welcome step', () => {
    expect(INITIAL_TUTORIAL_STATE).toEqual({ index: 0, run: 0, finished: false });
  });

  it('Next moves forward one step at a time and restarts the animation', () => {
    expect(run(['next'])).toEqual({ index: 1, run: 1, finished: false });
    expect(run(['next', 'next', 'next', 'next'])).toMatchObject({ index: 4, finished: false });
  });

  it('Next on the last step finishes the tutorial', () => {
    expect(run(['next', 'next', 'next', 'next', 'next'])).toMatchObject({
      index: 4,
      finished: true,
    });
  });

  it('Back moves back one step, and does nothing on the first step', () => {
    expect(run(['next', 'next', 'back'])).toMatchObject({ index: 1, run: 3 });
    expect(run(['back'])).toBe(INITIAL_TUTORIAL_STATE);
  });

  it('Replay restarts the current step without moving', () => {
    expect(run(['next', 'replay'])).toEqual({ index: 1, run: 2, finished: false });
  });

  it('Exit finishes from any step', () => {
    for (let i = 0; i < TUTORIAL_STEP_KEYS.length; i++) {
      expect(run(['exit'], { index: i, run: 0, finished: false }).finished).toBe(true);
    }
  });

  it('nothing changes once finished', () => {
    const done = run(['exit']);
    for (const action of ['next', 'back', 'replay', 'exit'] as const) {
      expect(tutorialReducer(done, action)).toBe(done);
    }
  });
});

describe('describeStep', () => {
  const at = (index: number) => ({ index, run: 0, finished: false });

  it('numbers the steps and offers Back after the first', () => {
    expect(describeStep(at(0), demo(), { reducedMotion: false })).toMatchObject({
      key: 'welcome',
      number: 1,
      total: 5,
      canGoBack: false,
      isLast: false,
    });
    expect(describeStep(at(4), demo(), { reducedMotion: false })).toMatchObject({
      key: 'wiki',
      number: 5,
      canGoBack: true,
      isLast: true,
    });
  });

  it.each([
    [0, true, false],
    [1, true, true],
    [2, true, true],
    [3, true, true],
    [3, false, false],
    [4, true, false],
  ])('step %i (wiki demo: %s) offers Replay: %s', (index, wiki, replay) => {
    expect(describeStep(at(index), demo(wiki), { reducedMotion: false }).showReplay).toBe(replay);
  });

  it('hides Replay with reduced motion', () => {
    expect(describeStep(at(1), demo(), { reducedMotion: true }).showReplay).toBe(false);
  });
});

describe('stepFrames', () => {
  it('welcome dims the whole screen and shows nothing yet', () => {
    expect(stepFrames('welcome', demo(), motion)).toEqual([{ afterMs: 0, scene: BASE_SCENE }]);
  });

  it('contract: the selection grows word by word across the clause, then the "…" marker shows', () => {
    const frames = stepFrames('contract', demo(), motion);
    expect(frames[0]!.scene).toEqual({ ...BASE_SCENE, spotlight: 'viewer' });
    const words = frames.map((f) => f.scene.selectedWords);
    expect(words).toEqual([...words].sort((a, b) => a - b));
    expect(new Set(words).size).toBeGreaterThan(10);
    expect(frames.filter((f) => f.scene.marker)).toHaveLength(1);
    expect(end(frames)).toMatchObject({ selectedWords: 30, marker: true, spotlight: 'viewer' });
    expect(end(frames).chat).toEqual([]);
    expect(end(frames).sidebar).toBeNull();
  });

  it('contract without a clause to highlight shows no marker', () => {
    const frames = stepFrames('contract', demo(), { ...motion, clauseWords: 0 });
    expect(end(frames)).toMatchObject({ selectedWords: 0, marker: false });
  });

  it('chat: types the question, sends it, then answers in the chat with the disclaimer', () => {
    const frames = stepFrames('chat', demo(), motion);
    expect(frames[0]!.scene).toEqual({ ...BASE_SCENE, spotlight: 'chat', chatOpen: true });
    const drafts = frames.map((f) => f.scene.draft).filter(Boolean);
    expect(drafts.at(0)!.length).toBeLessThan('What is this?'.length);
    expect(drafts.at(-1)).toBe('What is this?');
    expect(frames.some((f) => f.scene.pending)).toBe(true);
    expect(end(frames)).toMatchObject({
      spotlight: 'chat',
      draft: '',
      pending: false,
      sidebar: null,
      selectedWords: 0,
      chat: [
        { id: 1, kind: 'user', text: 'What is this?' },
        { id: 2, kind: 'markdown', disclaimerMd: DISCLAIMER, markdown: 'An answer.' },
      ],
    });
  });

  it('sidebar: asks in the chat, notes "Opened", opens the page at its section, then spotlights the sidebar', () => {
    const frames = stepFrames('sidebar', demo(), motion);
    expect(frames[0]!.scene.spotlight).toBe('chat');
    expect(frames[0]!.scene.chat).toHaveLength(2);
    const final = end(frames);
    expect(final.spotlight).toBe('sidebar');
    expect(final.chat.slice(2)).toEqual([
      { id: 3, kind: 'user', text: 'What is severability?' },
      { id: 4, kind: 'note', text: 'Opened: Severability.' },
    ]);
    expect(final.sidebar).toMatchObject({
      kind: 'wiki',
      slug: 'severability',
      sectionAnchor: 'in-employment',
      disclaimerMd: WIKI_DISCLAIMER,
      markdown: 'Page.',
    });
  });

  it('sidebar without a wiki demo: no animation, just the spotlight on the sidebar', () => {
    const frames = stepFrames('sidebar', demo(false), motion);
    expect(frames).toHaveLength(1);
    expect(end(frames)).toMatchObject({ spotlight: 'sidebar', sidebar: null });
    expect(end(frames).chat).toHaveLength(2);
  });

  it('wiki: the mock wiki view, spotlighted, over the scene step 4 ended with', () => {
    const frames = stepFrames('wiki', demo(), motion);
    expect(frames).toHaveLength(1);
    expect(end(frames)).toEqual({
      ...end(stepFrames('sidebar', demo(), motion)),
      spotlight: 'wiki',
      wikiView: true,
    });
  });

  it.each<[TutorialStepKey, boolean]>([
    ['welcome', false],
    ['contract', false],
    ['chat', true],
    ['sidebar', true],
    ['wiki', true],
  ])('%s: the chat window is open throughout: %s', (key, open) => {
    for (const reducedMotion of [false, true]) {
      const frames = stepFrames(key, demo(), { ...motion, reducedMotion });
      expect(frames.every((f) => f.scene.chatOpen === open)).toBe(true);
    }
  });

  it('spotlights the chat window only while it is open', () => {
    for (const key of TUTORIAL_STEP_KEYS) {
      for (const { scene } of stepFrames(key, demo(), motion)) {
        if (scene.spotlight === 'chat') expect(scene.chatOpen).toBe(true);
      }
    }
  });

  it.each(TUTORIAL_STEP_KEYS)('%s with reduced motion is its end state alone', (key) => {
    const frames = stepFrames(key, demo(), { ...motion, reducedMotion: true });
    expect(frames).toEqual([{ afterMs: 0, scene: end(stepFrames(key, demo(), motion)) }]);
  });

  it('typing a very long question stays short', () => {
    const long = {
      ...demo(),
      generatedDemo: { question: 'x'.repeat(500), disclaimerMd: 'D', markdown: 'A' },
    };
    const total = stepFrames('chat', long, motion).reduce((ms, f) => ms + f.afterMs, 0);
    expect(total).toBeLessThan(5000);
  });
});

describe('playFrames', () => {
  afterEach(() => vi.useRealTimers());

  const frames: Frame[] = [0, 100, 100, 100].map((afterMs, i) => ({
    afterMs,
    scene: { ...BASE_SCENE, selectedWords: i },
  }));

  it('shows each frame after its delay, then resolves', async () => {
    vi.useFakeTimers();
    const shown: number[] = [];
    const done = playFrames(
      frames,
      (s) => shown.push(s.selectedWords),
      new AbortController().signal,
    );
    expect(shown).toEqual([0]);
    await vi.advanceTimersByTimeAsync(150);
    expect(shown).toEqual([0, 1]);
    await vi.advanceTimersByTimeAsync(500);
    expect(shown).toEqual([0, 1, 2, 3]);
    await expect(done).resolves.toBeUndefined();
  });

  it('shows nothing more once aborted (the step changed)', async () => {
    vi.useFakeTimers();
    const shown: number[] = [];
    const controller = new AbortController();
    const done = playFrames(frames, (s) => shown.push(s.selectedWords), controller.signal);
    await vi.advanceTimersByTimeAsync(150);
    controller.abort();
    await vi.advanceTimersByTimeAsync(1000);
    expect(shown).toEqual([0, 1]);
    await expect(done).resolves.toBeUndefined();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('shows nothing when already aborted', async () => {
    const controller = new AbortController();
    controller.abort();
    const shown: number[] = [];
    await playFrames(frames, (s) => shown.push(s.selectedWords), controller.signal);
    expect(shown).toEqual([]);
  });
});
