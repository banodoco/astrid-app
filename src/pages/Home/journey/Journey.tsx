import {
  memo,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent,
  type RefObject,
} from 'react';
import { ArrowDown, ArrowRight, ArrowUp, Cloud, Monitor } from 'lucide-react';
import { APP_ENTRY_PATH } from '@/app/entryClassification';
import { followInPage, VISION_PATH } from '../publicAstridLinks';
import { chapterIds, exampleDelay, lastStep } from './journeyMotion';
import type { Director } from './useJourneyDirector';
import { chapters, examples, icons, conversations } from './journeyScript';
import { JourneyMessenger, usePocketLayout, type OpeningInbox } from './JourneyMessenger';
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
import './JourneyColumn.css';
import './JourneyMessenger.css';

export { JourneyStage } from './JourneyStage';

function ExampleTabs({ d, ready }: { d: Director; ready: boolean }) {
  const tabs = useRef<HTMLDivElement>(null);
  // The tabs can still be on screen as Generate comes into view. The
  // highlight belongs to the last tool the visitor saw, even on a quick flick.
  const [lastSelection, setLastSelection] = useState(0);
  useEffect(() => {
    if (d.section === 2) setLastSelection(d.step);
  }, [d.section, d.step]);
  const selected = d.section === 2 ? d.step : d.section > 2 ? lastSelection : 0;
  const automatic = d.section === 2 && d.settled && d.playing && !d.reduced;
  const [, result, layer] = conversations[2][selected];
  return (
    <>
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
              aria-controls="j-example-result"
              aria-description={ready ? conversations[2][i][1] : undefined}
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
      {/* The visual stack is decorative for screen readers. A tab still has
        its own result even when the conversation is minimized. */}
      <div
        id="j-example-result"
        className="astrid-visually-hidden"
        role="tabpanel"
        aria-live="off"
        aria-labelledby={'example-' + selected}
      >
        {ready && layer + ' · ' + result}
      </div>
    </>
  );
}

const stops = ['Astrid', ...chapters.map(({ tag }) => tag), 'The vision'];

function ChapterLinks({ d }: { d: Director }) {
  const page = Math.min(4, d.section);
  const previous = useRef<HTMLAnchorElement>(null);
  const next = useRef<HTMLAnchorElement>(null);
  useLayoutEffect(() => {
    if (page === 1 && previous.current === document.activeElement) {
      next.current?.focus({ preventScroll: true });
    }
  }, [page]);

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
    // A clean URL already points to the opening. A swipe back to it
    // can leave a later chapter in the URL, including this link’s own target.
    if (page === 1 && !chapterIds.some((id) => location.hash === '#' + id)) return;
    const from = page === 1 ? '#tour-start' : '#' + chapterIds[page - 2];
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
            ref={previous}
            aria-hidden={page === 1}
            tabIndex={page === 1 ? -1 : undefined}
            href={'#' + (page <= 2 ? 'tour-start' : chapterIds[page - 3])}
            aria-label={page === 1 ? undefined : 'Previous chapter · ' + stops[page - 2]}
            onClick={rememberChapter}
          >
            <ArrowUp size={20} />
          </a>
          <a
            ref={next}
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
  agentSeen,
  onAgentRead,
  inbox,
}: {
  director: Director;
  ready?: boolean;
  retry?: () => void;
  agentSeen?: boolean;
  onAgentRead?: (seen: true) => void;
  inbox?: OpeningInbox;
}) {
  // Keep the selected tab in place until the editor is back at the top.
  const [previous, remember] = useState<Director>();
  const pocket = usePocketLayout();
  useEffect(() => {
    if (previous && d.section === 1 && d.active && !d.reduced) {
      const timer = window.setTimeout(() => remember(undefined), 720);
      return () => clearTimeout(timer);
    }
    remember(d.section === 2 && ready && d.active && !d.reduced ? d : undefined);
  }, [d, ready, previous]);
  return (
    <>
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
          const copy = chapters[chapter - 2];
          const { tag } = copy;
          const { title, accent, description } = pocket ? copy.pocket : copy;
          const id = chapterIds[chapter - 2];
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
                  onKeyDown={
                    d.reading
                      ? (event) => {
                          // When a short note fits the large-text pane, native End
                          // would jump the whole page to Vision instead.
                          if (
                            event.target !== event.currentTarget ||
                            (event.key !== 'Home' && event.key !== 'End')
                          )
                            return;
                          event.preventDefault();
                          event.currentTarget.scrollTop =
                            event.key === 'Home' ? 0 : event.currentTarget.scrollHeight;
                        }
                      : undefined
                  }
                >
                  <div className="j-note">
                    <div className="j-eyebrow">
                      <span>0</span>
                      <span className="j-digit">{chapter}</span>
                      <span className="j-slash"> / </span>
                      <span className="j-tag">{tag}</span>
                    </div>
                    <h2 id={id + '-title'} aria-label={title + ' ' + accent}>
                      <span>{title} </span>
                      <em>{accent}</em>
                    </h2>
                    <p className="j-deck">{description}</p>
                  </div>
                  {active && retry && (
                    <button className="j-retry" onClick={retry}>
                      Editor unavailable · Retry editor
                    </button>
                  )}
                  {chapter === 2 && <ExampleTabs d={held ?? d} ready={ready} />}
                  {chapter === 3 && <MachineRoute step={step} />}
                </div>
              </div>
            </section>
          );
        })}
        <ChapterLinks d={d} />
      </div>
      <JourneyMessenger
        d={d}
        waiting={ready ? false : retry ? 'failed' : 'loading'}
        inbox={inbox}
        agentSeen={agentSeen}
        onAgentRead={onAgentRead}
      />
    </>
  );
});

export const JourneyFinale = memo(function JourneyFinale({
  onOpenVision,
  copyRef,
}: {
  onOpenVision?: () => void;
  copyRef?: RefObject<HTMLDivElement>;
}) {
  const pocket = usePocketLayout();
  return (
    <section className="j-finale" id="vision" aria-labelledby="j-vision-title">
      <div ref={copyRef}>
        <div className="j-eyebrow">The vision</div>
        <h2 id="j-vision-title">What if your tools could help the next artist?</h2>
        <p>
          {pocket
            ? 'The beat-sync tool you made for one cut could be the starting point for someone else’s film.'
            : 'We’re building Astrid around open models so another artist can take your beat-sync tool and make it their own.'}
        </p>
        <div className="j-finale-actions">
          <a href={VISION_PATH} onClick={(event) => followInPage(event, onOpenVision)}>
            <span>Read the full vision</span>
            <ArrowRight size={18} aria-hidden="true" />
          </a>
          {pocket && (
            <a href={APP_ENTRY_PATH} className="j-finale-demo">
              Check out the live demo
              <ArrowRight size={18} aria-hidden="true" />
            </a>
          )}
        </div>
      </div>
      <div className="j-lookup" aria-hidden="true" />
    </section>
  );
});
