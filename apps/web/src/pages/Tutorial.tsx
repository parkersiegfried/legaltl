import {
  SAMPLE_CLAUSE,
  SAMPLE_CONTRACT,
  type SiteContentResponse,
  type WikiIndexResponse,
} from '@legaltl/shared';
import { useEffect, useEffectEvent, useReducer, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { ErrorNotice } from '../components/ErrorNotice';
import { MockWikiView } from '../components/MockWikiView';
import { TopBar } from '../components/TopBar';
import type { ViewerDocument } from '../components/DocumentViewer';
import { markerPosition, SelectionMarker } from '../components/SelectionPopover';
import { TranslatorLayout } from '../components/TranslatorLayout';
import { WikiRenderer } from '../components/WikiRenderer';
import { api, UiError } from '../lib/api';
import { usePrefersReducedMotion } from '../lib/reducedMotion';
import { renderDocx } from '../lib/renderDocx';
import { placeTextBox, sameRect, spotlightHole, type Rect, type Size } from '../lib/spotlight';
import { locatePassage, nodeOffset } from '../lib/textRange';
import {
  BASE_SCENE,
  describeStep,
  INITIAL_TUTORIAL_STATE,
  playFrames,
  stepFrames,
  tutorialReducer,
  type Scene,
  type TutorialDemo,
} from '../lib/tutorialSteps';
import { useLoad, type Load } from '../lib/useLoad';
import styles from './Tutorial.module.css';

/** The sample contract, rendered like an opened .docx. Nothing is uploaded (§12.3). */
async function loadSampleContract(): Promise<ViewerDocument> {
  let res: Response;
  try {
    res = await fetch(SAMPLE_CONTRACT.url);
  } catch {
    throw new UiError('Could not reach the server. Check that it is running and try again.');
  }
  if (!res.ok) {
    throw new UiError(`The tutorial's sample contract could not be loaded (HTTP ${res.status}).`);
  }
  try {
    return {
      id: 1,
      kind: 'docx',
      name: SAMPLE_CONTRACT.fileName,
      html: await renderDocx(await res.blob()),
    };
  } catch {
    throw new UiError("The tutorial's sample contract could not be displayed.");
  }
}

/** `/tutorial`: a scripted walk through the translator (§12.3). No session, no model calls. */
export function Tutorial() {
  const content = useLoad('site-content', () => api.siteContent());
  const contract = useLoad('sample-contract', loadSampleContract);
  const wikiIndex = useLoad('wiki-index', () => api.wikiIndex());
  const reducedMotion = usePrefersReducedMotion();

  const failed =
    content.state.status === 'error'
      ? content.state.error
      : contract.state.status === 'error'
        ? contract.state.error
        : null;
  if (failed) {
    return (
      <>
        <TopBar />
        <main className={styles.message}>
          <h1>The tutorial could not start</h1>
          <ErrorNotice error={failed} />
          <p>
            <button
              type="button"
              onClick={() => {
                content.reload();
                contract.reload();
              }}
            >
              Try again
            </button>{' '}
            or <Link to="/translate">open the translator</Link>.
          </p>
        </main>
      </>
    );
  }
  if (content.state.status !== 'ok' || contract.state.status !== 'ok') {
    return (
      <>
        <TopBar />
        <p className={styles.message}>Loading the tutorial…</p>
      </>
    );
  }
  return (
    <TutorialRunner
      content={content.state.data}
      document={contract.state.data}
      wikiIndex={wikiIndex.state}
      reducedMotion={reducedMotion}
    />
  );
}

/**
 * Run `read` on every animation frame, keeping its last value until it changes. `equal` must be
 * a stable function.
 */
function useFrameValue<T>(read: () => T, equal: (a: T, b: T) => boolean, initial: T): T {
  const [value, setValue] = useState(initial);
  const readNow = useEffectEvent(read);
  useEffect(() => {
    let frame = requestAnimationFrame(function tick() {
      const next = readNow();
      setValue((prev) => (equal(prev, next) ? prev : next));
      frame = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(frame);
  }, [equal]);
  return value;
}

const sameSize = (a: Size, b: Size) => a.width === b.width && a.height === b.height;

const toRect = (r: DOMRect): Rect => ({
  top: r.top,
  left: r.left,
  width: r.width,
  height: r.height,
});

interface Measured {
  viewport: Size;
  target: Rect | null;
  marker: { top: number; left: number } | null;
}

const sameMeasure = (a: Measured, b: Measured) =>
  a.viewport.width === b.viewport.width &&
  a.viewport.height === b.viewport.height &&
  sameRect(a.target, b.target) &&
  a.marker?.top === b.marker?.top &&
  a.marker?.left === b.marker?.left;

const HIGHLIGHT_NAME = 'tutorial-selection';

/** The sample clause in the rendered contract: its text nodes, and where each word ends. */
interface Clause {
  nodes: Text[];
  lengths: number[];
  start: number;
  wordEnds: number[];
}

function findClause(): Clause | null {
  const article = document.querySelector('[data-tutorial-area="viewer"] article');
  if (!article) return null;
  const walker = document.createTreeWalker(article, NodeFilter.SHOW_TEXT);
  const nodes: Text[] = [];
  for (let node = walker.nextNode(); node; node = walker.nextNode()) nodes.push(node as Text);
  const lengths = nodes.map((n) => n.data.length);
  const found = locatePassage(
    nodes.map((n) => n.data),
    SAMPLE_CLAUSE,
  );
  return found && { nodes, lengths, ...found };
}

/** The first `words` words of the clause, as a DOM range. */
function clauseRange(clause: Clause, words: number): Range | null {
  const endOffset = clause.wordEnds[Math.min(words, clause.wordEnds.length) - 1];
  if (endOffset === undefined) return null;
  const start = nodeOffset(clause.lengths, clause.start);
  const end = nodeOffset(clause.lengths, endOffset, { bias: 'end' });
  const range = document.createRange();
  range.setStart(clause.nodes[start.node]!, start.offset);
  range.setEnd(clause.nodes[end.node]!, end.offset);
  return range;
}

/**
 * Paint `range` as a selection. The CSS Custom Highlight API leaves the user's own selection
 * alone and cannot be cleared by a click; the real selection is the fallback.
 */
function paintSelection(range: Range | null): void {
  if (typeof CSS !== 'undefined' && 'highlights' in CSS) {
    if (range) CSS.highlights.set(HIGHLIGHT_NAME, new Highlight(range));
    else CSS.highlights.delete(HIGHLIGHT_NAME);
    return;
  }
  const selection = document.getSelection();
  selection?.removeAllRanges();
  if (range) selection?.addRange(range);
}

/** Scroll the viewer so the clause sits in its upper part, clear of a text box at the bottom. */
function scrollToClause(clause: Clause): void {
  const scroller = document.querySelector<HTMLElement>('[data-viewer-scroll]');
  const range = clauseRange(clause, clause.wordEnds.length);
  if (!scroller || !range) return;
  const bounds = scroller.getBoundingClientRect();
  scroller.scrollTop += range.getBoundingClientRect().top - bounds.top - bounds.height * 0.2;
}

export function TutorialRunner({
  content,
  document: sampleDocument,
  wikiIndex,
  reducedMotion,
}: {
  content: SiteContentResponse;
  document: ViewerDocument;
  wikiIndex: Load<WikiIndexResponse>;
  /** Skip the animations: each step shows its end state, and there is no Replay (§12.6). */
  reducedMotion: boolean;
}) {
  const demo: TutorialDemo = content.tutorial;
  const navigate = useNavigate();
  const [state, dispatch] = useReducer(tutorialReducer, INITIAL_TUTORIAL_STATE);
  const step = describeStep(state, demo, { reducedMotion });
  const [scene, setScene] = useState<Scene>(BASE_SCENE);
  const [clause, setClause] = useState<Clause | null>(null);
  const clauseWords = clause?.wordEnds.length ?? 0;
  const nextButton = useRef<HTMLButtonElement>(null);
  const box = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (state.finished) void navigate('/translate');
  }, [state.finished, navigate]);

  // The contract is in the page once the viewer has rendered it.
  useEffect(() => {
    const frame = requestAnimationFrame(() => setClause(findClause()));
    return () => cancelAnimationFrame(frame);
  }, [sampleDocument]);

  // Play the current step from its start; a step change or Replay cancels it.
  useEffect(() => {
    const controller = new AbortController();
    const frames = stepFrames(step.key, demo, { clauseWords, reducedMotion });
    void playFrames(frames, setScene, controller.signal);
    return () => controller.abort();
  }, [step.key, state.run, demo, clauseWords, reducedMotion]);

  useEffect(() => {
    if (step.key === 'contract' && clause) scrollToClause(clause);
  }, [step.key, state.run, clause]);

  useEffect(() => {
    paintSelection(
      clause && scene.selectedWords > 0 ? clauseRange(clause, scene.selectedWords) : null,
    );
  }, [clause, scene.selectedWords]);
  useEffect(() => () => paintSelection(null), []);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') dispatch('exit');
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const measured = useFrameValue<Measured>(
    () => {
      const target = scene.spotlight
        ? document.querySelector(`[data-tutorial-area="${scene.spotlight}"]`)
        : null;
      let marker: Measured['marker'] = null;
      const scroller = document.querySelector('[data-viewer-scroll]');
      const range = scene.marker && clause ? clauseRange(clause, scene.selectedWords) : null;
      const last = range
        ? [...range.getClientRects()].filter((r) => r.width > 0 && r.height > 0).at(-1)
        : undefined;
      if (last && scroller) marker = markerPosition(last, scroller.getBoundingClientRect());
      return {
        viewport: { width: window.innerWidth, height: window.innerHeight },
        target: target ? toRect(target.getBoundingClientRect()) : null,
        marker,
      };
    },
    sameMeasure,
    { viewport: { width: 0, height: 0 }, target: null, marker: null },
  );
  const boxSize = useFrameValue<Size>(
    () => ({ width: box.current?.offsetWidth ?? 0, height: box.current?.offsetHeight ?? 0 }),
    sameSize,
    { width: 0, height: 0 },
  );

  // Focus Next on each step, once the box is placed (a hidden button cannot take focus).
  const placed = boxSize.height > 0;
  useEffect(() => {
    if (placed) nextButton.current?.focus();
  }, [state.index, placed]);

  const hole = measured.target && spotlightHole(measured.target, measured.viewport);
  const placement = placeTextBox(hole, boxSize, measured.viewport);
  const text = demo.steps[step.key];
  const noop = () => {};

  return (
    <div className={reducedMotion ? styles.reducedMotion : ''}>
      {/* The translator, as a picture: nothing in it can be used during the tutorial. */}
      <div inert>
        <TranslatorLayout
          chat={{
            entries: scene.chat,
            pending: scene.pending,
            onSend: noop,
            onFiles: noop,
            open: scene.chatOpen,
            onToggle: noop,
            demoDraft: scene.draft,
          }}
          topBar={{ onFiles: noop, filesDisabled: true }}
          viewer={{
            state: { status: 'ready', document: sampleDocument },
            explainBusy: false,
            onFiles: noop,
            onExplain: noop,
            highlighting: false,
          }}
          sidebar={{ content: scene.sidebar, open: true, onToggle: noop }}
        />
      </div>
      {scene.marker && measured.marker && (
        <SelectionMarker
          top={measured.marker.top}
          left={measured.marker.left}
          label="Waiting to explain the highlighted text"
        />
      )}
      {scene.wikiView && <MockWikiView index={wikiIndex} />}

      <div className={styles.overlay}>
        {hole ? (
          <div
            className={styles.hole}
            style={{ top: hole.top, left: hole.left, width: hole.width, height: hole.height }}
          />
        ) : (
          <div className={styles.dim} />
        )}
        <div
          ref={box}
          role="dialog"
          aria-modal="true"
          aria-labelledby="tutorial-title"
          aria-describedby="tutorial-body"
          className={styles.box}
          style={{
            top: placement.top,
            left: placement.left,
            visibility: placed ? 'visible' : 'hidden',
          }}
        >
          <div className={styles.top}>
            <p className={styles.progress}>
              Step {step.number} of {step.total}
            </p>
            <button type="button" className={styles.skip} onClick={() => dispatch('exit')}>
              Skip tutorial
            </button>
          </div>
          <h2 id="tutorial-title" className={styles.title}>
            {text.title}
          </h2>
          <div id="tutorial-body" className={styles.body}>
            <WikiRenderer disclaimerMd={null} markdown={text.bodyMd} newTabLinks />
          </div>
          <div className={styles.controls}>
            {step.showReplay && (
              <button type="button" className={styles.secondary} onClick={() => dispatch('replay')}>
                Replay
              </button>
            )}
            <span className={styles.spacer} />
            {step.canGoBack && (
              <button type="button" className={styles.secondary} onClick={() => dispatch('back')}>
                Back
              </button>
            )}
            <button
              ref={nextButton}
              type="button"
              className={styles.primary}
              onClick={() => dispatch('next')}
            >
              {step.isLast ? 'Open the translator' : 'Next'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
