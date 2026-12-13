import { useEffect, useRef, useState, type CSSProperties, type FC, type ReactNode } from 'react';
import { useCurrentFrame, useVideoConfig } from 'remotion';
import { ALL_FORMATS, Input, UrlSource, VideoSampleSink, type VideoSample } from 'mediabunny';
import {
  bt709LimitedRangeI420ToCanvasGl,
  bt709LimitedRangeI420ToRgba,
  rgbaSize,
  type I420Planes,
  type PixelRect,
} from './bt709LimitedRange.ts';

const taggedSources = new Map<string, Promise<boolean>>();

const probeColourTag = async (src: string): Promise<boolean> => {
  const input = new Input({ source: new UrlSource(src), formats: ALL_FORMATS });
  try {
    const track = await input.getPrimaryVideoTrack();
    const colourSpace = track ? await track.getColorSpace() : null;
    return colourSpace?.matrix === 'bt709' && colourSpace.fullRange === false;
  } finally {
    input.dispose();
  }
};

/**
 * True for a source whose stream declares a bt709 matrix and limited (tv) range.
 * Full-range, other-matrix and untagged sources are false and keep the browser's paint.
 */
export const sourceIsTaggedBt709LimitedRange = (src: string): Promise<boolean> => {
  const cached = taggedSources.get(src);
  if (cached) return cached;
  const pending = probeColourTag(src);
  taggedSources.set(src, pending);
  // A failed probe (for example a network error) is retried on the next mount.
  pending.catch(() => taggedSources.delete(src));
  return pending;
};

export const useBt709LimitedRangeTag = (src: string | null, enabled: boolean): boolean => {
  const [resolved, setResolved] = useState<{ src: string; tagged: boolean } | null>(null);
  useEffect(() => {
    if (!src || !enabled) return;
    let active = true;
    sourceIsTaggedBt709LimitedRange(src).then(
      (tagged) => { if (active) setResolved({ src, tagged }); },
      () => { if (active) setResolved({ src, tagged: false }); },
    );
    return () => { active = false; };
  }, [src, enabled]);
  return enabled && resolved?.src === src && resolved.tagged;
};

type PaintSession = {
  sample: (time: number) => Promise<VideoSample | null>;
  dispose: () => void;
};

/**
 * A second decoder for the clip's source. The media player's own decoder only
 * exposes frames after the browser has converted them to RGB, so the YUV planes
 * that the explicit conversion needs come from a separate sample sink. Samples are
 * pulled sequentially while time moves forward and the iterator is restarted at the
 * requested time after a seek backwards or a jump of more than a second.
 */
const RESTART_AFTER_SECONDS = 1;
const TIMESTAMP_EPSILON = -1e-10;

const createPaintSession = (src: string): PaintSession => {
  const input = new Input({ source: new UrlSource(src), formats: ALL_FORMATS });
  const sink = input.getPrimaryVideoTrack().then((track) => (track ? new VideoSampleSink(track) : null));
  let iterator: AsyncIterator<VideoSample> | null = null;
  let held: VideoSample | null = null;
  let lastTime = Number.NEGATIVE_INFINITY;
  let disposed = false;
  return {
    sample: async (time) => {
      const sampleSink = await sink;
      if (!sampleSink || disposed) return null;
      if (!iterator || time < lastTime || time - lastTime > RESTART_AFTER_SECONDS) {
        await iterator?.return?.();
        held?.close();
        held = null;
        iterator = sampleSink.samples(time, Infinity);
      }
      lastTime = time;
      let candidate = held;
      held = null;
      let previous: VideoSample | null = null;
      for (;;) {
        // The first sample after `time` is kept for the next request; the one before it is the frame to paint.
        if (candidate && candidate.timestamp > time - TIMESTAMP_EPSILON) {
          held = candidate;
          return previous;
        }
        previous?.close();
        previous = candidate;
        const next = await iterator.next();
        if (disposed) {
          previous?.close();
          return null;
        }
        if (next.done) {
          if (previous) held = previous.clone();
          return previous;
        }
        candidate = next.value ?? null;
      }
    },
    dispose: () => {
      disposed = true;
      held?.close();
      void iterator?.return?.();
      input.dispose();
    },
  };
};

const copyPlanes = async (sample: VideoSample): Promise<I420Planes> => {
  const data = new ArrayBuffer(sample.allocationSize());
  const [y, u, v] = await sample.copyTo(data);
  return {
    data: new Uint8Array(data),
    yOffset: y.offset,
    uOffset: u.offset,
    vOffset: v.offset,
    yStride: y.stride,
    cStride: u.stride,
    codedWidth: sample.codedWidth,
    codedHeight: sample.codedHeight,
  };
};

const cpuCanvas = (planes: I420Planes, rect: PixelRect): HTMLCanvasElement => {
  const canvas = document.createElement('canvas');
  canvas.width = rect.width;
  canvas.height = rect.height;
  const rgba = new Uint8ClampedArray(rgbaSize(rect));
  bt709LimitedRangeI420ToRgba(planes, rect, rgba);
  const context = canvas.getContext('2d');
  if (!context) throw new Error('2D canvas is unavailable');
  context.putImageData(new ImageData(rgba, rect.width, rect.height), 0, 0);
  return canvas;
};

type PreviewClipVideoSurfaceProps = {
  src: string;
  explicitBt709: boolean;
  playbackRate: number;
  trimBefore: number;
  trimAfter: number | undefined;
  mediaStyle: CSSProperties;
  /** Paints the media player's video element; `opacity: 0` hides it under the explicit paint. */
  renderVideo: (style: CSSProperties) => ReactNode;
};

/**
 * The preview surface for one video clip. When the source is tagged bt709 limited
 * range, an explicit YUV-to-RGB paint covers the media player's video element once
 * its frame is ready; every other source is painted by the browser exactly as before.
 */
export const PreviewClipVideoSurface: FC<PreviewClipVideoSurfaceProps> = ({
  src,
  explicitBt709,
  playbackRate,
  trimBefore,
  trimAfter,
  mediaStyle,
  renderVideo,
}) => {
  const { fps } = useVideoConfig();
  const frame = useCurrentFrame();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const sessionRef = useRef<PaintSession | null>(null);
  const [presentedFrame, setPresentedFrame] = useState<number | null>(null);

  useEffect(() => {
    if (!explicitBt709) return;
    const session = createPaintSession(src);
    sessionRef.current = session;
    return () => {
      sessionRef.current = null;
      session.dispose();
      setPresentedFrame(null);
    };
  }, [explicitBt709, src]);

  // Same media time as the media player seeks to for this frame.
  const unloopedTime = (frame / fps) * playbackRate;
  const withinTrim = trimAfter === undefined || unloopedTime < (trimAfter - trimBefore) / fps;
  const mediaTime = unloopedTime + trimBefore / fps;

  useEffect(() => {
    if (!explicitBt709 || !withinTrim) {
      setPresentedFrame(null);
      return;
    }
    const session = sessionRef.current;
    if (!session) return;
    let stale = false;
    session.sample(mediaTime).then(async (sample) => {
      if (stale) {
        sample?.close();
        return;
      }
      try {
        if (!sample || sample.format !== 'I420' || sample.rotation !== 0) {
          setPresentedFrame(null);
          return;
        }
        const rect = sample.visibleRect;
        const displayWidth = sample.displayWidth;
        const displayHeight = sample.displayHeight;
        const planes = await copyPlanes(sample);
        sample.close();
        if (stale) return;
        const canvas = canvasRef.current;
        if (!canvas) return;
        const converted = bt709LimitedRangeI420ToCanvasGl(planes, rect) ?? cpuCanvas(planes, rect);
        if (canvas.width !== displayWidth || canvas.height !== displayHeight) {
          canvas.width = displayWidth;
          canvas.height = displayHeight;
        }
        const context = canvas.getContext('2d');
        if (!context) {
          setPresentedFrame(null);
          return;
        }
        context.clearRect(0, 0, displayWidth, displayHeight);
        context.drawImage(converted, 0, 0, rect.width, rect.height, 0, 0, displayWidth, displayHeight);
        setPresentedFrame(frame);
      } catch {
        if (!stale) setPresentedFrame(null);
      }
    }, () => {
      if (!stale) setPresentedFrame(null);
    });
    return () => { stale = true; };
  }, [explicitBt709, frame, mediaTime, withinTrim]);

  if (!explicitBt709) return <>{renderVideo(mediaStyle)}</>;

  return (
    <>
      {renderVideo(presentedFrame === null ? mediaStyle : { ...mediaStyle, opacity: 0 })}
      <canvas
        ref={canvasRef}
        data-testid="explicit-paint"
        data-preview-explicit-paint={presentedFrame === null ? 'pending' : 'ready'}
        data-preview-explicit-paint-frame={presentedFrame ?? undefined}
        style={{ ...mediaStyle, opacity: presentedFrame === null ? 0 : 1 }}
      />
    </>
  );
};
