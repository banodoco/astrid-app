// @vitest-environment jsdom
/**
 * Plan 24 `R1.12` — the chat composer hands the keyboard back to the editor.
 *
 * The editor binds its transport keys to the shell root (`isEditorKeyboardEvent`
 * in `useKeyboardShortcuts`), so focus is what decides whether `Space`/arrows
 * play the focused panel or land in the text field. A conversation that keeps
 * focus after Send or `Esc` therefore leaves the artist's next transport
 * gesture addressing nothing.
 */

import { useRef, useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent } from 'react';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AgentChatComposer } from './AgentChatComposer';
import {
  VideoEditorRuntimeContext,
  type VideoEditorRuntimeContextValue,
} from '@/tools/video-editor/contexts/VideoEditorRuntimeContext';
import { isEditorKeyboardEvent } from '@/tools/video-editor/hooks/useKeyboardShortcuts';

afterEach(() => {
  cleanup();
  document.body.innerHTML = '';
});

/** The editor shell root as the real shell renders it: focusable, with the transport keys bound to it. */
function Harness({
  onSend,
  sendDisabled,
  onKeyDown,
}: {
  onSend: () => void;
  sendDisabled?: boolean;
  onKeyDown?: (event: ReactKeyboardEvent<HTMLTextAreaElement>) => void;
}) {
  const shellRootRef = useRef<HTMLDivElement>(null);
  const [value, setValue] = useState('cut here');
  return (
    <VideoEditorRuntimeContext.Provider value={{ shellRootRef } as VideoEditorRuntimeContextValue}>
      <div ref={shellRootRef} tabIndex={-1} data-testid="shell" />
      <AgentChatComposer
        value={value}
        onChange={setValue}
        onKeyDown={onKeyDown}
        rows={2}
        placeholder="Ask Astrid"
        onSend={onSend}
        sendDisabled={sendDisabled}
      />
    </VideoEditorRuntimeContext.Provider>
  );
}

/** The editor's own gate: does this key press reach the shell's transport handlers? */
function reachesEditor(shell: HTMLElement): boolean {
  const event = new KeyboardEvent('keydown', { key: ' ', bubbles: true });
  (document.activeElement ?? document.body).dispatchEvent(event);
  return isEditorKeyboardEvent(event, shell);
}

describe('AgentChatComposer focus handoff', () => {
  it('returns the keyboard to the editor shell after Send, so the next transport key addresses the panel', () => {
    const onSend = vi.fn();
    render(<Harness onSend={onSend} />);
    const textarea = screen.getByPlaceholderText('Ask Astrid');
    textarea.focus();
    // While the composer holds focus, a transport key is the composer's, not the editor's.
    expect(reachesEditor(screen.getByTestId('shell'))).toBe(false);

    fireEvent.click(screen.getByTitle('Send'));

    expect(onSend).toHaveBeenCalledTimes(1);
    expect(document.activeElement).toBe(screen.getByTestId('shell'));
    expect(reachesEditor(screen.getByTestId('shell'))).toBe(true);
  });

  it('returns the keyboard to the editor shell on Escape', () => {
    render(<Harness onSend={vi.fn()} />);
    const textarea = screen.getByPlaceholderText('Ask Astrid');
    textarea.focus();

    fireEvent.keyDown(textarea, { key: 'Escape' });

    expect(document.activeElement).toBe(screen.getByTestId('shell'));
    expect(reachesEditor(screen.getByTestId('shell'))).toBe(true);
  });

  it('hands the keyboard back on the keyboard send, and leaves Shift+Enter in the composer', () => {
    // The chat's own handler claims Enter-send, exactly as AgentChat does.
    const onKeyDown = vi.fn((event: ReactKeyboardEvent<HTMLTextAreaElement>) => {
      if (event.key === 'Enter' && !event.shiftKey) event.preventDefault();
    });
    render(<Harness onSend={vi.fn()} onKeyDown={onKeyDown} />);
    const textarea = screen.getByPlaceholderText('Ask Astrid');
    textarea.focus();

    fireEvent.keyDown(textarea, { key: 'Enter', shiftKey: true });
    expect(document.activeElement).toBe(textarea);

    fireEvent.keyDown(textarea, { key: 'Enter' });
    expect(document.activeElement).toBe(screen.getByTestId('shell'));
  });

  it('still forwards keys to its owner and works with no editor runtime mounted', () => {
    const onKeyDown = vi.fn();
    render(
      <AgentChatComposer value="tour copy" rows={2} placeholder="Tour" onSend={vi.fn()} sendDisabled={false} onKeyDown={onKeyDown} />,
    );
    const textarea = screen.getByPlaceholderText('Tour');
    textarea.focus();

    fireEvent.keyDown(textarea, { key: 'Escape' });
    fireEvent.keyDown(textarea, { key: 'a' });

    expect(onKeyDown).toHaveBeenCalledTimes(2);
    // No shell to return to: the standalone composer keeps the keyboard where it is.
    expect(document.activeElement).toBe(textarea);
  });
});
