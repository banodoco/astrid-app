import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type ReactNode,
} from 'react';
import { updateJourneyText } from './updateJourneyText';
import { STACKED_QUERY } from '../publicAstridLayout';
import { ChevronDown } from 'lucide-react';
import { LIGHT_STUDY_SCRIPT } from '../content/light-study-v1/authored-script';
import { EDIT, GENERATE, EXTEND } from './JourneyContext';
import { ConversationComposer } from './ConversationComposer';
import { ConversationContents, useConversationWindow } from './ConversationWindow';
import { launcherTimeLeft } from './journeyLaunch';
import type { Director } from './useJourneyDirector';
import {
  delayFor,
  layerTiming,
  openingDraft,
  openingLayerLead,
  runtimeTiming,
  runCountdown,
  startAfterLead,
  type Countdown,
} from './journeyMotion';
import { useChapterEntry } from './useExampleHandoff';
import { addMessage, delivery, type Message } from './journeyMessages';
import './RequestMotion.css';

const first: Message = {
  chapter: 1,
  request: LIGHT_STUDY_SCRIPT.request,
  reply: LIGHT_STUDY_SCRIPT.response,
};
const ease = 'cubic-bezier(.18,.74,.18,1)';

// The hero launcher reflects only the Light study exchange.
export function useOpeningInbox(inAgent: boolean) {
  const [hasViewedAgent, setHasViewedAgent] = useState(inAgent);
  useLayoutEffect(() => {
    if (inAgent) setHasViewedAgent(true);
  }, [inAgent]);
  return { hasViewedAgent, setHasViewedAgent, count: hasViewedAgent ? 0 : 1 };
}

export function unreadLabel(count: number) {
  return count ? count + (count === 1 ? ' unread message' : ' unread messages') : undefined;
}

type Props = {
  d: Director;
  waiting: false | 'loading' | 'failed';
  agentSeen?: boolean;
  onAgentRead?: (seen: true) => void;
};

const pocketQuery = STACKED_QUERY + ', (height < 520px)';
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

const longDraft = 1100;
const draftDuration = (text: string) => (text.length < 24 ? 740 : longDraft);

// Use the last part of the preceding hold for typing and the flight out
// of the composer. Only the editor itself can start the reply clock.
function usePromptCue(d: Director, enabled: boolean) {
  const { section, step, active, paused, take } = d;
  const timer = useRef<Countdown | null>(null);
  const [sentFor, setSentFor] = useState<string>();
  const hold = (section === EDIT && (step === 2 || step === 4)) || (section === GENERATE && step < 2);
  const key = enabled && hold ? [section, step, take].join('/') : null;
  useEffect(() => {
    if (!key || !hold) {
      timer.current = null;
      setSentFor(undefined);
      return;
    }
    if (!active || paused || key === sentFor) return;
    const next = delivery(section, step + 1, true, false).message;
    const wait = delayFor(section, step) - draftDuration(next.request) - 450;
    return runCountdown(timer, key, wait, () => setSentFor(key));
  }, [key, active, paused, section, step, hold, sentFor]);
  return key !== null && key === sentFor;
}

function useMessages({ d, waiting }: Props, pocket: boolean, expanded: boolean) {
  const [messages, setMessages] = useState<Message[]>([first]);
  const timer = useRef<Countdown | null>(null);
  const send = useRef<Countdown | null>(null);
  const parked = d.section === 5;
  const chapter = d.section === 5 ? EXTEND : d.section;
  // Rewind before the shared frame is measured in its new home. The
  // chapter order is monotonic, even when replaying a tool within a chapter.
  // This guarded render update keeps the surviving rows and their DOM nodes.
  const future = messages.findIndex((turn) => turn.chapter > chapter);
  if (future !== -1) setMessages(messages.slice(0, future));
  const entry = useChapterEntry(d);
  const motion =
    d.playing &&
    !d.reduced &&
    typeof Element !== 'undefined' &&
    typeof Element.prototype.animate === 'function';
  // A card can jump directly into an edit. Its actor starts only after
  // the timeline settles, so hold both the reply and the next prompt.
  const enteringEdit = chapter === EDIT && !d.settled;
  const early = usePromptCue(d, motion && !waiting && expanded && !enteringEdit);
  const { message, delay: usualDelay } =
    chapter === 1
      ? { message: first, delay: 0 }
      : delivery(chapter, d.step + Number(early), d.playing && !d.reduced, waiting);
  const { request, reply, pending, waiting: placeholder } = message;
  const layer = chapter === EXTEND && !pocket && motion && !!usualDelay;
  // An explicit send is already written. Only skip the opening draft on
  // that visit, so a later scroll or replay can still type the request.
  const previousSends = useRef(d.sends);
  useLayoutEffect(() => {
    if (chapter !== EXTEND || d.step !== 0) previousSends.current = d.sends;
  }, [chapter, d.step, d.sends]);
  const sentSuggestion = chapter === EXTEND && d.step === 0 && d.sends !== previousSends.current;
  const open = useRef(expanded);
  useLayoutEffect(() => {
    open.current = expanded;
  }, [expanded]);
  const compose =
    motion &&
    !parked &&
    !!pending &&
    !placeholder &&
    !(chapter === EDIT && d.step === 2 && !entry && !early) &&
    !sentSuggestion;
  const opening = entry && compose && !early && chapter !== 1;
  const lead = opening ? openingDraft.lead : 0;
  const duration = opening
    ? openingDraft[chapter]
    : chapter === EXTEND
      ? layerTiming.send
      : draftDuration(request);
  // A return replays the act of writing, not the delivery. Keep its
  // original history row and read status even if we reverse mid-word.
  const [writingEntry, setWritingEntry] = useState(false);
  useLayoutEffect(() => {
    setWritingEntry(opening && open.current);
  }, [opening, request]);
  // Edit prompts travel during the preceding hold. The actor owns the
  // credit time for both an open conversation and the minimized mink.
  const delay =
    early || enteringEdit
      ? null
      : layer
        ? (entry ? openingLayerLead : 0) + (d.step === 0 ? runtimeTiming.receive : layerTiming.receive)
        : chapter === GENERATE && compose && usualDelay
          ? Math.max(usualDelay, lead + duration + 540)
          : usualDelay;
  useLayoutEffect(() => {
    send.current = null;
    if (chapter === 1 || parked) {
      setMessages((history) => (history.at(-1)?.waiting ? history.slice(0, -1) : history));
      if (!parked) timer.current = null;
      return;
    }
    const turn = { chapter, request, reply, pending, waiting: placeholder };
    const composing = compose && open.current;
    setMessages((thread) => {
      // Only a foreground request changes the order. Reuse its keyed row,
      // so playing the same turn again can never add to the badge count.
      const previous = thread.find((item) => item.request === request);
      const history =
        previous && previous !== thread.at(-1)
          ? [...thread.filter((item) => item !== previous && !item.waiting), previous]
          : thread;
      if (!composing) {
        // Rotation can hand the same pending line to the pocket layout.
        const last = history.at(-1);
        if (last?.waiting && last.request === request && !placeholder) return [...history.slice(0, -1), turn];
        return addMessage(history, turn);
      }
      // A draft reserves its row, but cannot leave an unread message or
      // an orphaned request if the visitor changes chapter before Send.
      if (previous && !previous.waiting)
        return addMessage(history, layer ? { chapter, request, reply } : turn);
      return addMessage(history, { ...turn, waiting: true });
    });
    if (!delay) timer.current = null;
  }, [chapter, request, reply, pending, placeholder, delay, parked, layer, compose]);
  const current = messages.at(-1);
  const draft = compose && current?.request === request && (writingEntry || !!current.waiting);
  useEffect(() => {
    if (!draft || !d.active || d.paused) return;
    return runCountdown(send, request, lead + duration, () => {
      setWritingEntry(false);
      setMessages((history) =>
        history.map((item) =>
          item.request === request && item.waiting ? { ...item, waiting: false } : item,
        ),
      );
    });
  }, [d.active, d.paused, draft, request, lead, duration]);
  useEffect(() => {
    if (parked || !delay || !d.active || d.paused) return;
    return runCountdown(timer, request, delay, () => {
      timer.current = null;
      // A late completion must never put a discarded turn back.
      setMessages((history) =>
        history.at(-1)?.request === request ? addMessage(history, { chapter, request, reply }) : history,
      );
    });
  }, [d.active, d.paused, chapter, request, reply, delay, parked]);
  return { messages, request, draft, duration, lead, preparing: motion && !!placeholder };
}

// This illustrative footer stays fixed while the reader scrolls the log.
// Only the sent copy belongs in the accessible conversation.
function Draft({
  text,
  lead,
  duration,
  running,
}: {
  text: string;
  lead: number;
  duration: number;
  running: boolean;
}) {
  const line = useRef<HTMLSpanElement>(null);
  const elapsed = useRef(0);
  useLayoutEffect(() => {
    const node = line.current;
    if (!running || !node) return;
    const origin = performance.now() - elapsed.current;
    const writing = duration - (lead ? 230 : 165);
    let frame = 0;
    const write = (now: number) => {
      const progress = Math.max(0, (now - origin - lead) / writing);
      const prefix = text.slice(0, Math.floor(progress * text.length));
      updateJourneyText(node, prefix);
      if (progress < 1) frame = requestAnimationFrame(write);
    };
    const cancelStart = startAfterLead(lead - elapsed.current, write);
    return () => {
      cancelStart();
      cancelAnimationFrame(frame);
      elapsed.current = performance.now() - origin;
    };
  }, [text, lead, duration, running]);
  return <span className="j-draft" ref={line} />;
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
  typing: boolean;
  preparing: boolean;
  result?: ReactNode;
}

function TypingDots() {
  return (
    <span className="j-pulse" aria-hidden="true">
      <i />
      <i />
      <i />
    </span>
  );
}

function Exchange({ turn, current, running, live, typing, preparing, result }: ExchangeProps) {
  const working = current && !turn.waiting && !!turn.pending;
  const wasTyping = useRef(false);
  const prompt = useRef<HTMLParagraphElement>(null);
  useLayoutEffect(() => {
    const paper = prompt.current;
    const sent = wasTyping.current;
    wasTyping.current = typing;
    if (!sent || !working || !paper || !live) return;
    // Measure the natural width only once. The right edge stays anchored
    // while the input folds into the message and clears space for Astrid.
    paper.style.setProperty('--sent-width', paper.getBoundingClientRect().width + 'px');
    paper.dataset.flight = '';
    return () => {
      delete paper.dataset.flight;
      paper.style.removeProperty('--sent-width');
    };
  }, [typing, working, live]);
  return (
    <div
      className="j-exchange"
      data-opening={turn.chapter === 1 || undefined}
      data-current={current}
      data-request-phase={typing ? 'typing' : working ? 'working' : preparing ? 'preparing' : undefined}
      data-paused={!running || undefined}
    >
      <p ref={prompt} className="j-prompt" aria-hidden={typing || preparing || undefined}>
        {!typing && (
          <>
            <span className="astrid-visually-hidden">You · </span>
            <span>{turn.request}</span>
          </>
        )}
      </p>
      <div
        className="j-bubble"
        data-pending={!!turn.pending}
        key={turn.pending ?? 'delivered'}
        aria-hidden={typing || undefined}
      >
        <span className="astrid-visually-hidden">Astrid · </span>
        <Reply text={turn.pending || turn.reply} live={live && current && running && !turn.pending} />
        {turn.pending && current && running && !turn.waiting && <TypingDots />}
      </div>
      {result}
    </div>
  );
}

// Frame the current exchange, plus as many whole earlier messages as fit.
// All rows retain their native positions, so scrolling reveals the full log.
// Measure offsets inside the flow, independent of the window's entrance.
function frameExchange(viewport: HTMLElement, flow: HTMLElement, pocket: boolean) {
  const last = flow.lastElementChild as HTMLElement | null;
  const current =
    last?.dataset.requestPhase === 'typing' ? (last.previousElementSibling as HTMLElement | null) : last;
  if (!current) return;
  if (pocket) {
    viewport.scrollTop = viewport.scrollHeight;
    return viewport.scrollTop;
  }
  const end = current.offsetTop + current.offsetHeight;
  const height = viewport.clientHeight;
  const minimum = end - height + 10;
  let start = current.offsetTop;
  for (let turn = current.previousElementSibling; turn; turn = turn.previousElementSibling) {
    // A project is part of its exchange. Keep it in view for as long
    // as it fits, then let it scroll up with the reply that produced it.
    for (
      let row = turn.lastElementChild as HTMLElement | null;
      row;
      row = row.previousElementSibling as HTMLElement | null
    ) {
      if (row.offsetTop < minimum) break;
      start = row.offsetTop;
    }
    if (turn instanceof HTMLElement && turn.offsetTop < minimum) break;
  }
  const pad = Math.max(0, Math.floor((height - end + start) / 2));
  // When the whole thread fits, the browser clamps scrollTop to zero.
  // Give the first prompt its share of the space above the mask too.
  const atStart = start === (flow.firstElementChild as HTMLElement).offsetTop;
  flow.style.setProperty('--chat-leading', (atStart ? Math.max(pad, 4) : 12) + 'px');
  flow.style.setProperty('--chat-pad-end', pad + 'px');
  viewport.style.setProperty('--chat-trim', Math.max(0, pad - 4) + 'px');
  viewport.scrollTop = viewport.scrollHeight;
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
  const held = useRef(false);
  const deferred = useRef(false);
  const [resume, setResume] = useState(0);
  function release() {
    held.current = false;
    if (deferred.current) setResume((n) => n + 1);
    deferred.current = false;
  }
  const [reading, setReading] = useState(false);
  const wasOpen = useRef(false);
  const previousSection = useRef(d.section);
  useLayoutEffect(() => {
    const returnedHome = d.section === 1 && previousSection.current !== 1;
    previousSection.current = d.section;
    if (!open) {
      held.current = false;
      deferred.current = false;
      // Only a return can carry tour scrollback into the opening.
      if (returnedHome) {
        last.current = undefined;
        setReading(false);
        const el = reader.current;
        if (el) {
          el.scrollTop = 0;
          el.removeAttribute('data-reading-history');
          el.style.removeProperty('--chat-trim');
        }
        flow.current?.style.removeProperty('--chat-leading');
        flow.current?.style.removeProperty('--chat-pad-end');
      }
    } else if (!wasOpen.current && unread) {
      // Leave the visitor's place in scrollback alone if nothing arrived.
      last.current = undefined;
    }
    wasOpen.current = open;
  }, [open, request, unread, d.section]);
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
    // A replay can change the request before React moves its existing
    // row. Frame only the committed order, including a draft in progress.
    if (messages.at(-1)?.request !== request && d.section !== 5) return;
    if (held.current && before) {
      deferred.current = true;
      if (el.scrollHeight - el.scrollTop - el.clientHeight > 3) {
        before.reading = true;
        el.setAttribute('data-reading-history', '');
        setReading(true);
      }
      return;
    }
    const top = el.scrollTop;
    const target = frameExchange(el, content, pocket);
    if (target === undefined) return;
    last.current = { request, target, reading: false, take: d.take };
    // A queued reply can replay during a synchronous layout update. Only
    // reset an actual reader, or each replay can schedule another render.
    if (el.hasAttribute('data-reading-history')) {
      el.removeAttribute('data-reading-history');
      setReading(false);
    }
    const distance = target - top;
    if (!before || before.take !== d.take || d.reduced || Math.abs(distance) < 2 || !content.animate) return;
    const shift = Math.sign(distance) * Math.min(el.clientHeight, Math.abs(distance));
    const move = content.animate([{ translate: '0 ' + shift + 'px' }, { translate: '0 0' }], {
      duration: before.request === request ? 270 : 430,
      easing: ease,
    });
    return () => move.cancel();
  }, [messages, open, request, d.reduced, d.take, d.section, pocket, resume]);
  useLayoutEffect(() => {
    const el = reader.current,
      content = flow.current;
    if (!open || !el || !content) return;
    const observer = new ResizeObserver(() => {
      const previous = last.current;
      if (previous && !previous.reading) {
        if (held.current) {
          if (el.scrollHeight - el.scrollTop - el.clientHeight > 3) deferred.current = true;
          return;
        }
        const target = frameExchange(el, content, pocket);
        if (target !== undefined) previous.target = target;
      }
    });
    observer.observe(el);
    observer.observe(content);
    return () => observer.disconnect();
  }, [open, pocket]);
  function hold() {
    if (open) held.current = true;
  }
  return { reader, flow, onScroll, reading, hold, release };
}

function ChatAvatar({ typing }: { typing: boolean }) {
  return (
    <span className="j-chat-avatar" data-working={typing || undefined}>
      <img src="/astrid-mink-provisional.webp" alt="" />
      {typing && <TypingDots />}
    </span>
  );
}

// Roll just the number. The launcher stays under the visitor's finger.
// Read state, resizing, and a return from the hero never replay the cue.
function useArrival(count: number, open: boolean, d: Director) {
  const badge = useRef<HTMLLabelElement>(null);
  const frame = useConversationWindow()?.frame;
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
      d.paused ||
      d.reduced ||
      !d.active ||
      d.section === 1 ||
      d.section === 5
    )
      return;
    digit.dataset.before = from ? String(from) : '';
    // On the first move let the button land on the corner of the editor
    // before rolling the digit. Later replies arrive in place.
    const landing = d.section === 2 && !d.settled;
    // After reading the opening exchange, leave the corner empty through
    // the fold. A new "1" belongs to the lake, not the card just closed.
    const fresh = landing && from === 0;
    const delay = landing ? Math.max(fresh ? 710 : 365, launcherTimeLeft(frame) + 60) : 0;
    const nudge = element.animate(
      [
        { transform: fresh ? 'translateY(2px) scale(.6)' : 'translateY(0) scale(1)', opacity: fresh ? 0 : 1 },
        { transform: 'translateY(-2px) scale(1.12)', offset: 0.38, opacity: 1 },
        { transform: 'translateY(0) scale(1)' },
      ],
      { duration: 310, delay, easing: 'ease-out', fill: 'backwards' },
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
  }, [count, open, d.active, d.paused, d.reduced, d.section, d.settled, frame]);
  return badge;
}

export function JourneyMessenger({ d, waiting, agentSeen, onAgentRead }: Props) {
  const { expanded, choose, pocket } = useConversationChoice(d.sends);
  const header = useRef<HTMLButtonElement>(null);
  const { messages, request, lead, duration, draft, preparing } = useMessages(
    { d, waiting },
    pocket,
    expanded,
  );
  const conversation = useConversationWindow();
  const opening = conversation?.opening;
  const visible = d.section !== 1;
  const home = !visible && !!conversation?.minimizeHero;
  const open = visible && expanded;
  // Keep the inert suggestion in the folded phone window. Dropping its
  // row on the first frame of Agent → App changes the height mid-fold.
  const keepSuggestion = pocket && !home && !open &&
    (!visible || (d.section === GENERATE && !!conversation?.minimizeHero));

  // Read receipts belong to requests, not positions. After rewinding,
  // the next turn can occupy a slot previously used by a different request.
  const [read, markRead] = useState<ReadonlySet<string>>(() => new Set());
  const unread = messages.filter(
    (item) => !item.waiting && !(agentSeen && item.chapter === 1) && !read.has(item.request),
  ).length;
  const { reader, flow, onScroll, reading, hold, release } = useConversationScroll(
    open,
    pocket,
    d,
    messages,
    request,
    unread,
  );
  useLayoutEffect(() => {
    if (!open || reading || !d.active || d.section === 5) return;
    if (!agentSeen) onAgentRead?.(true);
    if (unread) {
      markRead((previous) => {
        const next = new Set(previous);
        for (const turn of messages) if (!turn.waiting) next.add(turn.request);
        return next;
      });
    }
  }, [open, reading, d.active, d.section, agentSeen, onAgentRead, messages, unread]);

  function minimize() {
    if (home) return conversation?.minimizeHero?.();
    choose(false);
    header.current?.focus({ preventScroll: true });
  }

  // The travelling disc finishes as the opening inbox.
  const badge = useArrival(unread, open, d);
  const badgeCount = visible ? unread : agentSeen ? 0 : 1;
  // The fifth shot can still be in flight when playback stops. The thread
  // receives it only once the editor has actually accepted that print.
  const watching =
    !open && !d.reduced && !waiting
      ? messages.find((item) => item.chapter === d.section && item.request === request && !item.waiting)
      : undefined;
  const status = home || open ? 'Minimize conversation' : 'Open conversation';
  const notice = home ? undefined : unreadLabel(unread);
  return (
    <div
      className="j-messenger-track"
      aria-hidden={!visible}
      {...(!visible ? { inert: '' } : {})}
      onFocusCapture={(event) => {
        if (d.section === 5 && event.target.matches(':focus-visible'))
          document.getElementById('extend')?.scrollIntoView?.({ behavior: 'instant' });
      }}
    >
      <div className="j-messenger-pin">
        <aside
          className="j-messenger"
          data-open={open}
          data-visible={visible}
          aria-label="Astrid conversation"
          onKeyDown={(e) => {
            // The same log is portalled into Agent. Its keyboard events
            // still reach this owner rather than the hero's stage.
            if (e.key === 'Escape' && !e.defaultPrevented && (home || open)) {
              e.preventDefault();
              minimize();
            }
          }}
        >
          <div className="j-inbox" data-paused={d.paused || !d.active || undefined}>
            <ConversationContents>
              <section
                className="astrid-scripted-conversation"
                tabIndex={-1}
                aria-label="Astrid conversation"
              >
                <div
                  data-conversation-presentation="journey"
                  className="j-chat-dock"
                  onPointerOver={(event) => {
                    // WebKit can synthesize a mouse hover after tapping the
                    // header and retain it across rotations. Only a real
                    // hover should hold the log beyond touchend.
                    if (event.pointerType !== 'touch' && !window.matchMedia?.('(any-hover: none)').matches)
                      hold();
                  }}
                  onPointerLeave={(event) => {
                    if (event.pointerType !== 'touch') release();
                  }}
                  onTouchStart={hold}
                  onTouchEnd={release}
                  onTouchCancel={release}
                >
                  <div className="j-chat-header">
                    <button
                      type="button"
                      ref={header}
                      className={home ? 'j-chat-heading astrid-minimize' : 'j-chat-heading'}
                      id="j-conversation-control"
                      aria-label={status}
                      aria-description={notice}
                      title={notice ? status + ' · ' + notice : status}
                      aria-expanded={home || open}
                      aria-controls="j-response"
                      onClick={() => {
                        if (home || open) return minimize();
                        choose(true);
                      }}
                    >
                      <ChatAvatar typing={!!watching?.pending} />
                      <strong>Astrid</strong>
                      <ChevronDown size={18} aria-hidden="true" />
                    </button>
                  </div>
                  <div
                    id="j-response"
                    className="j-thread"
                    tabIndex={home || open ? 0 : -1}
                    ref={reader}
                    {...(!home && !open ? { inert: '' } : {})}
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
                            turn={
                              item.chapter === 1 && opening
                                ? { ...item, request: opening.request, reply: opening.reply }
                                : item
                            }
                            result={item.chapter === 1 ? opening?.result : undefined}
                            current={item.request === request}
                            running={d.active && !d.paused && item.chapter === d.section}
                            live={open && !reading && d.playing && !d.reduced}
                            typing={draft && item.request === request}
                            preparing={preparing && item.request === request && !!item.waiting}
                          />
                        ))}
                      </div>
                    </div>
                  </div>
                  <div
                    className="j-composer"
                    aria-hidden={!home || undefined}
                    data-typing={draft || undefined}
                    data-paused={d.paused || undefined}
                    style={
                      draft
                        ? ({
                            '--draft-lead': lead + 'ms',
                            '--draft-duration': duration + 'ms',
                          } as CSSProperties)
                        : undefined
                    }
                  >
                    <ConversationComposer
                      active={home && !!opening?.active}
                      home={home}
                      keepSuggestion={keepSuggestion}
                    >
                      {draft && (
                        <Draft
                          key={request}
                          text={request}
                          lead={lead}
                          duration={duration}
                          running={d.active && !d.paused}
                        />
                      )}
                    </ConversationComposer>
                  </div>
                </div>
              </section>
            </ConversationContents>
            {!open && badgeCount > 0 && (
              <label htmlFor="j-conversation-control" className="j-unread" aria-hidden="true" ref={badge}>
                <span>{badgeCount}</span>
              </label>
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}
