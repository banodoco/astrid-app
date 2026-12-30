/**
 * The strip the fake camera draws its frame index with: where it is, and how to
 * read it back.
 *
 * One implementation, used by the generator, by the page (reading the live
 * preview) and by the analyser (reading the finished file). A second copy that
 * drifted would quietly move the ground truth, so there is only this one.
 */

/** The strip, in pixels, before it is centred in a particular picture size. */
export const BARCODE = {
  /** Sixteen blocks of index (least significant bit first) plus one always-white sync block. */
  blocks: 17,
  indexBits: 16,
  blockWidth: 18,
  blockHeight: 24,
  y: 0,
};

/** The sound's marker, as the analyser needs to know it. */
export const SOUND = {
  sampleRate: 48_000,
  clickHz: 1000,
  clickMs: 25,
  codeHz: 3000,
  codeBurstMs: 30,
  codeGapMs: 20,
  codeBits: 12,
  codeStartMs: 50,
};

/** Frames per second in the Y4M header, and in the digits. */
export const FPS = 30;

/** How many frames the travelling bar takes to cross once. */
export const LOOP_FRAMES = 600;

/** Grey samples taken per block when reading the strip back. */
export const SAMPLES_PER_BLOCK = 8;

/** The two colours the strip uses, and the grey everything else is drawn on. */
export const WHITE = 235;
export const BLACK = 16;
export const GREY = 128;

/** Where the strip, the digits and the travelling bar sit in a picture of this size. */
export function layout(width, height) {
  const stripWidth = BARCODE.blocks * BARCODE.blockWidth;
  const counter = { scale: 12, digits: 5, gap: 4, y: 34, width: 0, x: 0 };
  counter.width = counter.digits * 3 * counter.scale + (counter.digits - 1) * counter.gap;
  counter.x = Math.round((width - counter.width) / 2);
  const seconds = { scale: 10, digits: 4, gap: 4, y: Math.round(height * 0.58), width: 0, x: 0 };
  seconds.width = seconds.digits * 3 * seconds.scale + (seconds.digits - 1) * seconds.gap;
  seconds.x = Math.round((width - seconds.width) / 2);
  return {
    strip: { x: Math.round((width - stripWidth) / 2), y: BARCODE.y, width: stripWidth, height: BARCODE.blockHeight },
    counter,
    seconds,
    bar: { y: height - 14, height: 10, x: 6, width: width - 12 },
  };
}

/**
 * How to read one picture's strip back, for `ffmpeg`:
 *
 *   ffmpeg -i file -vf "crop=<width>:<height>:<x>:<y>,scale=<columns>:1:flags=area" -f rawvideo -pix_fmt gray -
 *
 * Every block gets `SAMPLES_PER_BLOCK` grey samples; averaging the middle of them
 * makes the reading immune to the pixel of blur a lossy codec leaves at a block's
 * edge. The crop is drawn from the block's middle rows for the same reason.
 */
export function barcodeRead(width, height) {
  const strip = layout(width, height).strip;
  const insetRows = Math.floor(BARCODE.blockHeight / 4);
  return {
    x: strip.x,
    y: BARCODE.y + insetRows,
    width: strip.width,
    height: BARCODE.blockHeight - 2 * insetRows,
    columns: BARCODE.blocks * SAMPLES_PER_BLOCK,
    samplesPerBlock: SAMPLES_PER_BLOCK,
    keep: [2, 5],
    blocks: BARCODE.blocks,
  };
}

/** One reading of the strip. */
export function decodeStrip(grey, read) {
  const [from, to] = read.keep;
  let frame = 0;
  let clarity = Infinity;
  let sync = false;
  for (let block = 0; block < read.blocks; block += 1) {
    let sum = 0;
    let count = 0;
    for (let sample = from; sample <= to; sample += 1) {
      sum += grey[block * read.samplesPerBlock + sample] ?? 0;
      count += 1;
    }
    const value = sum / count;
    clarity = Math.min(clarity, Math.abs(value - 128));
    const set = value > 128;
    if (block === read.blocks - 1) sync = set;
    else if (set) frame |= 1 << block;
  }
  return { frame: sync ? frame : null, sync, clarity: Number.isFinite(clarity) ? clarity : 0 };
}
