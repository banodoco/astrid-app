#!/usr/bin/env node
/**
 * Reading a finished recording the way nothing inside the browser can: ffmpeg
 * decodes it, and the frames and sound it contains are compared against what the
 * page observed while recording.
 *
 * Everything here is a measurement of bytes:
 *
 * - `frames(file, read)` decodes the picture and reads the frame-index strip off
 *   every frame, so a frame index in the file is a fact, not a guess.
 * - `timestamps(file)` gives every frame's presentation time in the container.
 * - `clicks(file, sound)` decodes the sound and finds each click and the burst
 *   pattern that says which second it is.
 * - `packets(file)` hashes every packet, so "nothing but the header changed" can
 *   be settled by comparing two lists rather than by trusting the writer.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { SOUND, decodeStrip } from './strip.mjs';

const run = (command, args, options = {}) => execFileSync(command, args, { maxBuffer: 1 << 30, ...options });

const number = (value) => (value === undefined || value === null ? null : Number(value));

/** `ffprobe`'s own reading of the file. */
export function probe(file) {
  const text = run('ffprobe', [
    '-v', 'error',
    '-show_format',
    '-show_streams',
    '-of', 'json',
    file,
  ]).toString();
  const parsed = JSON.parse(text);
  const stream = (kind) => parsed.streams.find((one) => one.codec_type === kind) ?? null;
  return {
    format: {
      name: parsed.format.format_name,
      duration: number(parsed.format.duration),
      size: Number(parsed.format.size),
      bit_rate: number(parsed.format.bit_rate),
      tags: parsed.format.tags ?? {},
    },
    video: stream('video'),
    audio: stream('audio'),
    streams: parsed.streams.length,
  };
}

/** Every video frame's presentation time, in container seconds, in decode order. */
export function timestamps(file) {
  const text = run('ffprobe', [
    '-v', 'error',
    '-select_streams', 'v:0',
    '-show_entries', 'frame=pts_time,pkt_size',
    '-of', 'csv=p=0',
    file,
  ]).toString();
  const rows = text
    .split('\n')
    .filter((line) => line.trim() !== '')
    .map((line) => {
      const [pts, size] = line.split(',');
      return { pts: Number(pts), size: Number(size) };
    });
  return rows;
}

/** Decode the picture and read the frame-index strip off every frame. */
export function frames(file, read) {
  const grey = run('ffmpeg', [
    '-v', 'error',
    '-i', file,
    '-map', '0:v:0',
    // `passthrough` matters: without it ffmpeg repeats pictures to fill the
    // container's nominal frame rate (a live WebM reads as 1000/1), and one
    // decoded picture would no longer be one frame of the file.
    '-fps_mode', 'passthrough',
    '-vf', `crop=${read.width}:${read.height}:${read.x}:${read.y},scale=${read.columns}:1:flags=area`,
    '-f', 'rawvideo',
    '-pix_fmt', 'gray',
    '-',
  ]);
  const count = Math.floor(grey.length / read.columns);
  const counters = new Int32Array(count);
  const clarity = new Float64Array(count);
  let unreadable = 0;
  for (let at = 0; at < count; at += 1) {
    const strip = new Float64Array(read.columns);
    for (let column = 0; column < read.columns; column += 1) strip[column] = grey[at * read.columns + column];
    const decoded = decodeStrip(strip, read);
    counters[at] = decoded.frame === null ? -1 : decoded.frame;
    clarity[at] = decoded.clarity;
    if (decoded.frame === null) unreadable += 1;
  }
  const readable = [...counters].filter((value) => value >= 0);
  const steps = readable.slice(1).map((value, at) => value - readable[at]);
  const sorted = [...steps].sort((a, b) => a - b);
  return {
    count,
    unreadable,
    first: readable[0] ?? null,
    last: readable[readable.length - 1] ?? null,
    /** How many source frames the file holds: the last index minus the first, plus one. */
    span: readable.length === 0 ? 0 : readable[readable.length - 1] - readable[0] + 1,
    dropped: readable.length === 0 ? 0 : readable[readable.length - 1] - readable[0] + 1 - readable.length,
    step: sorted.length === 0 ? null : sorted[Math.floor(sorted.length / 2)],
    stepMin: sorted[0] ?? null,
    stepMax: sorted[sorted.length - 1] ?? null,
    clarityMin: clarity.length === 0 ? null : Math.min(...clarity),
    counters,
    clarity,
  };
}

/** Decode the sound and find each click, with the second its burst pattern names. */
export function clicks(file, sound = SOUND) {
  const raw = run('ffmpeg', [
    '-v', 'error',
    '-i', file,
    '-map', '0:a:0',
    '-ac', '1',
    '-ar', String(sound.sampleRate),
    '-f', 'f32le',
    '-',
  ]);
  const samples = new Float32Array(raw.buffer, raw.byteOffset, Math.floor(raw.length / 4));
  const rate = sound.sampleRate;
  const window = Math.round(0.001 * rate);
  const found = [];
  let runStart = -1;
  for (let at = 0; at + window <= samples.length; at += window) {
    let peak = 0;
    for (let i = 0; i < window; i += 1) peak = Math.max(peak, Math.abs(samples[at + i]));
    if (peak > 0.35) {
      if (runStart < 0) runStart = at;
    } else if (runStart >= 0) {
      found.push(runStart);
      runStart = -1;
    }
  }
  if (runStart >= 0) found.push(runStart);
  // A second's sound is its click and then up to thirteen code bursts on a 50 ms
  // grid, so everything the detector finds over the next three quarters of a
  // second belongs to that one click. The next click is a whole second later.
  const clicksAt = [];
  for (const at of found) {
    const last = clicksAt[clicksAt.length - 1];
    if (last === undefined || at - last > rate * 0.8) clicksAt.push(at);
  }
  const burst = Math.round((sound.codeBurstMs / 1000) * rate);
  const gap = Math.round((sound.codeGapMs / 1000) * rate);
  const start = Math.round((sound.codeStartMs / 1000) * rate);
  const rms = (at, length) => {
    if (at < 0 || at + length > samples.length) return 0;
    let sum = 0;
    for (let i = Math.round(length * 0.2); i < Math.round(length * 0.8); i += 1) sum += samples[at + i] ** 2;
    return Math.sqrt(sum / Math.round(length * 0.6));
  };
  const marked = clicksAt.map((at, index) => {
    // Burst 0 is the sync burst; bits 0.. read from burst 1 onwards. The last
    // click's bursts may run past the end of the file, which is not a reading.
    const whole = at + start + (sound.codeBits + 1) * (burst + gap) < samples.length;
    let second = null;
    if (whole) {
      let value = 0;
      for (let bit = 0; bit < sound.codeBits; bit += 1) {
        const level = rms(at + start + (bit + 1) * (burst + gap), burst);
        if (level > 0.15) value |= 1 << bit;
      }
      second = value;
    }
    return {
      index,
      sample: at,
      seconds: at / rate,
      rms: rms(at, burst),
      /** The second the burst pattern names, or `null` when the file ends before its bursts do. */
      second,
    };
  });
  const spacing = marked.slice(1).map((one, at) => one.seconds - marked[at].seconds);
  const named = marked.filter((one) => one.second !== null);
  return {
    sampleRate: rate,
    samples: samples.length,
    clicks: marked,
    count: marked.length,
    /** The generated second the file's own sound starts at, from the first click's burst pattern. */
    firstSecond: marked[0]?.second ?? null,
    /** Every decoded second is exactly one more than the one before it. */
    sequential: named.every((one, at) => at === 0 || one.second === named[at - 1].second + 1),
    named: named.length,
    spacingMean: spacing.length === 0 ? null : spacing.reduce((a, b) => a + b, 0) / spacing.length,
    spacingMin: spacing.length === 0 ? null : Math.min(...spacing),
    spacingMax: spacing.length === 0 ? null : Math.max(...spacing),
  };
}

/** Every packet, with its own hash, so two files can be compared packet by packet. */
export function packets(file) {
  const text = run('ffprobe', [
    '-v', 'error',
    '-show_packets',
    '-show_data_hash', 'sha256',
    '-of', 'json',
    file,
  ]).toString();
  return JSON.parse(text).packets.map((packet) => ({
    stream: packet.stream_index,
    pts: packet.pts_time ?? null,
    dts: packet.dts_time ?? null,
    duration: packet.duration_time ?? null,
    size: packet.size,
    flags: packet.flags ?? '',
    hash: packet.data_hash ?? null,
  }));
}

/** A stable one-line summary of a packet list, for comparing two files. */
export function packetDigest(list) {
  return list.map((packet) => [packet.stream, packet.pts, packet.size, packet.flags, packet.hash].join(':')).join('\n');
}

/** Where a packet list first differs from another, or `null` when they are the same. */
export function firstPacketDifference(left, right) {
  const count = Math.max(left.length, right.length);
  for (let at = 0; at < count; at += 1) {
    const a = JSON.stringify(left[at] ?? null);
    const b = JSON.stringify(right[at] ?? null);
    if (a !== b) return { at, before: a, after: b };
  }
  return null;
}

/**
 * Everything worth knowing about one file, in one call: what `ffprobe` says, what
 * the sound contains, and — when the picture's strip geometry is given — the frame
 * index at every decoded frame with its container time.
 */
export function analyse(file, options = {}) {
  const read = options.read;
  const audio = clicks(file, options.sound ?? SOUND);
  const decoded = read === undefined ? null : frames(file, read);
  const times = decoded === null ? [] : timestamps(file);
  if (decoded !== null && decoded.count !== times.length) {
    // Every reading below pairs the picture decoded at one position with the
    // container time at the same position, so these two lists have to be the
    // same length. They are not, which would quietly mis-date every frame.
    throw new Error(
      `${file}: ffmpeg decoded ${decoded.count} pictures but ffprobe lists ${times.length} frames of video`,
    );
  }
  const count = decoded === null ? 0 : Math.min(decoded.count, times.length);
  const index = new Int32Array(count);
  for (let at = 0; at < count; at += 1) index[at] = decoded.counters[at];
  return {
    file,
    bytes: fs.statSync(file).size,
    probe: probe(file),
    audio,
    video:
      decoded === null
        ? null
        : {
            count: decoded.count,
            frames: count,
            unreadable: decoded.unreadable,
            first: decoded.first,
            last: decoded.last,
            span: decoded.span,
            dropped: decoded.dropped,
            step: decoded.step,
            stepMin: decoded.stepMin,
            stepMax: decoded.stepMax,
            clarityMin: decoded.clarityMin,
            pts: times.map((one) => one.pts),
            /** Every container time this frame index appears at, in order. */
            timesFor(frame) {
              const found = [];
              for (let at = 0; at < count; at += 1) if (index[at] === frame) found.push(times[at].pts);
              return found;
            },
          },
  };
}
