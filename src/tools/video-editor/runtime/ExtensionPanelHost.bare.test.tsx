import { useState } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { PanelRenderProps } from '@astrid/editor-sdk';
import { ExtensionPanelHost } from './ExtensionPanelHost';
import type { VideoEditorPanelDescriptor } from './extensionSurface';

// A shell the editor would put an ordinary full screen into: bare must not be inside it.
const shell = document.createElement('div');
shell.dataset.testid = 'shell';
vi.mock('@/tools/video-editor/contexts/VideoEditorRuntimeContext.tsx', () => ({
  useOptionalVideoEditorRuntime: () => ({ shellRootRef: { current: shell } }),
}));

const EXT = 'com.test.bare';
const key = `${EXT}:reader`;
const seen = new Map<string, PanelRenderProps>();

/** A browser whose full screen can be granted, refused, or ended by something other than the panel. */
const browser = {
  element: null as Element | null,
  refuse: false,
  requests: 0,
  exits: 0,
};

beforeEach(() => {
  seen.clear();
  browser.element = null;
  browser.refuse = false;
  browser.requests = 0;
  browser.exits = 0;
  document.body.append(shell);
  Object.defineProperty(document, 'fullscreenElement', { configurable: true, get: () => browser.element });
  Object.defineProperty(document.documentElement, 'requestFullscreen', {
    configurable: true,
    value: () => {
      browser.requests += 1;
      if (browser.refuse) return Promise.reject(new TypeError('refused'));
      browser.element = document.documentElement;
      document.dispatchEvent(new Event('fullscreenchange'));
      return Promise.resolve();
    },
  });
  Object.defineProperty(document, 'exitFullscreen', {
    configurable: true,
    value: () => {
      browser.exits += 1;
      browser.element = null;
      document.dispatchEvent(new Event('fullscreenchange'));
      return Promise.resolve();
    },
  });
});

afterEach(() => {
  cleanup();
  shell.remove();
  delete (document as unknown as Record<string, unknown>).fullscreenElement;
  delete (document as unknown as Record<string, unknown>).exitFullscreen;
  delete (document.documentElement as unknown as Record<string, unknown>).requestFullscreen;
});

function Reader() {
  const [count, setCount] = useState(0);
  return <button type="button" aria-label="Reader counter" onClick={() => setCount((value) => value + 1)}>{count}</button>;
}

const panel: VideoEditorPanelDescriptor = {
  id: 'reader',
  extensionId: EXT,
  label: 'Reader',
  placement: 'asset-panel',
  render: (props) => {
    seen.set('reader', props);
    return <Reader />;
  },
};

/** Owns the full-screen key the way the dock does. */
function Host({ onKey }: { onKey?: (key: string | null) => void }) {
  const [active, setActive] = useState<string | null>(null);
  return (
    <ExtensionPanelHost
      panels={[panel]}
      visiblePanelKeys={new Set([key])}
      fullscreenPanelKey={active}
      onFullscreenPanelKeyChange={(next) => {
        onKey?.(next);
        setActive(next);
      }}
    />
  );
}

const props = () => seen.get('reader')!;
const frame = () => document.querySelector<HTMLElement>('[data-panel-fullscreen-frame]');

function enterBare() {
  act(() => props().fullscreen!.enter({ bare: true }));
}

describe('bare full screen', () => {
  it('covers the whole window with no title bar, outside the editor shell, and says which mode it is', () => {
    render(<Host />);
    expect(props().fullscreen).toMatchObject({ active: false, bare: false });
    enterBare();

    const dialog = screen.getByRole('dialog', { name: 'Reader' });
    expect(dialog).toBe(frame());
    expect(dialog.className).toContain('fixed');
    expect(dialog.className).toContain('inset-0');
    expect(dialog.parentElement).toBe(document.body);
    expect(shell.contains(dialog)).toBe(false);
    expect(dialog.querySelector('[data-panel-fullscreen-titlebar]')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Back to sidebar' })).toBeNull();
    expect(dialog).toContainElement(screen.getByRole('button', { name: 'Reader counter' }));
    expect(props().fullscreen).toMatchObject({ active: true, bare: true });
  });

  it('asks the browser for its own full screen inside the call, and carries on when it is refused', async () => {
    browser.refuse = true;
    render(<Host />);
    enterBare();
    expect(browser.requests).toBe(1);
    await act(async () => undefined);
    expect(props().fullscreen).toMatchObject({ active: true, bare: true });
    expect(frame()).not.toBeNull();

    act(() => props().fullscreen!.exit());
    expect(frame()).toBeNull();
    expect(props().fullscreen).toMatchObject({ active: false, bare: false });
  });

  it('keeps the panel and what it holds across entering and leaving', () => {
    render(<Host />);
    const button = screen.getByRole('button', { name: 'Reader counter' });
    fireEvent.click(button);
    const node = button.closest('[data-panel-node]');
    enterBare();
    expect(screen.getByRole('button', { name: 'Reader counter' })).toBe(button);
    expect(button).toHaveTextContent('1');
    expect(button.closest('[data-panel-node]')).toBe(node);
    act(() => props().fullscreen!.exit());
    expect(screen.getByRole('button', { name: 'Reader counter' })).toBe(button);
    expect(button).toHaveTextContent('1');
    expect(button.closest('[data-panel-node]')).toBe(node);
    expect(button.closest('[data-panel-key]')).toHaveAttribute('data-panel-key', key);
  });

  it('leaves from the sidebar back to the sidebar, and closes the browser full screen', () => {
    const onKey = vi.fn();
    render(<Host onKey={onKey} />);
    enterBare();
    expect(browser.element).toBe(document.documentElement);
    act(() => props().fullscreen!.exit());
    expect(frame()).toBeNull();
    expect(browser.element).toBeNull();
    expect(onKey).toHaveBeenLastCalledWith(null);
  });

  it('leaves bare for the ordinary full screen when it began there', () => {
    render(<Host />);
    act(() => props().fullscreen!.enter());
    expect(frame()).not.toHaveAttribute('data-panel-fullscreen-bare');
    expect(frame()!.querySelector('[data-panel-fullscreen-titlebar]')).not.toBeNull();

    enterBare();
    expect(frame()).toHaveAttribute('data-panel-fullscreen-bare');
    expect(frame()!.querySelector('[data-panel-fullscreen-titlebar]')).toBeNull();

    act(() => props().fullscreen!.exit());
    expect(props().fullscreen).toMatchObject({ active: true, bare: false });
    expect(frame()).not.toHaveAttribute('data-panel-fullscreen-bare');
    expect(frame()!.querySelector('[data-panel-fullscreen-titlebar]')).not.toBeNull();
    expect(browser.element).toBeNull();
    expect(screen.getByRole('dialog')).toContainElement(screen.getByRole('button', { name: 'Reader counter' }));
  });

  it('leaves bare when the browser ends its full screen by its own route', async () => {
    render(<Host />);
    enterBare();
    await act(async () => undefined);
    expect(props().fullscreen!.bare).toBe(true);
    act(() => {
      browser.element = null;
      document.dispatchEvent(new Event('fullscreenchange'));
    });
    expect(frame()).toBeNull();
    expect(props().fullscreen).toMatchObject({ active: false, bare: false });
  });

  it('leaves bare on Escape when the browser did not take full screen', () => {
    browser.refuse = true;
    render(<Host />);
    enterBare();
    fireEvent.keyDown(document.body, { key: 'Escape' });
    expect(frame()).toBeNull();
  });

  it('does not leave when the browser answers its request late, and gives the screen back if it was left meanwhile', async () => {
    let answer!: () => void;
    Object.defineProperty(document.documentElement, 'requestFullscreen', {
      configurable: true,
      value: () => new Promise<void>((resolve) => {
        answer = () => {
          browser.element = document.documentElement;
          document.dispatchEvent(new Event('fullscreenchange'));
          resolve();
        };
      }),
    });
    render(<Host />);
    enterBare();
    act(() => props().fullscreen!.exit());
    await act(async () => answer());
    expect(browser.exits).toBe(1);
    expect(browser.element).toBeNull();
  });

  it('is gone when something else takes the full-screen key', () => {
    render(<Host />);
    enterBare();
    act(() => props().fullscreen!.enter());
    expect(props().fullscreen).toMatchObject({ active: true, bare: false });
    expect(frame()).not.toHaveAttribute('data-panel-fullscreen-bare');
    expect(browser.element).toBeNull();
  });
});

describe('ordinary full screen is unchanged', () => {
  it('has a title bar inside the shell and never asks the browser for anything', () => {
    render(<Host />);
    act(() => props().fullscreen!.enter());
    const dialog = screen.getByRole('dialog');
    expect(shell.contains(dialog)).toBe(true);
    expect(dialog.className).toContain('absolute');
    expect(screen.getByRole('button', { name: 'Back to sidebar' })).toBeInTheDocument();
    expect(props().fullscreen).toMatchObject({ active: true, bare: false });
    expect(browser.requests).toBe(0);

    fireEvent.click(screen.getByRole('button', { name: 'Back to sidebar' }));
    expect(frame()).toBeNull();
    expect(browser.requests).toBe(0);
  });
});
