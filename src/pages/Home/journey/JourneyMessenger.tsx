import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type MouseEvent,
} from 'react';
import { ChevronDown } from 'lucide-react';
import { LIGHT_STUDY_SCRIPT } from '../content/light-study-v1/authored-script';
import type { Director } from './useJourneyDirector';
import { runCountdown, type Countdown } from './journeyMotion';
import { coverOpeningConversation, locateConversation } from './journeyLaunch';
import { addMessage, delivery, type Message } from './journeyMessages';

const first: Message = {
  chapter: 1,
  request: LIGHT_STUDY_SCRIPT.request,
  reply: LIGHT_STUDY_SCRIPT.response,
};
const ease = 'cubic-bezier(.18,.74,.18,1)';

export interface OpeningInbox {
  open: boolean;
  insideAgent: boolean;
  onClose: () => void;
  onCount: (count: number) => void;
}

// Until the first trip through the editor, the launcher introduces the
// Agent view. On the way back it reopens the very same thread and count.
export function useOpeningInbox(origin: 'app' | 'agent' | null, agentSeen: boolean) {
  const [unread, setUnread] = useState<number>();
  const [requested, setRequested] = useState<typeof origin>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const open = !!origin && origin === requested;
  useLayoutEffect(() => {
    if (!open) {
      trigger.current = null;
      setRequested(null);
    }
  }, [open]);
  const inbox = useMemo<OpeningInbox>(
    () => ({
      open,
      insideAgent: origin === 'agent',
      onClose() {
        setRequested(null);
        trigger.current?.focus({ preventScroll: true });
      },
      onCount: setUnread,
    }),
    [open, origin],
  );
  function reopen(event: MouseEvent<HTMLButtonElement>) {
    const page = event.currentTarget.closest<HTMLElement>('.astrid-public-site');
    if (page) locateConversation(page);
    trigger.current = event.currentTarget;
    setRequested(origin);
  }
  return {
    inbox,
    count: unread ?? (agentSeen ? 0 : 1),
    reopen: unread === undefined ? undefined : reopen,
  };
}

export function unreadLabel(count: number) {
  return count ? count + (count === 1 ? ' unread message' : ' unread messages') : undefined;
}

type Props = {
  inbox?: OpeningInbox;
  d: Director;
  waiting: false | 'loading' | 'failed';
  agentSeen?: boolean;
  onAgentRead?: (seen: true) => void;
};

const pocketQuery = '(width < 1100px), (height < 520px)';
function subscribeLayout(change: () => void) {
  const query = window.matchMedia?.(pocketQuery);
  query?.addEventListener?.('change', change);
  return () => query?.removeEventListener?.('change', change);
}

export function usePocketLayout() {
  return useSyncExternalStore(
    subscribeLayout,
    () => window.matchMedia?.(pocketQuery).matches ?? false,
    () => false,
  );
}

function useConversationChoice(sends: number) {
  const pocket = usePocketLayout();
  const [choice, setChoice] = useState<{ sends: number; expanded: boolean }>();
  // Respect an explicit choice on rotation, chapter changes and return trips
  // through the opening. Sending another suggestion starts an open exchange.
  const expanded = choice?.sends === sends ? choice.expanded : sends > 0 || !pocket;
  const choose = useCallback((value: boolean) => setChoice({ sends, expanded: value }), [sends]);
  return { expanded, choose, pocket };
}

function useMessages({ d, waiting }: Props) {
  const [messages, setMessages] = useState<Message[]>([first]);
  const timer = useRef<Countdown | null>(null);
  const parked = d.section === 5;
  const chapter = d.section === 5 ? 4 : d.section;
  const { message, delay } =
    chapter === 1
      ? { message: first, delay: 0 }
      : delivery(chapter, d.readyStep, d.playing && !d.reduced, waiting);
  const { request, reply, pending, waiting: placeholder } = message;
  useLayoutEffect(() => {
    if (parked) return;
    if (chapter === 1) {
      setMessages((history) => (history.at(-1)?.waiting ? history.slice(0, -1) : history));
      timer.current = null;
      return;
    }
    const turn = { chapter, request, reply, pending, waiting: placeholder };
    setMessages((history) => addMessage(history, turn));
    if (!delay) timer.current = null;
  }, [chapter, request, reply, pending, placeholder, delay, parked]);
  useEffect(() => {
    if (parked || !delay || !d.active || d.paused) return;
    return runCountdown(timer, request, delay, () => {
      timer.current = null;
      setMessages((history) => addMessage(history, { chapter, request, reply }));
    });
  }, [d.active, d.paused, chapter, request, reply, delay, parked]);
  return { messages, request };
}

// Mount the full response once, so it remains readable to assistive
// technology and the log can settle at its final height before the reveal.
// Only a delivery witnessed live should type out, never reopened history.
function Reply({ text, live }: { text: string; live: boolean }) {
  const [arriving] = useState(live);
  if (!arriving) return <span>{text}</span>;
  return (
    <span className="j-reply-words">
      {text.split(' ').map((word, i) => (
        <span key={i} style={{ animationDelay: 100 + i * 55 + 'ms' }}>
          {i ? ' ' + word : word}
        </span>
      ))}
    </span>
  );
}

interface ExchangeProps {
  turn: Message;
  current: boolean;
  running: boolean;
  live: boolean;
}

function Exchange({ turn, current, running, live }: ExchangeProps) {
  return (
    <div className="j-exchange" data-current={current}>
      <p className="j-prompt">
        <span className="astrid-visually-hidden">You · </span>
        <span>{turn.request}</span>
      </p>
      <div className="j-bubble" data-pending={!!turn.pending} key={turn.pending ?? 'delivered'}>
        <span className="astrid-visually-hidden">Astrid · </span>
        <Reply text={turn.pending || turn.reply} live={live && current && running && !turn.pending} />
        {turn.pending && current && running && (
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

// Frame the current exchange, plus as many whole earlier messages as fit.
// All rows retain their native positions, so scrolling reveals the full log.
// Measure offsets inside the flow, independent of the window's entrance.
function frameExchange(viewport: HTMLElement, flow: HTMLElement, newest: boolean, pocket: boolean) {
  const current = flow.querySelector<HTMLElement>(
    newest ? '.j-exchange:last-child' : '.j-exchange[data-current="true"]',
  );
  if (!current) return;
  // The phone log grows upwards from a fixed bottom inset. When revisiting
  // an earlier example, stop in the gap before the next request.
  if (pocket) {
    const next = current.nextElementSibling as HTMLElement | null;
    viewport.scrollTop = next ? next.offsetTop - viewport.clientHeight : viewport.scrollHeight;
    return viewport.scrollTop;
  }
  const end = current.offsetTop + current.offsetHeight;
  const height = viewport.clientHeight;
  const minimum = end - height + 10;
  let start = current.offsetTop;
  for (let turn = current.previousElementSibling; turn; turn = turn.previousElementSibling) {
    const reply = turn.lastElementChild as HTMLElement;
    if (reply.offsetTop < minimum) break;
    start = reply.offsetTop;
    const prompt = turn.firstElementChild as HTMLElement;
    if (prompt.offsetTop < minimum) break;
    start = prompt.offsetTop;
  }
  const pad = Math.max(0, Math.floor((height - end + start) / 2));
  // When the whole thread fits, the browser clamps scrollTop to zero.
  // Give the first prompt its share of the space above the mask too.
  const atStart = start === (flow.firstElementChild as HTMLElement).offsetTop;
  flow.style.setProperty('--chat-leading', (atStart ? Math.max(pad, 4) : 12) + 'px');
  flow.style.setProperty('--chat-pad-end', pad + 'px');
  viewport.style.setProperty('--chat-trim', Math.max(0, pad - 4) + 'px');
  viewport.scrollTop = current.offsetTop + current.offsetHeight + pad - height;
  return viewport.scrollTop;
}

function useConversationScroll(
  open: boolean,
  pocket: boolean,
  d: Director,
  messages: Message[],
  request: string,
  unread: number,
) {
  const reader = useRef<HTMLDivElement>(null);
  const flow = useRef<HTMLDivElement>(null);
  const last = useRef<{ request: string; target: number; reading: boolean; take: number }>();
  const newest = useRef<string>();
  const [reading, setReading] = useState(false);
  const wasOpen = useRef(false);
  useLayoutEffect(() => {
    // All launchers start on the newest arrival after a reversal. Leave
    // the visitor's place in scrollback alone if nothing has arrived.
    if (open && !wasOpen.current && unread) {
      newest.current = request;
      last.current = undefined;
    }
    wasOpen.current = open;
  }, [open, request, unread]);
  const onScroll = () => {
    const el = reader.current;
    const before = last.current;
    if (!el || !before || !open) return;
    const reachedEnd = el.scrollHeight - el.scrollTop - el.clientHeight < 3;
    // Replies can arrive while a reader is looking back. Their old
    // scroll target is now in the middle of the log, not its end.
    const catchingUp = before.reading && unread > 0;
    before.reading = !reachedEnd && (catchingUp || Math.abs(el.scrollTop - before.target) > 4);
    el.toggleAttribute('data-reading-history', before.reading);
    setReading(before.reading);
  };
  useLayoutEffect(() => {
    const el = reader.current,
      content = flow.current;
    if (!open || !el || !content) return;
    const before = last.current;
    if (before?.reading && before.take === d.take) return;
    if (newest.current !== request) newest.current = undefined;
    const top = el.scrollTop;
    const target = frameExchange(el, content, !!newest.current, pocket);
    if (target === undefined) return;
    last.current = { request, target, reading: false, take: d.take };
    el.removeAttribute('data-reading-history');
    setReading(false);
    const distance = target - top;
    if (!before || before.take !== d.take || d.reduced || Math.abs(distance) < 2 || !content.animate) return;
    const shift = Math.sign(distance) * Math.min(el.clientHeight, Math.abs(distance));
    const move = content.animate([{ translate: '0 ' + shift + 'px' }, { translate: '0 0' }], {
      duration: before.request === request ? 270 : 430,
      easing: ease,
    });
    return () => move.cancel();
  }, [messages, open, request, d.reduced, d.take, pocket]);
  useLayoutEffect(() => {
    const el = reader.current,
      content = flow.current;
    if (!open || !el || !content) return;
    const observer = new ResizeObserver(() => {
      const previous = last.current;
      if (previous && !previous.reading) {
        const target = frameExchange(el, content, !!newest.current, pocket);
        if (target !== undefined) previous.target = target;
      }
    });
    observer.observe(el);
    observer.observe(content);
    return () => observer.disconnect();
  }, [open, pocket]);
  return { reader, flow, onScroll, reading };
}

// Roll just the number. The launcher stays under the visitor's finger.
// Read state, resizing, and a return from the hero never replay the cue.
function useArrival(count: number, open: boolean, d: Director) {
  const badge = useRef<HTMLLabelElement>(null);
  const previous = useRef(count);
  useLayoutEffect(() => {
    const from = previous.current;
    previous.current = count;
    const element = badge.current;
    const digit = element?.querySelector('span');
    if (
      !element?.animate ||
      !digit ||
      count <= from ||
      open ||
      d.reduced ||
      !d.active ||
      d.section === 1 ||
      d.section === 5
    )
      return;
    digit.dataset.before = from ? String(from) : '';
    // On the first move let the button land on the corner of the editor
    // before rolling the digit. Later replies arrive in place.
    const delay = d.section === 2 && from === 1 ? 365 : 0;
    const nudge = element.animate(
      [
        { transform: 'translateY(0) scale(1)' },
        { transform: 'translateY(-2px) scale(1.12)', offset: 0.38 },
        { transform: 'translateY(0) scale(1)' },
      ],
      { duration: 310, delay, easing: 'ease-out' },
    );
    const roll = digit.animate([{ translate: '0 100%' }, { translate: '0 0' }], {
      duration: 250,
      delay,
      fill: 'backwards',
      easing: ease,
    });
    return () => {
      nudge.cancel();
      roll.cancel();
    };
  }, [count, open, d.active, d.reduced, d.section]);
  return badge;
}

export function JourneyMessenger({ d, waiting, agentSeen, onAgentRead, inbox }: Props) {
  const { expanded, choose, pocket } = useConversationChoice(d.sends);
  const header = useRef<HTMLButtonElement>(null);
  const { messages, request: current } = useMessages({ d, waiting });
  const atOpening = d.section === 1;
  const fromOpening = !!inbox?.open && atOpening;
  const insideAgent = fromOpening && inbox.insideAgent;
  useLayoutEffect(() => {
    const panel = header.current?.closest<HTMLElement>('.j-messenger');
    if (insideAgent && panel) return coverOpeningConversation(panel);
  }, [insideAgent]);
  const visible = !atOpening || fromOpening;
  const open = fromOpening || (visible && expanded);
  const request = fromOpening ? (messages.at(-1)?.request ?? current) : current;
  useLayoutEffect(() => {
    if (!fromOpening) return;
    choose(true);
    header.current?.focus({ preventScroll: true });
  }, [fromOpening, choose]);

  // Count each incoming turn once, including its acknowledgement. The
  // result updates that same message and a loop cannot increase the count.
  const delivered = messages.length - (messages.at(-1)?.waiting ? 1 : 0);
  const [readThrough, markRead] = useState(0);
  const unread = delivered - Math.max(agentSeen ? 1 : 0, readThrough);
  const { reader, flow, onScroll, reading } = useConversationScroll(open, pocket, d, messages, request, unread);
  useLayoutEffect(() => {
    if (!open || reading || !d.active || d.section === 5) return;
    if (!agentSeen) onAgentRead?.(true);
    markRead(delivered);
  }, [open, reading, d.active, d.section, agentSeen, onAgentRead, delivered]);

  useLayoutEffect(() => {
    if (atOpening && delivered > 1) inbox?.onCount(unread);
  }, [atOpening, delivered, inbox, unread]);

  function minimize() {
    choose(false);
    if (fromOpening) inbox?.onClose();
    else header.current?.focus({ preventScroll: true });
  }

  const badge = useArrival(unread, open, d);
  const status = open ? 'Minimize conversation' : 'Open conversation';
  const notice = unreadLabel(unread);
  return (
    <div
      className="j-messenger-track"
      aria-hidden={!visible}
      {...(!visible ? { inert: '' } : {})}
      onFocusCapture={(event) => {
        if (d.section === 5 && event.target.matches(':focus-visible'))
          document.getElementById('edit')?.scrollIntoView?.({ behavior: 'instant' });
      }}
    >
      <div className="j-messenger-pin">
        <aside
          className="j-messenger"
          data-open={open}
          data-visible={visible}
          data-inside-agent={insideAgent || undefined}
          aria-label="Astrid conversation"
          onKeyDown={(e) => {
            if (e.key === 'Escape' && open) {
              e.preventDefault();
              minimize();
            }
          }}
        >
          <div className="j-inbox">
            <div className="j-chat-frame">
              <div className="j-chat-dock">
                <button
                  type="button"
                  ref={header}
                  className="j-chat-heading"
                  id="j-conversation-control"
                  aria-label={status}
                  aria-description={notice}
                  title={notice ? status + ' · ' + notice : status}
                  aria-expanded={open}
                  aria-controls="j-response"
                  onClick={() => {
                    if (open) return minimize();
                    choose(true);
                  }}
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
                  role="log"
                  aria-live="off"
                  aria-label="Messages about this edit"
                  onScroll={onScroll}
                >
                  <div className="j-thread-roll">
                    <div className="j-thread-flow" ref={flow}>
                      {messages.map((item) => (
                        <Exchange
                          key={item.request}
                          turn={item}
                          current={item.request === request}
                          running={d.active && !d.paused && item.chapter === d.section && !item.waiting}
                          live={pocket && open && !reading && d.playing && !d.reduced}
                        />
                      ))}
                    </div>
                  </div>
                </div>
              </div>
            </div>
            {!open && unread > 0 && (
              <label htmlFor="j-conversation-control" className="j-unread" aria-hidden="true" ref={badge}>
                <span>{unread}</span>
              </label>
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}
