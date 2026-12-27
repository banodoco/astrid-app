import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import {
  ArrowDown,
  ArrowUp,
  Check,
  Cloud,
  Monitor,
  MousePointer2,
  Pause,
  Play,
  RotateCcw,
  ScrollText,
  X,
} from 'lucide-react';
import { followInPage, VISION_PATH } from '../publicAstridLinks';
import { chapterIds, exampleDelay, lastStep } from './journeyMotion';
import type { Chapter } from './JourneyContext';
import type { Director } from './useJourneyDirector';
import {
  chapters,
  examples,
  icons,
  conversations,
  historyRows,
  exchangeAt,
  previousExchange,
} from './journeyScript';
import { Readouts } from './LakeTray';
import { Soundtrack } from './Soundtrack';
import './Journey.css';
import './JourneyStage.css';
import './StackInspector.css';
import './ExtensionRoute.css';
import './JourneyLayout.css';
import './JourneyHandoffs.css';
import './JourneyPocket.css';
import './JourneyMotion.css';
import './JourneyPocketMotion.css';
import './JourneyOpening.css';
import './JourneyReading.css';

export { JourneyStage } from './JourneyStage';

function ExampleTabs({ d, ready }: { d: Director; ready: boolean }) {
  const tabs = useRef<HTMLDivElement>(null);
  const selected = d.section === 2 ? d.step : d.section > 2 ? 2 : 0;
  const automatic = d.section === 2 && d.settled && d.playing && !d.reduced;
  return (
    <div
      ref={tabs}
      className="j-tabs"
      role="tablist"
      aria-label="Extension examples"
      style={
        {
          '--chosen': selected,
          '--dwell': exampleDelay + 'ms',
        } as CSSProperties
      }
    >
      {examples.map((name, i) => {
        const Icon = icons[i];
        return (
          <button
            key={name}
            role="tab"
            id={'example-' + i}
            aria-selected={selected === i}
            aria-controls="j-response"
            aria-description={ready ? 'Simulated result · ' + conversations[2][i][1] : undefined}
            tabIndex={selected === i ? 0 : -1}
            onFocus={() => d.select(i)}
            onClick={() => d.select(i)}
            onKeyDown={(e) => {
              const index = (
                {
                  ArrowRight: (i + 1) % 3,
                  ArrowLeft: (i + 2) % 3,
                  Home: 0,
                  End: 2,
                } as Record<string, number>
              )[e.key];
              if (index === undefined) return;
              e.preventDefault();
              tabs.current?.querySelectorAll('button')[index].focus();
            }}
          >
            <Icon size={15} />
            {name}
            {automatic && selected === i && <span key={d.take} className="j-progress" aria-hidden="true" />}
          </button>
        );
      })}
    </div>
  );
}

// Keep short edits quiet. The cursor and mink show the work.
const activities = {
  2: ['Building the view', 'Finding downbeats', 'Installing LTX-Video'],
  3: ['Making five stills', 'Reframing'],
  4: [undefined, 'Lining up the cuts'],
};

function Turn({ paused, children }: { paused: boolean; children: ReactNode }) {
  // A new selection made while paused opens as a still. Resuming should
  // only move an exchange that was already moving at the time of Pause.
  const [still] = useState(paused);
  return (
    <div className="j-turn" data-still={still}>
      {children}
    </div>
  );
}

function Exchange({
  chapter,
  step,
  d,
  waiting,
}: {
  chapter: Chapter;
  step: number;
  d: Director;
  waiting: false | 'loading' | 'failed';
}) {
  const index = exchangeAt(chapter, step);
  const previous = previousExchange(chapter, index, d.repeatingMix);
  const [request, reply, chip] = conversations[chapter][index];
  const handoff = chapter === 4 && index === 0;
  const activity = activities[chapter][index];
  const trimming = handoff && step < 2;
  const animating = chapter === 3 && step >= 2 && step < 7;
  const live = (d.section === chapter || (chapter === 4 && d.section === 5)) && d.playing && !d.reduced;
  // A chapter can scroll into sight while the previous demonstration still
  // owns the stage. Keep the question still and reserve the answer's place.
  const upcoming = d.section < chapter;
  return (
    <div
      data-speaking={live && !waiting}
      data-upcoming={upcoming}
      className="j-dialog"
      data-beat={chapter === 4 && step === 3}
      id={chapter === 2 ? 'j-response' : undefined}
      role={chapter === 2 ? 'tabpanel' : undefined}
      aria-labelledby={chapter === 2 ? 'example-' + index : undefined}
    >
      {previous && (
        <div className="j-memory" key={previous[0] + d.take} aria-hidden="true">
          <p>
            <MousePointer2 size={16} fill="currentColor" />
            {previous[0]}
          </p>
          <p>
            <img src="/astrid-mink-provisional.webp" alt="" />
            {previous[1]}
          </p>
        </div>
      )}
      <Turn key={index + '-' + d.take} paused={d.section === chapter && d.paused && !d.playing}>
        <p className="j-request">
          <span className="astrid-visually-hidden">You · </span>
          <span>{request}</span>
        </p>
        <div className="j-answer">
          {waiting === 'loading' && <span className="j-waiting">Preparing the editor…</span>}
          {!waiting && live && activity && (
            <span className="j-thinking" aria-hidden="true">
              {activity}
              <span>···</span>
            </span>
          )}
          {/* The cursor and mink show the handoff. Reserve the reply's space
              until the clips meet so the request and controls stay put. */}
          <div
            className="j-reply"
            data-wait={trimming || animating}
            data-delivered={chapter === 3 && step === 7}
            aria-hidden={trimming || upcoming || !!waiting}
          >
            <strong>
              <img alt="" src="/astrid-mink-provisional.webp" />
              Astrid
            </strong>
            <p key={String(animating)}>{animating ? 'Animating the five shots…' : reply}</p>
            {!animating && (
              <span className="j-chip" data-highlight={chapter === 4 && index === 1}>
                <Check className="j-pocket" size={13} aria-hidden="true" />
                {chip}
              </span>
            )}
          </div>
        </div>
      </Turn>
    </div>
  );
}

function Controls({ chapter, d }: { chapter: Chapter; d: Director }) {
  const [open, setOpen] = useState(false);
  const earlier = previousExchange(chapter, 0);
  const showPause = !d.reduced || (d.section === chapter && d.playing);
  const replayLabel = showPause ? 'Replay' : 'Show the steps';
  const replay = useRef<HTMLButtonElement>(null);
  const pauseFocused = useRef(false);
  const transcript = useRef<HTMLDetailsElement>(null);
  const closeTimer = useRef<number>();
  const canSlide = d.active && !d.reduced && d.section === chapter;
  useEffect(() => () => window.clearTimeout(closeTimer.current), []);

  const closeTranscript = useCallback(() => {
    const details = transcript.current;
    if (!details) return;
    details.open = false;
    const summary = details.querySelector('summary');
    summary?.focus({ preventScroll: true });
    // The pinned sheet remains reachable as the last chapter lifts.
    // Escape should also put its button back within reach.
    if (window.innerWidth < 1100 && summary && summary.getBoundingClientRect().top < 0) {
      const top = details.closest('.j-copy')?.getBoundingClientRect().top;
      if (top && top < 0) window.scrollBy({ top, behavior: 'instant' });
    }
  }, []);

  useEffect(() => {
    if (!open || !d.active || d.section !== chapter) return;
    // A touch in WebKit can leave the keyboard at the document body.
    // Keep focus where the browser left it until Escape is pressed.
    const dismiss = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.target !== document.body) return;
      if (window.innerWidth >= 1100 || !transcript.current?.open) return;
      event.preventDefault();
      closeTranscript();
    };
    document.addEventListener('keydown', dismiss);
    return () => document.removeEventListener('keydown', dismiss);
  }, [open, d.active, d.section, chapter, closeTranscript]);

  useLayoutEffect(() => {
    // The compact transcript occupies the explanation's space. It belongs
    // to this chapter only and must not reopen when coming back up.
    const details = transcript.current;
    if (!details) return;
    if (chapter !== d.section && details.open) {
      // A wide column may keep an earlier transcript open. Close it
      // when the next resize would turn it into a hidden phone sheet.
      const phone = window.matchMedia('(max-width: 1099px)');
      if (!phone.matches) {
        const close = () => {
          if (phone.matches) details.open = false;
        };
        phone.addEventListener('change', close);
        return () => phone.removeEventListener('change', close);
      }
      details.open = false;
    }
    if (!canSlide && !details.open && closeTimer.current !== undefined) {
      window.clearTimeout(closeTimer.current);
      closeTimer.current = undefined;
      const sheet = details.querySelector<HTMLElement>('.j-transcript');
      if (sheet) sheet.inert = false;
      setOpen(false);
    }
  }, [d.section, chapter, canSlide]);

  useLayoutEffect(() => {
    if (showPause) return;
    // At the end of a slideshow Pause disappears. Only restore focus
    // if the visitor was still on that button in this chapter.
    if (
      pauseFocused.current &&
      d.active &&
      d.section === chapter &&
      document.activeElement === document.body
    ) {
      replay.current?.focus({ preventScroll: true });
    }
    pauseFocused.current = false;
  }, [showPause, d.active, d.section, chapter]);

  return (
    <div
      className="j-controls"
      onClickCapture={(event) => {
        // On tall screens the next transcript or pause control can be
        // tapped before its chapter owns the pinned editor.
        if (d.section === chapter || !(event.target instanceof Element)) return;
        const control = event.target.closest<HTMLElement>('button, summary, audio');
        if (control) d.focusChapter(chapter, control);
      }}
    >
      <button
        ref={replay}
        onClick={() => d.replay(chapter)}
        title={replayLabel}
        aria-label={replayLabel + ' · ' + chapters[chapter - 2][0]}
      >
        {showPause ? <RotateCcw size={14} /> : <Play size={14} />}
        <span className="j-transport-name">{replayLabel}</span>
      </button>
      {showPause && (
        <button
          onFocus={() => {
            pauseFocused.current = true;
          }}
          onBlur={() => {
            pauseFocused.current = false;
          }}
          aria-label={d.paused ? 'Resume' : 'Pause'}
          title={d.paused ? 'Resume' : 'Pause'}
          onClick={() => d.pause(!d.paused)}
        >
          {d.paused ? <Play size={14} /> : <Pause size={14} />}
          <span className="j-transport-name">{d.paused ? 'Resume' : 'Pause'}</span>
        </button>
      )}
      <details
        ref={transcript}
        onKeyDown={(e) => {
          if (e.key === 'Escape' && e.currentTarget.open) {
            e.preventDefault();
            closeTranscript();
          }
        }}
        onToggle={(e) => {
          const details = e.currentTarget;
          const sheet = details.querySelector<HTMLElement>('.j-transcript');
          window.clearTimeout(closeTimer.current);
          closeTimer.current = undefined;
          if (sheet) sheet.inert = false;
          if (details.open) {
            setOpen(true);
            d.pause(true);
            // Large text and its transcript share one scroll pane.
            // Keep the summary at its upper edge as the log opens.
            const pane = details.closest<HTMLElement>('.j-copy[tabindex="0"]');
            if (pane)
              pane.scrollTop += details.getBoundingClientRect().top - pane.getBoundingClientRect().top - 12;
            return;
          }
          // Stop immediately, retaining the score controls only while the
          // paper is sliding out. A second tap can reverse the transition.
          details.querySelector('audio')?.pause();
          const slide = sheet
            ?.getAnimations?.()
            .find(
              (animation) =>
                'transitionProperty' in animation && animation.transitionProperty === 'translate',
            );
          if (!canSlide || !slide || !sheet) {
            setOpen(false);
            return;
          }
          sheet.inert = true;
          // The native disclosure can hide the child before its finished
          // promise settles. Follow the actual exit duration, including reversals.
          const duration = Number(slide.effect?.getComputedTiming().endTime ?? 0);
          closeTimer.current = window.setTimeout(() => {
            closeTimer.current = undefined;
            sheet.inert = false;
            if (!details.open) setOpen(false);
          }, duration);
        }}
      >
        <summary>
          <ScrollText size={15} className="j-pocket" />
          {chapter === 4 ? 'Transcript & score' : 'Transcript'}
        </summary>
        {/* The sticky Close button is also the keyboard entry to the transcript.
            Firefox otherwise inserts an extra tab stop only on longer chapters. */}
        <div className="j-transcript" tabIndex={-1}>
          <div className="j-log-head j-pocket">
            <strong>{chapters[chapter - 2][0]}</strong>
            <button type="button" onClick={closeTranscript} aria-label="Close transcript">
              <X size={18} />
            </button>
          </div>
          {open && chapter === 4 && (
            <Soundtrack
              active={d.active && chapter === d.section}
              onPlay={() => d.pause(true)}
              onCompare={d.compareEdit}
            />
          )}
          {earlier && (
            <p>
              <b>From {chapters[chapter - 3][0]}</b>
              <br />
              <b>You</b> {earlier[0]}
              <br />
              <b>Astrid</b> {earlier[1]} ({earlier[2]})
            </p>
          )}
          {conversations[chapter].map(([q, a, c]) => (
            <p key={q}>
              <b>You</b> {q}
              <br />
              <b>Astrid</b> {a} ({c})
            </p>
          ))}
          {chapter === 4 && <p>{historyRows.join('. ')}. The lake sources stay unchanged.</p>}
          {chapter === 3 && (
            <div className="j-mobile-readouts">
              <Readouts step={d.section === 3 ? d.readyStep : lastStep[3]} />
            </div>
          )}
        </div>
      </details>
    </div>
  );
}

// The labels are the same in both layouts. On a small screen, set the
// last phrase of each headline in the italic of the same typeface.
const emphasis = ['agent can extend.', 'the setup pain.', 'with deep tools.'];
const stops = ['Astrid', ...chapters.map(([name]) => name), 'The vision'];

function ChapterLinks({ d }: { d: Director }) {
  const page = Math.max(2, Math.min(4, d.section));

  function rememberChapter(event: MouseEvent<HTMLAnchorElement>) {
    if (
      event.defaultPrevented ||
      event.button !== 0 ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.altKey
    )
      return;
    // Swipes leave the URL alone. Correct the departure before the browser
    // follows the link, even when its destination is already in the URL.
    const from = '#' + chapterIds[page - 2];
    if (location.hash !== from) history.replaceState(history.state, '', from);
  }

  return (
    <div className="j-page-range j-pocket">
      <div className="j-page-pin">
        <nav
          className="j-page-links"
          aria-label="Chapters"
          data-title={d.reading ? '0' + page + ' / ' + stops[page - 1] : undefined}
          onFocusCapture={(event) => {
            if (d.section === 5 && event.target.matches(':focus-visible'))
              document.getElementById('edit')?.scrollIntoView?.({ behavior: 'instant' });
          }}
        >
          <div className="j-page-rule" aria-hidden="true">
            <i />
          </div>
          <a
            href={'#' + (page === 2 ? 'tour-start' : chapterIds[page - 3])}
            aria-label={'Previous chapter · ' + stops[page - 2]}
            onClick={rememberChapter}
          >
            <ArrowUp size={20} />
          </a>
          <a
            href={'#' + chapterIds[page - 1]}
            aria-label={'Next chapter · ' + stops[page]}
            onClick={rememberChapter}
          >
            <ArrowDown size={20} />
          </a>
        </nav>
      </div>
    </div>
  );
}

function MachineRoute({ step }: { step: number }) {
  return (
    <div className="j-pocket j-machines" data-cloud={step >= 2}>
      <div>
        <strong>
          <Monitor size={15} />
          Your machine
        </strong>
        <span>{step === 1 ? 'Flux Fill · 9:16' : 'Flux.1 dev · ComfyUI'}</span>
      </div>
      <i aria-hidden="true" />
      <div>
        <strong>
          <Cloud size={16} />
          Cloud
          {step >= 2 && (
            <small>
              {step - 2}/5<span className="astrid-visually-hidden"> ready</span>
            </small>
          )}
        </strong>
        <span>{step < 2 ? 'Standing by' : 'Wan 2.2 · Wan2GP'}</span>
      </div>
    </div>
  );
}

export const JourneyStory = memo(function JourneyStory({
  director: d,
  ready = true,
  retry,
}: {
  director: Director;
  ready?: boolean;
  retry?: () => void;
}) {
  // Keep the selected tab, current request and receipt together until the
  // chapter has folded away. The real controls still read the live state.
  const [previous, remember] = useState<Director>();
  useEffect(() => {
    if (previous && d.section === 1 && d.active && !d.reduced) {
      const timer = window.setTimeout(() => remember(undefined), 720);
      return () => clearTimeout(timer);
    }
    remember(d.section === 2 && ready && d.active && !d.reduced ? d : undefined);
  }, [d, ready, previous]);
  return (
    <div className="j-story">
      <a
        tabIndex={d.section === 1 ? -1 : 0}
        className="j-home-link"
        href="#astrid-hero-title"
        onClick={(event) => {
          event.preventDefault();
          window.scrollTo({ top: 0, behavior: 'instant' });
          document.querySelector<HTMLElement>('.astrid-public-site')?.focus({ preventScroll: true });
        }}
      >
        Back to Astrid
      </a>
      {([2, 3, 4] as const).map((chapter) => {
        const [tag, title, description] = chapters[chapter - 2];
        const id = chapterIds[chapter - 2];
        const accent = emphasis[chapter - 2];
        const active = d.section === chapter;
        const held = chapter === 2 && d.section === 1 && d.active && !d.reduced ? previous : undefined;
        const step =
          active || (chapter === 4 && d.section === 5)
            ? d.readyStep
            : d.section > chapter
              ? lastStep[chapter]
              : 0;
        return (
          <section
            className="j-chapter"
            data-held={held?.step}
            {...(held ? { inert: '' } : {})}
            data-present={active || (chapter === 4 && d.section === 5)}
            onFocusCapture={(event) => {
              if (event.target.matches(':focus-visible'))
                d.focusChapter(chapter, event.target as HTMLElement);
            }}
            key={id}
            id={id}
            aria-labelledby={id + '-title'}
          >
            <div className="j-page-range">
              <div
                className="j-copy"
                role={d.reading ? 'group' : undefined}
                aria-labelledby={d.reading ? id + '-title' : undefined}
                tabIndex={d.reading && active ? 0 : undefined}
              >
                <div className="j-note">
                  <div className="j-eyebrow">
                    <span>0</span>
                    <span className="j-digit">{chapter}</span>
                    <span className="j-slash"> / </span>
                    <span className="j-tag">{tag}</span>
                  </div>
                  <h2 id={id + '-title'}>
                    <span>{title.slice(0, -accent.length).trimEnd()}</span> <em>{accent}</em>
                  </h2>
                  <p className="j-deck">{description}</p>
                </div>
                {active && retry && (
                  <button className="j-retry" onClick={retry}>
                    Editor unavailable · Retry editor
                  </button>
                )}
                <div className="j-example">
                  Scripted demo<span className="j-divider"> · </span>
                  <span>Simulated results</span>
                </div>
                {chapter === 2 && <ExampleTabs d={held ?? d} ready={ready} />}
                <Exchange
                  chapter={chapter}
                  step={held?.readyStep ?? step}
                  d={held ?? d}
                  waiting={active && !ready && (retry ? 'failed' : 'loading')}
                />
                <Controls chapter={chapter} d={d} />
                {chapter === 3 && <MachineRoute step={step} />}
              </div>
            </div>
          </section>
        );
      })}
      <ChapterLinks d={d} />
    </div>
  );
});

export const JourneyFinale = memo(function JourneyFinale({
  onOpenVision,
  copyRef,
}: {
  onOpenVision?: () => void;
  copyRef?: RefObject<HTMLDivElement>;
}) {
  return (
    <section className="j-finale" id="vision" aria-labelledby="j-vision-title">
      <div ref={copyRef}>
        <div className="j-eyebrow">The vision</div>
        <h2 id="j-vision-title">Unlocking the creative potential of the open‑source ecosystem.</h2>
        <p>Everyone, with local models and agents, pushing the open-source movement forward together.</p>
        <a href={VISION_PATH} onClick={(event) => followInPage(event, onOpenVision)}>
          Read the full vision <span aria-hidden="true">→</span>
        </a>
      </div>
      <div className="j-lookup" aria-hidden="true" />
    </section>
  );
});
