// @vitest-environment jsdom
import { fireEvent, render } from '@testing-library/react';
import { memo, StrictMode } from 'react';
import { expect, it, vi } from 'vitest';
import { ConversationContents, ConversationWindow, useConversationWindow } from './ConversationWindow';
import { EXTEND, JourneyContext } from './JourneyContext';
import { JourneyMessenger } from './JourneyMessenger';
import type { Director } from './useJourneyDirector';

function messenger(section: Director['section'], agentSeen = false) {
  const director: Director = {
    section, step: 0, active: true, paused: false, reduced: true, playing: false, settled: true,
    take: 0, sends: 0, reading: false, goHome: vi.fn(), focusChapter: vi.fn(), goToChapter: vi.fn(),
    select: vi.fn(), moveChapter: vi.fn(), prepareRequest: vi.fn(), compareEdit: vi.fn(), pause: vi.fn(), replay: vi.fn(),
  };
  return (
    <StrictMode>
      <JourneyContext.Provider value={director}>
        <main className="astrid-public-site" data-audience="agent">
          <ConversationWindow minimizeHero={vi.fn()}>
            <aside className="astrid-chat-surface">
              <ConversationContents home>{null}</ConversationContents>
            </aside>
            <JourneyMessenger d={director} waiting={false} agentSeen={agentSeen} />
          </ConversationWindow>
        </main>
      </JourneyContext.Provider>
    </StrictMode>
  );
}

it('keeps the conversation asleep through shell updates and publishes a new minimize action', () => {
  const first = vi.fn();
  const second = vi.fn();
  const renders = vi.fn();
  const Reader = memo(function Reader() {
    const conversation = useConversationWindow()!;
    renders(conversation.frame);
    return <button onClick={conversation.minimizeHero}>Minimize</button>;
  });
  const page = (minimizeHero: () => void) => <ConversationWindow minimizeHero={minimizeHero}><Reader /></ConversationWindow>;
  const view = render(page(first));
  view.rerender(page(first));
  expect(renders).toHaveBeenCalledTimes(1);
  view.rerender(page(second));
  expect(renders).toHaveBeenCalledTimes(2);
  expect(renders.mock.calls[0][0]).toBe(renders.mock.calls[1][0]);
  fireEvent.click(view.getByRole('button', { name: 'Minimize' }));
  expect(first).not.toHaveBeenCalled();
  expect(second).toHaveBeenCalledOnce();
});

it('leaves the opening scroll position alone through mount and read receipts', () => {
  const scroll = vi.spyOn(Element.prototype, 'scrollTop', 'set');
  let view: ReturnType<typeof render>;
  try {
    view = render(messenger(1));
    expect(scroll).not.toHaveBeenCalled();
  } finally {
    scroll.mockRestore();
  }

  const log = view.container.querySelector<HTMLDivElement>('.astrid-chat-surface .j-thread')!;
  log.scrollTop = 42;
  view.rerender(messenger(1, true));
  expect(log.scrollTop).toBe(42);
});

it('resets the shared thread on a return to the opening after minimizing', () => {
  const view = render(messenger(EXTEND));
  const log = view.getByRole('log');
  const flow = log.querySelector<HTMLElement>('.j-thread-flow')!;
  expect(flow.style.getPropertyValue('--chat-leading')).not.toBe('');
  log.scrollTop = 42;
  fireEvent.click(view.getByRole('button', { name: 'Minimize conversation' }));
  expect(log.scrollTop).toBe(42);

  view.rerender(messenger(1));
  expect(view.container.querySelector('.astrid-chat-surface .j-thread')).toBe(log);
  expect(log.scrollTop).toBe(0);
  expect(log.style.getPropertyValue('--chat-trim')).toBe('');
  expect(flow.style.getPropertyValue('--chat-leading')).toBe('');
  expect(flow.style.getPropertyValue('--chat-pad-end')).toBe('');
  expect(log.querySelectorAll('.j-exchange')).toHaveLength(1);
});
