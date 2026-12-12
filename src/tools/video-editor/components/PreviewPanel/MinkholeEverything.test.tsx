// @vitest-environment jsdom
import React, { createRef } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { RemotionPreview } from '@/tools/video-editor/components/PreviewPanel/RemotionPreview.tsx';
import { resetPreviewPlaybackPreferencesForTests } from '@/tools/video-editor/components/PreviewPanel/previewPlaybackPreferences.ts';
import type { ResolvedTimelineConfig, TimelineStatus } from '@/tools/video-editor/types/index.ts';

// Local copy of the fixture builder from
// ../../data/minkholeStructureParity.test.ts (node: imports are restricted
// outside test files, so the builder cannot live in a shared src module).
interface Occurrence {
  clip_id: string;
  object_id: string;
  lane: string;
  at_s: number;
  duration_s: number;
  status: TimelineStatus;
}

const FIXTURE = resolve(import.meta.dirname, '../../../../../tests/fixtures/timeline-status/minkhole_structure/structure.json');
const LANES = [
  ['V1', 'visual'], ['V2', 'visual'],
  ['A1', 'audio'], ['A2', 'audio'], ['A3', 'audio'],
  ['A4', 'audio'], ['A5', 'audio'], ['A6', 'audio'], ['VO1', 'audio'],
] as const;

function loadMinkholeOccurrences(): Occurrence[] {
  return (JSON.parse(readFileSync(FIXTURE).toString()) as { occurrences: Occurrence[] }).occurrences;
}

function placeholderStem(occ: Occurrence): string {
  return `${occ.object_id}-${String(Math.round(occ.duration_s * 1000)).padStart(6, '0')}`;
}

function minkholeConfig(): ResolvedTimelineConfig {
  const occurrences = loadMinkholeOccurrences();
  const registry: Record<string, unknown> = {};
  for (const occ of occurrences) {
    registry[placeholderStem(occ)] = { src: `media/${placeholderStem(occ)}.mp4`, type: 'video/mp4' };
  }
  return {
    output: { resolution: '640x360', fps: 24, file: 'export.mp4' },
    tracks: LANES.map(([id, kind]) => ({ id, kind, label: id })),
    clips: occurrences.map((occ) => ({
      id: occ.clip_id,
      track: occ.lane,
      clipType: 'media',
      asset: placeholderStem(occ),
      assetEntry: { src: `media/${placeholderStem(occ)}.mp4`, type: 'video/mp4', resolution: '640x360' },
      at: occ.at_s,
      from: 0,
      to: occ.duration_s,
      hold: occ.duration_s,
      status: occ.status,
    })),
    registry: registry as ResolvedTimelineConfig['registry'],
  };
}

// TS-19 phase 2 (App side): over the Minkhole-structured fixture, the
// preview's Output-only mode renders exactly the export projection and
// Everything renders every lane's clips. Media leaves and the Remotion
// clock are replaced with markers (same pattern as
// RemotionPreview.playback.test.tsx); selection runs the real
// TimelineRendererBody and the real projectPreviewTimelineConfig.

const rendererState = vi.hoisted(() => ({ real: false }));

vi.mock('@/tools/video-editor/compositions/TimelineRenderer', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../compositions/TimelineRenderer.tsx')>();
  const host = {
    descriptors: [],
    sequenceRegistry: {},
    resolveComponent: () => undefined,
    resolveSequenceClipEntry: () => undefined,
    describeClipCapability: () => undefined,
  };
  return {
    ...actual,
    TimelineRenderer: (props: React.ComponentProps<typeof actual.TimelineRenderer>) => rendererState.real
      ? <actual.TimelineRenderer {...props} astridElementHost={host} />
      : null,
  };
});

vi.mock('remotion', async (importOriginal) => ({
  ...await importOriginal<typeof import('remotion')>(),
  AbsoluteFill: ({ children, ...props }: React.PropsWithChildren<Record<string, unknown>>) => <div {...props}>{children}</div>,
  Sequence: ({ children }: React.PropsWithChildren) => <>{children}</>,
  useCurrentFrame: () => 0,
  useVideoConfig: () => ({ width: 640, height: 360, fps: 24, durationInFrames: 1365 }),
  useRemotionEnvironment: () => ({ isRendering: false, isClientSideRendering: false }),
  delayRender: () => 0,
  continueRender: () => {},
}));
vi.mock('../../compositions/VisualClip.tsx', () => ({
  VisualClipSequence: ({ clip }: { clip: { id: string } }) => <div data-rendered-visual={clip.id} />,
  VisualClip: ({ clip }: { clip: { id: string } }) => <div data-rendered-visual={clip.id} />,
}));
vi.mock('../../compositions/AudioTrack.tsx', () => ({
  AudioTrack: ({ clips }: { clips: Array<{ id: string }> }) => <>{clips.map(clip => <div key={clip.id} data-rendered-audio={clip.id} />)}</>,
}));
vi.mock('../../compositions/AudioAnalysisProvider.tsx', () => ({
  AudioAnalysisProvider: ({ children }: React.PropsWithChildren) => <>{children}</>,
}));
vi.mock('../../compositions/LocalFontFaces.tsx', () => ({ LocalFontFaces: () => null }));

vi.mock('@remotion/player', async () => {
  const React = await import('react');
  return {
    Player: React.forwardRef(function MockPlayer(
      props: { component: React.ComponentType<Record<string, unknown>>; inputProps: Record<string, unknown> },
      ref: React.Ref<unknown>,
    ) {
      React.useImperativeHandle(ref, () => ({
        seekTo: vi.fn(),
        getCurrentFrame: vi.fn(() => 0),
        play: vi.fn(),
        pause: vi.fn(),
        toggle: vi.fn(),
        isPlaying: vi.fn(() => false),
        setVolume: vi.fn(),
        mute: vi.fn(),
        unmute: vi.fn(),
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
      }), []);
      const Composition = props.component;
      return <div data-testid="mock-player"><Composition {...props.inputProps} /></div>;
    }),
  };
});

function renderPreview() {
  const playerContainerRef = createRef<HTMLDivElement>();
  return render(
    <RemotionPreview
      config={minkholeConfig()}
      onTimeUpdate={vi.fn()}
      playerContainerRef={playerContainerRef}
    />,
  );
}

const visualIds = (container: HTMLElement) =>
  Array.from(container.querySelectorAll('[data-rendered-visual]'), node => node.getAttribute('data-rendered-visual'));
const audioIds = (container: HTMLElement) =>
  Array.from(container.querySelectorAll('[data-rendered-audio]'), node => node.getAttribute('data-rendered-audio'));

beforeEach(() => {
  rendererState.real = true;
  window.localStorage.clear();
  resetPreviewPlaybackPreferencesForTests();
});

describe('TS-19 Minkhole fixture preview selection', () => {
  it('Output only renders exactly the 13 output clips and no draft/guide/previs clip', () => {
    const { container } = renderPreview();
    const rendered = visualIds(container);
    expect(rendered).toHaveLength(13);
    expect(new Set(rendered)).toEqual(new Set(
      loadMinkholeOccurrences().filter((occ) => occ.status === 'output').map((occ) => occ.clip_id),
    ));
    expect(audioIds(container)).toEqual([]);
  });

  it('Everything renders every lane: all 94 clips with their statuses, plus all 9 solo lanes', () => {
    const { container } = renderPreview();
    fireEvent.click(screen.getByRole('button', { name: 'Everything' }));
    const rendered = visualIds(container);
    expect(rendered).toHaveLength(94);
    const statusById = new Map(loadMinkholeOccurrences().map((occ) => [occ.clip_id, occ.status]));
    const counts: Record<string, number> = {};
    for (const id of rendered) counts[statusById.get(id!)!] = (counts[statusById.get(id!)!] ?? 0) + 1;
    expect(counts).toEqual({ output: 13, draft: 7, guide: 69, previs: 5 });
    expect(audioIds(container)).toEqual([]);

    const solo = screen.getByRole('combobox', { name: 'Solo lane' });
    const laneIds = Array.from(solo.querySelectorAll('option'), (option) => option.value);
    expect(laneIds).toEqual(['', 'V1', 'V2', 'A1', 'A2', 'A3', 'A4', 'A5', 'A6', 'VO1']);

    fireEvent.change(solo, { target: { value: 'V2' } });
    expect(visualIds(container)).toHaveLength(74);
    fireEvent.change(solo, { target: { value: 'A1' } });
    expect(visualIds(container)).toEqual([]);
    expect(audioIds(container)).toEqual([]);
  });
});
