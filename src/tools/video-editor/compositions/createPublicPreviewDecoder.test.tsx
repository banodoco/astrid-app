import { StrictMode } from 'react';
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MediaErrorBoundary } from './MediaErrorBoundary';
import { createPublicPreviewDecoder } from './createPublicPreviewDecoder';

const buffer = vi.hoisted(() => {
  const unblock = vi.fn();
  const delayPlayback = vi.fn(() => ({unblock}));
  return {delayPlayback, unblock};
});
vi.mock('remotion', () => ({ useBufferState: () => buffer }));

const media = {
  Video: ({ src, trimBefore }: {src: string; trimBefore?: number}) => <div>video {src} {trimBefore}</div>,
  Audio: ({ src }: {src: string}) => <div>audio {src}</div>,
};

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.clearAllMocks();
});

describe('packed preview decoder', () => {
  it('only imports on demand, buffers through the import, and keeps the latest clip props', async () => {
    let finish!: (value: typeof media) => void;
    const pending = new Promise<typeof media>(resolve => { finish = resolve; });
    const load = vi.fn(() => pending);
    const {Video, Audio} = createPublicPreviewDecoder(load);
    expect(load).not.toHaveBeenCalled();
    const pair = (trim: number) => (
      <StrictMode><Video src="/clip.mp4" trimBefore={trim} /><Audio src="/track.mp3" /></StrictMode>
    );
    const view = render(pair(4));
    view.rerender(pair(12));
    expect(load).toHaveBeenCalledExactlyOnceWith(0);
    expect(view.container).toBeEmptyDOMElement();
    expect(buffer.delayPlayback.mock.calls.length - buffer.unblock.mock.calls.length).toBe(2);
    await act(async () => { finish(media); await pending; });
    expect(screen.getByText('video /clip.mp4 12')).toBeInTheDocument();
    expect(screen.getByText('audio /track.mp3')).toBeInTheDocument();
    expect(buffer.unblock).toHaveBeenCalledTimes(buffer.delayPlayback.mock.calls.length);
    view.unmount();
    const holds = buffer.delayPlayback.mock.calls.length;
    render(<Video src="/next.mp4" trimBefore={0} />);
    expect(screen.getByText('video /next.mp4 0')).toBeInTheDocument();
    expect(buffer.delayPlayback).toHaveBeenCalledTimes(holds);
    expect(load).toHaveBeenCalledOnce();
  });

  it('releases pending playback on unmount and ignores an abandoned failure', async () => {
    let fail!: (error: Error) => void;
    const pending = new Promise<typeof media>((_, reject) => { fail = reject; });
    const {Video} = createPublicPreviewDecoder(() => pending);
    const onError = vi.fn();
    const view = render(
      <MediaErrorBoundary clipId="clip" resetKey="1" fallback={null} onError={onError}>
        <Video src="/clip.mp4" />
      </MediaErrorBoundary>,
    );
    view.unmount();
    expect(buffer.unblock).toHaveBeenCalledOnce();
    await act(async () => { fail(new Error('missing')); });
    expect(onError).not.toHaveBeenCalled();
  });

  it('restarts a stalled retry for every waiting clip when the host re-enables Retry', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.useFakeTimers();
    let failStale!: (error: Error) => void;
    const stalled = new Promise<typeof media>((_, reject) => { failStale = reject; });
    const load = vi.fn((attempt: number) => {
      if (attempt === 0) return Promise.reject(new Error('missing'));
      if (attempt === 1) return stalled;
      return Promise.resolve(media);
    });
    const {Video, Audio} = createPublicPreviewDecoder(load);
    const onError = vi.fn();
    const preview = (token: number) => <StrictMode>
      <MediaErrorBoundary key={token} clipId="clip" resetKey={String(token)} fallback={null} onError={onError}>
        <Video src="/clip.mp4" data-astrid-retry-token={String(token)} />
      </MediaErrorBoundary>
      {token > 0 && <Audio src="/track.mp3" />}
    </StrictMode>;
    const view = render(preview(0));
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(onError).toHaveBeenCalledOnce();
    view.rerender(preview(1));
    await act(async () => { await vi.advanceTimersByTimeAsync(5_000); });
    expect(load.mock.calls).toEqual([[0], [1]]);
    view.rerender(preview(2));
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(load.mock.calls).toEqual([[0], [1], [2]]);
    expect(screen.getByText('video /clip.mp4')).toBeInTheDocument();
    expect(screen.getByText('audio /track.mp3')).toBeInTheDocument();
    expect(buffer.unblock).toHaveBeenCalledTimes(buffer.delayPlayback.mock.calls.length);
    await act(async () => { failStale(new Error('late rejection')); await vi.advanceTimersByTimeAsync(20_000); });
    expect(onError).toHaveBeenCalledOnce();
  });

  it.each(['missing', 'stalled', 'synchronous failure'])('uses a fresh import on retry after a %s script', async failure => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.useFakeTimers();
    const load = vi.fn((attempt: number) => {
      if (attempt) return Promise.resolve(media);
      if (failure === 'missing') return Promise.reject(new Error('module gone'));
      if (failure === 'synchronous failure') throw new Error('invalid URL');
      return new Promise<typeof media>(() => {});
    });
    const {Video} = createPublicPreviewDecoder(load);
    const onError = vi.fn();
    const preview = (key: number) => (
      <MediaErrorBoundary key={key} clipId="clip" resetKey={String(key)} fallback={<div>retry</div>} onError={onError}>
        <Video src="/clip.mp4" trimBefore={5} />
      </MediaErrorBoundary>
    );
    const view = render(preview(0));
    await act(async () => { await vi.advanceTimersByTimeAsync(20_000); });
    expect(screen.getByText('retry')).toBeInTheDocument();
    expect(buffer.unblock).toHaveBeenCalledOnce();
    expect(onError).toHaveBeenCalledOnce();
    view.rerender(preview(1));
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(load.mock.calls).toEqual([[0], [1]]);
    expect(screen.getByText('video /clip.mp4 5')).toBeInTheDocument();
    expect(buffer.unblock).toHaveBeenCalledTimes(2);
  });
});
