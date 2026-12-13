// @vitest-environment jsdom
import React, { createRef } from 'react';
import { act, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RemotionPreview, type PreviewHandle } from '@/tools/video-editor/components/PreviewPanel/RemotionPreview.tsx';
import type { ResolvedTimelineConfig } from '@/tools/video-editor/types';

// The composition stands in for a clip whose decoder draws into a canvas and publishes
// ReadinessVideo's decoded-frame marker. A cold clip after a seek has an empty canvas and an
// unmet marker; the composition ground behind it is black.
vi.mock('@/tools/video-editor/compositions/TimelineRenderer', () => ({
  TimelineRenderer: () => (
    <div data-testid="stage" style={{ background: '#000' }}>
      <canvas data-testid="decoder" width={640} height={360} />
      <span hidden data-testid="marker" data-preview-decoded-frame="true" data-preview-presented-frame="0" />
    </div>
  ),
}));

type Handle = { seekTo: ReturnType<typeof vi.fn>; playing: boolean };
const playerHandles: Handle[] = [];
const playerListeners: Array<Map<string, Set<(event: unknown) => void>>> = [];

vi.mock('@remotion/player', async () => {
  const React = await import('react');
  return {
    Player: React.forwardRef(function MockPlayer(
      props: { component: React.ComponentType<Record<string, unknown>>; inputProps: Record<string, unknown> },
      ref: React.Ref<unknown>,
    ) {
      React.useImperativeHandle(ref, () => {
        const listeners = new Map<string, Set<(event: unknown) => void>>();
        playerListeners.push(listeners);
        const handle: Handle = { seekTo: vi.fn(), playing: false };
        playerHandles.push(handle);
        return {
          seekTo: handle.seekTo,
          getCurrentFrame: () => 0,
          isPlaying: () => handle.playing,
          play: () => { handle.playing = true; },
          pause: () => { handle.playing = false; },
          toggle: vi.fn(),
          setVolume: vi.fn(),
          mute: vi.fn(),
          unmute: vi.fn(),
          addEventListener: (name: string, listener: (event: unknown) => void) => {
            if (!listeners.has(name)) listeners.set(name, new Set());
            listeners.get(name)!.add(listener);
          },
          removeEventListener: (name: string, listener: (event: unknown) => void) => listeners.get(name)?.delete(listener),
        };
      }, []);
      const Composition = props.component;
      return <div data-testid="mock-player"><Composition {...props.inputProps} /></div>;
    }),
  };
});

function makeConfig(label: string): ResolvedTimelineConfig {
  return {
    output: { fps: 30, resolution: '1280x720', file: `${label}.mp4` },
    tracks: [{ id: 'V1', kind: 'visual', label: 'V1' }],
    clips: [{ id: `clip-${label}`, at: 0, track: 'V1', clipType: 'hold', hold: 10 }],
    registry: {},
  };
}

function renderPreview(label = 'seek-hold') {
  const playerContainerRef = createRef<HTMLDivElement>();
  const previewRef = createRef<PreviewHandle>();
  const view = render(
    <RemotionPreview ref={previewRef} config={makeConfig(label)} onTimeUpdate={vi.fn()} playerContainerRef={playerContainerRef} />,
  );
  const container = playerContainerRef.current!;
  return {
    ...view,
    container,
    previewRef,
    decoder: container.querySelector<HTMLCanvasElement>('[data-testid="decoder"]')!,
    marker: container.querySelector<HTMLElement>('[data-testid="marker"]')!,
    hold: () => container.querySelector<HTMLCanvasElement>('[data-preview-seek-hold]'),
  };
}

type FakeContext = { drawImage: ReturnType<typeof vi.fn>; setTransform: ReturnType<typeof vi.fn>; clearRect: ReturnType<typeof vi.fn> };
const contexts = new Map<HTMLCanvasElement, FakeContext>();
const allDraws = () => [...contexts.values()].reduce((count, context) => count + context.drawImage.mock.calls.length, 0);

beforeEach(() => {
  playerHandles.length = 0;
  playerListeners.length = 0;
  contexts.clear();
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement) {
    let context = contexts.get(this);
    if (!context) {
      context = { drawImage: vi.fn(), setTransform: vi.fn(), clearRect: vi.fn() };
      contexts.set(this, context);
    }
    return context as unknown as CanvasRenderingContext2D;
  });
  // jsdom lays nothing out; give every element the stage's box so pictures have somewhere to be.
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(() => (
    { x: 0, y: 0, left: 0, top: 0, right: 640, bottom: 360, width: 640, height: 360, toJSON: () => ({}) } as DOMRect
  ));
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('RemotionPreview paused seek hold', () => {
  it('holds the last picture over the stage from a paused seek until the sought frame is decoded', async () => {
    const preview = renderPreview();

    act(() => preview.previewRef.current!.seek(2));
    expect(playerHandles[0]!.seekTo).toHaveBeenCalledWith(60);

    // The seek snapshots the stage once, before the player moves to the new frame.
    const hold = preview.hold();
    expect(hold, 'a paused seek holds the last picture instead of showing the black ground').not.toBeNull();
    expect(contexts.get(hold!)?.drawImage).toHaveBeenCalledTimes(1);
    expect(contexts.get(hold!)?.drawImage.mock.calls[0]?.[0]).toBe(preview.decoder);

    // The new clip is cold: its decoder owes the frame, so the hold stays.
    preview.marker.setAttribute('data-preview-decoded-frame', 'false');
    preview.marker.removeAttribute('data-preview-presented-frame');
    await act(async () => { await new Promise(resolve => requestAnimationFrame(resolve)); });
    expect(preview.hold()).toBe(hold);

    // Once the decoder presents the sought frame, the hold is released and its bitmap freed.
    preview.marker.setAttribute('data-preview-decoded-frame', 'true');
    preview.marker.setAttribute('data-preview-presented-frame', '60');
    await waitFor(() => expect(preview.hold()).toBeNull());
    expect(hold!.isConnected).toBe(false);
    expect(hold!.width).toBe(0);
    expect(hold!.height).toBe(0);
    expect(contexts.get(hold!)?.drawImage).toHaveBeenCalledTimes(1);
  });

  it('copies no frames during playback and takes no snapshot for a seek while playing', async () => {
    const preview = renderPreview();
    act(() => preview.previewRef.current!.play());
    const listeners = playerListeners[0]!;
    act(() => { for (const listener of listeners.get('play') ?? []) listener({}); });
    for (let frame = 1; frame <= 30; frame += 1) {
      act(() => { for (const listener of listeners.get('frameupdate') ?? []) listener({ detail: { frame } }); });
      preview.marker.setAttribute('data-preview-presented-frame', String(frame));
    }
    await act(async () => { await new Promise(resolve => requestAnimationFrame(resolve)); });
    act(() => preview.previewRef.current!.seek(2));

    expect(playerHandles[0]!.seekTo).toHaveBeenCalledWith(60);
    expect(preview.hold()).toBeNull();
    expect(allDraws()).toBe(0);
  });

  it('scopes the hold to its own player and releases it on unmount', async () => {
    const first = renderPreview('first');
    const second = renderPreview('second');

    act(() => first.previewRef.current!.seek(1));
    const firstHold = first.hold();
    expect(firstHold).not.toBeNull();
    expect(second.hold(), 'a seek in one preview leaves every other preview alone').toBeNull();
    expect(contexts.get(firstHold!)?.drawImage.mock.calls.map(call => call[0])).toEqual([first.decoder]);

    act(() => second.previewRef.current!.seek(2));
    const secondHold = second.hold();
    expect(secondHold).not.toBeNull();
    expect(secondHold).not.toBe(firstHold);
    expect(contexts.get(secondHold!)?.drawImage.mock.calls.map(call => call[0])).toEqual([second.decoder]);

    first.unmount();
    expect(firstHold!.isConnected).toBe(false);
    expect(firstHold!.width).toBe(0);
    expect(second.hold()).toBe(secondHold);
  });
});
