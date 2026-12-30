/**
 * Reading the frame counter off a picture, in the page.
 *
 * The fake camera draws the frame index as a strip of black and white blocks, so
 * *which* frame the camera is showing can be read from anything that shows that
 * picture: the live preview during a recording, and a frame decoded out of the
 * finished file. The page uses this on the preview; the analyser on the file,
 * through the same decoder. Together they are the ground truth the pack's own
 * clock is measured against.
 */
import { decodeStrip } from '../../scripts/capture-proof/strip.mjs';

/** Where the strip is and how to sample it, as `media.json` says for this picture size. */
export interface BarcodeRead {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly columns: number;
  readonly samplesPerBlock: number;
  readonly keep: readonly [number, number];
  readonly blocks: number;
}

/** One reading of the strip. */
export interface CounterReading {
  /** The frame index the strip says, or `null` when the strip could not be read. */
  readonly frame: number | null;
  /** The always-white block was white, so the strip is the right way round. */
  readonly sync: boolean;
  /** How far the closest sample sat from the black/white threshold: bigger is clearer. */
  readonly clarity: number;
}

/** A reader bound to one `<video>` element, drawing each frame into a small canvas. */
export function counterReader(read: BarcodeRead): (video: HTMLVideoElement) => CounterReading {
  const canvas = document.createElement('canvas');
  canvas.width = read.width;
  canvas.height = read.height;
  const context = canvas.getContext('2d', { willReadFrequently: true });
  const perSample = read.width / read.columns;
  const grey = new Float64Array(read.columns);
  return (video: HTMLVideoElement): CounterReading => {
    if (context === null || video.videoWidth === 0) return { frame: null, sync: false, clarity: 0 };
    context.drawImage(video, read.x, read.y, read.width, read.height, 0, 0, read.width, read.height);
    const { data } = context.getImageData(0, 0, read.width, read.height);
    for (let column = 0; column < read.columns; column += 1) {
      const from = Math.floor(column * perSample);
      const to = Math.max(from + 1, Math.round((column + 1) * perSample));
      let sum = 0;
      for (let row = 0; row < read.height; row += 1) {
        for (let x = from; x < to; x += 1) {
          const at = (row * read.width + x) * 4;
          sum += 0.299 * data[at]! + 0.587 * data[at + 1]! + 0.114 * data[at + 2]!;
        }
      }
      grey[column] = sum / (read.height * (to - from));
    }
    return decodeStrip(grey, read) as CounterReading;
  };
}
