import { memo, useLayoutEffect, useRef, type MouseEvent, type RefObject } from 'react';
import { ArrowDown, ArrowRight, ArrowUp } from 'lucide-react';
import { APP_ENTRY_PATH } from '@/app/entryClassification';
import { followInPage, VISION_PATH } from '../publicAstridLinks';
import { chapterIds } from './journeyMotion';
import type { Director } from './useJourneyDirector';
import { chapters } from './journeyScript';
import { JourneyMessenger } from './JourneyMessenger';
import './Journey.css';
import './JourneyStage.css';
import './StackInspector.css';
import './JourneyLayout.css';
import './JourneyHandoffs.css';
import './JourneyPocket.css';
import './JourneyMotion.css';
import './JourneyPocketMotion.css';
import './JourneyOpening.css';
import './JourneyReading.css';
import './JourneyColumn.css';
import './JourneyMessenger.css';
import './LayerStack.css';

export { JourneyStage } from './JourneyStage';

const stops = ['Astrid', ...chapters.map(({ tag }) => tag), 'The vision'];

function ChapterLinks({ d }: { d: Director }) {
  const page = d.section === 5 ? 4 : d.section;
  const previous = useRef<HTMLAnchorElement>(null);
  const next = useRef<HTMLAnchorElement>(null);
  useLayoutEffect(() => {
    if (page === 1 && previous.current === document.activeElement) {
      next.current?.focus({ preventScroll: true });
    }
  }, [page]);

  // A tap on a moving, pinned link can finish without a compatibility
  // click. Accept a single stationary touch and leave a swipe to the page.
  const touch = useRef<
    { id: number; x: number; y: number; page: Director['section']; moved?: boolean } | 'handled'
  >();
  function isTap(finger: React.Touch) {
    const start = touch.current;
    return (
      start &&
      start !== 'handled' &&
      finger.identifier === start.id &&
      Math.hypot(finger.clientX - start.x, finger.clientY - start.y) <= 10
    );
  }

  function arrow(direction: -1 | 1): React.AnchorHTMLAttributes<HTMLAnchorElement> {
    return {
      onPointerDown() {
        touch.current = undefined;
      },
      onTouchStart(event) {
        const finger = event.touches[0];
        touch.current =
          event.touches.length === 1
            ? { id: finger.identifier, x: finger.clientX, y: finger.clientY, page }
            : undefined;
      },
      onTouchMove(event) {
        const start = touch.current;
        if (event.touches.length !== 1) touch.current = undefined;
        else if (start && start !== 'handled' && !isTap(event.touches[0])) start.moved = true;
      },
      onTouchCancel() {
        touch.current = undefined;
      },
      onTouchEnd(event) {
        const start = touch.current;
        if (!start || start === 'handled' || event.touches.length) return;
        // A thumb can drift beyond our tap radius and still earn a native
        // click inside the link. Suppress only a duplicate activation.
        if (start.moved || !isTap(event.changedTouches[0])) return;
        touch.current = 'handled';
        if (event.cancelable) event.preventDefault();
        // A fling can move the chapter under a stationary thumb between
        // press and release. Follow the link the reader actually pressed.
        d.moveChapter(direction, start.page);
      },
      onClick(event: MouseEvent<HTMLAnchorElement>) {
        if (
          event.defaultPrevented ||
          event.button ||
          event.metaKey ||
          event.ctrlKey ||
          event.shiftKey ||
          event.altKey
        )
          return;
        event.preventDefault();
        // A non-cancelable touch can still emit a click. Enter and assistive
        // activation have no click count and must always work.
        if (!event.detail) d.moveChapter(direction);
        else if (touch.current !== 'handled') d.moveChapter(direction, touch.current?.page);
        touch.current = undefined;
      },
    };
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
              document.getElementById(chapterIds[2])?.scrollIntoView?.({ behavior: 'instant' });
          }}
        >
          <div className="j-page-rule" aria-hidden="true">
            <i />
          </div>
          {/* This line shares the arrows' pin. Each chapter retains its own
              accessible label, including when the page becomes a column. */}
          <div className="j-page-index" aria-hidden="true">
            0
            <span>
              {chapters.map(({ tag }, index) => (
                <span key={tag}>{index + 2}</span>
              ))}
            </span>
            {' / '}
            <span>
              {chapters.map(({ tag }) => (
                <span key={tag}>{tag}</span>
              ))}
            </span>
          </div>
          <a
            ref={previous}
            role={page === 1 ? 'link' : undefined}
            aria-disabled={page === 1 || undefined}
            tabIndex={page === 1 ? -1 : undefined}
            href={page === 1 ? undefined : '#' + (page === 2 ? 'tour-start' : chapterIds[page - 3])}
            aria-label={page === 1 ? 'Previous chapter' : 'Previous chapter · ' + stops[page - 2]}
            {...arrow(-1)}
          >
            <ArrowUp size={20} />
          </a>
          <a
            ref={next}
            href={'#' + chapterIds[page - 1]}
            aria-label={'Next chapter · ' + stops[page]}
            {...arrow(1)}
          >
            <ArrowDown size={20} />
          </a>
        </nav>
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
}: {
  director: Director;
  ready?: boolean;
  retry?: () => void;
  agentSeen?: boolean;
  onAgentRead?: (seen: true) => void;
}) {
  return (
    <>
      <div className="j-story">
        <a
          tabIndex={d.section === 1 ? -1 : 0}
          className="j-home-link"
          href="#tour-start"
          aria-label="Back to Astrid"
          onClick={(event) => {
            if (event.metaKey || event.ctrlKey || event.altKey || event.shiftKey) return;
            event.preventDefault();
            d.goHome(event.detail === 0);
          }}
        >
          <span className="j-home-skip">Back to Astrid</span>
          <span className="j-home-brand" aria-hidden="true">
            <span>
              <img src="/astrid-mink-provisional.webp" alt="" />
            </span>
            <span className="j-home-word">Astrid</span>
          </span>
        </a>
        {([2, 3, 4] as const).map((chapter) => {
          const copy = chapters[chapter - 2];
          const { tag } = copy;
          const { title, accent, description } = copy;
          const id = chapterIds[chapter - 2];
          const active = d.section === chapter;
          return (
            <section
              className="j-chapter"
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
                    <h2 id={id + '-title'} tabIndex={-1} aria-label={title + ' ' + accent}>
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
  return (
    <section className="j-finale" id="vision" aria-labelledby="j-vision-title">
      <div ref={copyRef}>
        <div className="j-eyebrow">The vision</div>
        <h2 id="j-vision-title">What if your tools could help the next artist?</h2>
        <p>The color picker you made for this lake could give another filmmaker their starting palette.</p>
        <div className="j-finale-actions">
          <a href={VISION_PATH} onClick={(event) => followInPage(event, onOpenVision)}>
            <span>Read the full vision</span>
            <ArrowRight size={18} aria-hidden="true" />
          </a>
          <a href={APP_ENTRY_PATH} className="j-finale-demo">
            Check out the live demo
            <ArrowRight size={18} aria-hidden="true" />
          </a>
        </div>
      </div>
      <div className="j-lookup" aria-hidden="true">
        <span className="j-star" />
      </div>
    </section>
  );
});
