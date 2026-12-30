import { createContext, useContext, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { moveConversation } from './journeyLaunch';
import { useJourney } from './JourneyContext';

const Frame = createContext<HTMLDivElement | null>(null);

// The two transcripts have different providers, playback and scroll state.
// Portal both into one stable DOM node. Changing a portal's target on each
// trip would remount its contents and lose the reader's place.
export function ConversationWindow({ children }: { children: ReactNode }) {
  const [frame] = useState(() => {
    if (typeof document === 'undefined') return null;
    const element = document.createElement('div');
    element.className = 'j-chat-frame';
    return element;
  });
  return <Frame.Provider value={frame}>{children}</Frame.Provider>;
}

export function ConversationContents({ home = false, children }: { home?: boolean; children: ReactNode }) {
  const frame = useContext(Frame);
  const marker = useRef<HTMLSpanElement>(null);
  const { section, reduced } = useJourney();
  useLayoutEffect(() => {
    if (!frame || (home && section !== 1)) return;
    const parent = marker.current?.parentElement;
    if (!parent || frame.parentElement === parent) return;
    const page = parent?.closest<HTMLElement>('.astrid-public-site');
    if (!page) return;
    const agent = page.dataset.audience === 'agent';
    // During an App toggle the editor already animates the whole surface
    // into its launcher. Leave the contents with it until the next chapter.
    if (section === 1 && !agent && frame.isConnected) return;
    if (home !== (section === 1 && agent)) return;
    moveConversation(frame, parent, home, agent && !reduced);
  });

  if (!frame) return home ? <>{children}</> : <div className="j-chat-frame">{children}</div>;
  return <><span ref={marker} hidden />{createPortal(children, frame)}</>;
}
