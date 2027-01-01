import { memo, useLayoutEffect, useRef, type RefObject } from 'react';
import { ArrowDown, ArrowRight, ArrowUp } from 'lucide-react';
import { APP_ENTRY_PATH } from '@/app/entryClassification';
import { VISION_PATH } from '../publicAstridLinks';
import { PublicAstridSocialLinks } from '../PublicAstridSocialLinks';
import { chapterIds } from './journeyMotion';
import { useInPageLink } from '../useInPageLink';
import type { Director } from './useJourneyDirector';
import { chapterNames, chapters } from './journeyScript';
import { ChapterPicker } from './ChapterPicker';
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
import './JourneyDeck.css';
import './ChapterPicker.css';

export { JourneyStage } from './JourneyStage';

function ChapterLinks({ d, onPlayDay }: { d: Director; onPlayDay?: () => void }) {
  const page = d.section === 5 ? 4 : d.section;
  const previous = useRef<HTMLAnchorElement>(null);
  const next = useRef<HTMLAnchorElement>(null);
  useLayoutEffect(() => {
    if (page === 1 && previous.current === document.activeElement) {
      next.current?.focus({ preventScroll: true });
    }
  }, [page]);

  const back = useInPageLink(
    d.active ? (keyboard) => (keyboard ? d.moveChapter(-1) : d.moveChapter(-1, page)) : undefined,
  );
  const forward = useInPageLink(
    d.active ? (keyboard) => (keyboard ? d.moveChapter(1) : d.moveChapter(1, page)) : undefined,
  );

  return (
    <div className="j-page-range j-pocket">
      <div className="j-page-pin">
        <nav
          className="j-page-links"
          aria-label="Chapters"
          data-title={d.reading ? '0' + page + ' / ' + chapterNames[page - 1] : undefined}
          onFocusCapture={(event) => {
            if (d.section === 5 && event.target.matches(':focus-visible')) {
              if (event.currentTarget.closest('[data-chapter-deck]')) d.moveChapter(-1);
              else document.getElementById(chapterIds[2])?.scrollIntoView?.({ behavior: 'instant' });
            }
          }}
        >
          <div className="j-page-rule" aria-hidden="true" />
          {d.section !== 5 && d.active && <ChapterPicker section={d.section} onChoose={d.jumpToSection} />}
          {/* This line shares the arrows' pin. Each chapter retains its own
              accessible label, including when the page becomes a column. */}
          <div className="j-page-index" aria-hidden="true">
            {chapters.map(({ tag }) => (
              <span key={tag}>{tag}</span>
            ))}
          </div>
          {onPlayDay && (
            <button type="button" className="j-pocket-day" aria-label="Watch a day go by" title="Watch a day go by" onClick={onPlayDay} />
          )}
          <a
            ref={previous}
            role={page === 1 ? 'link' : undefined}
            aria-disabled={page === 1 || undefined}
            tabIndex={page === 1 ? -1 : undefined}
            href={page === 1 ? undefined : '#' + (page === 2 ? 'tour-start' : chapterIds[page - 3])}
            aria-label={page === 1 ? 'Previous chapter' : 'Previous chapter · ' + chapterNames[page - 2]}
            {...back}
          >
            <span className="j-arrow-face"><ArrowUp size={20} /></span>
          </a>
          <a
            ref={next}
            href={'#' + chapterIds[page - 1]}
            aria-label={'Next chapter · ' + chapterNames[page]}
            {...forward}
          >
            <span className="j-arrow-face"><ArrowDown size={20} /></span>
          </a>
        </nav>
      </div>
    </div>
  );
}

export const JourneyStory = memo(function JourneyStory({
  director: d,
  onPlayDay,
  ready = true,
  retry,
  agentSeen,
  onAgentRead,
}: {
  director: Director;
  onPlayDay?: () => void;
  ready?: boolean;
  retry?: () => void;
  agentSeen?: boolean;
  onAgentRead?: (seen: true) => void;
}) {
  const homeLink = useInPageLink(d.active ? d.goHome : undefined);
  return (
    <>
      <div className="j-story">
        <a
          tabIndex={d.section === 1 ? -1 : 0}
          className="j-home-link"
          href="#tour-start"
          aria-label="Back to Astrid"
          {...homeLink}
        >
          <span className="j-home-skip">Back to Astrid</span>
          <span className="j-home-brand" aria-hidden="true">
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
                    <div className="j-eyebrow">{tag}</div>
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
        <ChapterLinks d={d} onPlayDay={onPlayDay} />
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
  onChooseChapter,
  onPlayDay,
  copyRef,
  phone,
}: {
  onOpenVision?: () => void;
  onChooseChapter?: Director['jumpToSection'];
  onPlayDay?: () => void;
  copyRef?: RefObject<HTMLDivElement>;
  phone?: boolean;
}) {
  const visionLink = useInPageLink(onOpenVision);
  const demo = (
    <a key="demo" href={APP_ENTRY_PATH} className="j-finale-demo">
      Check out the live demo
      <ArrowRight size={18} aria-hidden="true" />
    </a>
  );
  const vision = (
    <a key="vision" href={VISION_PATH} {...visionLink}>
      <span>Read the full vision</span>
      <ArrowRight size={18} aria-hidden="true" />
    </a>
  );
  return (
    <section className="j-finale" id="vision" aria-labelledby="j-vision-title">
      <div ref={copyRef}>
        <div className="j-eyebrow">
          The vision
          {onPlayDay && (
            <button type="button" className="j-pocket-day" aria-label="Watch a day go by" title="Watch a day go by" onClick={onPlayDay} />
          )}
        </div>
        <h2 id="j-vision-title" tabIndex={-1}>What if your tools <em>evolved with you?</em></h2>
        <p>
          We want every layer of Astrid to adapt to how you work, drawing on the best tools and
          techniques shared by the open-source community.
        </p>
        <div className="j-finale-actions">
          {phone ? [vision, demo] : [demo, vision]}
        </div>
      </div>
      <PublicAstridSocialLinks className="j-finale-social" />
      {onChooseChapter && <ChapterPicker section={5} onChoose={onChooseChapter} />}
    </section>
  );
});
