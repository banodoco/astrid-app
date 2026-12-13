// @vitest-environment jsdom

import type { FC, PropsWithChildren } from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { VisualClip } from '@/tools/video-editor/compositions/VisualClip.tsx';
import { PreviewClipVideoSurface, useBt709LimitedRangeTag } from './PreviewClipVideoSurface.tsx';
import type { ResolvedTimelineClip, TrackDefinition } from '@/tools/video-editor/types/index.ts';

type ColourTag = { matrix?: string; fullRange?: boolean } | null;

const openedInputs: string[] = [];
const colourTags: Record<string, ColourTag> = {};
let currentFrame = 0;
let currentEnvironment = { isRendering: false, isClientSideRendering: false };

vi.mock('remotion', async () => ({
  AbsoluteFill: ({ children, style, ...props }: PropsWithChildren<Record<string, unknown>>) => (
    <div data-testid="absolute-fill" style={style as never} {...props}>{children}</div>
  ),
  Sequence: ({ children, ...props }: PropsWithChildren<Record<string, unknown>>) => (
    <div data-testid="sequence" {...props}>{children}</div>
  ),
  Internals: { useTimelinePosition: () => 0 },
  useCurrentFrame: () => currentFrame,
  useRemotionEnvironment: () => currentEnvironment,
  useVideoConfig: () => ({ fps: 30, width: 1920, height: 1080 }),
}));

vi.mock('@remotion/media', () => ({
  Video: ({ src, style, ...props }: Record<string, unknown>) => (
    <div data-testid="video-asset" data-src={String(src)} style={style as never} {...props} />
  ),
}));

vi.mock('mediabunny', () => ({
  ALL_FORMATS: [],
  UrlSource: class { constructor(public url: string) {} },
  Input: class {
    src: string;
    constructor(options: { source: { url: string } }) {
      this.src = options.source.url;
      openedInputs.push(this.src);
    }
    async getPrimaryVideoTrack() {
      const tag = colourTags[this.src];
      return tag ? { getColorSpace: async () => tag } : null;
    }
    dispose() {}
  },
  VideoSampleSink: class {
    async *samples(start: number) {
      yield fakeSample(start);
      yield fakeSample(start + 1);
    }
  },
}));

// A 4x2 I420 frame: every luma value is distinct, chroma is uniform mid-grey.
const fakeSample = (timestamp: number) => ({
  timestamp,
  format: 'I420',
  rotation: 0,
  visibleRect: { left: 0, top: 0, width: 4, height: 2 },
  displayWidth: 4,
  displayHeight: 2,
  codedWidth: 4,
  codedHeight: 2,
  allocationSize: () => 14,
  copyTo: async (destination: ArrayBuffer) => {
    new Uint8Array(destination).set([20, 40, 60, 80, 100, 120, 140, 160, 128, 128, 128, 128]);
    return [{ offset: 0, stride: 4 }, { offset: 8, stride: 2 }, { offset: 10, stride: 2 }];
  },
  close: () => {},
  clone() { return this; },
});

const drawnImages: unknown[] = [];
beforeEach(() => {
  openedInputs.length = 0;
  drawnImages.length = 0;
  for (const key of Object.keys(colourTags)) delete colourTags[key];
  currentFrame = 0;
  currentEnvironment = { isRendering: false, isClientSideRendering: false };
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement, type: string) {
    if (type !== '2d') return null;
    return {
      clearRect: vi.fn(),
      putImageData: vi.fn(),
      drawImage: (image: unknown) => { drawnImages.push(image); },
    } as never;
  });
  vi.stubGlobal('ImageData', class { constructor(public data: unknown, public width: number, public height: number) {} });
});
afterEach(() => vi.restoreAllMocks());

const track: TrackDefinition = { id: 'V1', type: 'video' };
const clip = (src: string): ResolvedTimelineClip => ({
  id: 'clip-1',
  clipType: 'media',
  track: 'V1',
  at: 0,
  hold: 1,
  assetEntry: { id: 'asset-1', type: 'video/mp4', src, resolution: '4x2' },
} as ResolvedTimelineClip);

const source = (name: string): string => `https://example.test/${name.replace(/\W+/g, '-')}.mp4`;
const TagProbe: FC<{ src: string; enabled?: boolean }> = ({ src, enabled = true }) => (
  <span data-testid="probe">{String(useBt709LimitedRangeTag(src, enabled))}</span>
);

describe('bt709 limited-range source detection', () => {
  it.each([
    ['bt709 limited range', { matrix: 'bt709', primaries: 'bt709', transfer: 'bt709', fullRange: false }, 'true'],
    ['bt709 full range', { matrix: 'bt709', primaries: 'bt709', transfer: 'bt709', fullRange: true }, 'false'],
    ['another matrix', { matrix: 'bt470bg', primaries: 'bt709', transfer: 'bt709', fullRange: false }, 'false'],
    ['untagged', {}, 'false'],
    ['no video track', null, 'false'],
  ])('reports %s as %s', (name, tag, expected) => {
    colourTags[source(name)] = tag;
    render(<TagProbe src={source(name)} />);
    return waitFor(() => expect(screen.getByTestId('probe').textContent).toBe(expected));
  });

  it('does not open the source when the explicit paint is disabled', () => {
    colourTags[source('disabled')] = { matrix: 'bt709', fullRange: false };
    render(<TagProbe src={source('disabled')} enabled={false} />);
    expect(openedInputs).toEqual([]);
    expect(screen.getByTestId('probe').textContent).toBe('false');
  });
});

describe('preview video paint path', () => {
  it('covers the media player video with the explicit paint for a bt709 limited-range source', async () => {
    const src = source('paint tv');
    colourTags[src] = { matrix: 'bt709', primaries: 'bt709', transfer: 'bt709', fullRange: false };
    render(<VisualClip clip={clip(src)} track={track} fps={30} />);
    const paint = await screen.findByTestId('explicit-paint', undefined, { timeout: 3000 });
    await waitFor(() => expect(paint.dataset.previewExplicitPaint).toBe('ready'));
    expect(paint.dataset.previewExplicitPaintFrame).toBe('0');
    expect(drawnImages).toHaveLength(1);
    expect(screen.getByTestId('video-asset').style.opacity).toBe('0');
  });

  it.each([
    ['bt709 full range', { matrix: 'bt709', primaries: 'bt709', transfer: 'bt709', fullRange: true }],
    ['another matrix', { matrix: 'bt470bg', primaries: 'bt709', transfer: 'bt709', fullRange: false }],
    ['untagged', {}],
    ['without a video track', null],
  ])('keeps the browser paint for %s sources', async (name, tag) => {
    const src = source(`paint ${name}`);
    colourTags[src] = tag;
    render(<VisualClip clip={clip(src)} track={track} fps={30} />);
    await waitFor(() => expect(openedInputs).toEqual([src]));
    const video = screen.getByTestId('video-asset');
    expect(video.style.opacity).toBe('');
    expect(screen.queryByTestId('explicit-paint')).toBeNull();
    expect(drawnImages).toEqual([]);
  });

  it('keeps the browser paint while rendering', () => {
    currentEnvironment = { isRendering: true, isClientSideRendering: false };
    const src = source('paint rendering');
    colourTags[src] = { matrix: 'bt709', fullRange: false };
    render(<VisualClip clip={clip(src)} track={track} fps={30} />);
    expect(openedInputs).toEqual([]);
    expect(screen.queryByTestId('explicit-paint')).toBeNull();
    expect(screen.getByTestId('video-asset').style.opacity).toBe('');
  });

  it('leaves the media player video visible until the explicit frame is ready', async () => {
    const src = source('paint direct');
    colourTags[src] = { matrix: 'bt709', fullRange: false };
    render(<PreviewClipVideoSurface
      src={src}
      explicitBt709
      playbackRate={1}
      trimBefore={0}
      trimAfter={undefined}
      mediaStyle={{ left: 1 }}
      renderVideo={(style) => <div data-testid="rendered-video" style={style} />}
    />);
    expect(screen.getByTestId('rendered-video').style.opacity).toBe('');
    expect(screen.getByTestId('explicit-paint').dataset.previewExplicitPaint).toBe('pending');
    await waitFor(() => expect(screen.getByTestId('explicit-paint').dataset.previewExplicitPaint).toBe('ready'));
    expect(screen.getByTestId('rendered-video').style.opacity).toBe('0');
  });
});
