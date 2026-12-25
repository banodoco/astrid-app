// @vitest-environment jsdom
/**
 * Plan 24 `LW-4` — auto-solo proof.
 *
 * With two or more live players side by side, only the panel the artist is working
 * in is audible; every other live player keeps decoding its frame and its own state
 * but stays silent until focus returns to it. `useVideoEditorPreviewSurface` resolves
 * focus into the `audible` prop (`isPreviewPanelAudible`), and `RemotionPreview` mutes
 * a non-audible player without unmounting it.
 */
import React, { createRef } from 'react';
import { act, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RemotionPreview } from '@/tools/video-editor/components/PreviewPanel/RemotionPreview.tsx';
import {
  getPreviewPlaybackPreferences,
  isPreviewPanelAudible,
  resetPreviewPlaybackPreferencesForTests,
  setPreviewPlaybackPreferences,
  STANDALONE_PREVIEW_PANEL_ID,
} from '@/tools/video-editor/components/PreviewPanel/previewPlaybackPreferences.ts';
import type { ResolvedTimelineConfig } from '@/tools/video-editor/types';

vi.mock('@/tools/video-editor/compositions/TimelineRenderer', () => ({
  TimelineRenderer: () => null,
}));

type PlayerPropsRecord = { initialVolume: number; initiallyMuted: boolean };
const playerPropsHistory: PlayerPropsRecord[] = [];
const playerHandles: Array<{
  setVolume: ReturnType<typeof vi.fn>;
  mute: ReturnType<typeof vi.fn>;
  unmute: ReturnType<typeof vi.fn>;
}> = [];

vi.mock('@remotion/player', async () => {
  const React = await import('react');

  return {
    Player: React.forwardRef(function MockPlayer(
      props: { component: React.ComponentType<Record<string, unknown>>; inputProps: Record<string, unknown>; initialVolume: number; initiallyMuted: boolean },
      ref: React.Ref<unknown>,
    ) {
      playerPropsHistory.push({ initialVolume: props.initialVolume, initiallyMuted: props.initiallyMuted });
      React.useImperativeHandle(ref, () => {
        const setVolume = vi.fn();
        const mute = vi.fn();
        const unmute = vi.fn();
        playerHandles.push({ setVolume, mute, unmute });
        return {
          seekTo: vi.fn(),
          getCurrentFrame: vi.fn(() => 0),
          play: vi.fn(),
          pause: vi.fn(),
          toggle: vi.fn(),
          isPlaying: vi.fn(() => false),
          setVolume,
          mute,
          unmute,
          addEventListener: vi.fn(),
          removeEventListener: vi.fn(),
        };
      }, []);
      const Composition = props.component;
      return <div data-testid="mock-player"><Composition {...props.inputProps} /></div>;
    }),
  };
});

function makeConfig(label: string, hold = 1, fps = 30): ResolvedTimelineConfig {
  return {
    output: { fps, resolution: '1280x720', file: `${label}.mp4` },
    tracks: [{ id: 'V1', kind: 'visual', label: 'V1' }],
    clips: [{ id: `clip-${label}`, at: 0, track: 'V1', clipType: 'hold', hold }],
    registry: {},
  } as ResolvedTimelineConfig;
}

function renderPreview({ config = makeConfig('auto-solo'), audible, panelId }: { config?: ResolvedTimelineConfig; audible?: boolean; panelId?: string } = {}) {
  const playerContainerRef = createRef<HTMLDivElement>();
  const view = render(
    <RemotionPreview
      config={config}
      onTimeUpdate={vi.fn()}
      playerContainerRef={playerContainerRef}
      audible={audible}
      panelId={panelId}
    />,
  );
  return view;
}

beforeEach(() => {
  window.localStorage.clear();
  resetPreviewPlaybackPreferencesForTests();
  playerPropsHistory.length = 0;
  playerHandles.length = 0;
});

afterEach(() => {
  vi.restoreAllMocks();
  window.localStorage.clear();
  resetPreviewPlaybackPreferencesForTests();
});

describe('isPreviewPanelAudible', () => {
  it('is audible only for the panel the caller resolved as focused', () => {
    expect(isPreviewPanelAudible('preview:main', 'preview:main')).toBe(true);
    expect(isPreviewPanelAudible('preview:main', 'preview:side')).toBe(false);
  });

  it('is audible for no panel while no resolved focus is given, never for every panel', () => {
    expect(isPreviewPanelAudible(null, 'preview:main')).toBe(false);
    expect(isPreviewPanelAudible(undefined, 'preview:side')).toBe(false);
  });
});

describe('RemotionPreview auto-solo', () => {
  it('mounts a non-focused player silent without unmounting it', () => {
    window.localStorage.setItem('astrid:previewPlayback', JSON.stringify({ [STANDALONE_PREVIEW_PANEL_ID]: { volume: 0.4, muted: false } }));
    resetPreviewPlaybackPreferencesForTests();

    renderPreview({ audible: false });

    expect(playerPropsHistory.at(-1)).toMatchObject({ initialVolume: 0, initiallyMuted: true });
  });

  it('mounts the focused player at the viewer level', () => {
    window.localStorage.setItem('astrid:previewPlayback', JSON.stringify({ [STANDALONE_PREVIEW_PANEL_ID]: { volume: 0.4, muted: false } }));
    resetPreviewPlaybackPreferencesForTests();

    renderPreview({ audible: true });

    expect(playerPropsHistory.at(-1)).toMatchObject({ initialVolume: 0.4, initiallyMuted: false });
  });

  it('unmutes the player when focus moves back to it, and mutes it again when focus leaves', () => {
    window.localStorage.setItem('astrid:previewPlayback', JSON.stringify({ [STANDALONE_PREVIEW_PANEL_ID]: { volume: 0.4, muted: false } }));
    resetPreviewPlaybackPreferencesForTests();

    const config = makeConfig('auto-solo-focus');
    const playerContainerRef = createRef<HTMLDivElement>();
    const onTimeUpdate = vi.fn();
    const view = renderPreview({ config, audible: false });
    const handle = playerHandles.at(-1)!;

    act(() => {
      view.rerender(
        <RemotionPreview config={config} onTimeUpdate={onTimeUpdate} playerContainerRef={playerContainerRef} audible />,
      );
    });
    expect(handle.unmute).toHaveBeenCalled();
    expect(handle.setVolume).toHaveBeenCalledWith(0.4);

    act(() => {
      view.rerender(
        <RemotionPreview config={config} onTimeUpdate={onTimeUpdate} playerContainerRef={playerContainerRef} audible={false} />,
      );
    });
    expect(handle.mute).toHaveBeenCalled();
  });

  it('keeps two side-by-side players on their own volume, mute and speed', () => {
    renderPreview({ panelId: 'preview:main' });
    renderPreview({ panelId: 'preview:side' });
    expect(playerPropsHistory).toHaveLength(2);

    act(() => {
      setPreviewPlaybackPreferences('preview:main', { volume: 0.2, muted: true });
      setPreviewPlaybackPreferences('preview:side', { volume: 0.9, rate: 1.5 });
    });

    // The first player follows its own change; the second is untouched and still audible.
    expect(playerHandles[0]!.mute).toHaveBeenCalled();
    expect(playerHandles[1]!.mute).not.toHaveBeenCalled();
    expect(playerHandles[1]!.setVolume).toHaveBeenCalledWith(0.9);
    expect(getPreviewPlaybackPreferences('preview:main')).toMatchObject({ volume: 0.2, muted: true, rate: 1 });
    expect(getPreviewPlaybackPreferences('preview:side')).toMatchObject({ volume: 0.9, muted: false, rate: 1.5 });
  });
});
