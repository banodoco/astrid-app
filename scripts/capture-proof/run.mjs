#!/usr/bin/env node
/**
 * The capture proof: the Recorder pack's recording parts, run on a hosted runner
 * against a real Chromium, a real MediaRecorder and a camera and microphone that
 * exist and whose contents are known.
 *
 * What runs is the pack's own code, imported by the page in
 * `examples/recorder-capture-proof`. This script serves that page from its own
 * build output, drives it a step at a time, decodes what came out with ffmpeg,
 * and decides whether the numbers the pack is designed to produce are the numbers
 * that came out. It exits non-zero when a stated limit is missed.
 *
 *   PROOF_JOB=parts|format|long|engine|crash|strict|copy node scripts/capture-proof/run.mjs
 *
 * Nothing here deploys, publishes, or reaches any service: one Chromium, one
 * local HTTP server on loopback, and ffmpeg on the files it wrote.
 */
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import { analyse, firstPacketDifference, packetDigest, packets, probe } from './analyze.mjs';
import { browserRoots, browserTree, decodeAll, killBrowser, stillAlive } from './crashtools.mjs';
import { writeAll } from './media.mjs';

const repoRoot = path.resolve(fileURLToPath(new URL('../..', import.meta.url)));
const job = process.env.PROOF_JOB?.trim() || 'parts';
const outDir = process.env.PROOF_OUT_DIR?.trim() || path.join(repoRoot, 'artifacts/capture-proof', job);
const mediaDir = process.env.PROOF_MEDIA_DIR?.trim() || path.join(repoRoot, 'artifacts/capture-proof/media');
const filesDir = path.join(outDir, 'files');
const port = Number(process.env.PROOF_PORT?.trim() || 4399);
const origin = `http://127.0.0.1:${port}`;
const configPath = 'examples/recorder-capture-proof/vite.config.ts';
const distDir = path.join(repoRoot, 'dist/recorder-capture-proof');
/** The one frame rate every device file is written at, and the one the pack asks for. */
const FRAME_HZ = 30;
const FRAME_S = 1 / FRAME_HZ;

/** The stated limits: what the run fails on. */
const LIMITS = {
  markFrames: 2,
  lengthFrames: 1,
  bytes: 'identical',
  /** The most a crash may cost, in seconds of take: what was recorded minus what came back. */
  crashLossS: 3,
  /** The longest a single piece may take to be saved, in milliseconds; this or more fails the run. */
  saveWaitMs: 5_000,
  /** How far a decode of the whole file may end from the length the file states, in seconds. */
  decodeEndS: 0.25,
};

const checks = [];

/** The report being built, so a run that dies still hands over everything it saw. */
let partial = null;

function check(name, ok, detail, limit) {
  checks.push({ name, ok: Boolean(ok), detail, limit: limit ?? null });
  if (!ok) process.stderr.write(`  FAIL ${name}: ${detail}\n`);
  return ok;
}

const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function build() {
  process.stdout.write(`building the proof page from ${process.env.ASTRID_CHECKOUT ?? '(no checkout)'}\n`);
  execFileSync(process.execPath, [path.join(repoRoot, 'node_modules/vite/bin/vite.js'), 'build', '--config', configPath], {
    cwd: repoRoot,
    env: process.env,
    stdio: ['ignore', 'inherit', 'inherit'],
  });
}

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript',
  '.mjs': 'text/javascript',
  '.css': 'text/css',
  '.json': 'application/json',
  '.png': 'image/png',
  '.wasm': 'application/wasm',
  '.webm': 'video/webm',
};

/** The built page, the media manifest, and one place to post finished files. */
function startServer() {
  const server = http.createServer((request, response) => {
    const url = new URL(request.url ?? '/', origin);
    if (request.method === 'POST' && url.pathname.startsWith('/upload/')) {
      const name = path.basename(decodeURIComponent(url.pathname.slice('/upload/'.length)));
      const target = path.join(filesDir, name);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      const sink = fs.createWriteStream(target);
      request.pipe(sink);
      sink.on('finish', () => {
        response.writeHead(200, { 'content-type': 'text/plain' });
        response.end('ok');
      });
      sink.on('error', () => response.writeHead(500).end('failed'));
      return;
    }
    const request_ = url.pathname === '/' ? '/index.html' : url.pathname;
    // The same page, served by a host that refuses the camera and the microphone
    // outright — the one refusal a browser with a working device can still give.
    const refused = url.pathname === '/denied.html';
    const file =
      url.pathname === '/media.json'
        ? path.join(mediaDir, 'media.json')
        : refused
          ? path.join(distDir, 'index.html')
          : path.join(distDir, request_);
    if (!file.startsWith(distDir) && url.pathname !== '/media.json') {
      response.writeHead(403).end('no');
      return;
    }
    fs.readFile(file, (error, bytes) => {
      if (error) {
        response.writeHead(404, { 'content-type': 'text/plain' }).end(`not here: ${request_}`);
        return;
      }
      response.writeHead(200, {
        'content-type': refused ? 'text/html; charset=utf-8' : MIME[path.extname(file)] ?? 'application/octet-stream',
        ...(refused ? { 'permissions-policy': 'camera=(), microphone=()' } : {}),
      });
      response.end(bytes);
    });
  });
  return new Promise((resolve) => server.listen(port, '127.0.0.1', () => resolve(server)));
}

function deviceArgs(device, { fakeUi = true } = {}) {
  const args = [
    '--use-fake-device-for-media-stream',
    `--use-file-for-fake-video-capture=${path.join(mediaDir, device.y4m)}`,
    `--use-file-for-fake-audio-capture=${path.join(mediaDir, device.wav)}`,
    '--no-sandbox',
    '--disable-dev-shm-usage',
  ];
  if (fakeUi) args.push('--use-fake-ui-for-media-stream');
  return args;
}

/** A browser, the Playwright build, or the runner's own Chrome when it has one. */
async function launch(browser, device, options = {}) {
  return chromium.launch({
    args: deviceArgs(device, options),
    ...(browser === 'chrome' ? { channel: 'chrome' } : {}),
  });
}

/** How long a single call into the page may take before the job gives up on it. */
const CALL_TIMEOUT_MS = 60_000;

async function call(page, name, ...args) {
  return callWithin(page, CALL_TIMEOUT_MS, name, ...args);
}

/** The same, for the calls a job knows will take as long as the take they record. */
async function callWithin(page, budgetMs, name, ...args) {
  const pending = page.evaluate(
    ([path_, values]) => {
      const target = path_.split('.').reduce((object, key) => object?.[key], window.captureProof);
      if (typeof target !== 'function') throw new Error(`${path_} is not a function on the proof page`);
      return target(...values);
    },
    [name, args],
  );
  // The race is what reports a call that never comes back; this keeps its
  // rejection from being an unhandled one either way.
  pending.catch(() => {});
  return Promise.race([
    pending,
    wait(budgetMs).then(() => {
      throw new Error(`${name} did not answer within ${budgetMs} ms`);
    }),
  ]);
}

async function ready(page) {
  await page.waitForFunction(
    () => document.documentElement.dataset.proofReady === 'ready' || document.documentElement.dataset.proofFailed !== undefined,
    null,
    { timeout: 60_000 },
  );
  const broke = await page.evaluate(() => document.documentElement.dataset.proofFailed ?? null);
  if (broke !== null) throw new Error(`the proof page could not start: ${broke}`);
  // A real click, the way a person starts a take: the page then has the user
  // activation the browser wants before it lets anything play.
  await page.mouse.click(4, 4);
}

async function open(page, url = '/') {
  await page.goto(`${origin}${url}`, { waitUntil: 'domcontentloaded', timeout: 60_000 });
  await ready(page);
}

/** A real reload, which is what the local takes and the engine both have to survive. */
async function reload(page) {
  await page.reload({ waitUntil: 'domcontentloaded' });
  await ready(page);
}

/** The card times the engine will be asked to match, in milliseconds from the take's start. */
const CARDS = [2_100, 5_700, 9_400, 13_200, 16_800];

/**
 * The cards to show, and when. The take opens on `prompt-1`, and the engine
 * treats showing the card already on screen as no change at all, so the plan
 * starts at `prompt-2` and never repeats a neighbour: five real changes, six
 * visits, and a mark for each of them to check.
 */
const CARD_ORDER = [2, 3, 1, 2, 3];

/** How long the engine job records for in each of its takes. */
const VOICE_SECONDS = 6;

function cardPlan() {
  return CARDS.map((atMs, index) => ({ atMs, promptId: `prompt-${CARD_ORDER[index % CARD_ORDER.length]}` }));
}

/** The first frame the strip could be read off at or after `fromMs`. */
function firstSampledAt(frames, fromMs) {
  const readable = frames.filter((row) => row.frame !== null && row.captureTime !== null);
  return readable.find((row) => row.captureTime >= fromMs) ?? readable[0] ?? null;
}

/**
 * The frame being captured at a wall moment: the last one tapped at or before it.
 *
 * A moment before the very first tap — the take's own start, which is set just
 * before `start()` and so precedes the first frame the element ever presented —
 * answers with that first frame: it is the picture the file opens on, and saying
 * "no frame" there would throw away the one mark the start is made of.
 */
function frameShowingAt(frames, wallMs) {
  let found = null;
  for (const row of frames) {
    if (row.frame === null || row.captureTime === null) continue;
    if (row.captureTime <= wallMs) found = row;
    else {
      if (found === null) found = row;
      break;
    }
  }
  return found;
}

/** Which occurrence of a frame index the file holds nearest an expected time. */
function nearest(times, expected) {
  if (times.length === 0) return null;
  return times.reduce((best, value) => (Math.abs(value - expected) < Math.abs(best - expected) ? value : best), times[0]);
}

/** The container time a frame index appears at, or the file's nearest end when it kept none of it. */
function pictureTime(video, frame) {
  const times = video.timesFor(frame);
  if (times.length > 0) return times[0];
  // The recorder can start a moment after the page's tap did, so the very first
  // mark can name a frame the file never kept; its own first frame is the answer.
  if (video.first !== null && frame < video.first && video.first - frame <= FRAME_HZ) return video.timesFor(video.first)[0] ?? null;
  if (video.last !== null && frame > video.last && frame - video.last <= FRAME_HZ) return video.timesFor(video.last)[0] ?? null;
  return null;
}

/**
 * Where the file really is at a wall moment, in the camera's own terms.
 *
 * The page's tap gives the wall time each frame arrived and the file gives the
 * container time of that same frame. Between two frames the file simply follows
 * the wall clock, so the file time of a moment in between is the frame's own time
 * plus the wall time since that frame arrived. Nothing here comes from the pack's
 * clock — this is the ground truth its marks are checked against.
 */
function markTruth(frames, video, wallMs) {
  const shown = frameShowingAt(frames, wallMs);
  if (shown === null || shown.captureTime === null) {
    return { frame: null, captureTimeMs: null, lowerSeconds: null, upperSeconds: null, fileSeconds: null };
  }
  const lower = pictureTime(video, shown.frame);
  const after = frames.find((row) => row.frame !== null && row.captureTime !== null && row.captureTime > wallMs);
  const upper = after === undefined ? null : pictureTime(video, after.frame);
  return {
    frame: shown.frame,
    captureTimeMs: Number(shown.captureTime.toFixed(1)),
    lowerSeconds: lower,
    upperSeconds: upper,
    fileSeconds: lower === null ? null : lower + (wallMs - shown.captureTime) / 1000,
  };
}

/** Compare every mapped card mark against where the picture really was at that moment. */
function measureMarks({ clock, frames, marks, video, frameS }) {
  const rows = [];
  for (const mark of marks) {
    const truth = markTruth(frames, video, mark.startMs);
    const mapped = clock.ok ? (clock.marks.find((one) => one.id === mark.id) ?? null) : null;
    rows.push({
      id: mark.id,
      promptId: mark.promptId,
      startMs: Number(mark.startMs.toFixed(1)),
      frame: truth.frame,
      captureTime: truth.captureTimeMs,
      frameSeconds: truth.lowerSeconds === null ? null : Number(truth.lowerSeconds.toFixed(4)),
      nextFrameSeconds: truth.upperSeconds === null ? null : Number(truth.upperSeconds.toFixed(4)),
      claimed: mapped === null ? null : Number(mapped.start.toFixed(4)),
      truth: truth.fileSeconds === null ? null : Number(truth.fileSeconds.toFixed(4)),
      errorMs: mapped === null || truth.fileSeconds === null ? null : Number(((mapped.start - truth.fileSeconds) * 1000).toFixed(2)),
      errorFrames:
        mapped === null || truth.fileSeconds === null ? null : Number(((mapped.start - truth.fileSeconds) / frameS).toFixed(2)),
      /** The claim falls inside the display of the frame the camera was showing. */
      insideFrame:
        mapped === null || truth.lowerSeconds === null
          ? null
          : mapped.start >= truth.lowerSeconds - 1e-6 &&
            (truth.upperSeconds === null || mapped.start <= truth.upperSeconds + 1e-6),
    });
  }
  return rows;
}

/**
 * Whether sound and picture keep their distance, from the file alone.
 *
 * Both the fake camera and the fake microphone are files, and the browser opens
 * them at moments of its own choosing, so the picture's own frame count and the
 * sound's own second count do not share an origin. Their *offset* is therefore
 * the harness's, not the recorder's — but whether it stays the same across a take
 * is the recorder's, and that is what this measures: the spread of the distance
 * between a named second's click and the picture that names the same second.
 */
function avZero(video, audio) {
  const pairs = [];
  for (const click of audio.clicks) {
    if (click.second === null) continue;
    const frameIndex = click.second * FRAME_HZ;
    const picture = nearest(video.timesFor(frameIndex), click.seconds);
    if (picture === null) continue;
    pairs.push({ second: click.second, sound: click.seconds, picture, deltaMs: Number(((picture - click.seconds) * 1000).toFixed(2)) });
  }
  const deltas = pairs.map((pair) => pair.deltaMs);
  const spanS = pairs.length < 2 ? 0 : pairs[pairs.length - 1].second - pairs[0].second;
  const spreadMs = deltas.length === 0 ? null : Number((Math.max(...deltas) - Math.min(...deltas)).toFixed(2));
  // Neighbouring seconds whose pictures are one second apart in frames: how long
  // each really took, sound against picture. A dropped frame changes neither.
  const gaps = [];
  for (let at = 1; at < pairs.length; at += 1) {
    if (pairs[at].second - pairs[at - 1].second !== 1) continue;
    gaps.push({
      second: pairs[at].second,
      soundGap: Number((pairs[at].sound - pairs[at - 1].sound).toFixed(6)),
      pictureGap: Number((pairs[at].picture - pairs[at - 1].picture).toFixed(6)),
    });
  }
  const soundGaps = gaps.map((one) => one.soundGap);
  const pictureGaps = gaps.map((one) => one.pictureGap);
  const meanSound = soundGaps.length === 0 ? null : soundGaps.reduce((a, b) => a + b, 0) / soundGaps.length;
  const meanPicture = pictureGaps.length === 0 ? null : pictureGaps.reduce((a, b) => a + b, 0) / pictureGaps.length;
  return {
    pairs: pairs.length,
    spanS,
    /** The two fake sources start at different moments; this is the harness's own offset. */
    offsetMs: deltas.length === 0 ? null : Number((deltas.reduce((a, b) => a + b, 0) / deltas.length).toFixed(2)),
    spreadMs,
    /** A second of sound against a second of picture, over every whole second in between. */
    secondGaps: gaps.length,
    soundSecondS: meanSound === null ? null : Number(meanSound.toFixed(6)),
    pictureSecondS: meanPicture === null ? null : Number(meanPicture.toFixed(6)),
    rateRatio: meanPicture === null || meanSound === null ? null : Number((meanPicture / meanSound).toFixed(6)),
    driftPpm: meanPicture === null || meanSound === null ? null : Number(((meanPicture / meanSound - 1) * 1e6).toFixed(1)),
    first: pairs[0] ?? null,
    last: pairs[pairs.length - 1] ?? null,
  };
}

function analyseFile(name, read) {
  const file = path.join(filesDir, name);
  if (!fs.existsSync(file)) throw new Error(`the page never posted ${name}`);
  return analyse(file, read === null ? {} : { read });
}

// ------------------------------------------------------------------ the jobs

/** What the browser will record and what it said it did (item 1). */
async function jobFormat(page, report) {
  const formats = await call(page, 'probeFormats');
  report.formats = formats;
  const id = formats.take.id;
  const readBack = await call(page, 'readBack', id);
  const finished = await call(page, 'finishAndProbe', id);
  const uploaded = await call(page, 'uploadTakeFiles', id, 'probe');
  report.finished = finished;
  report.uploaded = uploaded;
  const raw = analyseFile('probe.webm', null);
  const repaired = analyseFile('probe.repaired.webm', null);
  report.files = { raw: summary(raw), repaired: summary(repaired) };
  report.reported = {
    format: formats.take.report,
    mimeType: formats.take.format,
    settings: formats.take.settings,
    requested: formats.options,
    deviceWidth: report.manifest.probe.width,
    deviceHeight: report.manifest.probe.height,
  };
  check(
    'a take was recorded at all',
    formats.take.pieces.count > 0 && formats.take.pieces.bytes > 0,
    `${formats.take.pieces.count} pieces, ${formats.take.pieces.bytes} bytes`,
  );
  check(
    'the recorder used the format the pack chose',
    formats.take.report !== null && String(formats.take.report.format).includes((formats.format ?? '').split(';')[0]),
    `chose ${formats.format}, recorder reported ${formats.take.report?.format}`,
  );
  check(
    'the file decodes and carries both tracks',
    raw.probe.video !== null && raw.probe.audio !== null,
    `${raw.probe.format.name}, ${raw.probe.format.duration}s, ${raw.probe.streams} streams`,
  );
  check(
    'the recorded file is the size the device was',
    raw.probe.video?.width === report.manifest.probe.width && raw.probe.video?.height === report.manifest.probe.height,
    `device ${report.manifest.probe.width}x${report.manifest.probe.height}, file ${raw.probe.video?.width}x${raw.probe.video?.height}`,
  );
  check(
    'the recorded sound is what the pack asked for',
    Number(raw.probe.audio?.sample_rate) === 48_000,
    `asked 48000, file says ${raw.probe.audio?.sample_rate}, ${raw.probe.audio?.channels} channel(s), ${raw.probe.audio?.codec_name}`,
  );
  report.av = { raw: { firstFrame: raw.video?.first, audioClicks: raw.audio.count, clickSpacing: raw.audio.spacingMean } };
  report.readBack = readBack;
}

function summary(analysis) {
  return {
    bytes: analysis.bytes,
    format: analysis.probe.format,
    video: {
      codec: analysis.probe.video?.codec_name,
      profile: analysis.probe.video?.profile,
      width: analysis.probe.video?.width,
      height: analysis.probe.video?.height,
      frameRate: analysis.probe.video?.r_frame_rate,
      bitRate: analysis.probe.video?.bit_rate ?? null,
    },
    audio: {
      codec: analysis.probe.audio?.codec_name,
      sampleRate: analysis.probe.audio?.sample_rate,
      channels: analysis.probe.audio?.channels,
      bitRate: analysis.probe.audio?.bit_rate ?? null,
    },
    clicks: analysis.audio.count,
    firstFrame: analysis.video?.first ?? null,
    frames: analysis.video?.frames ?? null,
    dropped: analysis.video?.dropped ?? null,
  };
}

/**
 * One camera take, end to end: the bytes through the local takes, the length
 * written in, and the card times mapped against the frame counter (items 2-4).
 */
async function jobTake(page, report, { label, seconds, read }) {
  const run = await callWithin(page, (seconds + 30) * 1000, 'recordTake', { label, seconds, device: 'long', cards: cardPlan() });
  const counters = await call(page, 'countersAtMarks', run, read);
  report.run = run;
  report.counters = counters;
  process.stdout.write(
    `  ${label}: ${run.pieces.count} pieces, ${run.pieces.bytes} bytes, ${run.frameRows} frames tapped, ` +
      `${run.chunks.filter((chunk) => chunk.timecodeMs !== null).length}/${run.chunks.length} pieces had a timecode\n`,
  );

  // The reload: the bytes must come back exactly as they went in.
  await reload(page);
  const readBack = await call(page, 'readBack', run.id);
  report.readBack = readBack;
  check(
    `the take survives a reload, byte for byte (${label})`,
    readBack.joined === run.joined && readBack.bytes === run.pieces.bytes,
    `wrote ${run.pieces.bytes} bytes (${run.joined.slice(0, 16)}), read ${readBack.bytes} bytes (${String(readBack.joined).slice(0, 16)})`,
    LIMITS.bytes,
  );
  check(
    `the checkpoint counts the pieces that are there (${label})`,
    readBack.checkpoint.count === run.pieces.count && readBack.checkpoint.bytes === run.pieces.bytes,
    `checkpoint ${readBack.checkpoint.count} pieces / ${readBack.checkpoint.bytes} bytes, wrote ${run.pieces.count} / ${run.pieces.bytes}`,
  );

  const finished = await call(page, 'finishAndProbe', run.id);
  report.finished = finished;
  const uploaded = await call(page, 'uploadTakeFiles', run.id, label);
  report.uploaded = uploaded;
  const raw = analyseFile(`${label}.webm`, read);
  const repaired = analyseFile(`${label}.repaired.webm`, read);
  report.raw = { file: summary(raw), packets: packets(path.join(filesDir, `${label}.webm`)).length };
  report.repaired = { file: summary(repaired) };
  report.length = {
    measuredBefore: finished.measuredBefore,
    measuredAfter: finished.measuredAfter,
    fixed: { ok: finished.fixed.ok, status: finished.fixed.status, seconds: finished.fixed.seconds, layout: finished.fixed.layout, source: finished.fixed.source },
    repairMs: Number(finished.repairMs.toFixed(1)),
    videoBefore: finished.videoBefore,
    videoAfter: finished.videoAfter,
    ffprobeBefore: raw.probe.format.duration,
    ffprobeAfter: repaired.probe.format.duration,
  };
  const seconds_ = finished.fixed.ok ? finished.fixed.seconds : null;
  if (seconds_ === null) {
    check(`the length could be written (${label})`, false, JSON.stringify(finished.fixed));
    report.run.frames = run.frames.slice(0, 4);
    return { run, finished, raw, repaired };
  }
  check(
    `ffprobe agrees with the length the pack wrote (${label})`,
    Math.abs(repaired.probe.format.duration - seconds_) <= LIMITS.lengthFrames * FRAME_S,
    `pack wrote ${seconds_}s, ffprobe reads ${repaired.probe.format.duration}s`,
    `${LIMITS.lengthFrames} frame (${(LIMITS.lengthFrames * FRAME_S).toFixed(3)}s)`,
  );
  check(
    `<video> reports the length the pack wrote (${label})`,
    finished.videoAfter !== null && finished.videoAfter.duration !== null && Math.abs(finished.videoAfter.duration - seconds_) <= LIMITS.lengthFrames * FRAME_S,
    `pack wrote ${seconds_}s, the element reports ${finished.videoAfter?.duration}s (was ${finished.videoBefore.duration}s)`,
    `${LIMITS.lengthFrames} frame`,
  );
  check(
    `<video> seeks near the end of the repaired file (${label})`,
    finished.videoAfter !== null && finished.videoAfter.seekedAt !== null && finished.videoAfter.seekedAt > seconds_ - 0.5,
    finished.videoAfter === null
      ? 'no repaired file'
      : `asked for ${(seconds_ - 0.25).toFixed(2)}s, landed at ${finished.videoAfter.seekedAt}${finished.videoAfter.seekError === null ? '' : ` (${finished.videoAfter.seekError})`}`,
  );
  check(
    `the repaired file plays to the end (${label})`,
    finished.videoAfter !== null && finished.videoAfter.playedToEnd,
    finished.videoAfter?.playedToEnd === true ? `played for ${finished.videoAfter.playedSeconds}s` : String(finished.videoAfter?.failure ?? finished.videoAfter?.seekError),
  );
  const before = packets(path.join(filesDir, `${label}.webm`));
  const after = packets(path.join(filesDir, `${label}.repaired.webm`));
  const difference = firstPacketDifference(before, after);
  check(
    `every packet is unchanged by the repair (${label})`,
    difference === null && before.length === after.length,
    difference === null
      ? `${after.length} packets identical`
      : `packet ${difference.at} of ${before.length}/${after.length}: ${difference.before} → ${difference.after}`,
    LIMITS.bytes,
  );
  report.packetDigest = packetDigest(after).length;

  if (report.counters !== undefined && report.counters !== null) {
    const marks = run.marks.map((mark) => ({ id: mark.id, promptId: mark.promptId, startMs: mark.startMs, endMs: mark.endMs }));
    const frameRate = run.settings?.frameRate ?? null;
    const frameS = frameRate === null ? 1 / 15 : 1 / frameRate;
    const first = firstSampledAt(run.frames, run.startedMs);
    const clock = await call(page, 'mapCards', {
      startedMs: run.startedMs,
      endMs: run.endMs,
      lengthS: seconds_,
      frameS,
      chunks: run.chunks.map((chunk) => ({ arrivedMs: chunk.arrivedMs, timecodeMs: chunk.timecodeMs })),
      ...(first === null ? {} : { firstSampleMs: first.captureTime }),
      marks,
    });
    report.clock = { result: clock, frameS, firstSampleMs: first?.captureTime ?? null };
    report.markErrors = measureMarks({ clock, frames: run.frames, marks, video: repaired.video, frameS });
    report.avZero = avZero(repaired.video, repaired.audio);
    report.sound = {
      count: raw.audio.count,
      named: raw.audio.named,
      firstSecond: raw.audio.firstSecond,
      sequential: raw.audio.sequential,
      spacingMean: raw.audio.spacingMean,
      spacingMin: raw.audio.spacingMin,
      spacingMax: raw.audio.spacingMax,
      clicks: raw.audio.clicks,
    };
    check(
      `the sound carried one whole second per second (${label})`,
      raw.audio.count >= seconds - 2 && raw.audio.count <= seconds + 1 && Math.abs(raw.audio.spacingMean - 1) <= 2 * frameS,
      `${raw.audio.count} clicks over ${seconds}s, mean spacing ${raw.audio.spacingMean}s (${raw.audio.spacingMin}..${raw.audio.spacingMax}), ${raw.audio.named} named, in order ${raw.audio.sequential}`,
      `mean spacing 1s ±${(2 * frameS).toFixed(3)}s`,
    );
    // Reported, not judged: the two fake sources are two files the browser opens
    // at moments of its own choosing, so their absolute offset is the harness's,
    // and what is left over is the browser's own sampling wobble.
    process.stdout.write(`  sound against picture: ${JSON.stringify(report.avZero)}\n`);
    report.observations = {
      captureTime: run.frames.filter((row) => row.captureTime !== null).length,
      captureTimeMissing: run.frames.filter((row) => row.captureTime === null).length,
      timecodePieces: run.chunks.filter((chunk) => chunk.timecodeMs !== null).length,
      pieces: run.chunks.length,
      firstTimecodeMs: run.chunks.find((chunk) => chunk.timecodeMs !== null)?.timecodeMs ?? null,
      lastTimecodeMs: [...run.chunks].reverse().find((chunk) => chunk.timecodeMs !== null)?.timecodeMs ?? null,
      frameS,
    };
    process.stdout.write(
      `  clock: ${clock.ok ? 'mapped' : `refused (${clock.reason})`} — ${JSON.stringify(clock.ok ? clock.fit : clock.detail)}\n` +
        report.markErrors.map((row) => `    ${row.id} frame ${row.frame} claimed ${row.claimed} truth ${row.truth} error ${row.errorMs}ms (${row.errorFrames} frames)\n`).join(''),
    );
    check(
      `clock.ts mapped the card times (${label})`,
      clock.ok === true,
      clock.ok ? `errorS claimed ${clock.errorS}` : `${clock.reason}: ${clock.detail}`,
    );
    const worst = report.markErrors
      .filter((row) => row.errorFrames !== null)
      .reduce((most, row) => Math.max(most, Math.abs(row.errorFrames)), 0);
    check(
      `every card mark lands inside the frame the camera was showing (${label})`,
      report.markErrors.length > 0 && report.markErrors.every((row) => row.insideFrame === true),
      JSON.stringify(report.markErrors.map((row) => [row.id, row.claimed, row.frameSeconds, row.nextFrameSeconds])),
    );
    check(
      `every card mark lands within ${LIMITS.markFrames} frames of the picture (${label})`,
      report.markErrors.length > 0 && report.markErrors.every((row) => row.errorFrames !== null && Math.abs(row.errorFrames) <= LIMITS.markFrames),
      `worst ${worst.toFixed(2)} frames, claimed error ${clock.ok ? clock.errorS : 'n/a'}s`,
      `±${LIMITS.markFrames} frames`,
    );
    check(
      `the claimed error is not smaller than the real one (${label})`,
      clock.ok === true && report.markErrors.every((row) => row.errorMs === null || Math.abs(row.errorMs) / 1000 <= clock.errorS + 1e-9),
      `claimed ${clock.ok ? clock.errorS : 'n/a'}s, worst real ${(worst * frameS).toFixed(4)}s`,
    );
  }
  // The frame table is nine thousand rows on a five-minute take; the numbers it
  // produced are what matters, and results.json keeps the first few rows of it.
  report.run.frames = run.frames.slice(0, 4);
  return { run, finished, raw, repaired };
}

/** A take that runs out of quota in the middle, and what is left after a reload (item 5). */
async function jobQuota(page, report) {
  const session = await page.context().newCDPSession(page);
  await session.send('Storage.overrideQuotaForOrigin', { origin, quotaSize: 1024 * 1024 });
  process.stdout.write('  quota overridden to 1 MiB for this origin\n');
  report.quota = { before: await call(page, 'freeSpace') };
  let run = null;
  try {
    run = await callWithin(page, 150_000, 'recordTake', {
      label: 'quota',
      seconds: 90,
      device: 'long',
      stopOnWriteError: true,
    });
  } finally {
    await session.send('Storage.overrideQuotaForOrigin', { origin });
  }
  report.quota.run = run;
  process.stdout.write(
    `  quota take: stopped by ${run.stoppedBy} after ${run.chunks.length} pieces (${run.pieces.bytes} bytes written), error ${JSON.stringify(run.writeError)}\n`,
  );
  check(
    'a write did fail once the origin ran out of quota',
    run.writeError !== null,
    run.writeError === null ? 'ninety seconds of recording never ran out of room' : JSON.stringify(run.writeError),
  );
  await reload(page);
  const afterReload = await call(page, 'readBack', run.id);
  report.quota.afterReload = afterReload;
  report.quota.takeAfterReload = afterReload.take;
  const recovered = await call(page, 'recover', run.id);
  report.quota.recovered = recovered;
  const afterRecovery = await call(page, 'readBack', run.id);
  report.quota.afterRecovery = afterRecovery;
  check(
    'everything written before the failure is still there after a reload',
    afterReload.bytes === run.writtenBytes && afterReload.joined === run.writtenJoined,
    `wrote ${run.writtenBytes} bytes (${String(run.writtenJoined).slice(0, 16)}), reload read ${afterReload.bytes} bytes (${String(afterReload.joined).slice(0, 16)})`,
    LIMITS.bytes,
  );
  check(
    'the interrupted take is kept as partial with a reason',
    recovered.state === 'partial' && typeof recovered.partial_reason === 'string' && recovered.partial_reason.length > 0,
    `state ${recovered.state}, reason ${JSON.stringify(recovered.partial_reason)}`,
  );
  check(
    'recovery did not disturb the bytes',
    afterRecovery.joined === run.writtenJoined && afterRecovery.bytes === run.writtenBytes,
    `${afterRecovery.bytes} bytes, ${String(afterRecovery.joined).slice(0, 16)}`,
    LIMITS.bytes,
  );
}

/** The worklet from a Blob URL, on the App's own page and under a strict policy (item 6). */
async function jobWorklet(page, report, context) {
  const plain = await call(page, 'workletCheck', { seconds: 1.5 });
  report.worklet = { plain };
  process.stdout.write(`  worklet on the app page: ${JSON.stringify(plain)}\n`);
  check(
    'the capture worklet loads from a Blob URL and runs',
    plain.loaded && plain.nodeCreated && plain.blocks > 0 && plain.done && plain.failure === null,
    JSON.stringify(plain),
  );
  report.worklet.underPolicy = {};
  for (const [name, url] of [
    ['noBlob', '/worklet-csp.html'],
    ['blobScripts', '/worklet-blob-csp.html'],
  ]) {
    const page_ = await context.newPage();
    // Whatever the browser says about the refusal, in its own words.
    const said = [];
    page_.on('console', (message) => {
      if (message.type() === 'error') said.push(message.text());
    });
    try {
      await open(page_, url);
      const result = await page_.evaluate(() => document.documentElement.dataset.proofResult ?? null);
      report.worklet.underPolicy[name] = result === null ? null : { ...JSON.parse(result), console: said };
      process.stdout.write(`  worklet under ${name}: ${result} ${JSON.stringify(said)}\n`);
    } finally {
      await page_.close();
    }
  }
}

/** The engine, driven through its own public surface (stage 2). */
async function jobEngine(page, report, context) {
  const attached = await call(page, 'engine.attach');
  report.engine = { attached };
  check('the pack commit under test has the engine', attached.present === true, JSON.stringify(attached.at));
  if (attached.present !== true) return;
  const scope = { personId: 'person-proof', workspaceId: 'workspace-proof', projectId: 'project-proof' };
  await call(page, 'engine.scope', scope);

  // 1. A camera take, with the card marks measured against the counter.
  await call(page, 'engine.start', 'camera');
  await call(page, 'engine.tap', 'long');
  const cardTimes = [];
  for (const card of cardPlan()) {
    await wait(card.atMs - (cardTimes.length === 0 ? 0 : CARDS[cardTimes.length - 1]));
    const shown = await call(page, 'engine.card', card.promptId);
    cardTimes.push({ atMs: card.atMs, promptId: card.promptId, wall: shown.wallMs, took: shown.took });
    await wait(50);
  }
  await wait(2_000);
  check(
    'the engine accepted every card it was shown',
    cardTimes.length > 0 && cardTimes.every((card) => card.took === true),
    JSON.stringify(cardTimes.map((card) => [card.promptId, card.took])),
  );
  const camera = await call(page, 'engine.stop');
  const cameraFrames = await call(page, 'engine.untap');
  report.engine.camera = { result: camera, cards: cardTimes, frames: cameraFrames.length };
  process.stdout.write(`  engine camera take: ${JSON.stringify(camera?.outcome)} ${JSON.stringify(camera?.reason)} cards ${JSON.stringify(camera?.cards)}\n`);
  check('the engine recorded a camera take', camera !== null && camera.outcome === 'complete', JSON.stringify(camera?.outcome));
  // The engine opens a visit for the card that was on screen when it started, so
  // it owes one mark for that and one for every change this run made.
  const expectedMarks = cardTimes.length + 1;
  check(
    'the engine matched the cards it was shown',
    Array.isArray(camera?.take?.marks) && camera.take.marks.length === expectedMarks,
    `${camera?.take?.marks?.length ?? 0} marks for ${expectedMarks} visits (opening card + ${cardTimes.length} changes), cards note ${JSON.stringify(camera?.cards)}`,
  );
  if (camera?.take !== null && camera?.take !== undefined) {
    const read = report.manifest.long.read;
    const uploaded = await call(page, 'uploadTakeFiles', camera.take.id, 'engine-camera');
    report.engine.camera.uploaded = uploaded;
    const file = analyseFile('engine-camera.webm', read);
    const repaired = analyseFile('engine-camera.repaired.webm', read);
    report.engine.camera.file = summary(file);
    const frameS = frameSeconds(repaired.probe.video?.r_frame_rate);
    const rows = [];
    for (const [index, mark] of camera.take.marks.entries()) {
      // Mark 0 is the opening card; the rest answer to the changes.
      const wanted = cardTimes[index - 1] ?? null;
      // The engine reports both the cards it was shown and the wall moment each
      // change happened, so the truth is the same measurement as in the parts job.
      const truth = wanted === null ? null : markTruth(cameraFrames, repaired.video, wanted.wall);
      rows.push({
        id: mark.id,
        promptId: mark.prompt_id,
        expected: wanted?.promptId ?? null,
        shownAtMs: wanted?.wall ?? null,
        frame: truth?.frame ?? null,
        frameSeconds: truth?.lowerSeconds === undefined || truth.lowerSeconds === null ? null : Number(truth.lowerSeconds.toFixed(4)),
        claimed: Number(mark.start.toFixed(4)),
        truth: truth?.fileSeconds === undefined || truth.fileSeconds === null ? null : Number(truth.fileSeconds.toFixed(4)),
        errorMs: truth?.fileSeconds === undefined || truth.fileSeconds === null ? null : Number(((mark.start - truth.fileSeconds) * 1000).toFixed(2)),
        errorFrames:
          truth?.fileSeconds === undefined || truth.fileSeconds === null ? null : Number(((mark.start - truth.fileSeconds) / frameS).toFixed(2)),
        insideFrame:
          truth?.lowerSeconds === undefined || truth.lowerSeconds === null
            ? null
            : mark.start >= truth.lowerSeconds - 1e-6 && (truth.upperSeconds === null || mark.start <= truth.upperSeconds + 1e-6),
      });
    }
    report.engine.camera.markErrors = rows;
    process.stdout.write(`  engine marks: ${JSON.stringify(rows)}\n`);
    const changes = rows.slice(1);
    report.engine.camera.marks = {
      count: changes.length,
      insideFrame: changes.filter((row) => row.insideFrame === true).length,
      worstFrames: changes.reduce((most, row) => (row.errorFrames === null ? most : Math.max(most, Math.abs(row.errorFrames))), 0),
    };
    process.stdout.write(`  engine marks inside the frame they name: ${JSON.stringify(report.engine.camera.marks)}\n`);
    check(
      'every mark names the card that was on screen',
      changes.length === cardTimes.length && changes.every((row, at) => row.promptId === cardTimes[at].promptId),
      JSON.stringify(changes.map((row) => [row.promptId, row.expected])),
    );
    check(
      `every engine card mark lands within ${LIMITS.markFrames} frames of the picture`,
      changes.length === cardTimes.length && changes.every((row) => row.errorFrames !== null && Math.abs(row.errorFrames) <= LIMITS.markFrames),
      JSON.stringify(changes),
      `±${LIMITS.markFrames} frames`,
    );
    check(
      'the engine wrote a length the element agrees with',
      repaired.probe.format.duration !== null && Math.abs(repaired.probe.format.duration - camera.take.duration_seconds) <= LIMITS.lengthFrames * FRAME_S,
      `take says ${camera.take.duration_seconds}s, ffprobe reads ${repaired.probe.format.duration}s`,
      `${LIMITS.lengthFrames} frame`,
    );
  }

  // 2. A voice take: the worklet, the pieces, and the WAV the engine makes of them.
  await call(page, 'engine.start', 'voice');
  await wait(VOICE_SECONDS * 1000);
  const voice = await call(page, 'engine.stop');
  report.engine.voice = { result: voice };
  process.stdout.write(`  engine voice take: ${JSON.stringify(voice?.outcome)} ${JSON.stringify(voice?.reason)} ${JSON.stringify(voice?.take?.mime)}\n`);
  check('the engine recorded a voice take', voice !== null && voice.outcome === 'complete', JSON.stringify(voice?.outcome ?? voice?.reason));
  check(
    'the voice take is the pack format the pack names',
    typeof voice?.take?.mime === 'string' && voice.take.mime.startsWith('audio/x-pcm'),
    String(voice?.take?.mime),
  );
  if (voice?.take !== null && voice?.take !== undefined) {
    const uploaded = await call(page, 'uploadTakeFiles', voice.take.id, 'engine-voice');
    report.engine.voice.uploaded = uploaded;
    // A voice take is not a container: it is the pack's own raw PCM
    // (`audio/x-pcm` s24le, 48 kHz, one channel), and the repaired copy beside it
    // is the WAV the pack writes so a player will take it.
    report.engine.voice.raw = {
      bytes: uploaded.raw,
      mime: voice.take.mime,
      pieces: voice.take.pieces,
      seconds: Number((uploaded.raw / (3 * 48_000)).toFixed(3)),
    };
    const wav = analyseFile('engine-voice.repaired.webm', null);
    report.engine.voice.wav = wav.probe;
    report.engine.voice.sound = {
      count: wav.audio.count,
      named: wav.audio.named,
      sequential: wav.audio.sequential,
      spacingMean: wav.audio.spacingMean,
      spacingMin: wav.audio.spacingMin,
      spacingMax: wav.audio.spacingMax,
      clicks: wav.audio.clicks,
    };
    check(
      'the repaired voice take is a WAV with the clicking sound in it',
      String(wav.probe.format.name).includes('wav') && wav.probe.audio !== null && wav.probe.format.duration > 4,
      `${wav.probe.format.name} ${wav.probe.format.duration}s ${JSON.stringify(wav.probe.audio?.codec_name)}`,
    );
    check(
      'the raw voice take is the raw PCM the pack says it is',
      voice.take.mime.startsWith('audio/x-pcm;format=s24le;rate=48000;channels=1') &&
        Math.abs(report.engine.voice.raw.seconds - VOICE_SECONDS) <= 1,
      `${uploaded.raw} bytes of ${voice.take.mime} = ${report.engine.voice.raw.seconds}s, take says ${voice.take.duration_seconds}s`,
    );
    check(
      'the sound the microphone carried is in the voice take',
      wav.audio.count > 3 && wav.audio.spacingMean !== null && Math.abs(wav.audio.spacingMean - 1) <= 2 * FRAME_S,
      `${wav.audio.count} clicks, mean spacing ${wav.audio.spacingMean}s (${wav.audio.spacingMin}..${wav.audio.spacingMax})`,
    );
  }

  // 3. Stop from the Stop bar, and a second Stop: one take, finished once.
  await call(page, 'engine.start', 'camera');
  await wait(3_000);
  const status = await call(page, 'engine.pendingStatus');
  // The engine's Stop-bar entry only stops — it hands nothing back — so what it
  // did is read from the engine afterwards, and the second Stop has to agree.
  const fromBar = await call(page, 'engine.stopFromTheStopBar');
  const stopped = await call(page, 'engine.snapshot');
  const again = await call(page, 'engine.stop');
  report.engine.stopBar = { status, fromBar: fromBar ?? null, stopped, again };
  process.stdout.write(`  stop bar: ${JSON.stringify(status)} then ${JSON.stringify(stopped?.phase)} ${JSON.stringify(stopped?.result?.outcome)} ${JSON.stringify(stopped?.result?.take?.id)} and again ${JSON.stringify(again?.outcome)} ${JSON.stringify(again?.take?.id)}\n`);
  check(
    'the engine offers a Stop-bar entry while recording',
    status !== null,
    `pending work status ${JSON.stringify(status)}`,
  );
  check(
    'stopping from the Stop bar finishes the take',
    stopped?.phase === 'finished' && stopped?.result?.outcome === 'complete' && stopped?.result?.take !== null,
    JSON.stringify({ phase: stopped?.phase, outcome: stopped?.result?.outcome, take: stopped?.result?.take?.id }),
  );
  check(
    'a second Stop hands back the same take rather than another',
    again?.take?.id !== undefined && again.take.id === stopped?.result?.take?.id && again.outcome === stopped?.result?.outcome,
    `bar ${JSON.stringify(stopped?.result?.take?.id)} ${JSON.stringify(stopped?.result?.outcome)}, direct ${JSON.stringify(again?.take?.id)} ${JSON.stringify(again?.outcome)}`,
  );

  // 4. A reload in the middle of a take: the take is recovered, partial.
  await call(page, 'engine.start', 'camera');
  await wait(4_000);
  const interruptedId = (await call(page, 'engine.snapshot'))?.take?.id ?? null;
  await reload(page);
  const reattached = await call(page, 'engine.attach');
  await call(page, 'engine.scope', scope);
  await wait(500);
  const snapshot = await call(page, 'engine.snapshot');
  report.engine.recovery = { interruptedId, reattached, snapshot };
  process.stdout.write(`  recovery: ${JSON.stringify(snapshot?.recovered)}\n`);
  check(
    'a take interrupted by a reload is recovered as partial',
    Array.isArray(snapshot?.recovered) && snapshot.recovered.length >= 1 && snapshot.recovered.some((one) => one.take?.state === 'partial' || one.note !== null),
    JSON.stringify(snapshot?.recovered),
  );
  if (interruptedId !== null) {
    const kept = await call(page, 'take', interruptedId);
    report.engine.recovery.kept = kept;
    check(
      'the interrupted take kept a reason rather than being thrown away',
      kept !== null && (kept.state === 'partial' || kept.partial_reason !== null),
      JSON.stringify(kept === null ? null : { state: kept.state, reason: kept.partial_reason, pieces: kept.pieces }),
    );
  }

  // 5. A second page: recording elsewhere is named, and nothing is asked of the devices.
  const second = await context.newPage();
  await open(second);
  await call(second, 'engine.attach');
  await call(second, 'engine.scope', scope);
  await call(page, 'engine.start', 'camera');
  await wait(2_000);
  await call(second, 'engine.start', 'camera');
  const other = await call(second, 'engine.snapshot');
  report.engine.secondTab = { snapshot: other };
  process.stdout.write(`  second page: ${JSON.stringify(other?.problem)} ${JSON.stringify(other?.elsewhere)}\n`);
  check(
    'a second page is told another tab is recording',
    other?.problem?.code === 'other-tab' || other?.elsewhere !== null,
    JSON.stringify({ problem: other?.problem, elsewhere: other?.elsewhere, phase: other?.phase }),
  );
  await call(page, 'engine.stop');
  await second.close();

  // 6. A host that refuses the camera and the microphone: `Permissions-Policy`.
  //    The devices are there (the browser is told to fake them); the permission
  //    is what is refused, which is what `permission-denied` is for.
  {
    const browser = await launch('chromium', report.manifest.long);
    try {
      const context_ = await browser.newContext();
      const page_ = await context_.newPage();
      await open(page_, '/denied.html');
      await call(page_, 'engine.attach');
      await call(page_, 'engine.scope', scope);
      let startError = null;
      try {
        await call(page_, 'engine.start', 'camera');
      } catch (error) {
        // A start that throws is itself an observation; the snapshot is what the
        // check below reads.
        startError = String(error).slice(0, 400);
      }
      const refused = await call(page_, 'engine.snapshot');
      report.engine.denied = { startError, snapshot: refused };
      process.stdout.write(`  refused by policy: ${JSON.stringify(refused?.problem)} ${startError === null ? '' : `(${startError})`}\n`);
      check(
        'a host that refuses the camera is named as a permission refusal',
        refused?.problem?.code === 'permission-denied',
        JSON.stringify({ problem: refused?.problem, startError }),
      );
      await context_.close();
    } finally {
      await browser.close();
    }
  }

  // 7. A browser with no camera at all: the same wall, refused differently. Worth
  //    reporting because it is the other refusal a real machine can give, and it
  //    is not the same problem code.
  {
    const browser = await launch('chromium', report.manifest.long, { fakeUi: false });
    try {
      const context_ = await browser.newContext();
      const page_ = await context_.newPage();
      await open(page_);
      await call(page_, 'engine.attach');
      await call(page_, 'engine.scope', scope);
      try {
        await call(page_, 'engine.start', 'camera');
      } catch {
        // Nothing to do: the snapshot says what happened.
      }
      const noDevice = await call(page_, 'engine.snapshot');
      report.engine.noDevice = { snapshot: noDevice };
      process.stdout.write(`  no camera at all: ${JSON.stringify(noDevice?.problem)}\n`);
      await context_.close();
    } finally {
      await browser.close();
    }
  }
}


// ------------------------------------------------------------------ the strict, crash and copy jobs

/** The scope the engine records under in these jobs; the harness's own takes use another. */
const ENGINE_SCOPE = { personId: 'person-proof', workspaceId: 'workspace-proof', projectId: 'project-proof' };

/** What the pack calls a take that was recovered after its tab or browser went away. */
const INTERRUPTED_REASON = 'Recording stopped before it finished.';

/**
 * Runs in every page before the page's own code: counts the read-write
 * IndexedDB transactions the pack opens and the durability each asked for, so
 * "every write is strict" is read off the browser and not off the source.
 */
function watchTransactions() {
  const seen = { readwrite: 0, strict: 0, other: [] };
  window.__idbTransactions = seen;
  const original = IDBDatabase.prototype.transaction;
  IDBDatabase.prototype.transaction = function transaction(stores, mode, options) {
    if (mode === 'readwrite') {
      seen.readwrite += 1;
      if (options?.durability === 'strict') seen.strict += 1;
      else seen.other.push(options?.durability ?? 'default');
    }
    return original.call(this, stores, mode, options);
  };
}

const transactionsSeen = (page) => page.evaluate(() => window.__idbTransactions ?? null);

const sha256File = (file) => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');

const round = (value, places = 3) => (value === null || value === undefined ? null : Number(value.toFixed(places)));

function median(values) {
  const sorted = [...values].sort((a, b) => a - b);
  return sorted.length === 0 ? null : sorted[Math.floor(sorted.length / 2)];
}

/**
 * A 60-second camera take through the pack's own local takes, and what saving
 * each piece cost: the wait around every `store.append` (a strict write is not
 * reported done until it is on the disk), and whether any piece was dropped.
 */
async function jobStrict(page, report) {
  const seconds = 60;
  const run = await callWithin(page, (seconds + 60) * 1000, 'recordTake', { label: 'strict60', seconds, device: 'long' });
  const waits = run.chunks.map((chunk) => chunk.appendedMs);
  const latencies = run.chunks.map((chunk) => (chunk.savedMs === null ? null : chunk.savedMs - chunk.arrivedMs));
  const queued = latencies.filter((value) => value !== null);
  const longest = Math.max(...waits);
  const longestAt = waits.indexOf(longest);
  const take = await call(page, 'take', run.id);
  const readBack = await call(page, 'readBack', run.id);
  const transactions = await transactionsSeen(page);
  const strict = {
    seconds,
    pieces: run.pieces.count,
    chunks: run.chunks.length,
    bytes: run.pieces.bytes,
    longestWaitMs: round(longest, 2),
    longestWaitPiece: longestAt,
    medianWaitMs: round(median(waits), 2),
    meanWaitMs: round(waits.reduce((sum, value) => sum + value, 0) / waits.length, 2),
    longestArrivalToSavedMs: round(Math.max(...queued), 2),
    piecesWrittenByTheStore: run.writtenPieces,
    writtenThrough: run.writtenThrough,
    storeCountsPieces: take?.pieces?.count ?? null,
    storeCountsBytes: take?.pieces?.bytes ?? null,
    readBackBytes: readBack.bytes,
    writeError: run.writeError,
    transactions,
  };
  report.strict = strict;
  process.stdout.write(
    `  strict ${seconds}s take: ${strict.pieces} pieces, ${strict.bytes} bytes; wait to save one piece: longest ${strict.longestWaitMs} ms ` +
      `(piece ${longestAt}), median ${strict.medianWaitMs} ms, mean ${strict.meanWaitMs} ms; longest arrival to saved ${strict.longestArrivalToSavedMs} ms\n` +
      `  strict pieces: the recorder handed over ${run.pieces.count}, the store took ${run.writtenPieces} (through piece ${run.writtenThrough}), ` +
      `its checkpoint counts ${strict.storeCountsPieces}; read-write transactions ${JSON.stringify(transactions)}\n`,
  );
  check(
    `the take was a full ${seconds}-second take`,
    run.pieces.count >= seconds - 5 && run.pieces.count <= seconds + 2 && run.stoppedBy === 'timer',
    `${run.pieces.count} one-second pieces, stopped by ${run.stoppedBy}`,
  );
  check(
    'no piece took 5 seconds or more to be saved',
    Number.isFinite(longest) && longest < LIMITS.saveWaitMs,
    `longest ${strict.longestWaitMs} ms (piece ${longestAt}) over ${waits.length} pieces, median ${strict.medianWaitMs} ms`,
    `< ${LIMITS.saveWaitMs} ms`,
  );
  check(
    'no piece waited 5 seconds or more from arriving to being saved',
    queued.length === run.chunks.length && Math.max(...queued) < LIMITS.saveWaitMs,
    `longest ${strict.longestArrivalToSavedMs} ms`,
    `< ${LIMITS.saveWaitMs} ms`,
  );
  check('the store refused no piece', run.writeError === null, JSON.stringify(run.writeError));
  check(
    'no piece was dropped: every piece handed over was taken by the store',
    run.writtenPieces === run.pieces.count && run.writtenThrough === run.pieces.count - 1 && run.chunks.every((chunk) => chunk.savedMs !== null),
    `handed over ${run.pieces.count}, taken ${run.writtenPieces}, written through piece ${run.writtenThrough}`,
  );
  check(
    'the store counts every piece it was handed',
    take !== null && take.pieces.count === run.pieces.count && take.pieces.bytes === run.pieces.bytes,
    `store counts ${strict.storeCountsPieces} pieces / ${strict.storeCountsBytes} bytes, handed over ${run.pieces.count} / ${run.pieces.bytes}`,
  );
  check(
    'the bytes read back are the bytes handed over',
    run.writtenJoined === run.joined && readBack.joined === run.joined,
    `handed over ${run.joined.slice(0, 16)}, taken ${run.writtenJoined.slice(0, 16)}, read back ${String(readBack.joined).slice(0, 16)}`,
    LIMITS.bytes,
  );
  check(
    'every read-write transaction the pack opened was strict',
    transactions !== null && transactions.readwrite >= run.pieces.count && transactions.strict === transactions.readwrite,
    JSON.stringify(transactions),
  );
}

/** The browser, on a profile that stays on disk, with every page watched for the transactions it opens. */
async function openProfile(profileDir, device, label) {
  const context = await chromium.launchPersistentContext(profileDir, { args: deviceArgs(device) });
  await context.addInitScript(watchTransactions);
  const page = context.pages()[0] ?? (await context.newPage());
  page.on('pageerror', (error) => process.stderr.write(`  [${label}] page error: ${error.message}\n`));
  page.on('console', (message) => {
    if (message.type() === 'error') process.stderr.write(`  [${label}] console error: ${message.text()}\n`);
  });
  await open(page);
  const userAgent = await page.evaluate(() => navigator.userAgent);
  return { context, page, version: /Chrome\/([\d.]+)/.exec(userAgent)?.[1] ?? userAgent };
}

/** How long a killed browser is given to be entirely gone. */
const DEATH_BUDGET_MS = 10_000;

/**
 * One real crash: record a take through the engine in a browser on a profile on
 * disk, SIGKILL the whole browser while it records, start a browser on the same
 * profile, and read what the engine recovered.
 */
async function crashOnce(capture, killAtS, device, read, report) {
  const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), `capture-proof-crash-${capture}-`));
  // Where in the take the browser is killed decides where the saved bytes are cut.
  const tag = `${capture} killed at ${killAtS}s`;
  const key = `${capture}-${killAtS}`;
  const name = `crash-${key}`;
  const result = { capture, killAtS, profileDir };
  report[key] = result;
  const sessions = [];
  try {
    // ---- the first browser: a take in progress
    const first = await openProfile(profileDir, device, `${capture} 1`);
    sessions.push(first);
    result.version = first.version;
    const attached = await call(first.page, 'engine.attach');
    check(`the pack commit under test has the engine (${tag})`, attached.present === true, JSON.stringify(attached.at));
    if (attached.present !== true) return;
    await call(first.page, 'engine.scope', ENGINE_SCOPE);

    const callStartedAt = Date.now();
    await call(first.page, 'engine.start', capture);
    const startedAt = Date.now();
    const recording = await call(first.page, 'engine.snapshot');
    const id = recording?.take?.id ?? null;
    check(`the engine is recording a ${capture} take (${tag})`, id !== null && recording.phase === 'recording', JSON.stringify({ phase: recording?.phase, take: id, problem: recording?.problem }));
    if (id === null) return;
    result.takeId = id;

    // Poll the page near the end, as a second opinion on what had been saved.
    await wait(Math.max(0, startedAt + (killAtS - 1) * 1000 - Date.now()));
    const polled = await call(first.page, 'engine.snapshot');
    const polledAtS = (Date.now() - startedAt) / 1000;
    result.polledBeforeKill = {
      atS: round(polledAtS),
      phase: polled?.phase,
      piecesSaved: polled?.take?.piecesSaved ?? null,
      bytesSaved: polled?.take?.bytesSaved ?? null,
    };
    await wait(Math.max(0, startedAt + killAtS * 1000 - Date.now()));

    // ---- the kill: every process of the browser, at once, nothing flushed
    const killed = killBrowser(profileDir);
    const killedAt = killed.at;
    result.recordedBeforeKillS = round((killedAt - startedAt) / 1000);
    result.recordedBeforeKillFromStartCallS = round((killedAt - callStartedAt) / 1000);
    result.killed = { roots: killed.roots, processes: killed.pids.length, pids: killed.pids, signalled: killed.signalled };
    process.stdout.write(
      `  ${capture}: recorded for ${result.recordedBeforeKillS}s (the runner's clock from the engine's start resolving to the first kill; ` +
        `${result.recordedBeforeKillFromStartCallS}s from the start call; the page said ${result.polledBeforeKill.piecesSaved} pieces saved at ${result.polledBeforeKill.atS}s); ` +
        `SIGKILL to ${killed.pids.length} processes ${JSON.stringify(killed.pids)}\n`,
    );
    const deadline = Date.now() + DEATH_BUDGET_MS;
    let left = [];
    do {
      left = [...new Set([...stillAlive(killed.pids), ...browserRoots(profileDir)])];
      if (left.length === 0) break;
      await wait(100);
    } while (Date.now() < deadline);
    result.alive = left;
    check(
      `the browser really died: no process of it is left (${tag})`,
      killed.signalled.some((one) => one.status === 0) && left.length === 0,
      // A child that went with its parent before its own signal arrived answers `kill` with 1: it is gone, which is the point.
      `${killed.pids.length} processes found, ${killed.signalled.filter((one) => one.status === 0).length} signalled, still alive: ${JSON.stringify(left)}`,
    );
    // Playwright learns of it by itself; closing what is already gone must not hold the run.
    await Promise.race([first.context.close().catch(() => undefined), wait(10_000)]);
    sessions.length = 0;

    // ---- the second browser: the same profile, and recovery
    const second = await openProfile(profileDir, device, `${capture} 2`);
    sessions.push(second);
    const reattached = await call(second.page, 'engine.attach');
    check(`the pack commit under test has the engine after the restart (${tag})`, reattached.present === true, JSON.stringify(reattached.at));
    await call(second.page, 'engine.scope', ENGINE_SCOPE);
    const snapshot = await call(second.page, 'engine.snapshot');
    const entry = (snapshot?.recovered ?? []).find((one) => one.id === id) ?? null;
    const kept = await call(second.page, 'take', id);
    result.recovered = {
      engineSaid: entry === null ? null : { id: entry.id, note: entry.note, state: entry.take?.state ?? null },
      state: kept?.state ?? null,
      reason: kept?.partial_reason ?? null,
      durationS: kept?.duration_seconds ?? null,
      pieces: kept?.pieces ?? null,
    };
    const durationS = typeof kept?.duration_seconds === 'number' ? kept.duration_seconds : null;
    result.lossS = durationS === null ? null : round(result.recordedBeforeKillS - durationS);
    result.lossFromStartCallS = durationS === null ? null : round(result.recordedBeforeKillFromStartCallS - durationS);
    process.stdout.write(
      `  ${capture}: recovered as ${JSON.stringify(result.recovered.state)} (${JSON.stringify(result.recovered.reason)}), ` +
        `${JSON.stringify(kept?.pieces)} pieces, duration ${durationS}s, recorded ${result.recordedBeforeKillS}s, measured loss ${result.lossS}s ` +
        `(${result.lossFromStartCallS}s counting from the start call)\n`,
    );
    check(`the interrupted ${capture} take is kept, not thrown away (${tag})`, kept !== null && entry !== null && entry.take !== null, JSON.stringify({ kept: kept?.id ?? null, engineSaid: entry }));
    check(
      `the interrupted ${capture} take is recovered as partial with the pack's reason (${tag})`,
      kept?.state === 'partial' && kept?.partial_reason === INTERRUPTED_REASON,
      JSON.stringify({ state: kept?.state, reason: kept?.partial_reason }),
    );
    check(
      `the recovered ${capture} take is at most ${LIMITS.crashLossS} seconds shorter than what was recorded (${tag})`,
      durationS !== null && result.lossS <= LIMITS.crashLossS,
      `recorded ${result.recordedBeforeKillS}s before the kill, recovered ${durationS}s: lost ${result.lossS}s`,
      `≤ ${LIMITS.crashLossS} s`,
    );
    check(
      `the recovered ${capture} duration is no longer than the time that was recorded (${tag})`,
      durationS !== null && result.lossS >= -1,
      `recorded ${result.recordedBeforeKillS}s, recovered ${durationS}s (a measurement that disagrees with itself is not a proof)`,
      '≥ −1 s',
    );
    if (kept === null) return;

    // ---- the file: every frame and sample, start to end
    const uploaded = await call(second.page, 'uploadTakeFiles', id, name);
    result.uploaded = uploaded;
    const played = uploaded.repaired === null ? `${name}.webm` : `${name}.repaired.webm`;
    if (durationS === null) {
      // The take came back without a length, so there is no file the pack would play.
      // What the saved pieces are, and how far a decoder gets through them, is evidence.
      const decodedRaw = decodeAll(path.join(filesDir, played));
      let probed;
      try {
        probed = probe(path.join(filesDir, played)).format.duration;
      } catch (error) {
        probed = `ffprobe: ${String(error.message ?? error).slice(0, 200)}`;
      }
      result.withoutALength = { file: played, bytes: uploaded.raw, ffprobeDuration: probed, decode: decodedRaw, engineNote: entry?.note ?? null };
      process.stdout.write(
        `  ${capture}: the recovered take has no length (engine note ${JSON.stringify(entry?.note ?? null)}); ${uploaded.raw} bytes saved, ` +
          `ffprobe duration ${JSON.stringify(probed)}, a decode ran ${decodedRaw.seconds}s (exit ${decodedRaw.exitCode}, errors ${JSON.stringify(decodedRaw.errors.slice(0, 300))}), repaired copy ${uploaded.repaired === null ? 'none' : 'saved'}\n`,
      );
      return;
    }
    const file = path.join(filesDir, played);
    const decoded = decodeAll(file);
    const analysis = analyseFile(played, capture === 'camera' ? read : null);
    const fileSeconds = analysis.probe.format.duration;
    result.file = { played, repairedCopy: uploaded.repaired !== null, ...summary(analysis), decode: decoded };
    if (capture === 'camera') {
      const pts = analysis.video.pts;
      result.file.lastFrameAtS = round(pts[pts.length - 1] ?? null);
      result.file.picture = { first: analysis.video.first, last: analysis.video.last, decoded: analysis.video.count, dropped: analysis.video.dropped };
    }
    process.stdout.write(
      `  ${capture}: ${played} is ${analysis.bytes} bytes; ffprobe duration ${fileSeconds}s, a full decode ran ${decoded.seconds}s` +
        `${decoded.frames === null ? '' : ` over ${decoded.frames} frames`} (exit ${decoded.exitCode}, errors ${JSON.stringify(decoded.errors)})` +
        `${capture === 'camera' ? `, last picture at ${result.file.lastFrameAtS}s, frame ${result.file.picture.first}..${result.file.picture.last}, ${result.file.picture.dropped} dropped` : ''}\n`,
    );
    check(
      `the recovered ${capture} file decodes from start to end with no error (${tag})`,
      decoded.exitCode === 0 && decoded.errors === '' && decoded.ended && decoded.seconds !== null,
      `ffmpeg exit ${decoded.exitCode}, ${JSON.stringify(decoded.errors.slice(0, 300))}, decoded ${decoded.seconds}s`,
    );
    check(
      `the full decode ends where the file says it ends (${tag})`,
      decoded.seconds !== null && fileSeconds !== null && Math.abs(decoded.seconds - fileSeconds) <= LIMITS.decodeEndS,
      `decoded ${decoded.seconds}s, ffprobe reads ${fileSeconds}s`,
      `${LIMITS.decodeEndS} s`,
    );
    check(
      `the file's length is the length the take states (${tag})`,
      fileSeconds !== null && Math.abs(fileSeconds - durationS) <= LIMITS.lengthFrames * FRAME_S,
      `take says ${durationS}s, ffprobe reads ${fileSeconds}s`,
      `${LIMITS.lengthFrames} frame`,
    );
    if (capture === 'camera') {
      check(
        `the recovered camera file has picture and sound to its last second (${tag})`,
        analysis.video.count > 0 && result.file.lastFrameAtS >= durationS - LIMITS.decodeEndS && analysis.audio.count > 0,
        `${analysis.video.count} frames, the last at ${result.file.lastFrameAtS}s of ${durationS}s, ${analysis.audio.count} clicks heard`,
      );
    } else {
      check(
        `the recovered voice file is a WAV that carries the clicking sound (${tag})`,
        String(analysis.probe.format.name).includes('wav') && analysis.probe.audio !== null && analysis.audio.count > 0,
        `${analysis.probe.format.name}, ${analysis.audio.count} clicks heard`,
      );
    }
    const transactions = await transactionsSeen(second.page);
    result.transactionsAfterRestart = transactions;
    check(
      `every read-write transaction of the recovery was strict (${tag})`,
      transactions !== null && transactions.readwrite > 0 && transactions.strict === transactions.readwrite,
      JSON.stringify(transactions),
    );
  } finally {
    for (const session of sessions) await Promise.race([session.context.close().catch(() => undefined), wait(10_000)]);
    // Whatever is still running on this profile goes with it: nothing outlives the job.
    try {
      killBrowser(profileDir);
    } catch {
      // Nothing was left to kill.
    }
  }
}

/**
 * Where the browser is killed, in seconds into the take. None is a whole second,
 * so the cut falls at different places inside a piece, and inside the file's
 * clusters and blocks.
 */
const KILLS = { camera: [15.0, 11.4, 18.7], voice: [15.0, 12.6] };

/** Camera takes and voice takes, each crashed for real and recovered on a new browser. */
async function jobCrash(report, manifest) {
  report.crash = {};
  let version = null;
  for (const [capture, moments] of Object.entries(KILLS)) {
    for (const killAtS of moments) {
      await crashOnce(capture, killAtS, manifest.long, manifest.long.read, report.crash);
      version = report.crash[`${capture}-${killAtS}`]?.version ?? version;
    }
  }
  const rows = Object.values(report.crash);
  process.stdout.write(
    '\n  crash numbers:\n' +
      rows
        .map(
          (row) =>
            `    ${row?.capture} killed at ${row?.killAtS}s: recorded ${row?.recordedBeforeKillS}s before the kill, recovered ${JSON.stringify(row?.recovered?.state)} ` +
            `${row?.recovered?.durationS}s, loss ${row?.lossS}s, decode ${row?.file?.decode?.exitCode === 0 && row?.file?.decode?.errors === '' ? `clean to ${row.file.decode.seconds}s` : 'FAILED'}\n`,
        )
        .join(''),
  );
  return version;
}

/**
 * The automatic copy, in a real browser's real downloads. The pack's own services
 * and `copyTake` run on the page; Playwright hears every download the browser
 * starts. A take that has finished through the engine is asked for twice, as a
 * panel drawn again would, and one file must arrive, holding what `playable`
 * reads — the bytes the Download button holds.
 */
async function jobCopy(page, report) {
  const attached = await call(page, 'engine.attach');
  report.copy = { attached };
  check('the pack commit under test has the engine', attached.present === true, JSON.stringify(attached.at));
  if (attached.present !== true) return;
  await call(page, 'engine.scope', ENGINE_SCOPE);
  const prepared = await call(page, 'copy.prepare');
  report.copy.prepared = prepared;
  check('the pack commit under test has the automatic copy and its services', prepared.present === true, JSON.stringify(prepared));
  if (prepared.present !== true) return;

  const downloads = [];
  page.on('download', (download) => downloads.push(download));
  const plan = [
    { capture: 'camera', seconds: 6 },
    { capture: 'camera', seconds: 5 },
    { capture: 'voice', seconds: 4 },
  ];
  report.copy.takes = [];
  for (const [index, spec] of plan.entries()) {
    const label = `${spec.capture}-${index + 1}`;
    await call(page, 'engine.start', spec.capture);
    await wait(spec.seconds * 1000);
    // The click on Stop is a real user gesture, which is what lets a browser
    // take the file the copy starts straight afterwards.
    await page.mouse.click(4, 4);
    const finished = await call(page, 'engine.stop');
    check(`the ${label} take finished through the engine`, finished?.outcome === 'complete' && finished.take !== null, JSON.stringify({ outcome: finished?.outcome, reason: finished?.reason }));
    if (finished?.take === null || finished?.take === undefined) continue;
    const id = finished.take.id;
    const stored = await call(page, 'uploadTakeFiles', id, `copy-${label}`);
    const expected = await call(page, 'copy.expectation', id, 'proof');

    const before = downloads.length;
    const arrival = page.waitForEvent('download', { timeout: 20_000 });
    arrival.catch(() => undefined);
    const asked = await call(page, 'copy.asked', id, 'proof', 2);
    let first = null;
    try {
      first = await arrival;
    } catch (error) {
      process.stderr.write(`  no download arrived for ${label}: ${error}\n`);
    }
    // Time for a second file to arrive, if one was going to.
    await wait(3_000);
    const arrived = downloads.slice(before);
    const outcome = await call(page, 'copy.outcome', id);
    const row = { label, id, expected, asked: asked.outcomes, outcome, downloads: arrived.length };
    report.copy.takes.push(row);
    if (first !== null) {
      const saved = await first.path();
      const failure = await first.failure();
      row.downloaded = {
        suggestedFilename: first.suggestedFilename(),
        bytes: saved === null ? null : fs.statSync(saved).size,
        sha256: saved === null ? null : sha256File(saved),
        failure,
      };
    }
    const storedHash = stored.repairedHash ?? stored.joined;
    row.storedFile = { source: stored.repairedHash === null ? 'the saved pieces' : 'the repaired copy', sha256: storedHash, bytes: stored.repaired ?? stored.raw };
    process.stdout.write(
      `  copy ${label}: copyTake asked twice (${JSON.stringify(asked.outcomes)}), ${arrived.length} download(s) arrived, outcome ${JSON.stringify(outcome)}; ` +
        `downloaded ${JSON.stringify(row.downloaded?.suggestedFilename)} ${row.downloaded?.bytes} bytes sha256 ${row.downloaded?.sha256}; ` +
        `playable() holds ${expected.bytes} bytes sha256 ${expected.sha256}; the stored ${row.storedFile.source} is sha256 ${storedHash}\n`,
    );
    check(`exactly one download arrived for the ${label} take, though copyTake was asked twice`, arrived.length === 1, `${arrived.length} downloads after two requests`);
    check(`the ${label} download is named as the Download button names it`, row.downloaded?.suggestedFilename === expected.name, `${row.downloaded?.suggestedFilename} against ${expected.name}`);
    check(
      `the ${label} download holds the bytes playable() holds`,
      row.downloaded?.failure === null && row.downloaded?.sha256 === expected.sha256 && row.downloaded?.bytes === expected.bytes,
      `downloaded sha256 ${row.downloaded?.sha256} (${row.downloaded?.bytes} bytes), playable() ${expected.sha256} (${expected.bytes} bytes)`,
      LIMITS.bytes,
    );
    check(
      `the ${label} download is the file stored for the take`,
      row.downloaded?.sha256 === storedHash,
      `downloaded sha256 ${row.downloaded?.sha256}, the stored ${row.storedFile.source} ${storedHash}`,
      LIMITS.bytes,
    );
    check(`the pack reports the ${label} copy as sent`, outcome === 'sent', JSON.stringify(outcome));
  }
  report.copy.downloads = downloads.length;
  check(
    'one download per finished take, and no more',
    downloads.length === plan.length && report.copy.takes.length === plan.length && report.copy.takes.every((row) => row.downloads === 1),
    `${downloads.length} downloads for ${plan.length} takes: ${JSON.stringify(report.copy.takes.map((row) => [row.label, row.downloads]))}`,
  );
}

// ------------------------------------------------------------------ run

/** The frame duration a file's own frame rate implies, in seconds. */
function frameSeconds(rate) {
  if (typeof rate !== 'string' || !rate.includes('/')) return FRAME_S;
  const [top, bottom] = rate.split('/').map(Number);
  return bottom > 0 && top > 0 ? bottom / top : FRAME_S;
}

async function runJob(browserName) {
  const manifest = JSON.parse(fs.readFileSync(path.join(mediaDir, 'media.json'), 'utf8'));
  const report = { job, browser: browserName, manifest, limits: LIMITS };
  partial = report;
  // The crash job starts and kills browsers of its own, on profiles of its own.
  if (job === 'crash') return { report, version: await jobCrash(report, manifest) };
  const browser = await launch(browserName, job === 'format' ? manifest.probe : manifest.long);
  const version = browser.version();
  const context = await browser.newContext();
  if (job === 'strict') await context.addInitScript(watchTransactions);
  const page = await context.newPage();
  page.on('pageerror', (error) => process.stderr.write(`  page error: ${error.message}\n`));
  page.on('console', (message) => {
    if (message.type() === 'error') process.stderr.write(`  console error: ${message.text()}\n`);
  });
  try {
    await open(page);
    if (job === 'format') await jobFormat(page, report);
    if (job === 'parts') {
      await jobTake(page, report, { label: 'raw20', seconds: 20, read: manifest.long.read });
      await jobQuota(page, report);
      await jobWorklet(page, report, context);
    }
    if (job === 'long') await jobTake(page, report, { label: 'raw300', seconds: 300, read: manifest.long.read });
    if (job === 'engine') await jobEngine(page, report, context);
    if (job === 'strict') await jobStrict(page, report);
    if (job === 'copy') await jobCopy(page, report);
  } finally {
    await context.close();
    await browser.close();
  }
  return { report, version };
}

const commitOf = (checkout) => {
  if (checkout === undefined) return null;
  try {
    return execFileSync('git', ['-C', checkout, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  } catch {
    return null;
  }
};

/** The manifest describes both devices; a job only writes and uses the ones it plays. */
function deviceFilesAreThere(manifest, name) {
  const device = manifest?.[name];
  if (device === undefined) return false;
  return [device.y4m, device.wav].every((file) => {
    const full = path.join(mediaDir, file);
    return fs.existsSync(full) && fs.statSync(full).size > 0;
  });
}

async function main() {
  const started = Date.now();
  fs.mkdirSync(filesDir, { recursive: true });
  const manifestFile = path.join(mediaDir, 'media.json');
  const held = fs.existsSync(manifestFile) ? JSON.parse(fs.readFileSync(manifestFile, 'utf8')) : null;
  const device = job === 'format' ? 'probe' : 'long';
  if (!deviceFilesAreThere(held, device)) {
    process.stdout.write(`generating the fake camera and microphone for ${device}\n`);
    writeAll(mediaDir, { only: device });
  }
  build();
  const server = await startServer();
  let version = null;
  let report = null;
  try {
    ({ report, version } = await runJob('chromium'));
    if (job === 'format') {
      try {
        report.chromeChannel = await probeFormatsOnChrome();
        process.stdout.write(`  Chrome channel: ${JSON.stringify(report.chromeChannel)}\n`);
      } catch (error) {
        report.chromeChannel = { available: false, error: String(error) };
        process.stdout.write(`  Chrome channel not run: ${String(error).slice(0, 200)}\n`);
      }
    }
  } finally {
    server.close();
  }
  const output = {
    job,
    started_at: new Date().toISOString(),
    elapsed_s: Number(((Date.now() - started) / 1000).toFixed(1)),
    app_commit: commitOf(repoRoot),
    agent_commit: commitOf(process.env.ASTRID_CHECKOUT),
    engine_checkout: process.env.ASTRID_ENGINE_CHECKOUT ?? null,
    browser: { name: 'chromium', version },
    limits: LIMITS,
    checks,
    results: report,
  };
  fs.writeFileSync(path.join(outDir, 'results.json'), `${JSON.stringify(output, null, 2)}\n`);
  const failed = checks.filter((one) => !one.ok);
  process.stdout.write(
    `\n${job}: ${checks.length - failed.length}/${checks.length} checks passed in ${output.elapsed_s}s (chromium ${version})\n` +
      checks.map((one) => `${one.ok ? 'ok  ' : 'FAIL'} ${one.name}${one.ok ? '' : ` — ${one.detail}`}\n`).join(''),
  );
  process.exit(failed.length === 0 ? 0 : 1);
}

/** The same page on the runner's own Chrome, when it has one: version differences matter here. */
async function probeFormatsOnChrome() {
  const manifest = JSON.parse(fs.readFileSync(path.join(mediaDir, 'media.json'), 'utf8'));
  const browser = await launch('chrome', manifest.probe);
  const version = browser.version();
  const context = await browser.newContext();
  const page = await context.newPage();
  try {
    await open(page);
    const formats = await call(page, 'probeFormats');
    const finished = await call(page, 'finishAndProbe', formats.take.id);
    const uploaded = await call(page, 'uploadTakeFiles', formats.take.id, 'probe.chrome');
    const raw = analyseFile('probe.chrome.webm', null);
    const repaired = analyseFile('probe.chrome.repaired.webm', null);
    return {
      available: true,
      version,
      format: formats.format,
      mimeType: formats.take.format,
      report: formats.take.report,
      settings: formats.take.settings,
      supported: formats.supported,
      uploaded,
      length: {
        fixed: { ok: finished.fixed.ok, status: finished.fixed.status, seconds: finished.fixed.seconds },
        ffprobeBefore: raw.probe.format.duration,
        ffprobeAfter: repaired.probe.format.duration,
      },
      file: summary(raw),
    };
  } finally {
    await context.close();
    await browser.close();
  }
}

/**
 * The frame-by-frame tap table is the one thing too big for results.json (nine
 * thousand rows on the five-minute take); the numbers it produced are all kept.
 */
function dropFrameTables(key, value) {
  return key === 'frames' && Array.isArray(value) ? `dropped: ${value.length} rows` : value;
}

void main().catch((error) => {
  fs.mkdirSync(outDir, { recursive: true });
  fs.writeFileSync(
    path.join(outDir, 'results.json'),
    `${JSON.stringify({ job, crashed: String(error), stack: error?.stack ?? null, checks, results: partial }, dropFrameTables, 2)}\n`,
  );
  process.stderr.write(`the run crashed: ${error?.stack ?? error}\n`);
  process.exit(1);
});
