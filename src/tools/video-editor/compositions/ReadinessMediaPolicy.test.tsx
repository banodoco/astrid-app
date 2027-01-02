import React, {useEffect} from 'react';
import {act, cleanup, fireEvent, render, screen} from '@testing-library/react';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {ReadinessImage} from '@astrid/packs/rendering/shared/readiness-image';
import {ReadinessVideo} from './ReadinessVideo.tsx';
import {PreviewDecoderLoadError, PublicPreviewMediaFailureProvider} from './PreviewMediaFailureContext.tsx';

const state = vi.hoisted(() => ({environment: {isRendering: false, isClientSideRendering: false}, timelineFrame: 0, imageProps: {} as any,
  videoProps: {} as any, unmounted: vi.fn(), throwVideo: false, unblock: vi.fn()}));
vi.mock('remotion', () => ({
  useRemotionEnvironment: () => state.environment,
  useBufferState: () => ({delayPlayback: () => ({unblock: state.unblock})}),
  Internals: {useTimelinePosition: () => state.timelineFrame},
  OffthreadVideo: (props: any) => {state.videoProps = props; return <video data-testid="managed-playback" />;},
  Img: (props: any) => {state.imageProps = props; return <img alt="owned still" src={props.src} onError={props.onError} />;},
}));
vi.mock('@remotion/media', () => ({Video: (props: any) => {
  state.videoProps = props;
  useEffect(() => () => {state.unmounted();}, []);
  if (state.throwVideo) throw new Error('Video decoder failed');
  return <div data-testid="native-video"><button onClick={() => props.fallbackOffthreadVideoProps?.onError?.(new Error('404'))}>Fail native fallback</button></div>;
}}));
beforeEach(() => {vi.useFakeTimers();});
afterEach(() => {cleanup(); state.environment = {isRendering: false, isClientSideRendering: false}; state.timelineFrame = 0; state.throwVideo = false; vi.clearAllMocks(); vi.useRealTimers();});

describe('owned media preview and export policy', () => {
  it.each([true, false])('waits for one transfer and requires an actual frame with native preference %s', async preferNativeVideo => {
    let finish!: (url: string) => void;
    const ready = new Promise<string>(resolve => { finish = resolve; });
    const view = render(
      <PublicPreviewMediaFailureProvider enabled preferNativeVideo={preferNativeVideo} openingVideo={{source: '/movie.mp4', ready}}>
        <ReadinessVideo clipId="video" src="/movie.mp4" trimBefore={15} trimAfter={55} />
      </PublicPreviewMediaFailureProvider>,
    );
    expect(screen.queryByTestId('managed-playback')).toBeNull();
    expect(screen.queryByTestId('native-video')).toBeNull();
    expect(state.unblock).not.toHaveBeenCalled();
    await act(async () => { finish('blob:opening'); await ready; });
    expect(state.unblock).toHaveBeenCalledOnce();
    expect(state.videoProps).toMatchObject({src: 'blob:opening', trimBefore: 15, trimAfter: 55});
    const marker = view.container.querySelector('[data-preview-media-src="/movie.mp4"]');
    expect(marker).toHaveAttribute('data-preview-decoded-frame', 'false');
    act(() => state.videoProps.onVideoFrame({}));
    expect(marker).toHaveAttribute('data-preview-presented-frame', '0');
  });

  it('lets a failed transfer retry at the original URL and releases buffering', async () => {
    const onError = vi.fn();
    const ready = Promise.resolve(null);
    render(
      <PublicPreviewMediaFailureProvider enabled openingVideo={{source: '/movie.mp4', ready}}>
        <ReadinessVideo clipId="video" src="/movie.mp4" onError={onError} />
      </PublicPreviewMediaFailureProvider>,
    );
    await act(async () => { await ready; });
    expect(onError).toHaveBeenCalledOnce();
    expect(state.unblock).toHaveBeenCalledOnce();
    fireEvent.click(screen.getByRole('button', {name: 'Retry video'}));
    expect(state.videoProps.src).toBe('/movie.mp4');
  });

  it('reuses an intact opening after a script error but discards it after a media error', async () => {
    const onError = vi.fn();
    const opening = {source: '/movie.mp4', ready: Promise.resolve('blob:opening')};
    render(
      <PublicPreviewMediaFailureProvider enabled openingVideo={opening}>
        <ReadinessVideo clipId="video" src="/movie.mp4" onError={onError} />
      </PublicPreviewMediaFailureProvider>,
    );
    await act(async () => { await opening.ready; });
    expect(state.videoProps.src).toBe('blob:opening');
    act(() => state.videoProps.onError(new PreviewDecoderLoadError(new Error('missing script'))));
    fireEvent.click(screen.getByRole('button', {name: 'Retry video'}));
    expect(state.videoProps.src).toBe('blob:opening');
    act(() => state.videoProps.onError(new Error('bad media')));
    fireEvent.click(screen.getByRole('button', {name: 'Retry video'}));
    expect(state.videoProps.src).toBe('/movie.mp4');
  });

  it('does not delay a seek to another clip or report a stale transfer error', async () => {
    const onError = vi.fn();
    let fail!: (url: null) => void;
    const ready = new Promise<null>(resolve => { fail = resolve; });
    const preview = (src: string) => (
      <PublicPreviewMediaFailureProvider enabled openingVideo={{source: '/movie.mp4', ready}}>
        <ReadinessVideo clipId="video" src={src} onError={onError} />
      </PublicPreviewMediaFailureProvider>
    );
    const view = render(preview('/movie.mp4'));
    view.rerender(preview('/replacement.mp4'));
    expect(state.unblock).toHaveBeenCalledOnce();
    expect(state.videoProps.src).toBe('/replacement.mp4');
    await act(async () => { fail(null); await ready; });
    expect(onError).not.toHaveBeenCalled();
  });

  it('uses the public native path without claiming readiness early and preserves retry and trims', () => {
    const renderPreview = (allow: boolean) => (
      <PublicPreviewMediaFailureProvider enabled preferNativeVideo>
        <ReadinessVideo clipId="video" src="/movie.mp4" trimBefore={15} trimAfter={55}
          muted playbackRate={0.75} disallowFallbackToOffthreadVideo={!allow} />
      </PublicPreviewMediaFailureProvider>
    );
    const view = render(renderPreview(true));
    expect(screen.getByTestId('managed-playback')).toBeInTheDocument();
    expect(state.videoProps).toMatchObject({src: '/movie.mp4', trimBefore: 15, trimAfter: 55, muted: true, playbackRate: 0.75});
    expect(view.container.querySelector('[data-preview-decoded-frame="true"]')).toBeNull();
    act(() => state.videoProps.onVideoFrame({}));
    expect(view.container.querySelector('[data-preview-presented-frame="0"]')).not.toBeNull();
    act(() => state.videoProps.onError(new Error('decode failure')));
    expect(screen.queryByTestId('managed-playback')).toBeNull();
    fireEvent.click(screen.getByRole('button', {name: 'Retry video'}));
    expect(view.container.querySelector('[data-preview-decoded-frame="true"]')).toBeNull();
    view.rerender(renderPreview(false));
    expect(screen.queryByTestId('managed-playback')).toBeNull();
    expect(screen.getByTestId('native-video')).toBeInTheDocument();
  });

  it('allows Play on metadata-only native preloads and holds later buffering once the clip can play', () => {
    const onLoadedMetadata = vi.fn();
    const onCanPlay = vi.fn();
    render(
      <PublicPreviewMediaFailureProvider enabled preferNativeVideo>
        <ReadinessVideo clipId="video" src="/movie.mp4" onLoadedMetadata={onLoadedMetadata} onCanPlay={onCanPlay} />
      </PublicPreviewMediaFailureProvider>
    );
    const video = screen.getByTestId('managed-playback') as HTMLVideoElement;
    Object.defineProperty(video, 'readyState', {value: HTMLMediaElement.HAVE_METADATA, configurable: true});
    video.preload = 'auto';
    act(() => state.videoProps.onLoadedMetadata?.({currentTarget: video}));
    expect(state.videoProps.pauseWhenBuffering).toBe(true);
    video.preload = 'metadata';
    act(() => state.videoProps.onLoadedMetadata?.({currentTarget: video}));
    expect(state.videoProps.pauseWhenBuffering).toBe(false);
    expect(onLoadedMetadata).toHaveBeenCalledTimes(2);
    Object.defineProperty(video, 'readyState', {value: HTMLMediaElement.HAVE_FUTURE_DATA});
    act(() => state.videoProps.onCanPlay?.({currentTarget: video}));
    expect(state.videoProps.pauseWhenBuffering).toBe(true);
    expect(onCanPlay).toHaveBeenCalledOnce();
  });

  it('releases a native wait when WebKit keeps playing without canplay and holds the next real stall', () => {
    const onWaiting = vi.fn();
    const onTimeUpdate = vi.fn();
    render(
      <PublicPreviewMediaFailureProvider enabled preferNativeVideo>
        <ReadinessVideo clipId="video" src="/movie.mp4" onWaiting={onWaiting} onTimeUpdate={onTimeUpdate} />
      </PublicPreviewMediaFailureProvider>
    );
    const video = screen.getByTestId('managed-playback') as HTMLVideoElement;
    Object.defineProperties(video, {
      paused: {value: false},
      readyState: {value: HTMLMediaElement.HAVE_CURRENT_DATA},
      seeking: {value: false, configurable: true},
    });
    const event = {currentTarget: video};
    act(() => state.videoProps.onWaiting?.(event));
    act(() => state.videoProps.onTimeUpdate(event));
    expect(state.videoProps.pauseWhenBuffering).toBe(true);
    Object.defineProperty(video, 'seeking', {value: true});
    video.currentTime = 0.8;
    act(() => state.videoProps.onTimeUpdate(event));
    expect(state.videoProps.pauseWhenBuffering).toBe(true);
    Object.defineProperty(video, 'seeking', {value: false});
    video.currentTime = 1.1;
    act(() => state.videoProps.onTimeUpdate(event));
    expect(state.videoProps.pauseWhenBuffering).toBe(false);
    act(() => state.videoProps.onWaiting?.(event));
    expect(state.videoProps.pauseWhenBuffering).toBe(true);
    expect(onWaiting).toHaveBeenCalledTimes(2);
    expect(onTimeUpdate).toHaveBeenCalledTimes(3);
  });

  it('keeps the native frame subscription across playhead ticks and waits for pictures on load and seek', () => {
    const first = vi.fn();
    const next = vi.fn();
    const preview = (onVideoFrame: (frame: CanvasImageSource) => void) => (
      <PublicPreviewMediaFailureProvider enabled preferNativeVideo>
        <ReadinessVideo clipId="video" src="/movie.mp4" onVideoFrame={onVideoFrame} />
      </PublicPreviewMediaFailureProvider>
    );
    const view = render(preview(first));
    const video = screen.getByTestId('managed-playback');
    const marker = view.container.querySelector('[data-preview-media-src]');
    const {onVideoFrame} = state.videoProps;
    // Remotion invokes the callback once upon subscribing, even with no picture.
    act(() => onVideoFrame(video));
    expect(marker).toHaveAttribute('data-preview-decoded-frame', 'false');
    expect(first).not.toHaveBeenCalled();
    Object.defineProperty(video, 'readyState', {value: HTMLMediaElement.HAVE_CURRENT_DATA});
    act(() => onVideoFrame(video));
    expect(marker).toHaveAttribute('data-preview-presented-frame', '0');
    expect(first).toHaveBeenCalledOnce();
    state.timelineFrame = 72;
    view.rerender(preview(next));
    expect(state.videoProps.onVideoFrame).toBe(onVideoFrame);
    Object.defineProperty(video, 'seeking', {value: true, configurable: true});
    act(() => onVideoFrame(video));
    expect(marker).toHaveAttribute('data-preview-presented-frame', '0');
    expect(next).not.toHaveBeenCalled();
    Object.defineProperty(video, 'seeking', {value: false});
    // A paused or hidden native video may not run a frame callback until Play.
    act(() => state.videoProps.onSeeked({currentTarget: video}));
    expect(marker).toHaveAttribute('data-preview-presented-frame', '72');
    const metadata = {mediaTime: 2.4};
    act(() => onVideoFrame(video, 100, metadata));
    expect(next).toHaveBeenCalledExactlyOnceWith(video, 100, metadata);
    expect(first).toHaveBeenCalledOnce();
  });

  it('updates decoded-frame evidence without rendering the decoder a second time', () => {
    const view = render(<ReadinessVideo clipId="video" src="/movie.mp4" />);
    const props = state.videoProps;
    act(() => props.onVideoFrame({}));
    expect(view.container.querySelector('[data-preview-presented-frame="0"]')).toBeInTheDocument();
    expect(state.videoProps).toBe(props);
  });

  it('reports readiness only after a decoded frame, resets it on source change, and forwards the callback', () => {
    const onVideoFrame = vi.fn();
    const view = render(<ReadinessVideo clipId="video" src="/movie.mp4" onVideoFrame={onVideoFrame} />);
    expect(view.container.querySelector('[data-preview-decoded-frame="true"]')).toBeNull();
    const frame = {};
    act(() => state.videoProps.onVideoFrame(frame));
    expect(view.container.querySelector('[data-preview-decoded-frame="true"]')).not.toBeNull();
    expect(onVideoFrame).toHaveBeenCalledWith(frame);
    view.rerender(<ReadinessVideo clipId="video" src="/replacement.mp4" />);
    expect(view.container.querySelector('[data-preview-decoded-frame="true"]')).toBeNull();
    fireEvent.click(screen.getByText('Fail native fallback'));
    expect(view.container.querySelector('[data-preview-decoded-frame="true"]')).toBeNull();
  });

  it('reports the player frame that was current when the decoder drew, and clears it with the frame on a failure', () => {
    const view = render(<ReadinessVideo clipId="video" src="/movie.mp4" />);
    const presented = () => view.container.querySelector('[data-preview-media-src="/movie.mp4"]')?.getAttribute('data-preview-presented-frame') ?? null;
    expect(presented()).toBeNull();
    state.timelineFrame = 90;
    view.rerender(<ReadinessVideo clipId="video" src="/movie.mp4" />);
    expect(presented(), 'the playhead moving alone presents nothing').toBeNull();
    act(() => state.videoProps.onVideoFrame({}));
    expect(presented()).toBe('90');
    state.timelineFrame = 150;
    view.rerender(<ReadinessVideo clipId="video" src="/movie.mp4" />);
    expect(presented(), 'the frame on screen stays 90 until the decoder draws the next one').toBe('90');
    act(() => state.videoProps.onVideoFrame({}));
    expect(presented()).toBe('150');
    fireEvent.click(screen.getByText('Fail native fallback'));
    expect(view.container.querySelector('[data-preview-presented-frame]')).toBeNull();
  });

  it.each(['isRendering', 'isClientSideRendering'] as const)('retains strict native image/video errors during %s', (environmentKey) => {
    state.environment[environmentKey] = true;
    render(<><ReadinessImage src="/still.png" mediaId="still" /><ReadinessVideo clipId="video" src="/movie.mp4" /></>);
    expect(state.imageProps.pauseWhenLoading).toBe(true);
    expect(state.imageProps.onError).toBeUndefined();
    expect(state.imageProps.mediaId).toBeUndefined();
    expect(state.videoProps.fallbackOffthreadVideoProps?.onError).toBeUndefined();
    expect(screen.queryByTestId('preview-media-error')).toBeNull();
    expect(screen.queryByTestId('preview-media-loading')).toBeNull();
  });

  it('distinguishes a failed image from loading and resets failure for a changed source', () => {
    const view = render(<ReadinessImage src="/still.png" mediaId="still" />);
    act(() => {vi.advanceTimersByTime(150);});
    expect(screen.getByTestId('preview-media-loading')).toHaveAttribute('data-clip-id', 'still');
    fireEvent.error(screen.getByAltText('owned still'));
    expect(screen.queryByTestId('preview-media-loading')).toBeNull();
    expect(screen.getByTestId('preview-media-error')).toHaveTextContent('Image failed to load');
    view.rerender(<ReadinessImage src="/replacement.png" mediaId="still" />);
    act(() => {vi.advanceTimersByTime(150);});
    expect(screen.queryByTestId('preview-media-error')).toBeNull();
    expect(screen.getByTestId('preview-media-loading')).toHaveAttribute('data-media-src', '/replacement.png');
    expect(screen.getByAltText('owned still')).toHaveAttribute('src', '/replacement.png');
  });

  it('keeps video native readiness and codec fallback, then unmounts a terminal fallback failure and supports retry', () => {
    render(<ReadinessVideo clipId="video" src="/movie.mp4" trimBefore={9} volume={0.5} />);
    expect(state.videoProps).toMatchObject({src: '/movie.mp4', trimBefore: 9, volume: 0.5});
    expect(state.videoProps.pauseWhenBuffering).toBeUndefined();
    expect(state.videoProps.onError).toBeUndefined();
    fireEvent.click(screen.getByText('Fail native fallback'));
    expect(state.unmounted).toHaveBeenCalledOnce();
    expect(screen.queryByTestId('native-video')).toBeNull();
    expect(screen.getByTestId('preview-media-error')).toHaveAttribute('data-clip-id', 'video');
    expect(screen.getByTestId('preview-media-error')).toHaveStyle({zIndex: '30', pointerEvents: 'auto'});
    fireEvent.click(screen.getByRole('button', {name: 'Retry video'}));
    expect(screen.getByTestId('native-video')).toBeInTheDocument();
    expect(screen.queryByTestId('preview-media-error')).toBeNull();
  });

  it('resets terminal video failure when source/trim identity changes', () => {
    const view = render(<ReadinessVideo clipId="video" src="/movie.mp4" trimBefore={9} />);
    fireEvent.click(screen.getByText('Fail native fallback'));
    view.rerender(<ReadinessVideo clipId="video" src="/replacement.mp4" trimBefore={3} />);
    expect(screen.queryByTestId('preview-media-error')).toBeNull();
    expect(state.videoProps).toMatchObject({src: '/replacement.mp4', trimBefore: 3});
  });

  it('makes React video decoder failures visible with a retry while previewing', () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    state.throwVideo = true;
    render(<ReadinessVideo clipId="video" src="/movie.mp4" />);
    expect(screen.getByTestId('preview-media-error')).toHaveTextContent('Video failed to load');
    state.throwVideo = false;
    fireEvent.click(screen.getByRole('button', {name: 'Retry video'}));
    expect(screen.getByTestId('native-video')).toBeInTheDocument();
  });
});
