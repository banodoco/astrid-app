// @vitest-environment jsdom
import { GENERATE, EDIT, EXTEND } from './JourneyContext';
import { startTransition } from 'react';
import { flushSync } from 'react-dom';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { JourneyFinale, JourneyStage, JourneyStory } from './Journey';
import { useOpeningInbox } from './JourneyMessenger';
import type { Director } from './useJourneyDirector';

function frame(section: Director['section'], state: Partial<Director> = {}): Director {
  return {
    section,
    active: true,
    paused: false,
    playing: true,
    reduced: false,
    settled: false,
    step: 0,
    readyStep: state.step ?? 0,
    reading: false,
    take: 0,
    sends: 0,
    select: vi.fn(),
    focusChapter: vi.fn(),
    goToChapter: vi.fn(),
    goHome: vi.fn(),
    prepareRequest: vi.fn(),
    moveChapter: vi.fn(),
    compareEdit: vi.fn(),
    replay: vi.fn(),
    pause: vi.fn(),
    ...state,
  };
}

describe('changing illustrations', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('keeps the complete chapter names and the focused link as the page number rolls', () => {
    const view = render(<JourneyStory director={frame(GENERATE)} />);
    const next = view.getByRole('link', {
      name: 'Next chapter · Create together',
    });
    next.focus();
    view.rerender(<JourneyStory director={frame(EDIT)} />);
    expect(next).toHaveFocus();
    expect(next).toHaveAttribute('href', '#extend');
    expect(view.container.querySelector('#generate .j-eyebrow')).toHaveTextContent('02 / Generate anywhere');
    expect(view.getByRole('heading', { name: 'Every local model, live in your editor.' })).toBeVisible();
  });

  it('names each mobile capability and offers separate Vision and editor destinations', () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    const open = vi.fn();
    const view = render(
      <>
        <JourneyStory director={frame(EXTEND)} />
        <JourneyFinale onOpenVision={open} />
      </>,
    );
    for (const name of [
      'A creative tool that adapts live.',
      'Every local model, live in your editor.',
      'Work hands-on with your agent.',
    ]) {
      expect(view.getByRole('heading', { name })).toBeVisible();
    }
    const vision = view.getByRole('link', { name: 'Read the full vision' });
    expect(vision).toHaveAttribute('href', '/vision');
    fireEvent.click(vision);
    expect(open).toHaveBeenCalledOnce();
    expect(view.getByRole('link', { name: 'Check out the live demo' })).toHaveAttribute(
      'href',
      '/tools/video-editor',
    );
  });

  it('moves once on touch release even without a click and ignores swipes and modified clicks', () => {
    const moveChapter = vi.fn();
    const view = render(
      <div onClick={(event) => event.preventDefault()}>
        <JourneyStory director={frame(EXTEND, { moveChapter })} />
      </div>,
    );
    const next = view.getByRole('link', { name: /Next chapter/ });
    const up = view.getByRole('link', { name: /Previous chapter/ });
    const finger = { identifier: 0, clientX: 120, clientY: 400 };
    const start = () => fireEvent.touchStart(next, { touches: [finger] });
    const end = () => fireEvent.touchEnd(next, { touches: [], changedTouches: [finger] });
    for (const key of ['metaKey', 'ctrlKey', 'altKey', 'shiftKey']) {
      fireEvent.click(next, { [key]: true });
    }
    fireEvent.click(next, { button: 1 });
    start();
    fireEvent.touchMove(next, { touches: [{ ...finger, clientY: 350 }] });
    end();
    start();
    fireEvent.touchCancel(next);
    end();
    expect(moveChapter).not.toHaveBeenCalled();
    start();
    end();
    expect(moveChapter).toHaveBeenCalledExactlyOnceWith(1);
    fireEvent.click(next, { detail: 1 });
    expect(moveChapter).toHaveBeenCalledOnce();
    fireEvent.click(up, { detail: 0 }); // Keyboard activation
    expect(moveChapter).toHaveBeenLastCalledWith(-1);
  });

  it('navigates the real layers upward and labels the selected example without live announcements', () => {
    const select = vi.fn();
    const stage = (step: number) => (
      <JourneyStage director={frame(EXTEND, { step, select, playing: false })} />
    );
    const view = render(stage(0));
    const tabs = view.getAllByRole('tab');
    expect(tabs.map((tab) => tab.textContent)).toEqual(['Runtime', 'Agent', 'Timeline', 'Panels', 'Preview']);
    const first = tabs[0];
    first.focus();
    fireEvent.keyDown(first, { key: 'ArrowUp' });
    expect(select).toHaveBeenLastCalledWith(1);
    expect(tabs[1]).toHaveFocus();
    expect(tabs[1]).toHaveAccessibleDescription('Saved Beat-sync. It found beats at 7, 19 and 27s.');
    view.rerender(stage(1));
    expect(tabs[1]).toHaveFocus();
    const result = view.getByRole('tabpanel', { name: 'Agent' });
    expect(result).toHaveAttribute('aria-live', 'off');
    expect(tabs[1]).toHaveAttribute('aria-controls', result.id);
    expect(result).toHaveTextContent('Beat-sync');
    fireEvent.keyDown(tabs[1], { key: 'ArrowDown' });
    expect(first).toHaveFocus();
    fireEvent.keyDown(first, { key: 'ArrowDown' });
    expect(tabs[4]).toHaveFocus();
    expect(select).toHaveBeenLastCalledWith(4);
    fireEvent.click(tabs[3]);
    expect(select).toHaveBeenLastCalledWith(3);
  });

  it('makes the outgoing layer controls inert as soon as the chapter changes', () => {
    const view = render(<JourneyStage director={frame(EXTEND, { step: 1, settled: true })} />);
    const beat = view.getByRole('tab', { name: 'Agent' });
    view.rerender(<JourneyStage director={frame(GENERATE)} />);
    expect(beat.closest('.j-illustration')).toHaveAttribute('inert');
    expect(view.queryByRole('tab')).toBeNull();
    act(() => vi.advanceTimersByTime(725));
    expect(beat.isConnected).toBe(false);
  });

  it('keeps the same thread while the phone returns home without a duplicate selector', () => {
    const view = render(
      <JourneyStory director={frame(EXTEND, { step: 2, playing: false, settled: true })} />,
    );
    const request = view.container.querySelector('.j-exchange:last-child .j-prompt');
    expect(request).toHaveTextContent('Mark those beats on my timeline.');
    expect(view.container.querySelector('#extend [role="tablist"]')).toBeNull();
    view.rerender(<JourneyStory director={frame(1, { playing: false })} />);
    expect(view.container.querySelector('.j-exchange:last-child .j-prompt')).toBe(request);
    expect(view.container.querySelector('.j-messenger-track')).toHaveAttribute('inert');
  });

  it('keeps a minimized conversation minimized across examples and gives Escape a return target', () => {
    const view = render(<JourneyStory director={frame(EXTEND)} />);
    const header = view.getByRole('button', { name: 'Minimize conversation' });
    const panel = view.getByRole('log');
    panel.focus();
    fireEvent.keyDown(panel, { key: 'Escape' });
    expect(header).toHaveFocus();
    expect(header).toHaveAttribute('aria-expanded', 'false');
    expect(panel).toHaveAttribute('inert');
    view.rerender(<JourneyStory director={frame(GENERATE)} />);
    expect(view.getByRole('button', { name: 'Open conversation' })).toBe(header);
    expect(header).toHaveFocus();
    fireEvent.click(header);
    expect(view.getByRole('log')).toBe(panel);
    expect(panel).not.toHaveAttribute('inert');
    expect(panel).toHaveTextContent('Use Flux on my GPU');
    expect(view.queryByText(/Replay|Pause|Transcript|Scripted demo|Simulated result/)).toBeNull();
  });

  describe('the pocket conversation', () => {
    beforeEach(() => {
      vi.stubGlobal('matchMedia', () => ({ matches: true }));
    });

    it('lets a tap on Timeline interrupt a queued reply with the log open', () => {
      const { getByRole, rerender } = render(<JourneyStory director={frame(EXTEND)} />);
      fireEvent.click(getByRole('button', { name: 'Open conversation' }));
      act(() => {
        startTransition(() => {
          vi.advanceTimersByTime(3480);
        });
        flushSync(() => rerender(<JourneyStory director={frame(EXTEND, { step: 2, playing: false })} />));
      });
      expect(getByRole('log')).toHaveTextContent('I added three markers to the edit.');
    });

    it('follows growing replies at the bottom, but leaves a reader in the history', () => {
      const { getByRole, rerender } = render(<JourneyStory director={frame(EXTEND)} />);
      const header = getByRole('button', { name: 'Open conversation' });
      const log = getByRole('log');
      // Model native clamping and a reply that wraps onto one more line.
      let height = 400;
      let top = 0;
      Object.defineProperties(log, {
        clientHeight: { value: 300 },
        scrollHeight: { get: () => height },
        scrollTop: {
          get: () => top,
          set: (y: number) => (top = Math.max(0, Math.min(height - 300, y))),
        },
      });
      fireEvent.click(header);
      expect(top).toBe(100);
      height += 20;
      act(() => vi.advanceTimersByTime(3480));
      expect(top).toBe(120);
      log.scrollTop = 18;
      fireEvent.scroll(log);
      height += 90;
      rerender(<JourneyStory director={frame(GENERATE)} />);
      expect(top).toBe(18);
      expect(header).toHaveAttribute('aria-description', '1 unread message');
      log.scrollTop = height;
      fireEvent.scroll(log);
      height += 20;
      act(() => vi.advanceTimersByTime(7900));
      expect(top).toBe(230);
      expect(header).not.toHaveAttribute('aria-description');
    });

    it('writes out live replies only, leaving closed deliveries and reduced motion instant', () => {
      const { getByRole, rerender } = render(<JourneyStory director={frame(EXTEND)} />);
      const header = getByRole('button', { name: 'Open conversation' });
      const current = () => getByRole('log').querySelector('.j-exchange[data-current=true] .j-bubble');
      fireEvent.click(header);
      expect(current()).toHaveTextContent('Animating the lake');
      act(() => vi.advanceTimersByTime(3480));
      const words = current()?.querySelector('.j-reply-words');
      expect(words).toHaveTextContent('Here’s a five-second clip.');
      expect(words?.children.length).toBeGreaterThan(1);
      fireEvent.click(header);
      rerender(<JourneyStory director={frame(EXTEND, { step: 1 })} />);
      act(() => vi.advanceTimersByTime(2760));
      fireEvent.click(header);
      expect(current()).toHaveTextContent('Saved Beat-sync');
      expect(current()?.querySelector('.j-reply-words')).toBeNull();
      rerender(<JourneyStory director={frame(EXTEND, { step: 2, reduced: true })} />);
      expect(current()).toHaveTextContent('I added three markers');
      expect(current()?.querySelector('.j-reply-words')).toBeNull();
    });

    it('turns the minimized mink back only on a live result, even if playback ends before the print', () => {
      const scene = (readyStep: number, paused = false, reduced = false) => (
        <JourneyStory director={frame(GENERATE, { step: 7, readyStep, playing: false, paused, reduced })} />
      );
      const { getByRole, container, rerender } = render(scene(6));
      const avatar = container.querySelector('.j-chat-avatar');
      const header = getByRole('button', { name: 'Open conversation' });
      expect(avatar?.querySelector('.j-pulse')).toBeInTheDocument();
      expect(avatar).not.toHaveAttribute('data-received');
      rerender(scene(6, true));
      expect(avatar?.closest('.j-inbox')).toHaveAttribute('data-paused');
      rerender(scene(7));
      expect(avatar?.querySelector('.j-pulse')).toBeNull();
      expect(avatar).toHaveAttribute('data-received');
      expect(header).toHaveAttribute('aria-description', '2 unread messages');
      fireEvent.click(header);
      fireEvent.click(header);
      expect(avatar).not.toHaveAttribute('data-received');
      expect(header).not.toHaveAttribute('aria-description');
      rerender(scene(6, false, true));
      expect(avatar?.querySelector('.j-pulse')).toBeNull();
    });

    it('counts the first response to each request once even during a quick swipe', () => {
      const read = vi.fn();
      const page = (section: Director['section'], step = 0, playing = true) => (
        <JourneyStory director={frame(section, { step, playing })} onAgentRead={read} />
      );
      const { getByRole, container, rerender } = render(page(EXTEND));
      const button = getByRole('button', { name: 'Open conversation' });
      const badge = () => container.querySelector('.j-unread')?.textContent;
      const thread = container.querySelector('.j-thread');
      expect(button).toHaveAttribute('aria-expanded', 'false');
      expect(thread).toHaveAttribute('inert');
      expect(button).toHaveAttribute('aria-controls', thread?.id);
      expect(button).toHaveAttribute('aria-description', '2 unread messages');
      expect(badge()).toBe('2');
      expect(thread).toHaveTextContent('Animating the lake');
      act(() => vi.advanceTimersByTime(3480));
      expect(thread).toHaveTextContent('Here’s a five-second clip');
      expect(badge()).toBe('2');
      rerender(page(GENERATE));
      expect(badge()).toBe('3');
      act(() => vi.advanceTimersByTime(1860));
      rerender(page(EXTEND, 1, false));
      act(() => vi.advanceTimersByTime(4000));
      expect(thread).not.toHaveTextContent('Here are five wide shots');
      expect(button).toHaveAttribute('aria-description', '4 unread messages');
      expect(read).not.toHaveBeenCalled();
      fireEvent.click(button);
      expect(read).toHaveBeenCalledWith(true);
      expect(button).toHaveAttribute('aria-expanded', 'true');
      expect(getByRole('log')).toBe(thread);
      expect(badge()).toBeUndefined();
      expect(button).not.toHaveAttribute('aria-description');
      fireEvent.click(button);
      rerender(page(EXTEND, 0, false));
      expect(badge()).toBeUndefined();
      rerender(page(EDIT, 6, false));
      expect(badge()).toBe('1');
      rerender(page(EXTEND, 1, false));
      rerender(page(EDIT, 6, false));
      expect(badge()).toBe('1');
    });

    function Opening({ chapter, agent }: { chapter: Director['section']; agent?: boolean }) {
      const origin = agent ? 'agent' : 'app';
      const { count, reopen, inbox, hasViewedAgent, setHasViewedAgent } = useOpeningInbox(
        chapter === 1 ? origin : null,
      );
      return (
        <main className="astrid-public-site" data-audience={origin}>
          <button
            type="button"
            data-astrid-agent-launcher
            onClick={reopen ?? (() => setHasViewedAgent(true))}
          >
            {count}
          </button>
          <JourneyStory
            director={frame(chapter)}
            inbox={inbox}
            agentSeen={hasViewedAgent}
            onAgentRead={setHasViewedAgent}
          />
        </main>
      );
    }

    it('also reads the first exchange when browser history opens the card', () => {
      const { getByRole, rerender } = render(<Opening chapter={1} />);
      const launcher = getByRole('button', { name: '1' });
      rerender(<Opening chapter={1} agent />);
      rerender(<Opening chapter={1} />);
      expect(launcher).toHaveTextContent('0');
    });

    it('reads the first exchange on opening, then only counts new turns across a return home', () => {
      const { getByRole, container, rerender } = render(<Opening chapter={1} />);
      const launcher = getByRole('button', { name: '1' });
      const badge = () => container.querySelector('.j-unread');
      // The tap clears the badge without waiting for the hero card to move.
      fireEvent.click(launcher);
      expect(launcher).toHaveTextContent('0');
      expect(badge()).toBeNull();
      rerender(<Opening chapter={1} agent />);
      rerender(<Opening chapter={1} />);
      expect(launcher).toHaveTextContent('0');
      rerender(<Opening chapter={EXTEND} />);
      expect(badge()).toHaveTextContent('1');
      expect(getByRole('button', { name: 'Open conversation' })).toHaveAttribute(
        'aria-description',
        '1 unread message',
      );
      rerender(<Opening chapter={1} />);
      expect(launcher).toHaveTextContent('1');
      fireEvent.click(launcher);
      expect(launcher).toHaveTextContent('0');
      const header = getByRole('button', { name: 'Minimize conversation' });
      expect(header).not.toHaveAttribute('aria-description');
      fireEvent.keyDown(header, { key: 'Escape' });
      expect(launcher).toHaveFocus();
      rerender(<Opening chapter={EXTEND} />);
      expect(header).toHaveAttribute('aria-expanded', 'false');
      act(() => vi.advanceTimersByTime(3480));
      expect(badge()).toBeNull();
      expect(header).not.toHaveAttribute('aria-description');
    });

    it('reopens the same unread history over the first screen and silences parked typing indicators', () => {
      const { rerender, container, getByRole } = render(<Opening chapter={1} />);
      const button = getByRole('button', { name: '1' });
      const thread = container.querySelector('.j-thread');
      rerender(<Opening chapter={EXTEND} />);
      rerender(<Opening chapter={GENERATE} />);
      expect(thread?.querySelectorAll('.j-pulse')).toHaveLength(1);
      rerender(<Opening chapter={1} />);
      expect(button).toHaveTextContent('3');
      fireEvent.click(button);
      expect(getByRole('log')).toBe(thread);
      expect(thread?.querySelector('.j-pulse')).toBeNull();
      expect(thread?.querySelector('.j-exchange[data-current=true]')).toHaveTextContent('Making five stills');
      expect(button).toHaveTextContent('0');
      const header = getByRole('button', { name: 'Minimize conversation' });
      expect(header).toHaveFocus();
      fireEvent.keyDown(header, { key: 'Escape' });
      expect(button).toHaveFocus();
      expect(thread).toHaveAttribute('inert');
      fireEvent.click(button);
      rerender(<Opening chapter={GENERATE} />);
      expect(header).toHaveAttribute('aria-expanded', 'true');
      act(() => vi.advanceTimersByTime(7900));
      expect(thread?.querySelectorAll('.j-exchange')).toHaveLength(3);
      expect(thread?.querySelector('.j-exchange[data-current=true]')).toHaveTextContent(
        'Here are five wide shots',
      );
    });

    it('keeps quick reversals in order and excludes editor failures from unread replies', () => {
      const view = (chapter: Director['section'], ready = true) => (
        <JourneyStory director={frame(chapter)} ready={ready} />
      );
      const { rerender, container } = render(view(1));
      const badge = () => container.querySelector('.j-unread')?.textContent;
      expect(badge()).toBe('1');
      rerender(view(EXTEND, false));
      expect(badge()).toBe('1');
      rerender(view(EXTEND));
      expect(badge()).toBe('2');
      rerender(view(GENERATE));
      expect(badge()).toBe('3');
      rerender(view(EDIT));
      expect(badge()).toBe('4');
      const earlier = container.querySelectorAll('.j-prompt');
      rerender(view(GENERATE));
      act(() => vi.advanceTimersByTime(7900));
      expect(badge()).toBe('4');
      expect(container.querySelectorAll('.j-prompt')[2]).toBe(earlier[2]);
      expect(container.querySelector('.j-exchange[data-current=true]')).toHaveTextContent(
        'Here are five wide shots',
      );
      rerender(view(EXTEND));
      rerender(view(1));
      rerender(view(EXTEND));
      expect(badge()).toBe('4');
      expect(container.querySelectorAll('.j-exchange')).toHaveLength(4);
    });

    it('distinguishes an accepted send from swiping, restoring and replaying', () => {
      const page = (section: Director['section'], take: number, sends: number) => (
        <JourneyStory director={frame(section, { take, sends })} agentSeen />
      );
      const { getByRole, container, rerender } = render(page(EXTEND, 0, 0));
      const button = getByRole('button', { name: 'Open conversation' });
      expect(container.querySelector('.j-unread')).toHaveTextContent('1');
      rerender(page(EXTEND, 1, 0));
      expect(button).toHaveAttribute('aria-expanded', 'false');
      rerender(page(1, 1, 0));
      rerender(page(EXTEND, 2, 1));
      expect(button).toHaveAttribute('aria-expanded', 'true');
      fireEvent.click(button);
      rerender(page(1, 2, 1));
      rerender(page(EXTEND, 3, 1));
      expect(button).toHaveAttribute('aria-expanded', 'false');
      rerender(page(EXTEND, 4, 2));
      expect(button).toHaveAttribute('aria-expanded', 'true');
    });

    it('keeps a pending layer parked in Vision and does not invent an unread message on direct entry', () => {
      const page = (section: Director['section']) => (
        <JourneyStory director={frame(section, { step: section === 5 ? 4 : 3 })} agentSeen />
      );
      const { container, rerender } = render(page(5));
      const unread = () => container.querySelector('.j-unread');
      expect(unread()).toBeNull();
      expect(container.querySelectorAll('.j-exchange')).toHaveLength(1);
      rerender(page(EXTEND));
      act(() => vi.advanceTimersByTime(1800));
      rerender(page(5));
      act(() => vi.advanceTimersByTime(5000));
      expect(unread()).toHaveTextContent('1');
      rerender(page(EXTEND));
      act(() => vi.advanceTimersByTime(99));
      expect(container.querySelector('.j-thread')).toHaveTextContent('Building the view');
      act(() => vi.advanceTimersByTime(1));
      expect(container.querySelector('.j-thread')).toHaveTextContent('I added a 3D timeline to Panels');
      expect(unread()).toHaveTextContent('1');
    });

    it('uses the screen default until a reader chooses, then respects their choice on resize', () => {
      const media = Object.assign(new EventTarget(), { matches: true });
      vi.stubGlobal('matchMedia', () => media);
      const resize = (matches: boolean) =>
        act(() => {
          media.matches = matches;
          media.dispatchEvent(new Event('change'));
        });
      const { getByRole } = render(<JourneyStory director={frame(EXTEND)} />);
      const header = getByRole('button', { name: 'Open conversation' });
      resize(false);
      expect(header).toHaveAttribute('aria-expanded', 'true');
      resize(true);
      expect(header).toHaveAttribute('aria-expanded', 'false');
      fireEvent.click(header);
      resize(false);
      resize(true);
      expect(header).toHaveAttribute('aria-expanded', 'true');
      fireEvent.click(header);
      resize(false);
      expect(header).toHaveAttribute('aria-expanded', 'false');
    });
  });

  describe('switching examples', () => {
    const animate = vi.fn(() => ({ cancel: vi.fn() }));
    const advance = (ms: number) =>
      act(() => {
        vi.advanceTimersByTime(ms);
      });
    const stack = (step: number, extra: Partial<Director> = {}) => (
      <JourneyStage director={frame(EXTEND, { step, settled: true, ...extra })} />
    );
    beforeEach(() => {
      const old = Object.getOwnPropertyDescriptor(Element.prototype, 'animate');
      Object.defineProperty(Element.prototype, 'animate', {
        value: animate,
        configurable: true,
      });
      return () => {
        if (old) Object.defineProperty(Element.prototype, 'animate', old);
        else Reflect.deleteProperty(Element.prototype, 'animate');
        animate.mockClear();
      };
    });

    it('sends the Beat-sync prompt before the cuts and waits for them before replying', () => {
      const edit = (step: number, paused = false) => (
        <JourneyStory director={frame(EDIT, { step, paused, settled: true })} />
      );
      const view = render(edit(2));
      const current = () => view.container.querySelector('.j-exchange[data-current=true]');
      advance(1200);
      view.rerender(edit(2, true));
      advance(5000);
      expect(current()).toHaveTextContent('Closed the gap');
      view.rerender(edit(2));
      advance(250);
      expect(current()).toHaveAttribute('data-request-phase', 'typing');
      advance(1100);
      expect(current()).toHaveTextContent('Use Beat-sync');
      advance(450);
      const sent = current();
      view.rerender(edit(3));
      expect(current()).toBe(sent);
      advance(1999);
      expect(current()).toHaveTextContent('Lining up the cuts');
      advance(1);
      expect(current()).toHaveTextContent('Every cut lands on a beat');
    });

    it('holds a half-closed example on pause and preserves the card and renderer', () => {
      const { container, rerender } = render(stack(1));
      const panel = container.querySelector('.j-layer-card');
      const scene = container.querySelector('.j-layer-view svg');
      rerender(stack(2));
      advance(60);
      rerender(stack(2, { paused: true }));
      advance(5000);
      rerender(stack(2));
      advance(89);
      expect(container.querySelector('.j-wave')).toBeTruthy();
      advance(1);
      expect(container.querySelector('.j-wave')).toBeNull();
      expect(container.querySelectorAll('.j-strip i')).toHaveLength(3);
      expect(container.querySelector('.j-layer-card')).toBe(panel);
      expect(container.querySelector('.j-layer-view svg')).toBe(scene);
    });

    it('commits only the last quick tab selection and bypasses travel on paused or reduced manual changes', () => {
      const { container, rerender } = render(stack(0));
      const selected = (step: number) => stack(step, { playing: false });
      rerender(selected(1));
      advance(60);
      rerender(selected(2));
      advance(90);
      expect(container.querySelector('.j-layer-title')).toHaveTextContent('Beat markers');
      expect(container.querySelector('.j-wave')).toBeNull();
      rerender(stack(1, { paused: true, playing: false }));
      expect(container.querySelectorAll('.j-beat')).toHaveLength(3);
      rerender(stack(2, { reduced: true }));
      expect(container.querySelector('.j-strip')).toBeTruthy();
      advance(1000);
      expect(container.querySelector('.j-strip')).toBeTruthy();
    });

    it('finishes an interrupted switch immediately when motion is reduced', () => {
      const { container, rerender } = render(stack(1));
      rerender(stack(3));
      advance(60);
      expect(container.querySelector('.j-stack')).toHaveAttribute('data-withdraw', 'true');
      rerender(stack(3, { reduced: true }));
      expect(container.querySelector('.j-stack')).toHaveAttribute('data-withdraw', 'false');
      expect(container.querySelector('.j-layer-view')).not.toHaveAttribute('hidden');
      advance(250);
      expect(container.querySelector('.j-layer-title')).toHaveTextContent('3D timeline');
    });

    it('holds a manual withdrawal even when auto-advance was already off', () => {
      const tab = (step: number, paused = false) => stack(step, { playing: false, paused });
      const { container, rerender } = render(tab(1));
      rerender(tab(2));
      advance(60);
      rerender(tab(2, true));
      advance(4000);
      expect(container.querySelector('.j-wave')).toBeTruthy();
      rerender(tab(2));
      advance(89);
      expect(container.querySelector('.j-wave')).toBeTruthy();
      advance(1);
      expect(container.querySelector('.j-strip')).toBeTruthy();
      rerender(tab(1));
      advance(40);
      rerender(tab(1, true));
      rerender(tab(0, true));
      expect(container.querySelector('.j-nodes')).toBeTruthy();
    });

    it('uses the decoded frame as the job input and the poster for the runtime clip', () => {
      const { container } = render(stack(0));
      const image = container.querySelector<HTMLImageElement>('.j-nodes img')!;
      const path = image.getAttribute('src')!;
      expect(path).toMatch(/lake-01\.webp$/);
      expect(container.querySelector('.j-manifest')).toHaveTextContent(path.split('/').pop()!);
      expect(container.querySelector('.j-runtime-media img')).toHaveAttribute('src', path);
      const clip = container.querySelector('.j-runtime-clip video');
      expect(clip).toHaveAttribute('poster', path);
      expect(clip).toHaveAttribute('src', path.replace('.webp', '.mp4'));
    });

    it('draws the graph again on Replay without replacing the scene', () => {
      const { container, rerender } = render(stack(0));
      const view = container.querySelector('.j-layer-view svg');
      const code = container.querySelector('.j-nodes');
      rerender(stack(0, { take: 1 }));
      advance(150);
      expect(container.querySelector('.j-nodes')).not.toBe(code);
      expect(container.querySelector('.j-layer-view svg')).toBe(view);
    });
  });

  it('delivers only visited examples into a single scrollable conversation', () => {
    const view = (chapter: Director['section'], step = 0) => (
      <JourneyStory director={frame(chapter, { step })} />
    );
    const { container, rerender } = render(view(EXTEND));
    const thread = container.querySelector('.j-thread');
    const prompts = () => [...container.querySelectorAll('.j-thread .j-prompt')].map((e) => e.textContent);
    expect(prompts()).toHaveLength(2);
    expect(thread).not.toHaveTextContent('Save this beat finder as a tool.');
    act(() => vi.advanceTimersByTime(3480));
    const first = thread?.querySelector('.j-exchange:last-child');
    rerender(view(GENERATE));
    expect(container.querySelector('.j-thread')).toBe(thread);
    expect(first?.isConnected).toBe(true);
    expect(prompts()).toHaveLength(3);
    expect(thread).not.toHaveTextContent('Here are five wide shots.');
    rerender(view(EDIT));
    act(() => vi.advanceTimersByTime(6000));
    expect(thread).not.toHaveTextContent('Here are five wide shots.');
    expect(thread).toHaveTextContent('Use Flux');
    expect(thread?.querySelectorAll('.j-pulse')).toHaveLength(1);
    expect(thread).toHaveTextContent('Close the gap');
    rerender(view(EXTEND, 1));
    expect(thread).toHaveTextContent('Close the gap');
    expect(prompts()).toHaveLength(5);
    expect(new Set(prompts()).size).toBe(5);
  });

  it('keeps the same request through retry and waits for the editor before starting the reply clock', () => {
    const d = frame(EXTEND);
    const retry = vi.fn();
    const screen = render(<JourneyStory director={d} ready={false} />);
    const thread = screen.container.querySelector('.j-thread')!;
    const request = thread.querySelector('.j-exchange:last-child .j-prompt');
    expect(thread).toHaveTextContent('Preparing the editor');
    act(() => vi.advanceTimersByTime(4000));
    screen.rerender(<JourneyStory director={d} ready={false} retry={retry} />);
    expect(thread).toHaveTextContent('Waiting for the editor');
    fireEvent.click(screen.getByRole('button', { name: /Retry editor/ }));
    expect(retry).toHaveBeenCalledOnce();
    screen.rerender(<JourneyStory director={d} />);
    expect(thread.querySelector('.j-exchange:last-child .j-prompt')).toBe(request);
    expect(thread).toHaveTextContent('Animating the lake');
    act(() => vi.advanceTimersByTime(3479));
    expect(thread).not.toHaveTextContent('Here’s a five-second clip');
    act(() => vi.advanceTimersByTime(1));
    expect(thread).toHaveTextContent('Here’s a five-second clip');
  });

  it('preserves the reply clock when the page is hidden and settles manual choices immediately', () => {
    const view = (step: number, active: boolean) => (
      <JourneyStory
        director={frame(EXTEND, {
          step,
          active,
          paused: !active,
          playing: step === 0,
        })}
      />
    );
    const screen = render(view(0, true));
    const thread = screen.container.querySelector('.j-thread');
    act(() => vi.advanceTimersByTime(3460));
    screen.rerender(view(0, false));
    act(() => vi.advanceTimersByTime(9000));
    expect(thread).toHaveTextContent('Animating the lake');
    screen.rerender(view(0, true));
    act(() => vi.advanceTimersByTime(19));
    expect(thread).toHaveTextContent('Animating the lake');
    act(() => vi.advanceTimersByTime(1));
    expect(thread).toHaveTextContent('Here’s a five-second clip');
    screen.rerender(view(2, true));
    expect(thread).toHaveTextContent('I added three markers');
    expect(thread).not.toHaveTextContent('Placing markers');
  });

  it('holds the original request until the cut closes, then waits for all three beats', () => {
    const view = (step: number) => <JourneyStory director={frame(EDIT, { step, settled: true })} />;
    const { container, rerender } = render(view(0));
    const thread = container.querySelector('.j-thread');
    const request = container.querySelector('.j-exchange:last-child .j-prompt');
    for (const step of [0, 1]) {
      rerender(view(step));
      expect(container.querySelector('.j-exchange:last-child .j-prompt')).toBe(request);
      expect(thread).not.toHaveTextContent('Closed the gap.');
    }
    rerender(view(2));
    expect(container.querySelector('.j-exchange:last-child .j-prompt')).toBe(request);
    expect(thread).toHaveTextContent('Closed the gap. That’s 26s of video.');
    rerender(view(3));
    act(() => vi.advanceTimersByTime(1999));
    expect(thread).toHaveTextContent('Lining up the cuts');
    act(() => vi.advanceTimersByTime(1));
    expect(thread).toHaveTextContent('Every cut lands on a beat.');
  });

  it('makes the retime legible alongside the speed on the timeline', () => {
    const director = frame(EDIT, { step: 5, settled: true });
    const { container } = render(
      <>
        <JourneyStory director={director} />
        <JourneyStage director={director} />
      </>,
    );
    act(() => vi.advanceTimersByTime(820));
    expect(container.querySelector('.j-exchange:last-child .j-bubble')).toHaveTextContent(
      'I stretched 9s of footage to 15s.',
    );

    expect(container.querySelector('.j-edit .j-caption')).toHaveTextContent('0.6× Passing shapes');
  });

  it('names Astrid during Beat-sync and waits until all three cuts land before crediting the result', () => {
    const stage = (step: number, paused = false, take = 0) => (
      <JourneyStage director={frame(EDIT, { step, settled: true, paused, take })} />
    );
    const { container, rerender } = render(stage(2));
    const note = () => container.querySelector('.j-caption .j-pocket');
    expect(container.querySelector('.j-history')).toBeNull();
    rerender(stage(3));
    act(() => vi.advanceTimersByTime(500));
    rerender(stage(3, true));
    act(() => vi.advanceTimersByTime(3000));
    expect(note()).toHaveTextContent('Astrid · Using Beat-sync');
    rerender(stage(3));
    act(() => vi.advanceTimersByTime(1499));
    expect(note()).toHaveTextContent('Astrid · Using Beat-sync');
    act(() => vi.advanceTimersByTime(1));
    expect(note()).toHaveTextContent('last beat at 27 s');
    rerender(stage(6));
    rerender(stage(0, false, 1));
    act(() => vi.advanceTimersByTime(2000));
    expect(note()).toHaveTextContent('5 lake shots in Source');
  });

  it('restarts the entrance gesture on a second Replay during the opening hold', () => {
    const take = (take: number) => <JourneyStage director={frame(EDIT, { take, settled: true })} />;
    const { container, rerender } = render(take(1));
    const pointer = container.querySelector('.j-pointer');
    const panel = container.querySelector('.j-edit');
    act(() => vi.advanceTimersByTime(950));
    rerender(take(2));
    expect(container.querySelector('.j-edit')).toBe(panel);
    expect(container.querySelector('.j-pointer')).not.toBe(pointer);
  });

  it('holds the human decision and last reply when the edit settles', () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    const scene = (step: number) => {
      const d = frame(EDIT, { step, settled: true });
      return (
        <>
          <JourneyStory director={d} />
          <JourneyStage director={d} />
        </>
      );
    };
    const { container, rerender } = render(scene(5));
    const caption = () => container.querySelector('.j-caption .j-pocket');
    expect(container.querySelector('.j-stretch')).toHaveTextContent('9s → 15s · 0.6×');
    expect(container.querySelector('.j-tail')).toBeNull();
    act(() => vi.advanceTimersByTime(900));
    const replies = container.querySelectorAll('.j-exchange');
    const count = container.querySelector('.j-unread')?.textContent;
    rerender(scene(6));
    expect(caption()).toHaveTextContent('last beat at 27 s');
    expect(container.querySelector('.j-pointer')).toHaveTextContent('You · +1 s');
    expect(container.querySelector('.j-crossfade')).toBeInTheDocument();
    expect(container.querySelector('.j-tail')).toBeInTheDocument();
    act(() => vi.advanceTimersByTime(600));
    expect(caption()).toHaveTextContent('You · 28 s');
    act(() => vi.advanceTimersByTime(90000));
    expect(caption()).toHaveTextContent('You · 28 s');
    expect(container.querySelectorAll('.j-exchange')).toHaveLength(replies.length);
    expect(container.querySelector('.j-unread')?.textContent).toBe(count);
    expect(container.querySelector('.j-edit-actors[data-reduced=true]')).toBeNull();
  });

  it('folds the same tray closed but stops its player on the first frame', () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue({ ok: false }));
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
    const pause = vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
    const view = render(<JourneyStage director={frame(GENERATE, { settled: true, step: 7 })} />);
    const tray = view.container.querySelector('.j-tray');
    expect(tray?.querySelector('video')).toBeTruthy();
    view.rerender(<JourneyStage director={frame(EDIT)} />);
    expect(view.container.querySelector('.j-edit')).toBeTruthy();
    expect(view.container.querySelector('[data-leaving=true] .j-tray')).toBe(tray);
    expect(pause).toHaveBeenCalled();
    expect(view.container.querySelector('video')).toBeNull();
    act(() => vi.advanceTimersByTime(390));
    expect(tray?.isConnected).toBe(true);
    act(() => vi.advanceTimersByTime(670));
    expect(tray?.isConnected).toBe(false);
  });

  it('lets the last layer scroll out with the page, then returns to the same panels', () => {
    const view = render(<JourneyStage director={frame(EXTEND, { step: 4, settled: true })} />);
    const stack = view.container.querySelector('.j-stack');
    view.rerender(<JourneyStage director={frame(5, { step: 4, settled: true })} />);
    act(() => vi.advanceTimersByTime(6000));
    expect(stack?.isConnected).toBe(true);
    view.rerender(<JourneyStage director={frame(EXTEND, { step: 4, playing: false })} />);
    expect(view.container.querySelector('.j-stack')).toBe(stack);
  });

  it('cancels the exit on reversal and skips intermediate scenes during a flick', () => {
    const view = render(<JourneyStage director={frame(EXTEND, { settled: true, step: 1 })} />);
    const stack = view.container.querySelector('.j-stack');
    expect(stack).toBeTruthy();
    view.rerender(<JourneyStage director={frame(GENERATE)} />);
    view.rerender(<JourneyStage director={frame(EXTEND, { step: 2 })} />);
    act(() => vi.advanceTimersByTime(300));
    expect(view.container.querySelector('.j-stack')).toBe(stack);
    expect(view.container.querySelector('.j-tray')).toBeNull();
    view.rerender(<JourneyStage director={frame(EDIT)} />);
    expect(view.container.querySelector('[data-leaving=true]')).toBeNull();
  });

  it('switches immediately with reduced motion or paused playback', () => {
    for (const setting of [{ reduced: true }, { paused: true }]) {
      const view = render(<JourneyStage director={frame(EXTEND, { settled: true, step: 1 })} />);
      view.rerender(<JourneyStage director={frame(GENERATE, setting)} />);
      expect(view.container.querySelector('.j-stack')).toBeNull();
      expect(view.container.querySelector('.j-tray')).toBeTruthy();
      view.unmount();
    }
  });
});

describe('lake playback', () => {
  it.each([0, 2, 5])('moves all five pictures to their own Source cells after %i arrivals', (landed) => {
    const scene = (d: Director) => (
      <div className="astrid-public-site">
        <div className="astrid-timeline-surface">
          {[1, 2, 3, 4, 5].map((i) => (
            <div data-action-id={`lake-0${i}`} key={i} />
          ))}
        </div>
        <JourneyStage director={d} />
      </div>
    );
    const { container, rerender } = render(
      scene(frame(GENERATE, { settled: true, step: landed ? landed + 2 : 0 })),
    );
    const cells = [...container.querySelectorAll<HTMLElement>('[data-action-id]')];
    cells.forEach((cell, i) => {
      cell.style.setProperty('--j-shot', `url(lake-0${i + 1}.webp)`);
      vi.spyOn(cell, 'getBoundingClientRect').mockReturnValue(new DOMRect(80 + 60 * i, 250, 60, 36));
      const image = container.querySelector(`[data-shot="${i + 1}"] .j-image`)!;
      vi.spyOn(image, 'getBoundingClientRect').mockReturnValue(new DOMRect(100 * i, 10, 90, 50));
    });
    rerender(scene(frame(EDIT)));
    const prints = container.querySelectorAll<HTMLElement>('.j-source-prints[data-ready] i');
    expect(prints).toHaveLength(5);
    prints.forEach((print, i) => {
      expect(print.style.getPropertyValue('--j-shot')).toContain(`lake-0${i + 1}.webp`);
      expect(parseFloat(print.style.getPropertyValue('--drop-x'))).toBeCloseTo(40 * i - 65);
      expect(cells[i]).toHaveAttribute('data-source-arrival', i < landed ? 'held' : 'new');
    });
    fireEvent(window, new Event('resize'));
    expect(container.querySelector('[data-source-arrival]')).toBeNull();
  });

  const request = vi.fn<typeof fetch>();
  const release = vi.fn();
  const create = vi.fn();
  const ready = frame(GENERATE, { settled: true, step: 7 });

  beforeEach(() => {
    release.mockReset();
    create.mockReset().mockImplementation(() => 'blob:shot-' + create.mock.calls.length);
    request.mockReset().mockImplementation(async () => new Response('clip'));
    vi.stubGlobal('fetch', request);
    vi.stubGlobal(
      'URL',
      class extends URL {
        static createObjectURL = create;
        static revokeObjectURL = release;
      },
    );
    vi.spyOn(HTMLMediaElement.prototype, 'play').mockResolvedValue();
    vi.spyOn(HTMLMediaElement.prototype, 'pause').mockImplementation(() => {});
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('counts completed denoises once, then reuses the same track for Source arrivals', () => {
    const scene = (step: number, take = 0) => <JourneyStage director={frame(GENERATE, { step, take })} />;
    const { container, rerender } = render(scene(0));
    const track = container.querySelector('[role=progressbar]');
    const counter = container.querySelector('.j-render-count');
    const sampler = container.querySelector('.j-render-step');
    const grain = () => container.querySelectorAll('.j-grain');
    const finish = (animationName: string) => {
      // React listens for the prefixed event in jsdom without AnimationEvent.
      const type = 'AnimationEvent' in window ? 'animationend' : 'webkitAnimationEnd';
      const event = new Event(type, { bubbles: true });
      fireEvent(grain()[0], Object.assign(event, { animationName }));
    };
    expect(container.querySelector('.j-render-status')).toHaveTextContent('Local GPU');
    expect(container.querySelector('.j-lakes')).toHaveAttribute('data-generating', 'true');
    expect(sampler).toHaveTextContent(/Step.*100/);
    expect(track).toHaveAttribute('aria-valuenow', '0');
    expect(grain()).toHaveLength(5);
    finish('j-grain-shift');
    expect(counter).toHaveTextContent('0/5');
    for (let i = 1; i <= 5; i++) {
      finish('j-denoise');
      expect(track).toHaveAttribute('aria-valuenow', String(i));
      expect(counter).toHaveTextContent(i + '/5');
      // Reuse the readout as each successive frame is developed.
      expect(container.querySelector('.j-render-step')).toBe(sampler);
      expect(grain()).toHaveLength(5 - i);
    }
    const output = () => container.querySelector('.j-render-output');
    expect(output()).toHaveTextContent('16:9 stills');
    rerender(scene(1));
    expect(container.querySelector('.j-render-step')).toBeNull();
    expect(container.querySelector('.j-render-engine')).toHaveTextContent('Local · Center crop');
    expect(output()).toHaveTextContent('16:9 → 9:16');
    expect(counter).toHaveTextContent('5/5');
    rerender(scene(2));
    expect(track).toHaveAttribute('aria-label', 'Clips in Source');
    expect(output()).toHaveTextContent('Clips in Source');
    expect(counter).toHaveTextContent('0/5');
    rerender(scene(0, 1));
    expect(grain()).toHaveLength(5);
    expect(container.querySelector('.j-render-count')).toHaveTextContent('0/5');
  });

  it('shows complete stills immediately with reduced motion or on a static visit', () => {
    for (const setting of [{ reduced: true }, { playing: false }]) {
      const { container, unmount } = render(<JourneyStage director={frame(GENERATE, setting)} />);
      expect(container.querySelector('.j-lakes')).toHaveAttribute('data-generating', 'false');
      expect(container.querySelector('.j-grain')).toBeNull();
      expect(container.querySelector('.j-render-count')).toHaveTextContent('5/5');
      unmount();
    }
  });

  it('projects the active crop onto a late Source cell and clears the flight on resize', async () => {
    const scene = (step: number) => (
      <div className="astrid-public-site">
        <div className="astrid-timeline-surface" />
        <JourneyStage director={frame(GENERATE, { settled: true, step, readyStep: 2 })} />
      </div>
    );
    const { container, rerender } = render(scene(2));
    const image = container.querySelector('[data-shot="1"] .j-image')!;
    vi.spyOn(image, 'getBoundingClientRect').mockReturnValue(new DOMRect(20, 40, 45, 80));
    rerender(scene(3));
    const carrier = container.querySelector<HTMLElement>('.j-delivery')!;
    expect(carrier).not.toHaveAttribute('data-ready');
    const slot = document.createElement('div');
    slot.dataset.actionId = 'lake-01';
    slot.style.setProperty('--j-shot', 'url(lake-01-wide.webp)');
    slot.style.setProperty('--j-lake-preview', 'url(01.webp)');
    vi.spyOn(slot, 'getBoundingClientRect').mockReturnValue(new DOMRect(80, 190, 60, 30));
    container.querySelector('.astrid-timeline-surface')!.append(slot);
    await waitFor(() => expect(carrier).toHaveAttribute('data-ready', 'true'));
    const number = (name: string) => parseFloat(carrier.style.getPropertyValue('--drop-' + name));
    expect((number('width') - 2 * number('crop')) * number('scale')).toBeCloseTo(45);
    expect(number('height') * number('scale')).toBeCloseTo(80);
    expect(number('height') - 2 * number('trim')).toBeCloseTo(30);
    expect(number('x')).toBeCloseTo(-67.5);
    expect(number('y')).toBeCloseTo(-125);
    expect(carrier.style.getPropertyValue('--j-shot')).toContain('lake-01-wide.webp');
    expect(carrier.style.getPropertyValue('--j-lake-preview')).toContain('01.webp');
    expect(image).toHaveAttribute('data-journey-sending');
    expect(slot).toHaveAttribute('data-journey-incoming');
    fireEvent(window, new Event('resize'));
    expect(image).not.toHaveAttribute('data-journey-sending');
    expect(slot).not.toHaveAttribute('data-journey-incoming');
    expect(carrier).not.toHaveAttribute('data-ready');
  });

  it('waits for the last source before marking it ready in the tray and the reply', () => {
    const scene = (readyStep: number) => {
      const d = frame(GENERATE, { settled: true, playing: false, step: 7, readyStep });
      return (
        <>
          <JourneyStage director={d} />
          <JourneyStory director={d} />
        </>
      );
    };
    const { container, rerender } = render(scene(6));
    expect(container.querySelectorAll('.j-shot[data-landed=true]')).toHaveLength(4);
    expect(container.querySelector('.j-render-count')).toHaveTextContent('4/5');
    expect(container.querySelector('.j-render-track')).toHaveAttribute('aria-valuenow', '4');
    expect(container.querySelector('.j-exchange:last-child .j-bubble')).toHaveTextContent('Animating');
    const movie = container.querySelector('video')!;
    const duration = container.querySelector<HTMLElement>('.j-shot-duration')!;
    Object.defineProperty(movie, 'duration', { value: 5 });
    movie.currentTime = 2;
    fireEvent.timeUpdate(movie);
    expect(duration.style.getPropertyValue('--played')).toBe('0.4');
    rerender(scene(7));
    expect(container.querySelector('video')).toBe(movie);
    expect(container.querySelectorAll('.j-shot[data-landed=true]')).toHaveLength(5);
    expect(container.querySelector('.j-render-engine')).toHaveTextContent('Cloud · Wan 2.2');
    expect(container.querySelector('.j-render-engine')).toHaveTextContent('Wan2GP');
    expect(container.querySelector('.j-render-count')).toHaveTextContent('5/5');
    expect(container.querySelector('.j-render-track')).toHaveAttribute('aria-valuenow', '5');
    expect(container.querySelector('.j-exchange:last-child .j-bubble')).toHaveTextContent(
      'Five 9:16 clips added to Source.',
    );
  });

  it('only retries a missing still on replay or return, then reuses the recovered image', () => {
    const view = render(<JourneyStage director={frame(GENERATE)} />);
    const stills = () => [
      ...view.container.querySelectorAll<HTMLImageElement>('.j-image img:not(.j-shot-mink)'),
    ];
    const urls = () => stills().map((img) => img.src);
    const original = urls();
    expect(original).toHaveLength(10);

    const portrait = stills()[1];
    fireEvent.error(portrait);
    view.rerender(<JourneyStage director={frame(GENERATE, { step: 1, paused: true })} />);
    expect(portrait.hidden).toBe(true);
    expect(urls()).toEqual(original);

    const replay = frame(GENERATE, { take: 1 });
    view.rerender(<JourneyStage director={replay} />);
    const first = original[1] + '?retry=1';
    expect(urls()).toEqual(original.map((url, i) => (i === 1 ? first : url)));
    expect(stills()[1].hidden).toBe(false);

    fireEvent.error(stills()[1]);
    view.rerender(<JourneyStage director={frame(EDIT, { reduced: true })} />);
    view.rerender(<JourneyStage director={replay} />);
    const recovered = original[1] + '?retry=2';
    expect(stills()[1].src).toBe(recovered);
    fireEvent.load(stills()[1]);
    view.rerender(<JourneyStage director={frame(GENERATE, { take: 2 })} />);
    expect(urls()).toEqual(original.map((url, i) => (i === 1 ? recovered : url)));

    view.rerender(<JourneyStage key="new visit" director={frame(GENERATE)} />);
    expect(urls()).toEqual(original);
  });

  it('fetches each shot once over two rotations and releases all five when leaving', async () => {
    const view = render(<JourneyStage director={ready} />);
    for (let i = 0; i < 10; i++) {
      const current = view.container.querySelectorAll('video');
      expect(current).toHaveLength(1);
      await waitFor(() => expect(current[0].src).toBe('blob:shot-' + ((i % 5) + 1)));
      expect(request).toHaveBeenCalledTimes(Math.min(5, i + 1));
      if (i !== 9) fireEvent.ended(current[0]);
    }
    expect(request.mock.calls.map(([path]) => path)).toEqual(
      [5, 1, 2, 3, 4].map((n) => '/astrid/journey/lake-0' + n + '.mp4'),
    );
    expect(create).toHaveBeenCalledTimes(5);
    expect(release).not.toHaveBeenCalled();
    view.rerender(<JourneyStage director={frame(EDIT)} />);
    expect(release.mock.calls.flat()).toEqual(create.mock.results.map((r) => r.value));
    expect(request.mock.calls[0][1]?.signal?.aborted).toBe(true);
  });

  it('waits for motion and keeps the selected frame when paused and resumed', async () => {
    const view = render(<JourneyStage director={{ ...ready, reduced: true }} />);
    view.rerender(<JourneyStage director={{ ...ready, paused: true }} />);
    expect(request).not.toHaveBeenCalled();
    view.rerender(<JourneyStage director={ready} />);
    const player = view.container.querySelector('video')!;
    await waitFor(() => expect(player.play).toHaveBeenCalledTimes(1));
    player.currentTime = 2.6;
    const src = vi.spyOn(HTMLMediaElement.prototype, 'src', 'set');
    view.rerender(<JourneyStage director={{ ...ready, paused: true }} />);
    expect(player.pause).toHaveBeenCalledTimes(1);
    // A native event may have been queued just before the pause.
    fireEvent.ended(player);
    expect(view.container.querySelector('video')).toBe(player);
    view.rerender(<JourneyStage director={ready} />);
    await waitFor(() => expect(player.play).toHaveBeenCalledTimes(2));
    expect(request).toHaveBeenCalledTimes(1);
    expect(src).not.toHaveBeenCalled();
    expect(player.currentTime).toBe(2.6);
  });

  it('never publishes a stale movie when leaving during a download', async () => {
    let finish!: (data: Blob) => void;
    const body = new Promise<Blob>((resolve) => {
      finish = resolve;
    });
    const response = new Response('clip');
    const blob = vi.spyOn(response, 'blob').mockReturnValue(body);
    request.mockResolvedValueOnce(response);
    const view = render(<JourneyStage director={ready} />);
    await waitFor(() => expect(blob).toHaveBeenCalled());
    view.unmount();
    expect(request.mock.calls[0][1]?.signal?.aborted).toBe(true);
    await act(async () => finish(new Blob()));
    expect(create).not.toHaveBeenCalled();
    expect(HTMLMediaElement.prototype.play).not.toHaveBeenCalled();
  });

  it('moves past a stalled decoder, but never while paused', async () => {
    vi.useFakeTimers();
    const view = render(<JourneyStage director={ready} />);
    const shot = () => view.container.querySelector('video')?.closest('.j-shot')?.getAttribute('data-shot');
    await act(() => vi.advanceTimersByTimeAsync(5000));
    expect(shot()).toBe('5');
    view.rerender(<JourneyStage director={{ ...ready, paused: true }} />);
    await act(() => vi.advanceTimersByTimeAsync(20000));
    expect(shot()).toBe('5');
    view.rerender(<JourneyStage director={ready} />);
    await act(() => vi.advanceTimersByTimeAsync(8000));
    expect(shot()).toBe('1');
  });

  it('advances after the last frame even if WebKit never reports ended', async () => {
    vi.useFakeTimers();
    const view = render(<JourneyStage director={ready} />);
    const player = view.container.querySelector('video')!;
    Object.defineProperty(player, 'duration', { value: 5 });
    player.currentTime = 3.5;
    fireEvent.playing(player);
    await act(() => vi.advanceTimersByTimeAsync(1500));
    player.currentTime = 4.999999999;
    expect(player.isConnected).toBe(true);
    await act(() => vi.advanceTimersByTimeAsync(150));
    expect(player.isConnected).toBe(false);
    expect(view.container.querySelector('[data-shot="1"] video')).toBeTruthy();
  });
});
