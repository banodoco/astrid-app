// @vitest-environment jsdom

import { act, Profiler, useEffect } from 'react';
import type { ComponentProps, FC, PropsWithChildren } from 'react';
import { render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { VisualClip } from '@/tools/video-editor/compositions/VisualClip.tsx';
import { PreviewMediaFailurePolicyProvider } from '@/tools/video-editor/compositions/PreviewMediaFailureContext.tsx';
import {
  EXPLICIT_PAINT_SETTLE_MS,
  PreviewClipVideoSurface,
  useBt709LimitedRangeTag,
} from './PreviewClipVideoSurface.tsx';
import { bt709LimitedRangeRgb } from './bt709LimitedRange.ts';
import type { ResolvedTimelineClip, TrackDefinition } from '@/tools/video-editor/types/index.ts';

type ColourTag = { matrix?: string; fullRange?: boolean; fail?: true } | null;
type DecoderStep =
  | { kind: 'sample'; sample: FakeSample }
  | { kind: 'hold'; release?: () => void }
  | { kind: 'throw' }
  | { kind: 'done' };

type FakeSample = {
  timestamp: number;
  format: string;
  rotation: number;
  visibleRect: { left: number; top: number; width: number; height: number };
  displayWidth: number;
  displayHeight: number;
  codedWidth: number;
  codedHeight: number;
  closeCount: number;
  allocationSize: () => number;
  copyTo: (destination: ArrayBuffer) => Promise<[{ offset: number; stride: number }, { offset: number; stride: number }, { offset: number; stride: number }]>;
  close: () => void;
  clone: () => FakeSample;
};

// While set, the mocked player's video does not report a frame; `drawnFirstFrame` makes it report one.
let noFirstFrame = false;
let drawnFirstFrame: ((frame: unknown) => void) | undefined;

const openedInputs: string[] = [];
const disposedInputs: string[] = [];
const colourTags: Record<string, ColourTag> = {};
const decoderSteps: DecoderStep[] = [];
let decoderNextCalls = 0;
const everySample: FakeSample[] = [];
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
  Img: ({ src, style, ...props }: Record<string, unknown>) => (
    <img data-testid="image-asset" src={String(src)} style={style as never} {...props} />
  ),
  useCurrentFrame: () => currentFrame,
  useRemotionEnvironment: () => currentEnvironment,
  useVideoConfig: () => ({ fps: 30, width: 1920, height: 1080 }),
}));

// Every mount of the player's video, by source, and every unmount.
const videoMounts: string[] = [];
const videoUnmounts: string[] = [];
// Every render of the player's video, with the frame callback it was given.
const videoFrameProps: unknown[] = [];
let latestVideoFrame: ((frame: unknown) => void) | undefined;

vi.mock('@remotion/media', () => ({
  Video: ({ src, style, ...props }: Record<string, unknown>) => {
    const source = String(src);
    latestVideoFrame = props.onVideoFrame as ((frame: unknown) => void) | undefined;
    videoFrameProps.push(latestVideoFrame);
    useEffect(() => {
      videoMounts.push(source);
      // The player's video reports its first frame once it has drawn one.
      const onVideoFrame = props.onVideoFrame as ((frame: unknown) => void) | undefined;
      if (noFirstFrame) drawnFirstFrame = onVideoFrame;
      else onVideoFrame?.({});
      return () => { videoUnmounts.push(source); };
    }, [source]);
    return <div data-testid="video-asset" data-src={source} style={style as never} {...props} />;
  },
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
      return tag ? { getColorSpace: async () => {
        if (tag.fail) throw new Error('probe failed');
        return tag;
      } } : null;
    }
    dispose() { disposedInputs.push(this.src); }
  },
  VideoSampleSink: class {
    // Each `next()` takes the next scripted step. An unscripted decoder behaves like mediabunny's
    // `samples(start)`: the frame active at `start` first, then one every half second.
    async *samples(start: number) {
      let unscripted = 0;
      for (;;) {
        decoderNextCalls += 1;
        const step = decoderSteps.shift() ?? { kind: 'sample', sample: fakeSample(start - 0.5 + 0.5 * unscripted++) };
        if (step.kind === 'hold') {
          await new Promise<void>((done) => { step.release = done; });
          continue;
        }
        if (step.kind === 'throw') throw new Error('decode failed');
        if (step.kind === 'done') return;
        yield step.sample;
      }
    }
  },
}));

// Every render of the player's video, with the frame callback the clip gave ReadinessVideo (the player's own
// ReadinessVideo wraps it in a function of its own, so the callback above is not the clip's).
const readinessFrameProps: unknown[] = [];

vi.mock('./ReadinessVideo.tsx', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./ReadinessVideo.tsx')>();
  return {
    ...actual,
    ReadinessVideo: (props: ComponentProps<typeof actual.ReadinessVideo>) => {
      readinessFrameProps.push(props.onVideoFrame);
      return <actual.ReadinessVideo {...props} />;
    },
  };
});

// A 4x2 I420 frame. `copyTo` packs only the visible area from the origin of each
// plane, although the sample's visibleRect is offset inside the coded frame.
const LUMA = [20, 40, 60, 80, 100, 120, 140, 160];
const CB = [90, 100, 110, 120];
const CR = [200, 210, 150, 160];

const fakeSample = (
  timestamp: number,
  overrides: Partial<Pick<FakeSample, 'format' | 'rotation' | 'copyTo'>> = {},
): FakeSample => {
  const sample: FakeSample = {
    timestamp,
    format: overrides.format ?? 'I420',
    rotation: overrides.rotation ?? 0,
    visibleRect: { left: 2, top: 1, width: 4, height: 2 },
    displayWidth: 4,
    displayHeight: 2,
    codedWidth: 4,
    codedHeight: 2,
    closeCount: 0,
    allocationSize: () => 16,
    copyTo: overrides.copyTo ?? (async (destination) => {
      new Uint8Array(destination).set([...LUMA, ...CB, ...CR]);
      return [{ offset: 0, stride: 4 }, { offset: 8, stride: 2 }, { offset: 12, stride: 2 }];
    }),
    close: () => { sample.closeCount += 1; },
    clone: () => fakeSample(timestamp, overrides),
  };
  everySample.push(sample);
  return sample;
};

const unclosed = (): FakeSample[] => everySample.filter((sample) => sample.closeCount === 0);

const drawnImages: unknown[] = [];
const drawnPixels: number[][] = [];
/** The canvas each `drawImage` drew on, in order. */
const drawnOnto: unknown[] = [];
/** `start` and `end` of every plane copy, in order. */
const copyEvents: string[] = [];

const advance = async (milliseconds: number): Promise<void> => {
  await act(async () => { await vi.advanceTimersByTimeAsync(milliseconds); });
};
/** Lets the current frame settle, so that the explicit paint is requested for it. */
const settle = (): Promise<void> => advance(EXPLICIT_PAINT_SETTLE_MS + 20);
/** Advances until `condition` holds (the fake clock does not run `waitFor`). */
const until = async (condition: () => boolean): Promise<void> => {
  for (let ticks = 0; ticks < 150 && !condition(); ticks += 1) await advance(20);
    expect(condition()).toBe(true);
};

const painted = (): HTMLElement => screen.getByTestId('explicit-paint');
const playerVideo = (): HTMLElement => screen.getByTestId('rendered-video');

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  vi.stubGlobal('ImageData', class {
    data: Uint8ClampedArray;
    width: number;
    height: number;
    constructor(dataOrWidth: number | Uint8ClampedArray, widthOrHeight: number, height?: number) {
      this.width = height === undefined ? dataOrWidth as number : widthOrHeight;
      this.height = height === undefined ? widthOrHeight : height;
      this.data = typeof dataOrWidth === 'number' ? new Uint8ClampedArray(this.width * this.height * 4) : dataOrWidth;
    }
  });
  openedInputs.length = 0;
  disposedInputs.length = 0;
  drawnImages.length = 0;
  drawnPixels.length = 0;
  drawnOnto.length = 0;
  noFirstFrame = false;
  drawnFirstFrame = undefined;
  copyEvents.length = 0;
  videoMounts.length = 0;
  videoUnmounts.length = 0;
  videoFrameProps.length = 0;
  readinessFrameProps.length = 0;
  latestVideoFrame = undefined;
  decoderSteps.length = 0;
  decoderNextCalls = 0;
  everySample.length = 0;
  for (const key of Object.keys(colourTags)) delete colourTags[key];
  colourTags[source('paint direct')] = { matrix: 'bt709', primaries: 'bt709', transfer: 'bt709', fullRange: false };
  currentFrame = 0;
  currentEnvironment = { isRendering: false, isClientSideRendering: false };
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement, type: string) {
    if (type !== '2d') return null;
    return {
      clearRect: vi.fn(),
      canvas: this,
      putImageData: vi.fn((image: ImageData) => { drawnPixels.push([...image.data]); }),
      drawImage: function (this: { canvas: HTMLCanvasElement }, image: unknown) {
        drawnImages.push(image);
        drawnOnto.push(this.canvas);
      },
    } as never;
  });
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const track: TrackDefinition = { id: 'V1', type: 'video' };
const clip = (src: string, type = 'video/mp4'): ResolvedTimelineClip => ({
  id: 'clip-1',
  clipType: 'media',
  track: 'V1',
  at: 0,
  hold: 1,
  assetEntry: { id: 'asset-1', type, src, resolution: '4x2' },
} as ResolvedTimelineClip);

const source = (name: string): string => `https://example.test/${name.replace(/\W+/g, '-')}.mp4`;
const TagProbe: FC<{ src: string; enabled?: boolean }> = ({ src, enabled = true }) => (
  <span data-testid="probe">{String(useBt709LimitedRangeTag(src, enabled))}</span>
);

const Surface: FC<{ src?: string; explicit?: boolean }> = ({ src = source('paint direct'), explicit = true }) => (
  <PreviewClipVideoSurface
    src={src}
    explicitBt709={explicit}
    playbackRate={1}
    trimBefore={0}
    trimAfter={undefined}
    mediaStyle={{ left: 1 }}
    renderVideo={(style) => <div data-testid="rendered-video" style={style} />}
  />
);

/** A retry policy with one retry pending for every clip. */
const retryPolicy = (markFrameReady: (clipId: string, src: string, token: number) => void) => ({
  enabled: true,
  failure: null,
  retryPending: false,
  retryTokenFor: () => 1,
  reportFailure: vi.fn(),
  retry: vi.fn(),
  markFrameReady,
  markRetryFailed: vi.fn(),
  syncActiveClips: vi.fn(),
});

describe('bt709 limited-range source detection', () => {
  it.each([
    ['bt709 limited range', { matrix: 'bt709', primaries: 'bt709', transfer: 'bt709', fullRange: false }, 'true'],
    ['bt709 full range', { matrix: 'bt709', primaries: 'bt709', transfer: 'bt709', fullRange: true }, 'false'],
    ['another matrix', { matrix: 'bt470bg', primaries: 'bt709', transfer: 'bt709', fullRange: false }, 'false'],
    ['untagged', {}, 'false'],
    ['no video track', null, 'false'],
  ])('reports %s as %s', async (name, tag, expected) => {
    colourTags[source(name)] = tag;
    render(<TagProbe src={source(name)} />);
    await until(() => screen.getByTestId('probe').textContent === expected);
  });

  it('does not open the source when the explicit paint is disabled', () => {
    colourTags[source('disabled')] = { matrix: 'bt709', fullRange: false };
    render(<TagProbe src={source('disabled')} enabled={false} />);
    expect(openedInputs).toEqual([]);
    expect(screen.getByTestId('probe').textContent).toBe('false');
  });

  it('opens the source once the player\'s video has drawn a frame, not before', async () => {
    const src = source('not drawn yet');
    colourTags[src] = { matrix: 'bt709', fullRange: false };
    // The player's video loads the same file when the clip mounts; the probe's request would hold that up.
    noFirstFrame = true;
    const view = render(<VisualClip clip={clip(src)} track={track} fps={30} />);
    await settle();
    await advance(1000);
    expect(openedInputs).toEqual([]);
    expect(screen.queryByTestId('explicit-paint')).toBeNull();
    act(() => { drawnFirstFrame?.(); });
    view.rerender(<VisualClip clip={clip(src)} track={track} fps={30} />);
    await settle();
    await until(() => screen.queryByTestId('explicit-paint')?.dataset.previewExplicitPaint === 'ready');
    expect(openedInputs).toEqual([src]);
    expect(videoMounts).toEqual([src]);
  });

  it('does not probe an image clip', async () => {
    const src = source('image');
    render(<VisualClip clip={clip(src, 'image/png')} track={track} fps={30} />);
    await advance(50);
    expect(openedInputs).toEqual([]);
    expect(screen.queryByTestId('explicit-paint')).toBeNull();
  });

  it('caches a failed probe so that a remount does not open the source again', async () => {
    const src = source('failing probe');
    colourTags[src] = { matrix: 'bt709', fullRange: false, fail: true };
    const first = render(<TagProbe src={src} />);
    await until(() => openedInputs.length === 1);
    first.unmount();
    render(<TagProbe src={src} />);
    await advance(50);
    expect(openedInputs).toEqual([src]);
    expect(screen.getByTestId('probe').textContent).toBe('false');
  });

  it('closes the probe input of a tagged source that no paint session takes', async () => {
    const src = source('unclaimed probe');
    colourTags[src] = { matrix: 'bt709', primaries: 'bt709', transfer: 'bt709', fullRange: false };
    const probe = render(<TagProbe src={src} />);
    await until(() => screen.getByTestId('probe').textContent === 'true');
    probe.unmount();
    expect(openedInputs).toEqual([src]);
    expect(disposedInputs).toEqual([src]);
  });

  it('reuses the probe input of a tagged source for its paint decoder', async () => {
    const src = source('paint reused input');
    colourTags[src] = { matrix: 'bt709', primaries: 'bt709', transfer: 'bt709', fullRange: false };
    const view = render(<VisualClip clip={clip(src)} track={track} fps={30} />);
    await settle();
    await until(() => screen.queryByTestId('explicit-paint')?.dataset.previewExplicitPaint === 'ready');
    // Once for the probe and the paint decoder together; the player's own open is not mediabunny's.
    expect(openedInputs).toEqual([src]);
    expect(disposedInputs).toEqual([]);
    view.unmount();
    expect(disposedInputs).toEqual([src]);
  });
});

describe('preview video paint path', () => {
  describe('the frame callback the player is given', () => {
    // The clip under a profiler that counts its commits.
    let commits = 0;
    const clipUnderProfiler = (
      <Profiler id="clip" onRender={() => { commits += 1; }}>
        <VisualClip clip={clip(source('frame callback'))} track={track} fps={30} />
      </Profiler>
    );
    const drawFrames = (count: number) => {
      act(() => { for (let index = 0; index < count; index += 1) latestVideoFrame?.({}); });
    };

    it('is the retry policy\'s own callback while rendering, and repeated frames change nothing', () => {
      commits = 0;
      currentEnvironment = { isRendering: true, isClientSideRendering: false };
      const markFrameReady = vi.fn();
      const view = render(
        <PreviewMediaFailurePolicyProvider policy={retryPolicy(markFrameReady) as never}>
          {clipUnderProfiler}
        </PreviewMediaFailurePolicyProvider>,
      );
      const rendered = videoFrameProps.at(-1);
      expect(typeof rendered).toBe('function');
      // The mock reports one frame when it mounts.
      markFrameReady.mockClear();
      drawFrames(2);
      expect(markFrameReady).toHaveBeenCalledTimes(2);
      expect(markFrameReady).toHaveBeenCalledWith('clip-1', source('frame callback'), 1);
      // No state of the clip changed, so the renderer has no reason to extract the frame again.
      expect(videoFrameProps.length).toBe(1);
      expect(videoFrameProps.at(-1)).toBe(rendered);
      expect(commits).toBe(1);
      view.unmount();
    });

    it('stays the same object while a retry is pending, and reports each frame to the latest policy', async () => {
      const first = vi.fn();
      const second = vi.fn();
      const firstView = (
        <PreviewMediaFailurePolicyProvider policy={retryPolicy(first) as never}>
          <VisualClip clip={clip(source('frame callback'))} track={track} fps={30} />
        </PreviewMediaFailurePolicyProvider>
      );
      const view = render(firstView);
      await settle();
      const callback = readinessFrameProps.at(-1);
      expect(typeof callback).toBe('function');
      // The parent renders again with another policy and another clip and track object.
      view.rerender(
        <PreviewMediaFailurePolicyProvider policy={retryPolicy(second) as never}>
          <VisualClip clip={{ ...clip(source('frame callback')), opacity: 0.5 }} track={{ ...track }} fps={30} />
        </PreviewMediaFailurePolicyProvider>,
      );
      await settle();
      first.mockClear();
      expect(readinessFrameProps.length).toBeGreaterThan(1);
      expect(readinessFrameProps.at(-1)).toBe(callback);
      act(() => { callback?.({}); });
      expect(first).not.toHaveBeenCalled();
      expect(second).toHaveBeenCalledTimes(1);
      expect(second).toHaveBeenCalledWith('clip-1', source('frame callback'), 1);
      // Another source gets another callback, which presents that source.
      const next = source('frame callback next');
      colourTags[next] = { matrix: 'bt709', primaries: 'bt709', transfer: 'bt709', fullRange: false };
      view.rerender(
        <PreviewMediaFailurePolicyProvider policy={retryPolicy(second) as never}>
          <VisualClip clip={clip(next)} track={track} fps={30} />
        </PreviewMediaFailurePolicyProvider>,
      );
      await until(() => screen.queryByTestId('explicit-paint')?.dataset.previewExplicitPaint === 'ready');
      expect(readinessFrameProps.at(-1)).not.toBe(callback);
      expect(openedInputs).toContain(next);
      view.unmount();
    });

    it('is nothing while rendering a clip that has no retry to report to', () => {
      currentEnvironment = { isRendering: true, isClientSideRendering: false };
      const view = render(clipUnderProfiler);
      expect(videoFrameProps.at(-1)).toBeUndefined();
      view.unmount();
    });

    it('stays the same object, and the clip does not commit again, for repeated frames of one source', async () => {
      const markFrameReady = vi.fn();
      const view = render(
        <PreviewMediaFailurePolicyProvider policy={retryPolicy(markFrameReady) as never}>
          {clipUnderProfiler}
        </PreviewMediaFailurePolicyProvider>,
      );
      await settle();
      const first = videoFrameProps.at(-1);
      const rendered = commits;
      markFrameReady.mockClear();
      drawFrames(3);
      await settle();
      // Every frame is still reported to the retry policy.
      expect(markFrameReady).toHaveBeenCalledTimes(3);
      expect(videoFrameProps.at(-1)).toBe(first);
      expect(commits).toBe(rendered);
      view.unmount();
    });
  });

  describe('the clip\'s hooks across its early returns', () => {
    // A clip stays mounted under `key={clip.id}` while the registry gains or loses its asset.
    const withoutAsset = (src: string): ResolvedTimelineClip =>
      ({ ...clip(src), assetEntry: undefined }) as unknown as ResolvedTimelineClip;
    const src = source('late asset');

    it.each([
      ['the preview', { isRendering: false, isClientSideRendering: false }],
      ['a render', { isRendering: true, isClientSideRendering: false }],
    ])('renders from no asset to an asset and back, in %s, without changing its hook count', (_name, environment) => {
      currentEnvironment = environment;
      const view = render(<VisualClip clip={withoutAsset(src)} track={track} fps={30} />);
      expect(screen.getByTestId('missing-asset-placeholder')).toBeTruthy();
      expect(() => view.rerender(<VisualClip clip={clip(src)} track={track} fps={30} />)).not.toThrow();
      expect(screen.queryByTestId('missing-asset-placeholder')).toBeNull();
      expect(screen.getByTestId('video-asset').getAttribute('data-src')).toBe(src);
      expect(() => view.rerender(<VisualClip clip={withoutAsset(src)} track={track} fps={30} />)).not.toThrow();
      expect(screen.getByTestId('missing-asset-placeholder')).toBeTruthy();
      view.unmount();
    });

    it('renders from an empty source to a real one and back without changing its hook count', () => {
      const view = render(<VisualClip clip={clip('')} track={track} fps={30} />);
      expect(screen.getByTestId('missing-asset-placeholder')).toBeTruthy();
      expect(() => view.rerender(<VisualClip clip={clip(src)} track={track} fps={30} />)).not.toThrow();
      expect(screen.getByTestId('video-asset').getAttribute('data-src')).toBe(src);
      expect(() => view.rerender(<VisualClip clip={clip('')} track={track} fps={30} />)).not.toThrow();
      expect(screen.getByTestId('missing-asset-placeholder')).toBeTruthy();
      view.unmount();
    });
  });

  it('covers the media player video with the explicit paint for a bt709 limited-range source', async () => {
    const src = source('paint tv');
    colourTags[src] = { matrix: 'bt709', primaries: 'bt709', transfer: 'bt709', fullRange: false };
    render(<VisualClip clip={clip(src)} track={track} fps={30} />);
    await settle();
    await until(() => screen.queryByTestId('explicit-paint') !== null);
    const paint = screen.getByTestId('explicit-paint');
    await until(() => paint.dataset.previewExplicitPaint === 'ready');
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
    await until(() => openedInputs.length === 1);
    await settle();
    const video = screen.getByTestId('video-asset');
    expect(video.style.opacity).toBe('');
    expect(screen.queryByTestId('explicit-paint')).toBeNull();
    expect(drawnImages).toEqual([]);
  });

  it('keeps the browser paint while rendering', async () => {
    currentEnvironment = { isRendering: true, isClientSideRendering: false };
    const src = source('paint rendering');
    colourTags[src] = { matrix: 'bt709', fullRange: false };
    render(<VisualClip clip={clip(src)} track={track} fps={30} />);
    await settle();
    expect(openedInputs).toEqual([]);
    expect(screen.queryByTestId('explicit-paint')).toBeNull();
    expect(screen.getByTestId('video-asset').style.opacity).toBe('');
  });

  it('leaves the media player video visible until the explicit frame is ready', async () => {
    render(<Surface />);
    expect(playerVideo().style.opacity).toBe('');
    expect(painted().dataset.previewExplicitPaint).toBe('pending');
    await settle();
    await until(() => painted().dataset.previewExplicitPaint === 'ready');
    expect(playerVideo().style.opacity).toBe('0');
  });

  it('shows the explicit paint only while it is the frame that is current', async () => {
    const { rerender } = render(<Surface />);
    await settle();
    await until(() => painted().dataset.previewExplicitPaint === 'ready');
    expect(painted().dataset.previewExplicitPaintFrame).toBe('0');
    expect(painted().style.opacity).toBe('1');

    // The frame changes: the player's own video shows at once, never the previous explicit frame.
    currentFrame = 1;
    rerender(<Surface />);
    expect(painted().dataset.previewExplicitPaint).toBe('pending');
    expect(painted().dataset.previewExplicitPaintFrame).toBeUndefined();
    expect(painted().style.opacity).toBe('0');
    expect(playerVideo().style.opacity).toBe('');
    expect(drawnImages).toHaveLength(1);

    await settle();
    await until(() => painted().dataset.previewExplicitPaint === 'ready');
    expect(painted().dataset.previewExplicitPaintFrame).toBe('1');

    // Back on an earlier frame the browser's paint shows until that frame has been painted again.
    currentFrame = 0;
    rerender(<Surface />);
    expect(painted().dataset.previewExplicitPaint).toBe('pending');
    expect(playerVideo().style.opacity).toBe('');
    await settle();
    await until(() => painted().dataset.previewExplicitPaint === 'ready');
    expect(painted().dataset.previewExplicitPaintFrame).toBe('0');
  });

  it('leaves playback to the browser paint and paints once the frame has settled', async () => {
    const { rerender } = render(<Surface />);
    // Frames change faster than the settle time, as they do while the preview plays.
    for (let frame = 1; frame <= 6; frame += 1) {
      await advance(100);
      currentFrame = frame;
      rerender(<Surface />);
      expect(painted().dataset.previewExplicitPaint).toBe('pending');
      expect(painted().style.opacity).toBe('0');
      expect(playerVideo().style.opacity).toBe('');
    }
    expect(decoderNextCalls).toBe(0);
    expect(openedInputs).toEqual([source('paint direct')]);

    await settle();
    await until(() => painted().dataset.previewExplicitPaint === 'ready');
    expect(painted().dataset.previewExplicitPaintFrame).toBe('6');
    expect(playerVideo().style.opacity).toBe('0');
  });

  it('paints the visible area from the start of the copied planes', async () => {
    render(<Surface />);
    await settle();
    await until(() => painted().dataset.previewExplicitPaint === 'ready');
    const pixels = drawnPixels.at(-1)!;
    for (let row = 0; row < 2; row += 1) {
      for (let column = 0; column < 4; column += 1) {
        const chroma = (row >> 1) * 2 + (column >> 1);
        expect(pixels.slice((row * 4 + column) * 4, (row * 4 + column) * 4 + 4)).toEqual([
          ...bt709LimitedRangeRgb(LUMA[row * 4 + column], CB[chroma], CR[chroma]),
          255,
        ]);
      }
    }
  });

  it('sits under the player video, so that the player paints over it', () => {
    render(<Surface />);
    const paint = painted();
    expect(paint.nextElementSibling).toBe(playerVideo());
  });
});

describe('decoded samples', () => {
  it.each([
    ['not I420', { format: 'NV12' }],
    ['rotated', { rotation: 90 }],
  ] as const)('closes a sample that is %s and leaves the browser paint', async (name, overrides) => {
    const sample = fakeSample(-0.5, overrides);
    decoderSteps.push({ kind: 'sample', sample }, { kind: 'done' });
    const view = render(<Surface />);
    await settle();
    await until(() => painted().dataset.previewExplicitPaint === 'pending' && drawnImages.length === 0 && unclosed().length === 1);
    // The decoder's sample stays with the session (it is the frame at this time); the copy handed to the paint is closed.
    expect(unclosed()).toEqual([sample]);
    expect(everySample.at(-1)!.closeCount).toBe(1);
    expect(playerVideo().style.opacity).toBe('');
    view.unmount();
    expect(unclosed()).toEqual([]);
  });

  it('closes a sample whose planes cannot be copied', async () => {
    const sample = fakeSample(-0.5, { copyTo: async () => { throw new Error('copy failed'); } });
    decoderSteps.push({ kind: 'sample', sample }, { kind: 'done' });
    const view = render(<Surface />);
    await settle();
    await until(() => unclosed().length === 1);
    expect(everySample.at(-1)!.closeCount).toBe(1);
    expect(painted().dataset.previewExplicitPaint).toBe('pending');
    expect(playerVideo().style.opacity).toBe('');
    view.unmount();
    expect(unclosed()).toEqual([]);
  });

  it('closes every sample when a request overlaps another', async () => {
    const hold: DecoderStep = { kind: 'hold' };
    const atTheTime = fakeSample(-0.02);
    const afterIt = fakeSample(0.04);
    decoderSteps.push(hold, { kind: 'sample', sample: atTheTime }, { kind: 'sample', sample: afterIt });
    const view = render(<Surface />);
    await settle();
    await until(() => hold.release !== undefined);

    // A second frame settles while the first request is still decoding.
    currentFrame = 1;
    view.rerender(<Surface />);
    await settle();
    expect(decoderNextCalls).toBe(1);

    hold.release!();
    await advance(20);
    // Both requests have been answered with a copy of the frame at their time, and both copies are closed: the first
    // because its frame is no longer current, the second after it was painted. Only the session's own two samples
    // (the frame it is showing and the one after it) remain open, and they close with the session.
    await until(() => painted().dataset.previewExplicitPaint === 'ready');
    expect(painted().dataset.previewExplicitPaintFrame).toBe('1');
    expect(decoderNextCalls).toBe(3);
    expect(unclosed()).toEqual([atTheTime, afterIt]);
    view.unmount();
    expect(unclosed()).toEqual([]);
  });

  it('closes the sample that finishes decoding after the clip was disposed', async () => {
    const hold: DecoderStep = { kind: 'hold' };
    const late = fakeSample(0.04);
    decoderSteps.push(hold, { kind: 'sample', sample: late });
    const view = render(<Surface />);
    await settle();
    await until(() => hold.release !== undefined);
    view.unmount();
    hold.release!();
    await advance(20);
    expect(late.closeCount).toBe(1);
    expect(decoderNextCalls).toBe(2);
  });

  it('closes every sample of a painted clip, its held clone included, when it unmounts', async () => {
    const view = render(<Surface />);
    await settle();
    await until(() => painted().dataset.previewExplicitPaint === 'ready');
    view.unmount();
    expect(everySample.length).toBeGreaterThan(1);
    expect(unclosed()).toEqual([]);
  });
});

describe('the player video element and the canvas', () => {
  it('keeps the same player video element when the tag resolves', async () => {
    const src = source('remount');
    colourTags[src] = { matrix: 'bt709', fullRange: false };
    render(<VisualClip clip={clip(src)} track={track} fps={30} />);
    const before = screen.getByTestId('video-asset');
    await settle();
    await until(() => screen.queryByTestId('explicit-paint')?.dataset.previewExplicitPaint === 'ready');
    expect(screen.getByTestId('video-asset')).toBe(before);
    // Mounted once, as on the path without the explicit paint; a remount would load the source again.
    expect(videoMounts).toEqual([src]);
    expect(videoUnmounts).toEqual([]);
  });

  it('remounts the player video no more than the base path does on a source change', async () => {
    const first = source('change tagged a');
    const second = source('change tagged b');
    colourTags[first] = { matrix: 'bt709', fullRange: false };
    colourTags[second] = { matrix: 'bt709', fullRange: false };
    const view = render(<VisualClip clip={clip(first)} track={track} fps={30} />);
    await settle();
    await until(() => screen.queryByTestId('explicit-paint')?.dataset.previewExplicitPaint === 'ready');
    const before = videoMounts.length;
    const removedBefore = videoUnmounts.length;
    view.rerender(<VisualClip clip={clip(second)} track={track} fps={30} />);
    await settle();
    await until(() => screen.queryByTestId('explicit-paint')?.dataset.previewExplicitPaint === 'ready');
    const tagged = { mounted: videoMounts.length - before, removed: videoUnmounts.length - removedBefore };

    // The same change between two untagged sources, which never render the canvas.
    const plain = source('change plain a');
    const plainNext = source('change plain b');
    colourTags[plain] = {};
    colourTags[plainNext] = {};
    const base = render(<VisualClip clip={clip(plain)} track={track} fps={30} />);
    await settle();
    const baseBefore = videoMounts.length;
    const baseRemovedBefore = videoUnmounts.length;
    base.rerender(<VisualClip clip={clip(plainNext)} track={track} fps={30} />);
    await settle();
    await advance(100);
    expect(tagged.mounted).toBe(videoMounts.length - baseBefore);
    expect(tagged.removed).toBe(videoUnmounts.length - baseRemovedBefore);
    expect(tagged.removed).toBeGreaterThan(0);
  });

  it('keeps the player video element while the explicit paint is switched off and on', async () => {
    const view = render(<Surface />);
    const before = playerVideo();
    await settle();
    await until(() => painted().dataset.previewExplicitPaint === 'ready');
    const firstCanvas = painted();
    view.rerender(<Surface explicit={false} />);
    expect(playerVideo()).toBe(before);
    expect(screen.queryByTestId('explicit-paint')).toBeNull();
    view.rerender(<Surface />);
    expect(playerVideo()).toBe(before);
    expect(painted()).not.toBe(firstCanvas);
  });

  it('paints on the canvas that is mounted after the explicit paint was switched off', async () => {
    const view = render(<Surface />);
    await settle();
    await until(() => painted().dataset.previewExplicitPaint === 'ready');
    view.rerender(<Surface explicit={false} />);
    view.rerender(<Surface />);
    await settle();
    await until(() => painted().dataset.previewExplicitPaint === 'ready');
    // The paint went to the canvas now on screen, not to the context of the one that was removed.
    expect(drawnOnto.at(-1)).toBe(painted());
    expect(painted().style.opacity).toBe('1');
  });
});

describe('paint requests', () => {
  it('closes the frames of the abandoned position after a jump and after a seek backwards', async () => {
    const before = [fakeSample(-0.5), fakeSample(0.5)];
    decoderSteps.push(...before.map((sample) => ({ kind: 'sample', sample })));
    const view = render(<Surface />);
    await settle();
    await until(() => painted().dataset.previewExplicitPaint === 'ready');
    expect(unclosed()).toEqual(before);

    // A jump of two seconds: the decoder restarts there and the old frames are not kept.
    const afterTheJump = [fakeSample(1.5), fakeSample(2.5)];
    decoderSteps.push(...afterTheJump.map((sample) => ({ kind: 'sample', sample })));
    currentFrame = 60;
    view.rerender(<Surface />);
    await settle();
    await until(() => painted().dataset.previewExplicitPaint === 'ready');
    expect(painted().dataset.previewExplicitPaintFrame).toBe('60');
    expect(before.map((sample) => sample.closeCount)).toEqual([1, 1]);
    expect(unclosed()).toEqual(afterTheJump);

    // Backwards: the same.
    const afterTheSeek = [fakeSample(-0.5), fakeSample(0.5)];
    decoderSteps.push(...afterTheSeek.map((sample) => ({ kind: 'sample', sample })));
    currentFrame = 0;
    view.rerender(<Surface />);
    await settle();
    await until(() => painted().dataset.previewExplicitPaint === 'ready');
    expect(painted().dataset.previewExplicitPaintFrame).toBe('0');
    expect(afterTheJump.map((sample) => sample.closeCount)).toEqual([1, 1]);
    expect(unclosed()).toEqual(afterTheSeek);
    view.unmount();
    expect(unclosed()).toEqual([]);
  });

  it('does not decode for a request that was superseded while it waited', async () => {
    const firstHold: DecoderStep = { kind: 'hold' };
    const secondHold: DecoderStep = { kind: 'hold' };
    const early = fakeSample(-0.9);
    const atTheFrame = fakeSample(0.04);
    const afterIt = fakeSample(5);
    decoderSteps.push(firstHold, { kind: 'sample', sample: early }, secondHold, { kind: 'sample', sample: atTheFrame }, { kind: 'sample', sample: afterIt });
    const view = render(<Surface />);
    await settle();
    await until(() => firstHold.release !== undefined);
    firstHold.release!();
    await until(() => secondHold.release !== undefined);
    expect(decoderNextCalls).toBe(3);

    // Two more frames settle while the first request is still decoding; the first of them is then superseded.
    currentFrame = 15;
    view.rerender(<Surface />);
    await settle();
    currentFrame = 2;
    view.rerender(<Surface />);
    await settle();
    secondHold.release!();
    await until(() => painted().dataset.previewExplicitPaint === 'ready');
    expect(painted().dataset.previewExplicitPaintFrame).toBe('2');
    // The first request's own decode, which was already running, and one more pull for the frame that is current.
    expect(decoderNextCalls).toBe(5);
    expect(unclosed()).toEqual([atTheFrame, afterIt]);
    view.unmount();
    expect(unclosed()).toEqual([]);
  });

  it('tries the decoder again on a later frame after a decode error', async () => {
    decoderSteps.push({ kind: 'sample', sample: fakeSample(-0.5) }, { kind: 'sample', sample: fakeSample(0.5) });
    const view = render(<Surface />);
    await settle();
    await until(() => painted().dataset.previewExplicitPaint === 'ready');

    decoderSteps.push({ kind: 'throw' });
    currentFrame = 30;
    view.rerender(<Surface />);
    await settle();
    await advance(100);
    expect(painted().dataset.previewExplicitPaint).toBe('pending');
    expect(playerVideo().style.opacity).toBe('');

    // The request at the next frame starts the decoder again at its own time.
    const shown = fakeSample(1.0);
    const held = fakeSample(2.0);
    decoderSteps.push({ kind: 'sample', sample: shown }, { kind: 'sample', sample: held });
    currentFrame = 31;
    view.rerender(<Surface />);
    await settle();
    await until(() => painted().dataset.previewExplicitPaint === 'ready');
    expect(painted().dataset.previewExplicitPaintFrame).toBe('31');
    view.unmount();
    expect(unclosed()).toEqual([]);
  });

  it('copies the planes of one paint at a time', async () => {
    let releaseCopy: (() => void) | null = null;
    const slow = fakeSample(-0.5, { copyTo: async (destination) => {
      copyEvents.push('start 1');
      await new Promise<void>((done) => { releaseCopy = done; });
      new Uint8Array(destination).set([...LUMA, ...CB, ...CR]);
      copyEvents.push('end 1');
      return [{ offset: 0, stride: 4 }, { offset: 8, stride: 2 }, { offset: 12, stride: 2 }];
    } });
    const second = fakeSample(1.0, { copyTo: async (destination) => {
      copyEvents.push('start 2');
      new Uint8Array(destination).set([...LUMA, ...CB, ...CR]);
      copyEvents.push('end 2');
      return [{ offset: 0, stride: 4 }, { offset: 8, stride: 2 }, { offset: 12, stride: 2 }];
    } });
    const plain = (timestamp: number) => ({ kind: 'sample', sample: fakeSample(timestamp) } as DecoderStep);
    // The frame after the slow one is kept for the next request, which then lands on `second`.
    decoderSteps.push({ kind: 'sample', sample: slow }, plain(0.5), { kind: 'sample', sample: second }, plain(1.5));
    const view = render(<Surface />);
    await settle();
    await until(() => releaseCopy !== null);
    // A second frame settles while the first paint's copy is still being written into the shared buffer.
    currentFrame = 30;
    view.rerender(<Surface />);
    await settle();
    await advance(100);
    expect(copyEvents).toEqual(['start 1']);
    releaseCopy!();
    await until(() => painted().dataset.previewExplicitPaint === 'ready');
    expect(painted().dataset.previewExplicitPaintFrame).toBe('30');
    expect(copyEvents).toEqual(['start 1', 'end 1', 'start 2', 'end 2']);
    view.unmount();
    expect(unclosed()).toEqual([]);
  });
});
