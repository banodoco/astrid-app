// @vitest-environment jsdom
import { GENERATE, EDIT, EXTEND } from './JourneyContext';
import { startTransition } from 'react';
import { flushSync } from 'react-dom';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { JourneyFinale, JourneyStage, JourneyStory } from './Journey';
import {
  layerTiming, openingDraft, openingLayerLead, pocketResultAt, poseDuration, runtimeTiming, settleDelay, stillsReady,
} from './journeyMotion';
import { conversations } from './journeyScript';
import { spliceDuration } from './useExampleHandoff';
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
    reading: false,
    take: 0,
    sends: 0,
    select: vi.fn(),
    focusChapter: vi.fn(),
    goToChapter: vi.fn(),
    goHome: vi.fn(),
    prepareRequest: vi.fn(),
    jumpToSection: vi.fn(),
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
    expect(view.getByRole('link', { name: 'Previous chapter · Introduction' })).toHaveAttribute(
      'href',
      '#tour-start',
    );
    const next = view.getByRole('link', {
      name: 'Next chapter · Create with agents',
    });
    next.focus();
    view.rerender(<JourneyStory director={frame(EDIT)} />);
    expect(next).toHaveFocus();
    expect(next).toHaveAttribute('href', '#extend');
    for (const selector of ['.j-story .j-eyebrow', '.j-page-index span']) {
      expect(Array.from(view.container.querySelectorAll(selector), (label) => label.textContent)).toEqual([
        'Unlock Open Models', 'Create with agents', 'Customize everything',
      ]);
    }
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
      'A creative tool you adapt live.',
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
    expect(moveChapter).toHaveBeenCalledExactlyOnceWith(1, EXTEND);
    fireEvent.click(next, { detail: 1 });
    expect(moveChapter).toHaveBeenCalledOnce();
    fireEvent.click(up, { detail: 0 }); // Keyboard activation
    expect(moveChapter).toHaveBeenLastCalledWith(-1);
  });

  it('keeps the other arrow live after a release with no click and preserves native links while inactive', () => {
    const moveChapter = vi.fn();
    const view = render(<JourneyStory director={frame(EDIT, { moveChapter })} />);
    const next = view.getByRole('link', { name: /Next chapter/ });
    const up = view.getByRole('link', { name: /Previous chapter/ });
    const finger = { identifier: 1, clientX: 120, clientY: 400 };
    fireEvent.touchStart(next, { touches: [finger] });
    fireEvent.touchEnd(next, { touches: [], changedTouches: [finger] });
    fireEvent.click(up, { detail: 1 });
    expect(moveChapter.mock.calls).toEqual([[1, EDIT], [-1, EDIT]]);

    // An early return tap can precede the visibility effect reinstalling
    // the director. Keep the real href usable in that interval.
    view.rerender(<JourneyStory director={frame(EDIT, { active: false, moveChapter })} />);
    expect(next).toHaveAttribute('href', '#extend');
    expect(fireEvent.click(next, { detail: 1 })).toBe(true);
    expect(moveChapter).toHaveBeenCalledTimes(2);
  });

  it('accepts a browser click when the thumb shifted inside the button before release', () => {
    const moveChapter = vi.fn();
    const view = render(<JourneyStory director={frame(EDIT, { moveChapter })} />);
    const previous = view.getByRole('link', { name: /Previous chapter/ });
    const next = view.getByRole('link', { name: /Next chapter/ });
    const finger = { identifier: 1, clientX: 120, clientY: 400 };
    for (const link of [next, previous]) {
      fireEvent.touchStart(link, { touches: [finger] });
      // Chromium can deliver these coordinates only on release, followed
      // by a trusted click. Touchend itself did not activate the link.
      fireEvent.touchEnd(link, { touches: [], changedTouches: [{ ...finger, clientX: 108 }] });
      fireEvent.click(link, { detail: 1 });
    }
    expect(moveChapter.mock.calls).toEqual([
      [1, EDIT],
      [-1, EDIT],
    ]);
  });

  it('follows the pressed link when a native snap changes its destination under the thumb', () => {
    const moveChapter = vi.fn();
    const view = render(<JourneyStory director={frame(EDIT, { moveChapter })} />);
    const next = view.getByRole('link', { name: /Next chapter/ });
    const finger = { identifier: 1, clientX: 120, clientY: 400 };
    expect(next).toHaveAttribute('href', '#extend');
    fireEvent.touchStart(next, { touches: [finger] });
    view.rerender(<JourneyStory director={frame(GENERATE, { moveChapter })} />);
    expect(next).toHaveAttribute('href', '#edit');
    fireEvent.touchEnd(next, { touches: [], changedTouches: [finger] });
    expect(moveChapter).toHaveBeenCalledExactlyOnceWith(1, EDIT);
    // A native click can also arrive after a small move inside the arrow.
    const drift = { ...finger, clientX: 108 };
    fireEvent.touchStart(next, { touches: [finger] });
    fireEvent.touchMove(next, { touches: [drift] });
    view.rerender(<JourneyStory director={frame(EDIT, { moveChapter })} />);
    fireEvent.touchEnd(next, { touches: [], changedTouches: [drift] });
    expect(moveChapter).toHaveBeenCalledOnce();
    fireEvent.click(next, { detail: 1 });
    expect(moveChapter).toHaveBeenLastCalledWith(1, GENERATE);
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
    expect(tabs[1]).toHaveAccessibleDescription('Saved Color picker. Try it on any shot.');
    view.rerender(stage(1));
    expect(tabs[1]).toHaveFocus();
    const result = view.getByRole('tabpanel', { name: 'Agent' });
    expect(result).toHaveAttribute('aria-live', 'off');
    expect(tabs[1]).toHaveAttribute('aria-controls', result.id);
    expect(result).toHaveTextContent('Color picker');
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
    const agent = view.getByRole('tab', { name: 'Agent' });
    view.rerender(<JourneyStage director={frame(GENERATE)} />);
    expect(agent.closest('.j-illustration')).toHaveAttribute('inert');
    expect(view.queryByRole('tab')).toBeNull();
    act(() => vi.advanceTimersByTime(725));
    expect(agent.isConnected).toBe(false);
  });

  it('keeps the same thread while the phone returns home without a duplicate selector', () => {
    const view = render(
      <JourneyStory director={frame(EXTEND, { step: 2, playing: false, settled: true })} />,
    );
    const opening = view.container.querySelector('.j-exchange[data-opening]');
    const thread = view.container.querySelector('.j-thread');
    const request = view.container.querySelector('.j-exchange:last-child .j-prompt');
    expect(request).toHaveTextContent('Mark the downbeats on my timeline.');
    expect(view.container.querySelector('#extend [role="tablist"]')).toBeNull();
    view.rerender(<JourneyStory director={frame(1, { playing: false })} />);
    expect(view.container.querySelector('.j-thread')).toBe(thread);
    expect(view.container.querySelector('.j-exchange:last-child')).toBe(opening);
    expect(request).not.toBeInTheDocument();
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
    expect(panel).toHaveTextContent('Give me five views of the lake at dawn with Ideogram');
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
          vi.advanceTimersByTime(runtimeTiming.receive);
        });
        flushSync(() => rerender(<JourneyStory director={frame(EXTEND, { step: 2, playing: false })} />));
      });
      expect(getByRole('log')).toHaveTextContent('I added three markers to the edit.');
    });

    it('follows the newest reply after a touch-only browser synthesizes a header hover', () => {
      const { getByRole } = render(<JourneyStory director={frame(EXTEND)} />);
      const header = getByRole('button', { name: 'Open conversation' });
      const log = getByRole('log');
      let height = 400;
      Object.defineProperty(log, 'scrollHeight', { get: () => height });
      fireEvent.click(header);
      expect(log.scrollTop).toBe(400);
      fireEvent.touchStart(header);
      fireEvent.touchEnd(header);
      fireEvent.pointerOver(header, { pointerType: 'mouse' });
      height += 80;
      act(() => vi.advanceTimersByTime(runtimeTiming.receive));
      expect(log.scrollTop).toBe(480);
    });

    it('holds scrollback during hover and catches up on leave, including a replay', () => {
      vi.stubGlobal('matchMedia', (query: string) => ({ matches: query !== '(any-hover: none)' }));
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
      act(() => vi.advanceTimersByTime(runtimeTiming.receive));
      expect(top).toBe(120);
      fireEvent.pointerOver(log);
      log.scrollTop = 18;
      fireEvent.scroll(log);
      height += 90;
      rerender(<JourneyStory director={frame(GENERATE)} />);
      expect(top).toBe(18);
      expect(header).toHaveAttribute('aria-description', '1 unread message');
      fireEvent.pointerOut(log);
      expect(top).toBe(210);
      height += 20;
      act(() => vi.advanceTimersByTime(stillsReady));
      expect(top).toBe(230);
      log.scrollTop = 12;
      fireEvent.scroll(log);
      rerender(<JourneyStory director={frame(EXTEND)} />);
      expect(top).toBe(230);
      expect(log.querySelector('.j-exchange:last-child')).toHaveAttribute('data-current', 'true');
      expect(header).not.toHaveAttribute('aria-description');
    });

    it('writes out live replies only, leaving closed deliveries and reduced motion instant', () => {
      const { getByRole, rerender } = render(<JourneyStory director={frame(EXTEND)} />);
      const header = getByRole('button', { name: 'Open conversation' });
      const current = () => getByRole('log').querySelector('.j-exchange[data-current=true] .j-bubble');
      fireEvent.click(header);
      expect(current()).toHaveTextContent('Animating the lake');
      act(() => vi.advanceTimersByTime(runtimeTiming.receive));
      const words = current()?.querySelector('.j-reply-words');
      expect(words).toHaveTextContent('Here’s a five-second clip.');
      expect(words?.children.length).toBeGreaterThan(1);
      fireEvent.click(header);
      rerender(<JourneyStory director={frame(EXTEND, { step: 1 })} />);
      act(() => vi.advanceTimersByTime(2760));
      fireEvent.click(header);
      expect(current()).toHaveTextContent('Saved Color picker');
      expect(current()?.querySelector('.j-reply-words')).toBeNull();
      rerender(<JourneyStory director={frame(EXTEND, { step: 2, reduced: true })} />);
      expect(current()).toHaveTextContent('I added three markers');
      expect(current()?.querySelector('.j-reply-words')).toBeNull();
    });

    it('keeps the right-facing profile when typing ends and a reply arrives', () => {
      const scene = (step: number, paused = false, reduced = false) => (
        <JourneyStory director={frame(GENERATE, { step, playing: false, paused, reduced })} />
      );
      const { getByRole, container, rerender } = render(scene(6));
      const avatar = container.querySelector('.j-chat-avatar');
      const profile = avatar?.querySelector('img');
      const header = getByRole('button', { name: 'Open conversation' });
      expect(avatar?.querySelector('.j-pulse')).toBeInTheDocument();
      expect(profile).toHaveAttribute('src', '/astrid-mink-provisional.webp');
      rerender(scene(6, true));
      expect(avatar?.closest('.j-inbox')).toHaveAttribute('data-paused');
      rerender(scene(7));
      expect(avatar?.querySelector('.j-pulse')).toBeNull();
      expect(avatar?.querySelector('img')).toBe(profile);
      expect(profile).toHaveAttribute('src', '/astrid-mink-provisional.webp');
      expect(header).toHaveAttribute('aria-description', '2 unread messages');
      fireEvent.click(header);
      expect(avatar?.querySelector('img')).toBe(profile);
      fireEvent.click(header);
      expect(avatar?.querySelector('img')).toBe(profile);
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
      act(() => vi.advanceTimersByTime(runtimeTiming.receive));
      expect(thread).toHaveTextContent('Here’s a five-second clip');
      expect(badge()).toBe('2');
      rerender(page(GENERATE));
      expect(badge()).toBe('2');
      expect(thread).not.toHaveTextContent('Here’s a five-second clip');
      act(() => vi.advanceTimersByTime(1860));
      rerender(page(EXTEND, 1, false));
      act(() => vi.advanceTimersByTime(4000));
      expect(thread).not.toHaveTextContent('Here are five wide shots');
      expect(button).toHaveAttribute('aria-description', '3 unread messages');
      expect(read).not.toHaveBeenCalled();
      fireEvent.click(button);
      expect(read).toHaveBeenCalledWith(true);
      expect(button).toHaveAttribute('aria-expanded', 'true');
      expect(getByRole('log')).toBe(thread);
      expect(badge()).toBeUndefined();
      expect(button).not.toHaveAttribute('aria-description');
      fireEvent.click(button);
      // Runtime was removed before it was read. Show its first unread
      // reply only while it belongs to the current chapter.
      rerender(page(EXTEND, 0, false));
      expect(badge()).toBe('1');
      rerender(page(EDIT, 6, false));
      expect(badge()).toBe('1');
      rerender(page(EXTEND, 1, false));
      rerender(page(EDIT, 6, false));
      expect(badge()).toBe('1');
    });

    function Opening({ chapter, agent = false }: { chapter: Director['section']; agent?: boolean }) {
      const origin = agent ? 'agent' : 'app';
      const { count, hasViewedAgent, setHasViewedAgent } = useOpeningInbox(
        chapter === 1 && agent,
      );
      return (
        <main className="astrid-public-site" data-audience={origin}>
          <button type="button" hidden={agent} onClick={() => setHasViewedAgent(true)}>
            {count}
          </button>
          <JourneyStory
            director={frame(chapter)}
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

    it('keeps the one-message opening separate from unread chapter responses', () => {
      const { getByRole, queryByRole, container, rerender } = render(<Opening chapter={1} />);
      const launcher = getByRole('button', { name: '1' });
      const badge = () => container.querySelector('.j-unread');
      rerender(<Opening chapter={EXTEND} />);
      expect(badge()).toHaveTextContent('2');
      rerender(<Opening chapter={1} />);
      expect(launcher).toHaveTextContent('1');
      expect(badge()).toHaveTextContent('1');
      fireEvent.click(launcher);
      expect(badge()).toBeNull();
      expect(launcher).toHaveTextContent('0');
      rerender(<Opening chapter={1} agent />);
      expect(queryByRole('log')).toBeNull();
      expect(queryByRole('button', { name: 'All messages' })).toBeNull();
      rerender(<Opening chapter={EXTEND} />);
      expect(badge()).toHaveTextContent('1');
      rerender(<Opening chapter={GENERATE} />);
      expect(badge()).toHaveTextContent('1');
      rerender(<Opening chapter={1} />);
      expect(launcher).toHaveTextContent('0');
      rerender(<Opening chapter={GENERATE} />);
      fireEvent.click(getByRole('button', { name: 'Open conversation' }));
      expect(badge()).toBeNull();
      expect(getByRole('log')).not.toHaveTextContent('Animate this lake with Minimax H3.');
      expect(getByRole('log')).toHaveTextContent('Give me five views');
    });

    it('rewinds to the surviving request and drops future replies, including pending work', () => {
      const view = (chapter: Director['section'], ready = true) => (
        <JourneyStory director={frame(chapter)} ready={ready} />
      );
      const { rerender, container } = render(view(1));
      const badge = () => container.querySelector('.j-unread')?.textContent;
      const turns = () => container.querySelectorAll('.j-exchange');
      const opening = turns()[0];
      expect(badge()).toBe('1');
      rerender(view(EXTEND, false));
      expect(badge()).toBe('1');
      rerender(view(EXTEND));
      expect(badge()).toBe('2');
      rerender(view(GENERATE));
      expect(badge()).toBe('2');
      const generation = turns()[1];
      rerender(view(EDIT));
      const edit = turns()[2];
      expect(badge()).toBe('3');
      rerender(view(EXTEND));
      expect(badge()).toBe('4');
      rerender(view(EDIT));
      expect(badge()).toBe('3');
      expect(turns()).toHaveLength(3);
      expect(turns()[2]).toBe(edit);
      rerender(view(GENERATE));
      act(() => vi.advanceTimersByTime(stillsReady + runtimeTiming.receive));
      expect(badge()).toBe('2');
      expect(turns()).toHaveLength(2);
      expect(turns()[1]).toBe(generation);
      expect(generation).toHaveTextContent('Here are five wide shots');
      rerender(view(1));
      act(() => vi.advanceTimersByTime(90000));
      expect(turns()).toHaveLength(1);
      expect(turns()[0]).toBe(opening);
      rerender(view(EXTEND));
      expect(badge()).toBe('2');
      expect(turns()).toHaveLength(2);
      expect(container).not.toHaveTextContent('Here are five wide shots');
    });

    it('keeps read receipts by request after a rewind, even when a new message uses the same slot', () => {
      const view = (chapter: Director['section']) => (
        <JourneyStory director={frame(chapter, { playing: false })} agentSeen />
      );
      const { rerender, container, getByRole } = render(view(EDIT));
      const badge = () => container.querySelector('.j-unread')?.textContent;
      const button = getByRole('button', { name: 'Open conversation' });
      fireEvent.click(button);
      fireEvent.click(button);
      rerender(view(1));
      expect(badge()).toBeUndefined();
      rerender(view(GENERATE));
      expect(badge()).toBe('1');
      rerender(view(EDIT));
      expect(badge()).toBe('1');
      rerender(view(1));
      rerender(view(EDIT));
      expect(badge()).toBeUndefined();
      expect(button).not.toHaveAttribute('aria-description');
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
      act(() => vi.advanceTimersByTime(pocketResultAt[3] - 100));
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

    it.each([GENERATE, EDIT, EXTEND] as const)('types the opening request past the landing of chapter %i', chapter => {
      const scene = (settled = false) => <JourneyStory director={frame(chapter, { settled })} />;
      const { container, rerender } = render(scene());
      const prompt = conversations[chapter][0][0];
      const draft = () => container.querySelector('.j-draft')?.textContent;
      const log = container.querySelector('.j-thread');
      advance(openingDraft.lead - 1);
      expect(draft()).toBe('');
      advance(settleDelay - openingDraft.lead + 1);
      const typed = draft();
      expect(typed?.length).toBeGreaterThan(4);
      expect(typed?.length).toBeLessThan(prompt.length);
      expect(prompt.startsWith(typed!)).toBe(true);
      rerender(scene(true));
      expect(draft()).toBe(typed);
      expect(log).not.toHaveTextContent(prompt);
      advance(openingDraft.lead + openingDraft[chapter] - settleDelay - 1);
      expect(draft()).toBe(prompt);
      advance(1);
      expect(draft()).toBeUndefined();
      expect(log).toHaveTextContent(prompt);
      expect(container.querySelector('.j-prompt[data-flight]')).toHaveTextContent(prompt);
    });

    it('cancels a draft on reversal and retypes a delivered turn without duplicating it', () => {
      const chapter = (section: Director['section']) => <JourneyStory director={frame(section)} />;
      const { container, rerender } = render(chapter(1));
      const draft = () => container.querySelector('.j-draft')?.textContent;
      const prompts = () => container.querySelectorAll('.j-prompt');
      rerender(chapter(GENERATE));
      advance(openingDraft.lead + openingDraft[GENERATE]);
      const original = prompts()[1];
      rerender(chapter(EDIT));
      advance(900);
      expect(draft()).toMatch(/^I’ll trim/);
      rerender(chapter(GENERATE));
      advance(900);
      expect(draft()).toMatch(/^Give me five/);
      expect(prompts()).toHaveLength(2);
      rerender(chapter(1));
      advance(3500);
      expect(draft()).toBeUndefined();
      expect(prompts()).toHaveLength(1);
      expect(original).not.toBeInTheDocument();
      rerender(chapter(GENERATE));
      advance(openingDraft.lead + openingDraft[GENERATE]);
      expect(prompts()).toHaveLength(2);
      expect(prompts()[1]).toHaveTextContent(conversations[GENERATE][0][0]);
    });

    it('keeps the first desktop cable behind the send and later tool switches on their original clock', () => {
      const { container, rerender } = render(stack(0, { settled: false }));
      const connect = () => parseFloat(container.querySelector<HTMLElement>('.j-stack')!.style.getPropertyValue('--j-live-connect'));
      expect(connect()).toBeGreaterThan(openingDraft.lead + openingDraft[EXTEND]);
      rerender(stack(0));
      expect(connect()).toBe(openingLayerLead + layerTiming.connect);
      rerender(stack(1));
      advance(layerTiming.withdraw);
      expect(connect()).toBe(layerTiming.connect);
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
      expect(current()).toHaveTextContent('Closing the gap');
      view.rerender(edit(2));
      advance(79);
      expect(current()).toHaveTextContent('Closing the gap');
      advance(1);
      expect(current()).toHaveTextContent('Closed the gap');
      advance(170);
      expect(current()).toHaveAttribute('data-request-phase', 'typing');
      advance(1100);
      expect(current()).toHaveTextContent('Keep my first cut.');
      advance(450);
      const sent = current();
      view.rerender(edit(3));
      expect(current()).toBe(sent);
      advance(1999);
      expect(current()).toHaveTextContent('Lining up the cuts');
      advance(1);
      expect(current()).toHaveTextContent('Your cut stays at 3s. I cut at 7, 11 and 15s');
    });

    function editScene(step: number, extra: Partial<Director> = {}) {
      const director = frame(EDIT, { step, settled: true, ...extra });
      return (
        <>
          <JourneyStory director={director} />
          <JourneyStage director={director} />
        </>
      );
    }

    it('starts the Beat-sync reply when the actor mounts on a direct jump', () => {
      const { container, rerender } = render(editScene(3, { settled: false }));
      const thread = container.querySelector('.j-thread');
      advance(3500);
      expect(container.querySelector('.j-edit-actors')).toBeNull();
      expect(thread).toHaveTextContent('Lining up the cuts');
      rerender(editScene(3));
      advance(1999);
      expect(container.querySelector('.j-blade')).toBeInTheDocument();
      expect(thread).toHaveTextContent('Lining up the cuts');
      advance(1);
      expect(thread).toHaveTextContent('I cut at 7, 11 and 15s');
    });

    it.each(['open', 'minimized'])('credits the retime without turning the mink with chat %s', (chat) => {
      vi.stubGlobal('matchMedia', () => ({ matches: true }));
      const open = chat === 'open';
      const scene = (step: number, active = true) =>
        editScene(step, { sends: Number(open), active, paused: !active });
      const { container, rerender } = render(scene(4));
      const avatar = container.querySelector('.j-chat-avatar');
      const thread = container.querySelector('.j-thread');
      advance(650);
      if (open) expect(container.querySelector('.j-draft')).toBeInTheDocument();
      advance(1550);
      rerender(scene(5));
      advance(1000);
      rerender(scene(5, false));
      advance(5000);
      rerender(scene(5));
      advance(479);
      expect(thread).toHaveTextContent('Editing');
      expect(avatar?.querySelector('img')).toHaveAttribute('src', '/astrid-mink-provisional.webp');
      advance(1);
      expect(thread).toHaveTextContent('Each 4s shot now lasts 8s.');
      expect(container.querySelector('.j-stretch')).toHaveTextContent('0.5×');
      expect(avatar?.querySelector('img')).toHaveAttribute('src', '/astrid-mink-provisional.webp');
      expect(avatar?.querySelector('.j-pulse')).toBeNull();
    });

    it('shows the completed edit immediately on a reduced-motion jump', () => {
      vi.stubGlobal('matchMedia', () => ({ matches: true }));
      const { container } = render(editScene(3, { settled: false, reduced: true }));
      expect(container.querySelector('.j-project')).toHaveTextContent('Beat-sync · 7 / 11 / 15 s');
      expect(container.querySelector('.j-thread')).toHaveTextContent('I cut at 7, 11 and 15s');
      expect(container.querySelector('.j-chat-avatar img')).toHaveAttribute('src', '/astrid-mink-provisional.webp');
    });

    it('holds a half-closed example on pause without building the hidden world', () => {
      const { container, rerender } = render(stack(1));
      const panel = container.querySelector('.j-layer-card');
      expect(container.querySelector('.j-layer-view svg')).toBeNull();
      rerender(stack(2));
      advance(60);
      rerender(stack(2, { paused: true }));
      advance(5000);
      rerender(stack(2));
      advance(layerTiming.withdraw - 61);
      expect(container.querySelector('.j-color-tool')).toBeTruthy();
      advance(1);
      expect(container.querySelector('.j-color-tool')).toBeNull();
      expect(container.querySelectorAll('.j-strip i')).toHaveLength(3);
      expect(container.querySelector('.j-layer-card')).toBe(panel);
      expect(container.querySelector('.j-layer-view svg')).toBeNull();
    });

    it('commits only the last quick tab selection and bypasses travel on paused or reduced manual changes', () => {
      const { container, rerender } = render(stack(0));
      const selected = (step: number) => stack(step, { playing: false });
      rerender(selected(1));
      advance(60);
      rerender(selected(2));
      advance(layerTiming.withdraw - 60);
      expect(container.querySelector('.j-layer-title')).toHaveTextContent('Beat markers');
      expect(container.querySelector('.j-color-tool')).toBeNull();
      rerender(stack(1, { paused: true, playing: false }));
      expect(container.querySelectorAll('.j-color-swatch')).toHaveLength(5);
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
      expect(container.querySelector('.j-color-tool')).toBeTruthy();
      rerender(tab(2));
      advance(layerTiming.withdraw - 61);
      expect(container.querySelector('.j-color-tool')).toBeTruthy();
      advance(1);
      expect(container.querySelector('.j-strip')).toBeTruthy();
      rerender(tab(1));
      advance(40);
      rerender(tab(1, true));
      rerender(tab(0, true));
      expect(container.querySelector('.j-nodes')).toBeTruthy();
    });

    it('uses the decoded frame as the job input and the poster for the runtime clip', () => {
      const request = vi.fn<typeof fetch>().mockResolvedValue(new Response(null, { status: 503 }));
      vi.stubGlobal('fetch', request);
      const { container } = render(stack(0));
      const image = container.querySelector<HTMLImageElement>('.j-nodes img')!;
      const path = image.getAttribute('src')!;
      expect(path).toMatch(/lake-01\.webp$/);
      expect(container.querySelector('.j-manifest')).toHaveTextContent(path.split('/').pop()!);
      expect(container.querySelector('.j-runtime-media img')).toHaveAttribute('src', path);
      const clip = container.querySelector('.j-runtime-clip video');
      expect(clip).toHaveAttribute('poster', path);
      expect(request).toHaveBeenCalledExactlyOnceWith(path.replace('.webp', '.mp4'), expect.anything());
      expect(clip).not.toHaveAttribute('src');
    });

    it('draws the graph again on Replay without replacing a previously opened world', () => {
      const { container, rerender } = render(stack(0));
      expect(container.querySelector('.j-layer-view svg')).toBeNull();
      rerender(stack(3));
      advance(layerTiming.withdraw);
      const view = container.querySelector('.j-layer-view svg');
      expect(view).toBeInTheDocument();
      rerender(stack(0));
      advance(layerTiming.withdraw);
      const code = container.querySelector('.j-nodes');
      expect(code).toBeInTheDocument();
      rerender(stack(0, { take: 1 }));
      advance(layerTiming.withdraw);
      expect(container.querySelector('.j-nodes')).not.toBe(code);
      rerender(stack(3, { take: 1 }));
      advance(layerTiming.withdraw);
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
    expect(thread).not.toHaveTextContent('Save a tool that finds a shot’s colors.');
    act(() => vi.advanceTimersByTime(runtimeTiming.receive));
    const first = thread?.querySelector('.j-exchange:last-child');
    rerender(view(GENERATE));
    expect(container.querySelector('.j-thread')).toBe(thread);
    expect(first?.isConnected).toBe(false);
    expect(prompts()).toHaveLength(2);
    expect(thread).not.toHaveTextContent('Here are five wide shots.');
    rerender(view(EDIT));
    act(() => vi.advanceTimersByTime(6000));
    expect(thread).not.toHaveTextContent('Here are five wide shots.');
    expect(thread).toHaveTextContent('Give me five views');
    expect(thread?.querySelectorAll('.j-pulse')).toHaveLength(1);
    expect(thread).toHaveTextContent('Close the gap');
    rerender(view(EXTEND, 1));
    expect(thread).toHaveTextContent('Close the gap');
    expect(prompts()).toHaveLength(4);
    expect(new Set(prompts()).size).toBe(4);
    expect(thread).not.toHaveTextContent('Here’s a five-second clip');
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
    act(() => vi.advanceTimersByTime(runtimeTiming.receive - 1));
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
    act(() => vi.advanceTimersByTime(runtimeTiming.receive - 20));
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
    act(() => vi.advanceTimersByTime(1279));
    expect(thread).toHaveTextContent('Closing the gap');
    expect(thread).not.toHaveTextContent('Closed the gap.');
    act(() => vi.advanceTimersByTime(1));
    expect(thread).toHaveTextContent('Closed the gap. That’s 23s of video.');
    rerender(view(3));
    act(() => vi.advanceTimersByTime(1999));
    expect(thread).toHaveTextContent('Lining up the cuts');
    act(() => vi.advanceTimersByTime(1));
    expect(thread).toHaveTextContent('Your cut stays at 3s. I cut at 7, 11 and 15s.');
  });

  it('makes the retime legible alongside the speed on the timeline', () => {
    const director = frame(EDIT, { step: 5, settled: true });
    const { container } = render(
      <>
        <JourneyStory director={director} />
        <JourneyStage director={director} />
      </>,
    );
    act(() => vi.advanceTimersByTime(1480));
    expect(container.querySelector('.j-exchange:last-child .j-bubble')).toHaveTextContent(
      'Each 4s shot now lasts 8s.',
    );

    expect(container.querySelector('.j-stretch')).toHaveTextContent('4s → 8s · 0.5×');
  });

  it('keeps the edit feedback on the timeline and out of a separate caption row', () => {
    const stage = (step: number) => <JourneyStage director={frame(EDIT, { step, settled: true })} />;
    const { container, rerender } = render(stage(0));
    for (let step = 0; step <= 6; step++) {
      rerender(stage(step));
      act(() => vi.advanceTimersByTime(2500));
      expect(container.querySelector('.j-history, .j-caption, .j-full-caption')).toBeNull();
      expect(container.querySelector('.j-edit-actors')).toHaveAttribute('data-cue', String(step));
      expect(container.querySelectorAll('.j-rhythm .j-beat')).toHaveLength(3);
    }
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
    expect(container.querySelector('.j-stretch')).toHaveTextContent('4s → 8s · 0.5×');
    expect(container.querySelector('.j-tail')).toBeNull();
    act(() => vi.advanceTimersByTime(900));
    const replies = container.querySelectorAll('.j-exchange');
    const count = container.querySelector('.j-unread')?.textContent;
    rerender(scene(6));
    expect(container.querySelector('.j-pointer')).toHaveTextContent('You · +1 s');
    expect(container.querySelector('.j-crossfade')).toBeInTheDocument();
    expect(container.querySelector('.j-tail')).toBeInTheDocument();
    act(() => vi.advanceTimersByTime(90000));
    expect(container.querySelector('.j-tail')).toBeInTheDocument();
    expect(container.querySelector('.j-caption')).toBeNull();
    expect(container.querySelectorAll('.j-exchange')).toHaveLength(replies.length);
    expect(container.querySelector('.j-unread')?.textContent).toBe(count);
    expect(container.querySelector('.j-edit-actors[data-reduced=true]')).toBeNull();
  });

  it('keeps the developing gallery through a quick return to the opening and back', () => {
    const view = render(<JourneyStage director={frame(1)} />);
    view.rerender(<JourneyStage director={frame(GENERATE)} />);
    const tray = view.container.querySelector('.j-lakes');
    expect(tray).toBeTruthy();
    view.rerender(<JourneyStage director={frame(1)} />);
    expect(view.container.querySelector('[data-leaving=true] .j-lakes')).toBe(tray);
    act(() => vi.advanceTimersByTime(150));
    view.rerender(<JourneyStage director={frame(GENERATE)} />);
    act(() => vi.advanceTimersByTime(1000));
    expect(view.container.querySelector('[data-leaving=false] .j-lakes')).toBe(tray);
    expect(view.container.querySelector('.j-source-prints')).toBeNull();
  });

  it('passes over a folded gallery but keeps the score as soon as its edge opens', () => {
    const view = render(<JourneyStage director={frame(1)} />);
    view.rerender(<JourneyStage director={frame(GENERATE)} />);
    view.rerender(<JourneyStage director={frame(EDIT)} />);
    expect(view.container.querySelector('.j-tray, .j-source-prints, [data-splice]')).toBeNull();
    const score = view.container.querySelector('.j-rhythm')!;
    const type = 'AnimationEvent' in window ? 'animationend' : 'webkitAnimationEnd';
    const opened = new Event(type, { bubbles: true });
    Object.defineProperty(opened, 'animationName', { value: 'j-reverse-ready' });
    fireEvent(score.closest('.j-illustration')!, opened);
    view.rerender(<JourneyStage director={frame(EXTEND)} />);
    expect(view.container.querySelector('[data-fan] [inert] .j-rhythm')).toBe(score);
    expect(view.container.querySelector('.j-edit-actors')).toBeNull();
  });

  it('marks the editor during the Edit and Extend handoff and releases it on interruption', () => {
    const page = (section: Director['section']) => (
      <main className="astrid-public-site">
        <JourneyStage director={frame(section, { settled: true })} />
      </main>
    );
    const view = render(page(EDIT));
    const site = view.container.querySelector('main')!;
    expect(site).not.toHaveAttribute('data-stage-fan');
    view.rerender(page(EXTEND));
    expect(site).toHaveAttribute('data-stage-fan');
    view.rerender(page(EDIT));
    expect(site).toHaveAttribute('data-stage-fan');
    view.rerender(page(GENERATE));
    expect(site).not.toHaveAttribute('data-stage-fan');
    view.rerender(page(EDIT));
    view.rerender(page(EXTEND));
    expect(site).toHaveAttribute('data-stage-fan');
    act(() => vi.advanceTimersByTime(poseDuration));
    expect(site).not.toHaveAttribute('data-stage-fan');
  });

  it('passes the current illustration through a third chapter without reviving an older one', () => {
    const view = render(<JourneyStage director={frame(GENERATE, { settled: true })} />);
    view.rerender(<JourneyStage director={frame(EDIT)} />);
    const score = view.container.querySelector('.j-rhythm');
    expect(view.container.querySelector('.j-source-prints')).toBeTruthy();
    act(() => vi.advanceTimersByTime(620));
    view.rerender(<JourneyStage director={frame(EXTEND)} />);
    expect(view.container.querySelector('[data-fan] [inert] .j-rhythm')).toBe(score);
    expect(view.container.querySelector('.j-tray, .j-source-prints')).toBeNull();
    const stack = view.container.querySelector('.j-stack');
    act(() => vi.advanceTimersByTime(250));
    view.rerender(<JourneyStage director={frame(EDIT)} />);
    expect(view.container.querySelector('[data-fan] [inert] .j-stack')).toBe(stack);
    expect(view.container.querySelector('[data-leaving=false] .j-rhythm')).toBe(score);
    view.rerender(<JourneyStage director={frame(GENERATE)} />);
    expect(view.container.querySelector('.j-stack, .j-source-prints')).toBeNull();
    expect(view.container.querySelector('[data-splice=generate] [inert] .j-rhythm')).toBe(score);
    act(() => vi.advanceTimersByTime(poseDuration));
    expect(view.container.querySelector('.j-rhythm, [inert], [data-splice]')).toBeNull();
    expect(view.container.querySelectorAll('.j-tray')).toHaveLength(1);
  });

  it('lands the same moving prints in the real row when the pending editor retires', () => {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(80, 20, 84, 36));
    const shots = [1, 2, 3, 4, 5].map((n) => <i key={n} data-action-id={'lake-0' + n} />);
    const stage = (d: Director, pending: boolean) => (
      <div className="astrid-public-site">
        <div className="astrid-timeline-surface">{shots}</div>
        <JourneyStage director={d}>
          {pending && <div className="j-pending-timeline">{shots}</div>}
        </JourneyStage>
      </div>
    );
    const view = render(stage(frame(GENERATE, { settled: true }), true));
    view.rerender(stage(frame(EDIT), true));
    act(() => vi.advanceTimersByTime(430));
    const print = view.container.querySelector('[data-print="1"]');
    expect(print).toHaveAttribute('data-flying');
    expect(view.container.querySelectorAll('.j-pending-timeline [data-awaiting-print]')).toHaveLength(5);
    view.rerender(stage(frame(EDIT), false));
    act(() => vi.advanceTimersByTime(50));
    expect(view.container.querySelector('[data-print="1"]')).toBe(print);
    expect(view.container.querySelectorAll('.astrid-timeline-surface [data-awaiting-print]')).toHaveLength(5);
    act(() => vi.advanceTimersByTime(440));
    expect(print).not.toHaveAttribute('data-flying');
    expect(view.container.querySelectorAll('[data-awaiting-print]')).toHaveLength(4);
    view.rerender(stage(frame(EXTEND), false));
    expect(view.container.querySelector('[data-awaiting-print], [data-source-arrival]')).toBeNull();
  });

  it('does not reopen the gallery when the receiving row arrives after the launch window', () => {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(new DOMRect(80, 20, 84, 36));
    const stage = (d: Director, loaded = false) => (
      <div className="astrid-public-site">
        <JourneyStage director={d} />
        {loaded && (
          <div className="astrid-timeline-surface">
            {[1, 2, 3, 4, 5].map((n) => <i key={n} data-action-id={'lake-0' + n} />)}
          </div>
        )}
      </div>
    );
    const view = render(stage(frame(GENERATE, { settled: true })));
    view.rerender(stage(frame(EDIT)));
    act(() => vi.advanceTimersByTime(670));
    view.rerender(stage(frame(EDIT), true));
    act(() => vi.advanceTimersByTime(250));
    expect(view.container.querySelector('.j-source-prints')).toHaveAttribute('data-skipped');
    expect(view.container.querySelector('.j-source-prints')).not.toHaveAttribute('data-ready');
    expect(view.container.querySelector('[data-awaiting-print], [data-departed]')).toBeNull();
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
    act(() => vi.advanceTimersByTime(spliceDuration - 1));
    expect(tray?.isConnected).toBe(true);
    act(() => vi.advanceTimersByTime(1));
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

  it('reverses the same score and stack before either side has settled', () => {
    const view = render(<JourneyStage director={frame(EDIT, { settled: true })} />);
    const score = view.container.querySelector('.j-rhythm');
    const pointer = view.container.querySelector('.j-pointer');
    const turn = (section: typeof EXTEND | typeof EDIT) =>
      view.rerender(<JourneyStage director={frame(section)} />);
    turn(EXTEND);
    const agent = view.container.querySelector('.j-agent');
    const wire = view.container.querySelector('.j-cable');
    expect(agent).toBeTruthy();
    expect(view.container.querySelector('[data-fan] [inert] .j-rhythm')).toBe(score);
    expect(view.container.querySelector('[data-fan] [data-paused=true] .j-pointer')).toBe(pointer);
    act(() => vi.advanceTimersByTime(485));
    turn(EDIT);
    expect(view.container.querySelector('[data-fan] [inert] .j-agent')).toBe(agent);
    expect(view.container.querySelector('[data-leaving=false] .j-rhythm')).toBe(score);
    expect(view.queryByRole('tab')).toBeNull();
    act(() => vi.advanceTimersByTime(275));
    turn(EXTEND);
    expect(view.container.querySelector('.j-cable')).not.toBe(wire);
    expect(view.container.querySelector('.j-cable')).toHaveAttribute('data-routing');
    act(() => vi.advanceTimersByTime(poseDuration));
    expect(view.container.querySelector('.j-agent')).toBe(agent);
    expect(view.container.querySelector('[data-fan], .j-rhythm, .j-source-prints')).toBeNull();
    expect(view.getByRole('tab', { name: 'Runtime' })).toBeVisible();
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
  it('moves the trim pointer with the measured clip edge without repositioning its layout box', () => {
    const scene = (step: number) => (
      <div className="astrid-public-site">
        <div className="astrid-timeline-surface">
          {[1, 2, 3, 4, 5].map((i) => (
            <div data-action-id={`lake-0${i}`} key={i} style={{ left: 50 * i, width: 50 }} />
          ))}
          <div data-action-id="music" style={{ left: 50, width: 280 }} />
        </div>
        <JourneyStage director={frame(EDIT, { settled: true, step })} />
      </div>
    );
    const { container, rerender } = render(scene(0));
    const timeline = container.querySelector<HTMLElement>('.astrid-timeline-surface')!;
    const actors = container.querySelector('.j-edit-actors')!;
    vi.spyOn(actors, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 400, 200));
    vi.spyOn(timeline, 'offsetWidth', 'get').mockReturnValue(400);
    vi.spyOn(timeline, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 200, 80));
    const first = timeline.querySelector('[data-action-id="lake-01"]')!;
    vi.spyOn(first, 'getBoundingClientRect').mockReturnValue(new DOMRect(45, 50, 25, 16));
    rerender(scene(1));
    const hand = container.querySelector<HTMLElement>('.j-hand')!;
    expect(hand.style.translate).toBe('70px');
    expect(hand.style.left).toBe('');
    rerender(scene(2));
    expect(hand.style.translate).toBe('');
  });

  it.each([0, 2, 5])('moves all five pictures from Gallery to their own timeline clips after %i arrivals', (landed) => {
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

  it('clears the edit without flying completed clips into a fresh diffusion', () => {
    const view = render(<JourneyStage director={frame(EDIT, { settled: true })} />);
    view.rerender(<JourneyStage director={frame(GENERATE)} />);
    expect(view.container.querySelector('.j-stage')).toHaveAttribute('data-splice', 'generate');
    expect(view.container.querySelector('.j-source-prints')).toBeNull();
    expect(view.container.querySelectorAll('.j-grain')).toHaveLength(5);
    expect(view.container.querySelector('.j-render-count')).toHaveTextContent('0/10');
    view.rerender(<JourneyStage director={frame(EDIT)} />);
    expect(view.container.querySelectorAll('.j-source-prints i')).toHaveLength(5);
    view.rerender(<JourneyStage director={frame(GENERATE)} />);
    expect(view.container.querySelector('.j-source-prints')).toBeNull();
    expect(view.container.querySelector('[data-departed]')).toBeNull();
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

  function finishAnimation(element: Element, animationName: string) {
    // React listens for the prefixed event in jsdom without AnimationEvent.
    const type = 'AnimationEvent' in window ? 'animationend' : 'webkitAnimationEnd';
    const event = new Event(type, { bubbles: true });
    fireEvent(element, Object.assign(event, { animationName }));
  }

  function finishExposure(container: HTMLElement, animationName = 'j-denoise') {
    finishAnimation(container.querySelector('.j-grain')!, animationName);
  }

  function layers(state: Partial<Director> = {}) {
    return (
      <div className="astrid-showcase">
        <div className="astrid-player-surface" />
        <JourneyStage director={frame(EXTEND, { settled: true, playing: false, ...state })} />
      </div>
    );
  }

  it('shares one download through Runtime loops, the Preview portal and a return to Runtime', async () => {
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
    const { container, rerender, unmount } = render(layers({ step: 1 }));
    expect(request).not.toHaveBeenCalled();
    rerender(layers());
    const first = container.querySelector('.j-runtime video');
    await waitFor(() => expect(first).toHaveAttribute('src', 'blob:shot-1'));
    finishAnimation(container.querySelector('.j-job')!, 'j-store-file');
    expect(first).not.toBeInTheDocument();
    expect(container.querySelector('.j-runtime video')).toHaveAttribute('src', 'blob:shot-1');
    rerender(layers({ step: 4 }));
    finishAnimation(container.querySelector('.j-outgoing path')!, 'j-connect');
    expect(container.querySelector('.j-runtime video')).toBeNull();
    expect(container.querySelector('.j-orbit-film video')).toHaveAttribute('src', 'blob:shot-1');
    rerender(layers());
    expect(container.querySelector('.j-runtime video')).toHaveAttribute('src', 'blob:shot-1');
    expect(request).toHaveBeenCalledOnce();
    expect(create).toHaveBeenCalledOnce();
    expect(release).not.toHaveBeenCalled();
    unmount();
    expect(release).toHaveBeenCalledExactlyOnceWith('blob:shot-1');
  });

  it('waits for visible motion, holds a paused frame and releases the film on a chapter or page exit', async () => {
    const { container, rerender } = render(layers({ settled: false }));
    rerender(layers({ reduced: true }));
    rerender(layers({ active: false, paused: true }));
    rerender(layers({ paused: true }));
    expect(request).not.toHaveBeenCalled();
    rerender(layers());
    const player = container.querySelector('video')!;
    await waitFor(() => expect(player).toHaveAttribute('src', 'blob:shot-1'));
    player.currentTime = 2.6;
    rerender(layers({ paused: true }));
    expect(player.autoplay).toBe(false);
    rerender(layers());
    expect(container.querySelector('video')).toBe(player);
    expect(player.currentTime).toBe(2.6);
    expect(request).toHaveBeenCalledOnce();
    expect(release).not.toHaveBeenCalled();
    rerender(layers({ section: 5 }));
    expect(release).toHaveBeenCalledExactlyOnceWith('blob:shot-1');
    rerender(layers());
    await waitFor(() => expect(container.querySelector('video')).toHaveAttribute('src', 'blob:shot-2'));
    rerender(layers({ active: false, paused: true }));
    expect(release).toHaveBeenLastCalledWith('blob:shot-2');
    expect(request).toHaveBeenCalledTimes(2);
  });

  it('cancels a slow Runtime loop on departure without overwriting a fresh visit', async () => {
    let finish!: (body: Blob) => void;
    const response = new Response('clip');
    const blob = vi.spyOn(response, 'blob').mockReturnValue(new Promise((resolve) => { finish = resolve; }));
    request.mockResolvedValueOnce(response);
    const { container, rerender } = render(layers());
    await waitFor(() => expect(blob).toHaveBeenCalled());
    finishAnimation(container.querySelector('.j-job')!, 'j-store-file');
    expect(request).toHaveBeenCalledOnce();
    rerender(layers({ section: EDIT, settled: false }));
    expect(request.mock.calls[0][1]?.signal?.aborted).toBe(true);
    rerender(layers());
    await waitFor(() => expect(container.querySelector('video')).toHaveAttribute('src', 'blob:shot-1'));
    await act(async () => finish(new Blob()));
    expect(create).toHaveBeenCalledOnce();
    expect(container.querySelector('video')).toHaveAttribute('src', 'blob:shot-1');
  });

  it('keeps the poster after a failed download and retries on a new selection', async () => {
    request.mockResolvedValueOnce(new Response(null, { status: 503 }));
    const { container, rerender } = render(layers());
    await act(async () => {});
    finishAnimation(container.querySelector('.j-job')!, 'j-store-file');
    expect(container.querySelector('video')).toHaveAttribute('poster', '/astrid/journey/lake-01.webp');
    expect(container.querySelector('video')).not.toHaveAttribute('src');
    expect(request).toHaveBeenCalledOnce();
    rerender(layers({ step: 1 }));
    rerender(layers());
    await waitFor(() => expect(container.querySelector('video')).toHaveAttribute('src', 'blob:shot-1'));
    expect(request).toHaveBeenCalledTimes(2);
  });

  it('retries a failed Runtime film when the browser reconnects', async () => {
    request.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    const { container } = render(layers());
    await act(async () => {});
    expect(container.querySelector('video')).not.toHaveAttribute('src');
    expect(request).toHaveBeenCalledOnce();
    fireEvent(window, new Event('online'));
    await waitFor(() => expect(container.querySelector('video')).toHaveAttribute('src', 'blob:shot-1'));
    fireEvent(window, new Event('online'));
    expect(request).toHaveBeenCalledTimes(2);
  });

  it('shares an in-flight Runtime download and retries if it fails after reconnecting', async () => {
    let reject!: (reason: Error) => void;
    request.mockReturnValueOnce(new Promise((_, fail) => { reject = fail; }));
    request.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    const { container } = render(layers());
    fireEvent(window, new Event('online'));
    fireEvent(window, new Event('online'));
    expect(request).toHaveBeenCalledOnce();
    await act(async () => reject(new TypeError('Failed to fetch')));
    expect(request).toHaveBeenCalledTimes(2);
    expect(container.querySelector('video')).not.toHaveAttribute('src');
    fireEvent(window, new Event('online'));
    await waitFor(() => expect(container.querySelector('video')).toHaveAttribute('src', 'blob:shot-1'));
    expect(request).toHaveBeenCalledTimes(3);
  });

  it('drops a queued Runtime film retry when playback pauses', async () => {
    let reject!: (reason: Error) => void;
    request.mockReturnValueOnce(new Promise((_, fail) => { reject = fail; }));
    const { rerender, unmount } = render(layers());
    fireEvent(window, new Event('online'));
    rerender(layers({ paused: true }));
    await act(async () => reject(new TypeError('Failed to fetch')));
    fireEvent(window, new Event('online'));
    rerender(layers({ active: false, paused: true }));
    fireEvent(window, new Event('online'));
    unmount();
    fireEvent(window, new Event('online'));
    expect(request).toHaveBeenCalledOnce();
    expect(create).not.toHaveBeenCalled();
  });

  it.each([1, 3])('holds shot %i through an early departure and resumes on reversal', (shot) => {
    vi.useFakeTimers();
    const generate = <JourneyStage director={frame(GENERATE, { settled: true })} />;
    const edit = <JourneyStage director={frame(EDIT)} />;
    const { container, rerender } = render(generate);
    const featured = () => container.querySelector('.j-shot[data-featured=true]');
    for (let i = 1; i < shot; i++) finishExposure(container);
    const selected = featured();
    expect(selected).toHaveAttribute('data-shot', String(shot));
    rerender(edit);
    expect(container.querySelectorAll('.j-source-prints i')).toHaveLength(5);
    // A queued completion can arrive after the outgoing tray has paused.
    finishExposure(container);
    act(() => vi.advanceTimersByTime(350));
    expect(featured()).toBe(selected);
    rerender(generate);
    expect(featured()).toBe(selected);
    finishExposure(container);
    expect(featured()).toHaveAttribute('data-shot', String(shot + 1));
    rerender(edit);
    finishExposure(container);
    expect(featured()).toHaveAttribute('data-shot', String(shot + 1));
  });

  it('counts completed denoises once, then adds each animated clip to the same Gallery', () => {
    const scene = (step: number, take = 0) => <JourneyStage director={frame(GENERATE, { step, take })} />;
    const { container, rerender } = render(scene(0));
    const track = container.querySelector('[role=progressbar]');
    const counter = container.querySelector('.j-render-count');
    const sampler = container.querySelector('.j-render-step');
    const grain = () => container.querySelectorAll('.j-grain');
    expect(container.querySelector('.j-render-status')).toHaveTextContent('Ideogram');
    expect(container.querySelector('.j-lakes')).toHaveAttribute('data-generating', 'true');
    expect(sampler).toHaveTextContent(/Step.*30/);
    expect(track).toHaveAttribute('aria-valuenow', '0');
    expect(grain()).toHaveLength(5);
    expect(container.querySelector('[data-shot="1"] .j-empty-frame')).toBeNull();
    expect(container.querySelectorAll('.j-shot:has(.j-empty-frame)')).toHaveLength(4);
    finishExposure(container, 'j-grain-shift');
    expect(counter).toHaveTextContent('0/10');
    for (let i = 1; i <= 5; i++) {
      finishExposure(container);
      expect(track).toHaveAttribute('aria-valuenow', String(i));
      expect(counter).toHaveTextContent(i + '/10');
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
    expect(counter).toHaveTextContent('5/10');
    rerender(scene(2));
    expect(track).toHaveAttribute('aria-label', 'Gallery');
    expect(output()).toHaveTextContent('0 clips');
    expect(counter).toHaveTextContent('Gallery 5/10');
    for (let i = 1; i <= 5; i++) {
      rerender(scene(i + 2));
      expect(track).toHaveAttribute('aria-valuenow', String(i + 5));
      expect(track).toHaveAttribute('aria-valuetext', `5 stills, ${i} ${i === 1 ? 'video' : 'videos'}`);
      expect(counter).toHaveTextContent(`Gallery ${i + 5}/10`);
      expect(container.querySelectorAll('.j-movie-flag')).toHaveLength(i);
    }
    rerender(scene(0, 1));
    expect(grain()).toHaveLength(5);
    expect(container.querySelector('[data-shot="1"] .j-empty-frame')).toBeNull();
    expect(container.querySelectorAll('.j-shot:has(.j-empty-frame)')).toHaveLength(4);
    expect(container.querySelector('.j-render-count')).toHaveTextContent('0/10');
  });

  it('shows complete stills immediately with reduced motion or on a static visit', () => {
    for (const setting of [{ reduced: true }, { playing: false }]) {
      const { container, unmount } = render(<JourneyStage director={frame(GENERATE, setting)} />);
      expect(container.querySelector('.j-lakes')).toHaveAttribute('data-generating', 'false');
      expect(container.querySelector('.j-grain')).toBeNull();
      expect(container.querySelector('.j-render-count')).toHaveTextContent('5/10');
      unmount();
    }
  });

  it('waits for the last source before marking it ready in the tray and the reply', () => {
    const scene = (step: number) => {
      const d = frame(GENERATE, { settled: true, playing: false, step });
      return (
        <>
          <JourneyStage director={d} />
          <JourneyStory director={d} />
        </>
      );
    };
    const { container, rerender } = render(scene(6));
    expect(container.querySelectorAll('.j-shot[data-landed=true]')).toHaveLength(4);
    expect(container.querySelector('.j-render-count')).toHaveTextContent('9/10');
    expect(container.querySelector('.j-render-track')).toHaveAttribute('aria-valuenow', '9');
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
    expect(container.querySelector('.j-render-engine')).toHaveTextContent('Minimax H3');
    expect(container.querySelector('.j-render-count')).toHaveTextContent('10/10');
    expect(container.querySelector('.j-render-track')).toHaveAttribute('aria-valuenow', '10');
    expect(container.querySelector('.j-exchange:last-child .j-bubble')).toHaveTextContent(
      'Your gallery has 5 stills and 5 vertical clips.',
    );
  });

  it('only retries a missing still on replay or return, then reuses the recovered image', () => {
    const view = render(<JourneyStage director={frame(GENERATE)} />);
    const stills = () => [
      ...view.container.querySelectorAll<HTMLImageElement>('.j-image img'),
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
      // One successor can warm while the current excerpt plays.
      expect(request).toHaveBeenCalledTimes(i === 0 ? 1 : Math.min(5, i + 2));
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

  it('advances two seconds into a full clip, excluding buffering', async () => {
    vi.useFakeTimers();
    const view = render(<JourneyStage director={ready} />);
    const player = view.container.querySelector('video')!;
    Object.defineProperty(player, 'duration', { value: 5 });
    fireEvent.playing(player);
    await act(() => vi.advanceTimersByTimeAsync(500));
    player.currentTime = 0.5;
    fireEvent.waiting(player);
    await act(() => vi.advanceTimersByTimeAsync(3000));
    fireEvent.playing(player);
    await act(() => vi.advanceTimersByTimeAsync(1499));
    expect(player.isConnected).toBe(true);
    await act(() => vi.advanceTimersByTimeAsync(1));
    expect(player.isConnected).toBe(false);
    expect(view.container.querySelector('[data-shot="1"] video')).toBeTruthy();
  });
});
