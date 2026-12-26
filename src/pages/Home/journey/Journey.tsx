import { memo, useLayoutEffect, useRef, useState, type CSSProperties, type RefObject } from 'react';
import { MousePointer2, Pause, Play, RotateCcw } from 'lucide-react';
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
import './JourneyMotion.css';

export { JourneyStage } from './JourneyStage';

function ExampleTabs({ d }: { d: Director }) {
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

function Exchange({ chapter, step, d }: { chapter: Chapter; step: number; d: Director }) {
  const index = exchangeAt(chapter, step);
  const previous = previousExchange(chapter, index, d.repeatingMix);
  const [request, reply, chip] = conversations[chapter][index];
  const handoff = chapter === 4 && index === 0;
  const trimming = handoff && step < 2;
  const animating = chapter === 3 && step >= 2 && step < 7;
  const live = d.section === chapter && d.playing && !d.reduced;
  // A chapter can scroll into sight while the previous demonstration still
  // owns the stage. Keep the question still and reserve the answer's place.
  const upcoming = d.section < chapter;
  return (
    <div
      data-speaking={live}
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
      <div key={index + '-' + d.take} className="j-turn">
        <p className="j-request">
          <span className="astrid-visually-hidden">You · </span>
          {request}
        </p>
        <div className="j-answer">
          {live && !animating && !handoff && (
            <span className="j-thinking" aria-hidden="true">
              Thinking<span>···</span>
            </span>
          )}
          {/* The cursor and mink show the handoff. Reserve the reply's space
              until the clips meet so the request and controls stay put. */}
          <div className="j-reply" data-wait={trimming || animating} aria-hidden={trimming || upcoming}>
            <strong>
              <img alt="" src="/astrid-mink-provisional.webp" />
              Astrid
            </strong>
            <p key={String(animating)}>{animating ? 'Animating the five shots…' : reply}</p>
            {!animating && (
              <span className="j-chip" data-highlight={chapter === 4 && index === 1}>
                {chip}
              </span>
            )}
          </div>
        </div>
      </div>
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
        aria-label={replayLabel + ' · ' + chapters[chapter - 2][0]}
      >
        <RotateCcw size={14} />
        {replayLabel}
      </button>
      {showPause && (
        <button
          onFocus={() => {
            pauseFocused.current = true;
          }}
          onBlur={() => {
            pauseFocused.current = false;
          }}
          onClick={() => d.pause(!d.paused)}
        >
          {d.paused ? <Play size={14} /> : <Pause size={14} />}
          {d.paused ? 'Resume' : 'Pause'}
        </button>
      )}
      <details
        onToggle={(e) => {
          setOpen(e.currentTarget.open);
          if (e.currentTarget.open) d.pause(true);
        }}
      >
        <summary>{chapter === 4 ? 'Transcript & score' : 'Transcript'}</summary>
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
      </details>
    </div>
  );
}

export const JourneyStory = memo(function JourneyStory({
  director: d,
  retry,
}: {
  director: Director;
  retry?: () => void;
}) {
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
        const active = d.section === chapter;
        const step = active ? d.step : d.section > chapter ? lastStep[chapter] : 0;
        return (
          <section
            className="j-chapter"
            onFocusCapture={(event) => {
              if (event.target.matches(':focus-visible'))
                d.focusChapter(chapter, event.target as HTMLElement);
            }}
            key={id}
            id={id}
            aria-labelledby={id + '-title'}
          >
            <div className="j-copy">
              <div className="j-eyebrow">
                0{chapter} / {tag}
              </div>
              <h2 id={id + '-title'}>{title}</h2>
              <p className="j-deck">{description}</p>
              {active && retry && (
                <button className="j-retry" onClick={retry}>
                  Editor unavailable · Retry editor
                </button>
              )}
              <div className="j-example">Scripted demo · Simulated results</div>
              {chapter === 2 && <ExampleTabs d={d} />}
              <Exchange chapter={chapter} step={step} d={d} />
              <Controls chapter={chapter} d={d} />
              {chapter === 3 && (
                <div className="j-mobile-readouts">
                  <Readouts step={step} />
                </div>
              )}
            </div>
          </section>
        );
      })}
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
