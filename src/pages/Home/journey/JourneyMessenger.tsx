import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ChevronDown, ArrowDown } from 'lucide-react';
import { LIGHT_STUDY_SCRIPT } from '../content/light-study-v1/authored-script';
import type { Director } from './useJourneyDirector';
import { runCountdown, type Countdown } from './journeyMotion';
import { addMessage, delivery, type Message } from './journeyMessages';
import { exchangeAt } from './journeyScript';

const first: Message = {
  chapter: 1,
  request: LIGHT_STUDY_SCRIPT.request,
  reply: LIGHT_STUDY_SCRIPT.response,
};
const ease = 'cubic-bezier(.18,.74,.18,1)';

type Props = { d: Director; waiting: false | 'loading' | 'failed' };

function useMessages({ d, waiting }: Props) {
  const [messages, setMessages] = useState<Message[]>([first]);
  const timer = useRef<Countdown | null>(null);
  const chapter = d.section === 5 ? 4 : d.section;
  const { message, delay } =
    chapter === 1
      ? { message: first, delay: 0 }
      : delivery(chapter, d.readyStep, d.playing && !d.reduced, waiting);
  const { request, reply, pending } = message;
  useLayoutEffect(() => {
    if (chapter === 1) {
      timer.current = null;
      return;
    }
    const turn = { chapter, request, reply, pending };
    setMessages((history) => addMessage(history, turn));
    if (!delay) timer.current = null;
  }, [chapter, request, reply, pending, delay]);
  useEffect(() => {
    if (!delay || !d.active || d.paused) return;
    return runCountdown(timer, request, delay, () => {
      timer.current = null;
      setMessages((history) =>
        history.at(-1)?.request === request ? addMessage(history, { chapter, request, reply }) : history,
      );
    });
  }, [d.active, d.paused, chapter, request, reply, delay]);
  return { messages, request };
}

function Exchange({ turn }: { turn: Message }) {
  return (
    <div className="j-exchange">
      <p className="j-prompt">
        <span className="astrid-visually-hidden">You · </span>
        <span>{turn.request}</span>
      </p>
      <div className="j-bubble" data-pending={!!turn.pending} key={turn.pending ?? 'delivered'}>
        <span className="astrid-visually-hidden">Astrid · </span>
        <span>{turn.pending || turn.reply}</span>
        {turn.pending && (
          <span className="j-pulse" aria-hidden="true">
            <i />
            <i />
            <i />
          </span>
        )}
      </div>
    </div>
  );
}

export function JourneyMessenger({ d, waiting }: Props) {
  const [closed, close] = useState(false);
  const [away, remember] = useState(false);
  const header = useRef<HTMLButtonElement>(null);
  const reader = useRef<HTMLDivElement>(null);
  const flow = useRef<HTMLDivElement>(null);
  const last = useRef<{ key: string; atEnd: boolean }>();
  const { messages, request } = useMessages({ d, waiting });
  const visible = d.section !== 1;
  const open = visible && !closed;
  // A fresh opening includes explicit sends from the Agent view.
  useEffect(() => {
    if (!visible) close(false);
  }, [visible]);
  const key = messages.at(-1)!.request;
  const follow = () => {
    const el = reader.current;
    if (el) el.scrollTop = el.scrollHeight;
    if (last.current) last.current.atEnd = true;
    remember(false);
  };
  useLayoutEffect(() => {
    if (!open || !reader.current || !flow.current) {
      last.current = undefined;
      return;
    }
    // The prompt and editor settle in the same commit. Never tween the seed
    // into the first request while its words are travelling from the composer.
    if (key !== request) return;
    const el = reader.current;
    const before = last.current;
    last.current = { key, atEnd: before?.atEnd ?? true };
    // A reader who scrolls back owns the scroll position until they
    // return to the bottom. Following a reply never scrolls the page.
    if (before && !before.atEnd) {
      remember(true);
      return;
    }
    const distance = el.scrollHeight - el.clientHeight - el.scrollTop;
    follow();
    if (!before || d.reduced || distance <= 1 || !flow.current.animate) return;
    const move = flow.current.animate(
      [{ translate: '0 ' + Math.min(el.clientHeight, distance) + 'px' }, { translate: '0 0' }],
      { duration: before.key === key ? 270 : 430, easing: ease },
    );
    return () => move.cancel();
  }, [messages, open, key, request, d.reduced]);

  useLayoutEffect(() => {
    const el = reader.current;
    if (!el || !flow.current || !open) return;
    const observer = new ResizeObserver(() => {
      if (last.current?.atEnd) el.scrollTop = el.scrollHeight;
    });
    observer.observe(el);
    observer.observe(flow.current);
    return () => observer.disconnect();
  }, [open]);

  const status = closed ? 'Open conversation' : 'Minimize conversation';
  return (
    <div
      className="j-messenger-track"
      aria-hidden={!visible || d.section === 5}
      {...(!visible || d.section === 5 ? { inert: '' } : {})}
    >
      <div className="j-messenger-pin">
        <aside
          className="j-messenger"
          data-open={open}
          data-visible={visible}
          aria-label="Astrid conversation"
          onKeyDown={(e) => {
            if (e.key === 'Escape' && open) {
              e.preventDefault();
              close(true);
              header.current?.focus({ preventScroll: true });
            }
          }}
        >
          <div className="j-inbox">
            <div className="j-chat-dock">
              <button
                type="button"
                ref={header}
                className="j-chat-heading"
                aria-label={status}
                title={status}
                aria-expanded={open}
                aria-controls="j-response"
                onClick={() => close(!closed)}
              >
                <span className="j-chat-avatar">
                  <img src="/astrid-mink-provisional.webp" alt="" />
                </span>
                <strong>Astrid</strong>
                <ChevronDown size={18} aria-hidden="true" />
              </button>
              <div
                id="j-response"
                className="j-thread"
                tabIndex={open ? 0 : -1}
                ref={reader}
                {...(!open ? { inert: '' } : {})}
                role={d.section === 2 ? 'tabpanel' : 'log'}
                aria-live="off"
                aria-label={d.section === 2 ? undefined : 'Messages about this edit'}
                aria-labelledby={d.section === 2 ? 'example-' + exchangeAt(2, d.readyStep) : undefined}
                onScroll={(event) => {
                  const el = event.currentTarget;
                  const bottom = el.scrollHeight - el.scrollTop - el.clientHeight < 8;
                  if (last.current) last.current.atEnd = bottom;
                  remember(!bottom);
                }}
              >
                <div className="j-thread-roll">
                  <div className="j-thread-flow" ref={flow}>
                    {messages.map((item) => (
                      <Exchange key={item.request} turn={item} />
                    ))}
                  </div>
                </div>
              </div>
              {away && open && (
                <button type="button" className="j-latest" onClick={follow} aria-label="Latest message">
                  <ArrowDown size={16} />
                  Latest
                </button>
              )}
            </div>
          </div>
        </aside>
      </div>
    </div>
  );
}
