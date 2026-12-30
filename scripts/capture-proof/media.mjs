#!/usr/bin/env node
/**
 * The fake camera and microphone Chromium is pointed at, made here so their
 * contents are known exactly.
 *
 * Both files are generated from the same source timeline, so a moment in the
 * picture and the click at the same moment can be compared after a real
 * recording. That is the only way to measure the Recorder's clock, its length
 * repair and the A/V zero on real bytes: a browser's own fake device (a rolling
 * green pattern, a beep every second) cannot say *which* frame it is showing.
 *
 * The picture (`*.y4m`, I420, 30 fps):
 *
 * - A 17-block binary strip along the top: blocks 0..15 are the frame index,
 *   least significant bit first, white for 1 and black for 0; block 16 is always
 *   white, so the strip says which way round it is and where it starts. See
 *   `strip.mjs` for the geometry reason and the reader the proof uses.
 * - The frame index and the second, in large digits, for a person reading a
 *   screenshot of a frame.
 * - A white bar travelling a track once every `LOOP_FRAMES` frames, so the file's
 *   phase is visible at a glance.
 *
 * Nothing about it depends on wall time, so frame `n` is frame `n` whenever it is
 * played: the harness reads the strip off the live preview to know which frame the
 * camera was delivering at each moment, and reads it again out of the finished
 * recording. The two together are the ground truth.
 *
 * The sound (`*.wav`, 48 kHz, 16-bit mono, one marker per second):
 *
 * - A 25 ms tone burst at `SOUND.clickHz` starting exactly on each second boundary
 *   — the click that lets the audio side of the file be placed to about a
 *   millisecond.
 * - Thirteen 30 ms bursts at `SOUND.codeHz`, 20 ms apart, starting 50 ms after
 *   the click: burst 0 always present, bursts 1..12 the 12 bits of the second
 *   index. The burst pattern says *which* second a click is, so a click can never
 *   be mistaken for its neighbour and a browser that resamples is caught.
 *
 * Files are large (uncompressed video), so they are written frame by frame into a
 * reused buffer.
 *
 *   node scripts/capture-proof/media.mjs <dir> [--only probe|long|both]
 */
import fs from "node:fs";
import path from "node:path";
import { BARCODE, BLACK, FPS, GREY, LOOP_FRAMES, SOUND, WHITE, barcodeRead, layout } from "./strip.mjs";

export { BARCODE, SOUND, FPS, LOOP_FRAMES, SAMPLES_PER_BLOCK, barcodeRead, decodeStrip, layout } from "./strip.mjs";

/** The 3x5 digits, drawn as blocks. */
const FONT = {
  '0': ['111', '101', '101', '101', '111'],
  '1': ['010', '110', '010', '010', '111'],
  '2': ['111', '001', '111', '100', '111'],
  '3': ['111', '001', '111', '001', '111'],
  '4': ['101', '101', '111', '001', '001'],
  '5': ['111', '100', '111', '001', '111'],
  '6': ['111', '100', '111', '101', '111'],
  '7': ['111', '001', '001', '001', '001'],
  '8': ['111', '101', '111', '101', '111'],
  '9': ['111', '101', '111', '001', '001'],
  '-': ['000', '000', '111', '000', '000'],
};

function fill(plane, width, height, value) {
  plane.fill(value, 0, width * height);
}

/** A number in large digits, at `spot`, with the top-left of its first digit at `spot.x`. */
function drawNumber(y, uid, text, spot) {
  let x = spot.x;
  for (const character of text) {
    const glyph = FONT[character] ?? FONT['-'];
    for (let row = 0; row < 5; row += 1) {
      for (let column = 0; column < 3; column += 1) {
        if (glyph[row][column] !== '1') continue;
        for (let dy = 0; dy < spot.scale; dy += 1) {
          const at = (spot.y + row * spot.scale + dy) * y.width + x + column * spot.scale;
          y.plane.fill(WHITE, at, at + spot.scale);
        }
      }
    }
    x += 3 * spot.scale + spot.gap;
  }
}

/** One Y4M frame: the whole picture, in the reused planes. */
function drawFrame(y, frameIndex, frameCount) {
  const { width } = y;
  const { strip, counter, seconds, bar } = layout(y.width, y.height);
  fill(y.plane, width, y.height, GREY);

  // The strip: 16 index bits and one sync block, white for 1.
  for (let block = 0; block < BARCODE.blocks; block += 1) {
    const set = block === BARCODE.blocks - 1 || ((frameIndex >> block) & 1) === 1;
    const value = set ? WHITE : BLACK;
    for (let row = 0; row < strip.height; row += 1) {
      const at = (strip.y + row) * width + strip.x + block * BARCODE.blockWidth;
      y.plane.fill(value, at, at + BARCODE.blockWidth);
    }
  }

  drawNumber(y, frameIndex, String(frameIndex % 100000).padStart(5, '0'), counter);
  drawNumber(y, frameIndex, String(Math.floor(frameIndex / FPS) % 10000).padStart(4, '0'), seconds);

  // A white bar travelling the track once every LOOP_FRAMES, so the phase is visible.
  const phase = (frameIndex % LOOP_FRAMES) / LOOP_FRAMES;
  const barX = bar.x + Math.round(phase * (bar.width - 8));
  for (let row = 0; row < bar.height; row += 1) {
    const at = (bar.y + row) * width + barX;
    y.plane.fill(WHITE, at, at + 8);
  }
  y.chroma.fill(GREY);
  return frameCount;
}

/** Write a Y4M of `frames` frames at this size. Returns the path. */
export function writeY4m(file, { width, height, frames, fps = FPS }) {
  const y = {
    width,
    height,
    plane: new Uint8Array(width * height),
    chroma: new Uint8Array(Math.ceil(width / 2) * Math.ceil(height / 2)),
  };
  const fd = fs.openSync(file, 'w');
  try {
    fs.writeSync(fd, `YUV4MPEG2 W${width} H${height} F${fps}:1 Ip A1:1 C420mpeg2\n`);
    const chroma = y.chroma;
    for (let frame = 0; frame < frames; frame += 1) {
      drawFrame(y, frame, frames);
      // writev keeps this to one call per plane instead of one per frame.
      fs.writeSync(fd, 'FRAME\n');
      fs.writeSync(fd, y.plane);
      fs.writeSync(fd, chroma);
      fs.writeSync(fd, chroma);
    }
  } finally {
    fs.closeSync(fd);
  }
  return file;
}

/** Write the 48 kHz mono WAV, one click-and-code marker per second. */
export function writeWav(file, { seconds, sampleRate = SOUND.sampleRate }) {
  const total = seconds * sampleRate;
  const samples = new Int16Array(total);
  const clickSamples = Math.round((SOUND.clickMs / 1000) * sampleRate);
  const burstSamples = Math.round((SOUND.codeBurstMs / 1000) * sampleRate);
  const gapSamples = Math.round((SOUND.codeGapMs / 1000) * sampleRate);
  const codeStart = Math.round((SOUND.codeStartMs / 1000) * sampleRate);
  const push = (at, length, hz, amplitude) => {
    for (let n = 0; n < length; n += 1) {
      const position = at + n;
      if (position >= total) return;
      const release = 1 - n / length;
      samples[position] += Math.round(32767 * amplitude * release * Math.sin((2 * Math.PI * hz * n) / sampleRate));
    }
  };
  for (let second = 0; second < seconds; second += 1) {
    const at = second * sampleRate;
    push(at, clickSamples, SOUND.clickHz, 0.9);
    const code = [true];
    for (let bit = 0; bit < SOUND.codeBits; bit += 1) code.push(((second >> bit) & 1) === 1);
    code.forEach((present, index) => {
      if (present) push(at + codeStart + index * (burstSamples + gapSamples), burstSamples, SOUND.codeHz, 0.6);
    });
  }
  const bytes = Buffer.alloc(44 + samples.length * 2);
  bytes.write('RIFF', 0, 'ascii');
  bytes.writeUInt32LE(36 + samples.length * 2, 4);
  bytes.write('WAVEfmt ', 8, 'ascii');
  bytes.writeUInt32LE(16, 16);
  bytes.writeUInt16LE(1, 20);
  bytes.writeUInt16LE(1, 22);
  bytes.writeUInt32LE(sampleRate, 24);
  bytes.writeUInt32LE(sampleRate * 2, 28);
  bytes.writeUInt16LE(2, 32);
  bytes.writeUInt16LE(16, 34);
  bytes.write('data', 36, 'ascii');
  bytes.writeUInt32LE(samples.length * 2, 40);
  Buffer.from(samples.buffer, samples.byteOffset, samples.byteLength).copy(bytes, 44);
  fs.writeFileSync(file, bytes);
  return file;
}

/**
 * The device files: `probe` is the short high-resolution pair (what the owner's
 * camera would really be asked for), `long` the low-resolution pair that is long
 * enough to record five minutes against. Every job needs one of them, and the
 * generated files are large, so `only` writes just the one.
 */
export function writeAll(dir, { short = 4, long = 340, only = 'both' } = {}) {
  fs.mkdirSync(dir, { recursive: true });
  const manifest = {
    generated_at: new Date().toISOString(),
    fps: FPS,
    loop_frames: LOOP_FRAMES,
    barcode: BARCODE,
    sound: SOUND,
    probe: {
      y4m: 'probe-1080p.y4m',
      wav: 'probe.wav',
      width: 1920,
      height: 1080,
      frames: short * FPS,
      seconds: long,
      read: barcodeRead(1920, 1080),
    },
    long: {
      y4m: 'long-180p.y4m',
      wav: 'long.wav',
      width: 320,
      height: 180,
      frames: long * FPS,
      seconds: long,
      read: barcodeRead(320, 180),
    },
  };
  if (only !== 'long') {
    writeY4m(path.join(dir, manifest.probe.y4m), {
      width: manifest.probe.width,
      height: manifest.probe.height,
      frames: manifest.probe.frames,
    });
    writeWav(path.join(dir, manifest.probe.wav), { seconds: long });
  }
  if (only !== 'probe') {
    writeY4m(path.join(dir, manifest.long.y4m), {
      width: manifest.long.width,
      height: manifest.long.height,
      frames: manifest.long.frames,
    });
    writeWav(path.join(dir, manifest.long.wav), { seconds: long });
  }
  fs.writeFileSync(path.join(dir, 'media.json'), `${JSON.stringify(manifest, null, 2)}\n`);
  return manifest;
}

if (process.argv[1] !== undefined && import.meta.url.endsWith(path.basename(process.argv[1]))) {
  const dir = process.argv[2] ?? 'artifacts/capture-proof/media';
  const flag = process.argv.indexOf('--only');
  const started = Date.now();
  const manifest = writeAll(path.resolve(dir), { only: flag < 0 ? 'both' : (process.argv[flag + 1] ?? 'both') });
  const size = (name) => `${(fs.statSync(path.join(path.resolve(dir), name)).size / 1e6).toFixed(1)} MB`;
  process.stdout.write(
    `fake devices in ${path.resolve(dir)} in ${((Date.now() - started) / 1000).toFixed(1)}s\n` +
      Object.entries(manifest)
        .filter(([, value]) => value && typeof value === 'object' && 'y4m' in value)
        .map(([kind, value]) => {
          const written = ['y4m', 'wav'].filter((ext) => fs.existsSync(path.join(path.resolve(dir), value[ext])));
          return `  ${kind}: ${value.width}x${value.height} ${value.frames} frames ${written.map((ext) => size(value[ext])).join(', ')}\n`;
        })
        .join(''),
  );
}
