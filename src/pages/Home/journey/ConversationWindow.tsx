import { createContext, useContext, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { PHONE_FOLD_ID } from '../publicAstridPhoneConnector';
import { moveConversation } from './journeyLaunch';
import { useJourney } from './JourneyContext';

export interface Opening {
  request: string;
  reply: string;
  result: ReactNode;
  active: boolean;
}

type OpeningSample = Partial<Pick<Opening, 'request' | 'reply'>> & { preview?: ReactNode };

interface Conversation {
  frame: HTMLDivElement | null;
  opening?: Opening;
  setOpening: (value?: Opening) => void;
  preview?: ReactNode;
  setSample: (sample?: OpeningSample) => void;
  minimizeHero?: () => void;
}

const WindowContext = createContext<Conversation | null>(null);
export const useConversationWindow = () => useContext(WindowContext);

// The lazy editor supplies the first turn and the project action. The
// messenger owns the only log, header and composer for the entire tour.
export function ConversationWindow({
  children,
  minimizeHero,
}: {
  children: ReactNode;
  minimizeHero?: () => void;
}) {
  const [opening, setOpening] = useState<Opening>();
  const [sample, setSample] = useState<OpeningSample>();
  const [frame] = useState(() => {
    if (typeof document === 'undefined') return null;
    const element = document.createElement('div');
    element.className = 'j-chat-frame';
    return element;
  });
  return (
    <WindowContext.Provider value={{
      frame, opening: opening && sample ? { ...opening, ...sample } : opening, setOpening,
      preview: sample?.preview, setSample, minimizeHero,
    }}>
      {children}
    </WindowContext.Provider>
  );
}

export function ConversationContents({ home = false, children }: { home?: boolean; children: ReactNode }) {
  const frame = useConversationWindow()?.frame;
  const marker = useRef<HTMLSpanElement>(null);
  const { section, reduced } = useJourney();
  useLayoutEffect(() => {
    if (!frame || (home && section !== 1)) return;
    const parent = marker.current?.parentElement;
    if (!parent || frame.parentElement === parent) return;
    const page = parent.closest<HTMLElement>('.astrid-public-site');
    if (!page) return;
    const agent = page.dataset.audience === 'agent';
    // The App launcher is the folded corner window. Keep the actual log
    // there, including after a visit to Agent, before any scroll starts.
    if (home !== (section === 1 && agent)) return;
    if (!reduced && section === 1 && !agent && frame.parentElement?.matches('.astrid-chat-surface')) {
      // The phone animates the whole card via WAAPI. The desktop uses
      // CSS transitions. Keep the log in the card through either fold.
      // A section change or another toggle can take the window back sooner.
      const fold = frame.parentElement.getAnimations?.().filter(animation =>
        animation.id === PHONE_FOLD_ID ||
        (animation instanceof CSSTransition && ['left', 'top', 'transform', 'width', 'height', 'border-radius']
          .includes(animation.transitionProperty))) ?? [];
      if (fold.length) {
        let current = true;
        void Promise.allSettled(fold.map((animation) => animation.finished)).then(() => {
          if (current) moveConversation(frame, parent, false, false);
        });
        return () => { current = false; };
      }
    }
    moveConversation(frame, parent, home, agent && !reduced, section);
  });

  if (!frame) return home ? <>{children}</> : <div className="j-chat-frame">{children}</div>;
  // Keep the editor loader and retry UI in its own slot, outside the log.
  return (
    <>
      <span ref={marker} hidden />
      {home ? children : createPortal(children, frame)}
    </>
  );
}
