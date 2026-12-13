import { Fragment, useEffect, useRef, useState, type CSSProperties, type FC, type ReactNode } from 'react';
import { useCurrentFrame, useVideoConfig } from 'remotion';
import { ALL_FORMATS, Input, UrlSource, VideoSampleSink, type VideoSample } from 'mediabunny';
import {
  bt709LimitedRangeI420ToCanvasGl,
  bt709LimitedRangeI420ToRgba,
  copiedI420Planes,
  type I420Planes,
  type PixelRect,
} from './bt709LimitedRange.ts';

/**
 * How long a frame must have been current before the explicit paint is requested for
 * it. While the preview plays, a frame is current for less than this, so the paint
 * stays off and playback is exactly the browser's; a paused or scrubbed-to frame gets
 * the explicit paint once it has settled.
 */
export const EXPLICIT_PAINT_SETTLE_MS = 250;

type SourceProbe = {
  /** The probe's still-open input, for the first paint session; null once taken or released. */
  input: Input | null;
  /** Components currently waiting for, or holding, this probe's result. */
  holders: number;
  pending: Promise<boolean>;
};

const sourceProbes = new Map<string, SourceProbe>();

/**
 * True for a source whose stream declares a bt709 matrix and limited (tv) range.
 * Full-range, other-matrix and untagged sources are false and keep the browser's paint.
 * A source is opened once per page to find this out; the answer, including a failed
 * probe, is kept, so a remount does not open it again.
 */
export const sourceIsTaggedBt709LimitedRange = (src: string): Promise<boolean> => {
  const cached = sourceProbes.get(src);
  if (cached) return cached.pending;
  const probe: SourceProbe = { input: null, holders: 0, pending: Promise.resolve(false) };
  sourceProbes.set(src, probe);
  probe.pending = (async () => {
    let input: Input | null = null;
    let tagged = false;
    try {
      input = new Input({ source: new UrlSource(src), formats: ALL_FORMATS });
      const track = await input.getPrimaryVideoTrack();
      const colourSpace = track ? await track.getColorSpace() : null;
      tagged = colourSpace?.matrix === 'bt709' && colourSpace.fullRange === false;
    } catch {
      tagged = false;
    }
    // A tagged source's input stays open for its paint session; one nobody is waiting for is released.
    if (tagged && probe.holders > 0) probe.input = input;
    else input?.dispose();
    return tagged;
  })();
  return probe.pending;
};

/** Takes the probe's input for a paint session, when this source's probe left one open. */
const takeProbedInput = (src: string): Input | null => {
  const probe = sourceProbes.get(src);
  const input = probe?.input ?? null;
  if (probe) probe.input = null;
  return input;
};

const releaseProbedInput = (probe: SourceProbe | undefined): void => {
  const input = probe?.input ?? null;
  if (!probe || !input) return;
  probe.input = null;
  input.dispose();
};

export const useBt709LimitedRangeTag = (src: string | null, enabled: boolean): boolean => {
  const [resolved, setResolved] = useState<{ src: string; tagged: boolean } | null>(null);
  useEffect(() => {
    if (!src || !enabled) return;
    let active = true;
    let probe: SourceProbe | undefined;
    const start = () => {
      sourceIsTaggedBt709LimitedRange(src).then((tagged) => { if (active) setResolved({ src, tagged }); });
      probe = sourceProbes.get(src);
      if (probe) probe.holders += 1;
    };
    start();
    return () => {
      active = false;
      if (!probe) return;
      probe.holders -= 1;
      // Last user gone: an input no paint session has taken is closed.
      if (probe.holders === 0) releaseProbedInput(probe);
    };
  }, [src, enabled]);
  return enabled && resolved?.src === src && resolved.tagged;
};

type DecodedFrame = { planes: I420Planes; rect: PixelRect };

type PaintSession = {
  /**
   * Resolves with the sample to show at `time`, or null when there is none or the
   * request was superseded by a newer one. The caller owns the sample and closes it.
   * Calls run one at a time in the order made; nothing is shared between them.
   */
  sample: (time: number) => Promise<VideoSample | null>;
  /**
   * Copies an I420 sample's visible area into a buffer that is reused between frames. It runs
   * after the requests queued before it, so that one paint's copy never overlaps another's.
   */
  copyPlanes: (sample: VideoSample) => Promise<DecodedFrame>;
  dispose: () => void;
};

/**
 * A second decoder for the clip's source. The media player's own decoder only
 * exposes frames after the browser has converted them to RGB, so the YUV planes
 * that the explicit conversion needs come from a separate sample sink. Samples are
 * pulled sequentially while time moves forward and the iterator is restarted at the
 * requested time after a seek backwards or a jump of more than a second, and after a
 * decode error, so that a later request tries again.
 */
const RESTART_AFTER_SECONDS = 1;
const TIMESTAMP_EPSILON = -1e-10;

const createPaintSession = (src: string): PaintSession => {
  const input = takeProbedInput(src) ?? new Input({ source: new UrlSource(src), formats: ALL_FORMATS });
  // Software decoding gives I420 planes on the CPU; a hardware decoder may keep them on the GPU instead.
  const sink = input.getPrimaryVideoTrack().then((track) => (track ? new VideoSampleSink(track, { hardwareAcceleration: 'prefer-software' }) : null));
  // Rejections are reported to the caller of `sample`; this keeps an early one from being unhandled.
  void sink.catch(() => {});
  let iterator: AsyncIterator<VideoSample> | null = null;
  let held: VideoSample | null = null;
  // The frame the previous request landed in, kept while a later request lands in it too.
  let shown: VideoSample | null = null;
  let lastTime = Number.NEGATIVE_INFINITY;
  let disposed = false;
  let tail: Promise<unknown> = Promise.resolve();
  let requests = 0;
  let planeBuffer: ArrayBuffer | null = null;
  /** Runs one task at a time in the order made; a rejected task does not stop the ones after it. */
  const enqueue = <T,>(task: () => Promise<T>): Promise<T> => {
    const run = tail.then(task, task);
    tail = run.then(() => undefined, () => undefined);
    return run;
  };

  const pull = async (time: number): Promise<VideoSample | null> => {
    const sampleSink = await sink;
    if (!sampleSink || disposed) return null;
    if (!iterator || time < lastTime || time - lastTime > RESTART_AFTER_SECONDS) {
      await iterator?.return?.();
      held?.close();
      shown?.close();
      held = null;
      shown = null;
      if (disposed) return null;
      iterator = sampleSink.samples(time, Infinity);
    }
    lastTime = time;
    let candidate = held;
    held = null;
    try {
      for (;;) {
        // The first sample after `time` is kept for the next request; the frame at or before it is the one to show.
        if (candidate && candidate.timestamp > time - TIMESTAMP_EPSILON) {
          held = candidate;
          return shown?.clone() ?? null;
        }
        if (candidate) {
          shown?.close();
          shown = candidate;
        }
        const next = await iterator.next();
        if (disposed) {
          shown?.close();
          shown = null;
          if (!next.done) next.value?.close();
          return null;
        }
        if (next.done) return shown?.clone() ?? null;
        candidate = next.value ?? null;
      }
    } catch (error) {
      shown?.close();
      shown = null;
      // The failed iterator is spent: the next request starts a new one at its own time.
      iterator = null;
      throw error;
    }
  };

  return {
    sample: (time) => {
      const request = ++requests;
      // Waits for the request before it; one that was superseded while waiting does not touch the decoder.
      return enqueue(async () => (request === requests ? pull(time) : null));
    },
    copyPlanes: (sample) => enqueue(async () => {
      const size = sample.allocationSize();
      if (!planeBuffer || planeBuffer.byteLength < size) planeBuffer = new ArrayBuffer(size);
      const [y, u, v] = await sample.copyTo(planeBuffer);
      // `copyTo` writes only the visible area, packed from each plane's origin.
      return copiedI420Planes(planeBuffer, [y, u, v], sample.visibleRect);
    }),
    dispose: () => {
      disposed = true;
      held?.close();
      shown?.close();
      held = null;
      shown = null;
      void iterator?.return?.();
      input.dispose();
    },
  };
};

type PaintScratch = {
  canvas: HTMLCanvasElement;
  context: CanvasRenderingContext2D | null;
  imageData: ImageData | null;
};

const createScratch = (): PaintScratch => ({ canvas: document.createElement('canvas'), context: null, imageData: null });

const cpuPaint = (scratch: PaintScratch, planes: I420Planes, rect: PixelRect): HTMLCanvasElement => {
  scratch.context ??= scratch.canvas.getContext('2d');
  const context = scratch.context;
  if (!context) throw new Error('2D canvas is unavailable');
  if (!scratch.imageData || scratch.imageData.width !== rect.width || scratch.imageData.height !== rect.height) {
    scratch.canvas.width = rect.width;
    scratch.canvas.height = rect.height;
    scratch.imageData = new ImageData(rect.width, rect.height);
  }
  bt709LimitedRangeI420ToRgba(planes, rect, scratch.imageData.data);
  context.putImageData(scratch.imageData, 0, 0);
  return scratch.canvas;
};

/** The frame an explicit paint was drawn for. */
type PresentedPaint = { src: string; frame: number; time: number };

type PreviewClipVideoSurfaceProps = {
  src: string;
  explicitBt709: boolean;
  playbackRate: number;
  trimBefore: number;
  trimAfter: number | undefined;
  mediaStyle: CSSProperties;
  /**
   * Paints the media player's video element; `opacity: 0` hides it under the explicit paint.
   * It sits in a slot of its own, so it keeps its element when the explicit paint comes and goes.
   */
  renderVideo: (style: CSSProperties) => ReactNode;
};

/**
 * The preview surface for one video clip. When the source is tagged bt709 limited
 * range, an explicit YUV-to-RGB paint covers the media player's video element while
 * it shows the frame that is current; the moment the frame changes the player's own
 * video is shown again, so an older explicit frame is never left on top. Every other
 * source, and playback, is painted by the browser exactly as before.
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
  const scratchRef = useRef<PaintScratch | null>(null);
  /** The 2D context of the canvas that is mounted now; it is taken again when a new canvas mounts. */
  const canvasContextRef = useRef<{ canvas: HTMLCanvasElement; context: CanvasRenderingContext2D } | null>(null);
  const sessionRef = useRef<PaintSession | null>(null);
  const [presented, setPresented] = useState<PresentedPaint | null>(null);
  const [settledFrame, setSettledFrame] = useState<number | null>(null);

  // The canvas is not mounted for other sources; a paint from before must not count when it returns.
  if (!explicitBt709 && presented) setPresented(null);

  useEffect(() => {
    if (!explicitBt709) return;
    const session = createPaintSession(src);
    sessionRef.current = session;
    return () => {
      sessionRef.current = null;
      session.dispose();
    };
  }, [explicitBt709, src]);

  // Same media time as the media player seeks to for this frame.
  const unloopedTime = (frame / fps) * playbackRate;
  const withinTrim = trimAfter === undefined || unloopedTime < (trimAfter - trimBefore) / fps;
  const mediaTime = unloopedTime + trimBefore / fps;

  useEffect(() => {
    if (!explicitBt709 || !withinTrim) return;
    const timer = window.setTimeout(() => setSettledFrame(frame), EXPLICIT_PAINT_SETTLE_MS);
    return () => window.clearTimeout(timer);
  }, [explicitBt709, frame, mediaTime, withinTrim]);

  useEffect(() => {
    if (!explicitBt709 || !withinTrim || settledFrame !== frame) return;
    const session = sessionRef.current;
    if (!session) return;
    let stale = false;
    const paint = async () => {
      let sample: VideoSample | null = null;
      try {
        sample = await session.sample(mediaTime);
        if (stale || !sample) return;
        if (sample.format !== 'I420' || sample.rotation !== 0) return;
        const displayWidth = sample.displayWidth;
        const displayHeight = sample.displayHeight;
        const decoded = await session.copyPlanes(sample);
        if (stale) return;
        const scratch = scratchRef.current ?? (scratchRef.current = createScratch());
        const converted = bt709LimitedRangeI420ToCanvasGl(decoded.planes, decoded.rect, scratch.canvas)
          ?? cpuPaint(scratch, decoded.planes, decoded.rect);
        if (stale) return;
        const canvas = canvasRef.current;
        if (!canvas) return;
        if (canvasContextRef.current?.canvas !== canvas) {
          const taken = canvas.getContext('2d');
          if (!taken) return;
          canvasContextRef.current = { canvas, context: taken };
        }
        const context = canvasContextRef.current?.context ?? null;
        if (!context) return;
        if (canvas.width !== displayWidth || canvas.height !== displayHeight) {
          canvas.width = displayWidth;
          canvas.height = displayHeight;
        }
        context.clearRect(0, 0, displayWidth, displayHeight);
        context.drawImage(converted, 0, 0, decoded.rect.width, decoded.rect.height, 0, 0, displayWidth, displayHeight);
        setPresented({ src, frame, time: mediaTime });
      } catch {
        // No explicit frame for this clip: the browser's paint stays.
      } finally {
        sample?.close();
      }
    };
    void paint();
    return () => { stale = true; };
  }, [explicitBt709, withinTrim, settledFrame, frame, mediaTime, src]);

  // Shown only while the canvas holds the frame that is current; otherwise the player's video shows.
  const explicitVisible = presented?.src === src && presented.frame === frame && presented.time === mediaTime;
  // Both states list the same two keyed slots, so the player's video keeps its element when the tag resolves;
  // without the keys it is matched against the canvas's slot and remounted, loading its source again.
  return (
    <>
      {/* Under the player's video in DOM order: a transparent video lets it show, and the player's failure poster covers it. */}
      <Fragment key="paint">
        {explicitBt709 ? (
          <canvas
            ref={canvasRef}
            data-testid="explicit-paint"
            data-preview-explicit-paint={explicitVisible ? 'ready' : 'pending'}
            data-preview-explicit-paint-frame={explicitVisible ? presented?.frame : undefined}
            style={{ ...mediaStyle, opacity: explicitVisible ? 1 : 0 }}
          />
        ) : null}
      </Fragment>
      <Fragment key="player">{renderVideo(explicitVisible ? { ...mediaStyle, opacity: 0 } : mediaStyle)}</Fragment>
    </>
  );
};
