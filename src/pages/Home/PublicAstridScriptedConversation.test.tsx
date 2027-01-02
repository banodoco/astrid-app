// @vitest-environment jsdom
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LIGHT_STUDY_SCRIPT } from './content/light-study-v1/authored-script.ts';
import { LIGHT_STUDY_PUBLIC_EXAMPLE } from './content/light-study-v1/public-example.ts';
import { PublicAstridExampleProvider } from './publicAstridExample.tsx';
import type { ComponentProps } from 'react';
import { ConversationContents, ConversationWindow } from './journey/ConversationWindow';
import { JourneyMessenger } from './journey/JourneyMessenger';
import { PublicAstridScriptedConversation as EditorOpening } from './PublicAstridScriptedConversation.tsx';
import { EXTEND, JourneyContext } from './journey/JourneyContext.ts';
import { conversations } from './journey/journeyScript.ts';
import { createVerifiedPublicAstridExampleForTest, TEST_OUTPUT_CLIP_ID } from './__tests__/fixtures/verifiedPublicAstridExample.ts';
import { __getSelectionStateForTests, __resetSelectionStoreForTests } from '@/shared/state/selectionStore.ts';

// Exercise the real composer and log that receive the lazy editor's
// opening, including the verified-result action supplied by its provider.
function PublicAstridScriptedConversation(props: ComponentProps<typeof EditorOpening>) {
  return (
    <main className="astrid-public-site" data-audience="agent">
      <ConversationWindow minimizeHero={vi.fn()}>
        <aside className="astrid-chat-surface">
          <ConversationContents home><EditorOpening {...props} /></ConversationContents>
        </aside>
        <JourneyMessenger waiting={false} d={{
          section: 1, step: 0, active: true, paused: false, reduced: true, playing: false, settled: true,
          take: 0, sends: 0, reading: false, goHome: vi.fn(), focusChapter: vi.fn(), goToChapter: vi.fn(),
          jumpToSection: vi.fn(), select: vi.fn(), moveChapter: vi.fn(), prepareRequest: vi.fn(), compareEdit: vi.fn(), pause: vi.fn(), replay: vi.fn(),
        }} />
      </ConversationWindow>
    </main>
  );
}

describe('PublicAstridScriptedConversation', () => {
  it('reports mounted readiness before the host reveals and activates the conversation', () => {
    const onReady = vi.fn();
    render(<PublicAstridExampleProvider example={LIGHT_STUDY_PUBLIC_EXAMPLE}><PublicAstridScriptedConversation onReady={onReady} active={false} onOpenVerifiedResult={vi.fn()} /></PublicAstridExampleProvider>);
    expect(onReady).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('textbox', { name: 'Message Astrid' })).toBeInTheDocument();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    __resetSelectionStoreForTests();
  });

  it('shows the authored exchange and result by default', () => {
    render(<PublicAstridExampleProvider example={LIGHT_STUDY_PUBLIC_EXAMPLE}><PublicAstridScriptedConversation onOpenVerifiedResult={vi.fn()} /></PublicAstridExampleProvider>);

    expect(screen.getByText('Astrid')).toBeInTheDocument();
    expect(screen.queryByText(LIGHT_STUDY_SCRIPT.label)).not.toBeInTheDocument();
    expect(screen.getByText(LIGHT_STUDY_SCRIPT.request)).toBeInTheDocument();
    expect(screen.getByText(LIGHT_STUDY_SCRIPT.response)).toBeInTheDocument();
    expect(screen.getByRole('article', { name: 'Light study project' })).toHaveTextContent('3 clips');
    expect(screen.queryByText(/unavailable until|simulated result/i)).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Open in Workspace Preview' })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Replay/ })).not.toBeInTheDocument();
  });

  it('introduces the first animation request and preserves keyboard entry into the demo', () => {
    const prepareRequest = vi.fn();
    render(
      <JourneyContext.Provider value={{ section: 1, step: 0, paused: false, reduced: false, prepareRequest }}>
        <PublicAstridExampleProvider example={LIGHT_STUDY_PUBLIC_EXAMPLE}>
          <PublicAstridScriptedConversation onOpenVerifiedResult={vi.fn()} />
        </PublicAstridExampleProvider>
      </JourneyContext.Provider>,
    );
    const link = screen.getByRole('link', { name: conversations[EXTEND][0][0] });
    expect(link).toHaveAttribute('href', '#extend');
    expect(link).toHaveAccessibleDescription('Continue to the animation example');
    fireEvent.click(link, { detail: 0 });
    expect(prepareRequest).toHaveBeenCalledWith(link, true);
  });

  it('offers a composer that explains the example instead of posting a message', async () => {
    vi.useFakeTimers();
    render(<PublicAstridExampleProvider example={LIGHT_STUDY_PUBLIC_EXAMPLE}><PublicAstridScriptedConversation onOpenVerifiedResult={vi.fn()} /></PublicAstridExampleProvider>);
    const input = screen.getByRole('textbox', { name: 'Message Astrid' });
    const send = screen.getByRole('button', { name: 'Send message' });
    expect(send).toBeDisabled();

    fireEvent.change(input, { target: { value: 'Make it warmer' } });
    expect(send).toBeEnabled();
    fireEvent.click(send);

    expect(input).toHaveValue('');
    expect(screen.queryByText('Make it warmer')).not.toBeInTheDocument();
    const note = screen.getByRole('status');
    expect(note).toHaveTextContent('Install the agent to send your own requests.');
    expect(note).not.toHaveTextContent(/scripted example/i);
    expect(note).toHaveAttribute('data-visible', 'true');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3_500);
    });
    expect(note).toHaveAttribute('data-visible', 'false');
  });

  it('shows the completed exchange before entry and keeps it complete across Agent visits', () => {
    const renderActive = (active: boolean) => (
      <PublicAstridExampleProvider example={LIGHT_STUDY_PUBLIC_EXAMPLE}>
        <PublicAstridScriptedConversation onOpenVerifiedResult={vi.fn()} active={active} />
      </PublicAstridExampleProvider>
    );
    const { rerender } = render(renderActive(false));
    const expectCompletedExchange = () => {
      expect(screen.getByText(LIGHT_STUDY_SCRIPT.request)).toBeInTheDocument();
      expect(screen.getByText(LIGHT_STUDY_SCRIPT.response)).toBeInTheDocument();
      expect(screen.getByRole('article', { name: 'Light study project' })).toHaveTextContent('3 clips');
      expect(screen.queryByText('Thinking...')).not.toBeInTheDocument();
      expect(screen.getByRole('textbox', { name: 'Message Astrid' })).toBeInTheDocument();
    };
    expectCompletedExchange();
    rerender(renderActive(true));
    expectCompletedExchange();
    rerender(renderActive(false));
    rerender(renderActive(true));
    expectCompletedExchange();
  });

  it('preserves the reader’s scroll position when entering Agent and resizing the card', () => {
    const renderActive = (active: boolean) => (
      <PublicAstridExampleProvider example={LIGHT_STUDY_PUBLIC_EXAMPLE}>
        <PublicAstridScriptedConversation onOpenVerifiedResult={vi.fn()} active={active} />
      </PublicAstridExampleProvider>
    );
    const { rerender, container } = render(renderActive(false));
    const thread = container.querySelector<HTMLDivElement>('[data-conversation-presentation] > div:nth-child(2)')!;
    Object.defineProperty(thread, 'scrollHeight', { configurable: true, value: 900 });
    Object.defineProperty(thread, 'clientHeight', { configurable: true, value: 250 });
    thread.scrollTop = 80;
    fireEvent.scroll(thread);

    rerender(renderActive(true));
    expect(thread.scrollTop).toBe(80);
    Object.defineProperty(thread, 'clientHeight', { configurable: true, value: 400 });
    fireEvent(window, new Event('resize'));
    rerender(renderActive(true));
    expect(thread.scrollTop).toBe(80);
  });

  it('offers an in-chat handoff only for a verified result mapped to an exact existing clip', () => {
    const onOpenVerifiedResult = vi.fn();
    render(
      <PublicAstridExampleProvider example={createVerifiedPublicAstridExampleForTest()}>
        <PublicAstridScriptedConversation onOpenVerifiedResult={onOpenVerifiedResult} />
      </PublicAstridExampleProvider>,
    );

    expect(screen.getByText('Verified Test output result available.')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Open in Workspace Preview' }));
    expect(onOpenVerifiedResult).toHaveBeenCalledTimes(1);
    expect(onOpenVerifiedResult).toHaveBeenCalledWith();
    expect(__getSelectionStateForTests().timeline.selectedClipId).toBe(TEST_OUTPUT_CLIP_ID);
  });
});
