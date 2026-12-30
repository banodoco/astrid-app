/** Regenerate the CR-5 browser fixture with Node and FFmpeg (libvpx-vp9).
 * node src/tools/video-editor/compositions/fixtures/generateClipCopyMedia.mjs
 * 320x180, 12 fps, 60 frames. Transparent canvas with one opaque 100x80 rectangle that
 * travels left to right while its colour steps red, yellow, green in thirds of the clip.
 * The sheet is first/middle/last, horizontally. Browser tests consume the checked-in bytes
 * and need no system FFmpeg.
 *
 * This script writes the VP9-alpha WebM and its contact sheet only. The HEVC-alpha MOV that
 * Plan 125 EA-3b locks beside it cannot be produced here: its transparency lives in the
 * auxiliary alpha layer only Apple's VideoToolbox writes, and an ffmpeg/libx265 file has no
 * such layer, so no Linux stand-in is admissible. `clip-copy-alpha-hevc.mov` is the genuine
 * VideoToolbox output of `tools/proof/ea3b/hevc-alpha.swift`, captured by banodoco/astrid-agent
 * run 52246401581 job 161567568925 on macos-15 (the real-Safari witness accepted on
 * astrid-dev#4080), and is committed here byte for byte.
 */
import { strict as assert } from 'node:assert';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const exec = promisify(execFile);
const fixtures = path.dirname(fileURLToPath(import.meta.url));
const root = await mkdtemp(path.join(tmpdir(), 'cr5-media-'));
try {
  const width = 320, height = 180, frames = 60;
  const artWidth = 100, artHeight = 80, artTop = 20, artTravel = 180;
  const artLeft = frame => 20 + Math.round((frame / (frames - 1)) * artTravel);
  const rgba = Buffer.alloc(width * height * 4 * frames);
  for (let frame = 0; frame < frames; frame++) {
    const colour = frame < 20 ? [235, 30, 30] : frame < 40 ? [240, 210, 20] : [30, 220, 70];
    const left = artLeft(frame);
    for (let y = artTop; y < artTop + artHeight; y++) for (let x = left; x < left + artWidth; x++) {
      rgba.set([...colour, 255], ((frame * height + y) * width + x) * 4);
    }
  }
  const raw = path.join(root, 'frames.rgba'); await writeFile(raw, rgba);
  const copy = path.join(fixtures, 'clip-copy-alpha.webm');
  await exec('ffmpeg', ['-nostdin', '-y', '-v', 'error', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', '320x180', '-r', '12',
    '-i', raw, '-an', '-c:v', 'libvpx-vp9', '-lossless', '1', '-pix_fmt', 'yuva420p', '-auto-alt-ref', '0', '-threads', '1', copy]);
  const sheet = Buffer.alloc(width * 3 * height * 4);
  for (const [index, frame] of [0, frames / 2, frames - 1].entries()) for (let y = 0; y < height; y++) {
    rgba.copy(sheet, (y * width * 3 + index * width) * 4, (frame * height + y) * width * 4, (frame * height + y + 1) * width * 4);
  }
  await writeFile(path.join(root, 'sheet.rgba'), sheet);
  await exec('ffmpeg', ['-nostdin', '-y', '-v', 'error', '-f', 'rawvideo', '-pix_fmt', 'rgba', '-s', '960x180', '-i', path.join(root, 'sheet.rgba'),
    '-frames:v', '1', '-threads', '1', path.join(fixtures, 'clip-copy-contact-sheet.png')]);
  const decoded = await exec('ffmpeg', ['-nostdin', '-v', 'error', '-c:v', 'libvpx-vp9', '-i', copy,
    '-f', 'rawvideo', '-pix_fmt', 'rgba', 'pipe:1'], { encoding: 'buffer', maxBuffer: width * height * 4 * frames });
  // The alpha channel survives the encode: opaque inside the artwork, clear outside it.
  assert.equal(decoded.stdout[(40 * width + 60) * 4 + 3], 255);
  assert.equal(decoded.stdout[(40 * width + 240) * 4 + 3], 0);
  // The travel survives too: the artwork's centroid moves between the first and the last frame.
  const centroidX = frame => {
    let sum = 0, count = 0;
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const offset = ((frame * height + y) * width + x) * 4;
      if (decoded.stdout[offset + 3] >= 200) { sum += x; count += 1; }
    }
    return count ? sum / count : -1;
  };
  assert.ok(centroidX(frames - 1) - centroidX(0) > 100, `the artwork does not travel: ${centroidX(0)} -> ${centroidX(frames - 1)}`);
} finally {
  await rm(root, { recursive: true, force: true });
}
