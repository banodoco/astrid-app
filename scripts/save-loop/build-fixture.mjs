#!/usr/bin/env node
/*
 * Plan 77 SL-0: create a generated heavy timeline through Runtime routes and
 * the installed public Timeline SDK. No user media and no authored bundles.
 *
 * After SL-1 hands off an isolated stack:
 *   df -h /home/user
 *   SAVE_LOOP_ROOT=<isolated-root> SAVE_LOOP_BASE_URL=http://127.0.0.1:<editor-port> \
 *     node scripts/save-loop/build-fixture.mjs
 * Use the printed manifest path with the current sweep CLI's --manifest,
 * --results, and --versions options.
 *
 * Repeat the same build and sweep on a second machine with only ffmpeg, Node,
 * and the SL-1 stack. A live stack is required to accept the size and timing
 * measurements; this script retains the manifest and fails below its targets.
 */
import {spawn, spawnSync} from 'node:child_process';
import {createHash, randomUUID} from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {checkFilmMediaSizes, filmMediaCommands, filmMediaDurations, filmFixtureShape, fixtureTargets, parseFixtureOptions,
  STANDARD_MINIMUM_CLIPS} from './film-shape.mjs';
import {canonicalJson} from './film-import.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '../..');
const invoked = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
const root = process.env.SAVE_LOOP_ROOT;
const baseUrl = process.env.SAVE_LOOP_BASE_URL;
const {variant, clipCount: clipTarget, mediaSize, prepareMedia, omitAmbiguousAnchors, contentExtent} =
  parseFixtureOptions(invoked ? process.argv.slice(2) : [], invoked ? process.env : {});
const largeShots = variant === 'large-shots';
const startedAt = Date.now();
const scratch = path.resolve(process.env.SAVE_LOOP_SCRATCH || `${repo}.env/save-loop`);
const {documentBytes: byteTarget, documentBytesSource, commitRatio: ratioTarget, profileDocumentBytes} =
  fixtureTargets(clipTarget, process.env);
const imageCount = Math.round(clipTarget * 0.25);
const videoCount = Math.round(clipTarget * 0.06);
const audioCount = clipTarget - imageCount - videoCount;
const visualTracks = ['V1', 'V2', 'V3', 'V4', 'V5', 'V6'];
const audioTracks = ['A1', 'A2', 'A3'];
let activeChild;
let stopSignal;

function stop(signal) {
  if (stopSignal) return;
  stopSignal = signal;
  const exitCode = signal === 'SIGINT' ? 130 : 143;
  const child = activeChild;
  if (!child || child.exitCode !== null || child.signalCode !== null) {
    process.exit(exitCode);
  }

  let escalation;
  const finish = () => {
    clearTimeout(escalation);
    process.exit(exitCode);
  };
  child.once('exit', finish);
  child.kill(signal);
  escalation = setTimeout(() => {
    if (child.exitCode === null && child.signalCode === null) child.kill('SIGKILL');
    const finalWait = setTimeout(() => {
      console.error(`build-fixture: owned child ${child.pid} did not exit after SIGKILL`);
      process.exit(exitCode);
    }, 2_000);
    child.once('exit', () => clearTimeout(finalWait));
  }, 2_000);
}

if (invoked) {
  process.on('SIGINT', () => stop('SIGINT'));
  process.on('SIGTERM', () => stop('SIGTERM'));
}

function run(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {stdio: 'inherit', ...options});
    activeChild = child;
    let settled = false;
    const stopChild = async (error) => {
      if (settled) return;
      settled = true;
      if (child.exitCode === null && child.signalCode === null) {
        const exited = new Promise(resolve => child.once('exit', resolve));
        child.kill('SIGTERM');
        await Promise.race([exited, new Promise(resolve => setTimeout(resolve, 2_000))]);
        if (child.exitCode === null && child.signalCode === null) {
          const exitedAfterKill = new Promise(resolve => child.once('exit', resolve));
          child.kill('SIGKILL');
          await Promise.race([exitedAfterKill, new Promise(resolve => setTimeout(resolve, 2_000))]);
        }
      }
      if (activeChild === child) activeChild = null;
      reject(error);
    };
    const diskWatch = setInterval(() => {
      try {
        const free = freeBytes();
        if (free >= 15 * 1024 ** 3 || settled) return;
        void stopChild(new Error(`stopping ${command}: ${(free / 1024 ** 3).toFixed(1)} GB free; Plan 77 floor is 15 GB`));
      } catch (error) {
        void stopChild(error);
      }
    }, 10_000);
    const finish = callback => value => {
      clearInterval(diskWatch);
      if (activeChild === child) activeChild = null;
      if (settled) return;
      settled = true;
      callback(value);
    };
    child.once('error', finish(reject));
    child.once('exit', finish(code => code === 0 ? resolve() : reject(
      new Error(`${command} failed (${code || 'signal'})`))));
  });
}

function freeBytes() {
  const result = spawnSync('df', ['-Pk', scratch], {encoding: 'utf8'});
  if (result.status !== 0) throw new Error(result.stderr || 'df failed');
  const availableKb = Number(result.stdout.trim().split(/\r?\n/).at(-1)?.trim().split(/\s+/)[3]);
  if (!Number.isFinite(availableKb)) throw new Error(`cannot parse free space from df: ${result.stdout}`);
  return availableKb * 1024;
}

function assertDisk() {
  const free = freeBytes();
  if (free < 15 * 1024 ** 3) throw new Error(`stopping: ${(free / 1024 ** 3).toFixed(1)} GB free; Plan 77 floor is 15 GB`);
}

function filesIn(dir, prefix, suffix) {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter(name => name.startsWith(prefix) && name.endsWith(suffix))
    .sort().map(name => path.join(dir, name));
}

function assertUniqueAssets(files, role) {
  const hashes = new Set(files.map(file => createHash('sha256').update(fs.readFileSync(file)).digest('hex')));
  if (hashes.size !== files.length) throw new Error(`${role} pool has only ${hashes.size}/${files.length} distinct generated assets`);
}

function pngChunk(type, data) {
  const name = Buffer.from(type, 'ascii');
  const body = Buffer.concat([name, data]);
  let crc = 0xffffffff;
  for (const byte of body) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc & 1) ? (crc >>> 1) ^ 0xedb88320 : crc >>> 1;
  }
  const chunk = Buffer.alloc(12 + data.length);
  chunk.writeUInt32BE(data.length, 0);
  name.copy(chunk, 4);
  data.copy(chunk, 8);
  chunk.writeUInt32BE((crc ^ 0xffffffff) >>> 0, 8 + data.length);
  return chunk;
}

function stampGeneratedPngs(files) {
  const key = Buffer.concat([Buffer.from('P77Fixture'), Buffer.from([0])]);
  files.forEach((file, index) => {
    const png = fs.readFileSync(file);
    if (png.includes(key)) return;
    let offset = 8;
    while (offset + 12 <= png.length) {
      const length = png.readUInt32BE(offset);
      if (png.toString('ascii', offset + 4, offset + 8) === 'IEND') {
        const tag = Buffer.concat([key, Buffer.from(index.toString().padStart(4, '0'))]);
        const result = Buffer.concat([png.subarray(0, offset), pngChunk('tEXt', tag), png.subarray(offset)]);
        const temporary = `${file}.tmp`;
        fs.writeFileSync(temporary, result);
        fs.renameSync(temporary, file);
        return;
      }
      offset += 12 + length;
    }
    throw new Error(`ffmpeg output is not a complete PNG: ${file}`);
  });
}

async function stampGeneratedVideos(files) {
  for (let index = 0; index < files.length; index++) {
    const file = files[index];
    if (fs.readFileSync(file).includes(Buffer.from('P77Fixture'))) continue;
    assertDisk();
    const temporary = file.replace(/\.mp4$/, '.tmp.mp4');
    await run('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-i', file, '-map', '0', '-c', 'copy',
      '-metadata', `comment=P77Fixture-${String(index).padStart(4, '0')}`, '-movflags', '+faststart', '-y', temporary]);
    fs.renameSync(temporary, file);
  }
}

async function mediaPool({dir, prefix, suffix, count, ffmpegArgs}) {
  fs.mkdirSync(dir, {recursive: true});
  let files = filesIn(dir, prefix, suffix);
  if (files.length !== count || files.some(file => fs.statSync(file).size === 0)) {
    fs.rmSync(dir, {recursive: true, force: true});
    fs.mkdirSync(dir, {recursive: true});
    assertDisk();
    await run('ffmpeg', ['-hide_banner', '-loglevel', 'error', ...ffmpegArgs(path.join(dir, `${prefix}%04d${suffix}`))]);
    files = filesIn(dir, prefix, suffix);
  }
  if (files.length !== count) throw new Error(`ffmpeg made ${files.length}/${count} ${prefix} assets`);
  return files;
}

async function post(base, route, body, key) {
  const response = await fetch(`${base.replace(/\/$/, '')}/api/runtime${route}`, {
    method: 'POST', headers: {'content-type': 'application/json', 'Idempotency-Key': key},
    body: JSON.stringify(body),
  });
  const raw = await response.text();
  let value;
  try { value = JSON.parse(raw); } catch { throw new Error(`${route}: HTTP ${response.status}: ${raw.slice(0, 300)}`); }
  if (!response.ok) throw new Error(`${route}: HTTP ${response.status}: ${JSON.stringify(value).slice(0, 400)}`);
  return value;
}

async function get(base, route) {
  const response = await fetch(`${base.replace(/\/$/, '')}/api/runtime${route}`);
  const raw = await response.text();
  let value;
  try { value = JSON.parse(raw); } catch { throw new Error(`${route}: HTTP ${response.status}: ${raw.slice(0, 300)}`); }
  if (!response.ok) throw new Error(`${route}: HTTP ${response.status}: ${JSON.stringify(value).slice(0, 400)}`);
  return value;
}

function stackPorts(root) {
  const portsFile = path.join(root, 'ports');
  const stackInfoFile = path.join(root, 'stack-info.txt');
  const ports = {};
  if (fs.existsSync(portsFile)) {
    const values = fs.readFileSync(portsFile, 'utf8').trim().split(/[\s,]+/);
    if (/^\d+$/.test(values[0] || '')) ports.editor = Number(values[0]);
    if (/^\d+$/.test(values[1] || '')) ports.proxy = Number(values[1]);
    if (/^\d+$/.test(values[2] || '')) ports.door = Number(values[2]);
  }
  if (fs.existsSync(stackInfoFile)) {
    const value = fs.readFileSync(stackInfoFile, 'utf8');
    for (const [key, label] of [['editor', 'EDITOR_PORT'], ['proxy', 'PROXY_PORT'], ['door', 'DOOR_PORT']]) {
      if (ports[key]) continue;
      const match = value.match(new RegExp(`^${label}=(\\d+)$`, 'm'));
      if (match) ports[key] = Number(match[1]);
    }
  }
  if (!ports.editor || !ports.door) throw new Error(`could not resolve editor and Runtime door ports from ${portsFile} or ${stackInfoFile}`);
  return ports;
}

function sha256ObjectId(file) {
  return `sha256:${createHash('sha256').update(fs.readFileSync(file)).digest('hex')}`;
}

function runtimeMediaIds(value, found = new Set()) {
  if (Array.isArray(value)) {
    for (const child of value) runtimeMediaIds(child, found);
  } else if (value && typeof value === 'object') {
    for (const [key, child] of Object.entries(value)) {
      if ((key === 'media_id' || key === 'object_id')
          && typeof child === 'string' && /^sha256:[0-9a-f]{64}$/.test(child)) found.add(child);
      runtimeMediaIds(child, found);
    }
  }
  return found;
}

function findString(value, field) {
  if (!value || typeof value !== 'object') return undefined;
  if (typeof value[field] === 'string' && value[field]) return value[field];
  for (const child of Object.values(value)) {
    const found = findString(child, field);
    if (found) return found;
  }
}

// Plan 87-02a. These fixture-only exports are also the parity driver's contract:
// sampleFixtureWitness -> page.evaluate(readFixturePreview) -> assertFixturePreview.
// They never use rendered output, Player ready flags, or audio dB as an oracle.
const witnessSchema = 'p87-object32-frame16-v1';
const markerWidth = 600;
const markerHeight = 24;
const markerCells = 50;

function witnessRequire(condition, message) {
  if (!condition) throw new Error(`fixture witness: ${message}`);
}

export function fixtureMarkerFilter({markerId, framesPerAsset = 1, image = false}) {
  witnessRequire(Number.isSafeInteger(markerId) && markerId > 0 && markerId < 2 ** 32, 'invalid marker identity');
  witnessRequire(Number.isSafeInteger(framesPerAsset) && framesPerAsset > 0 && framesPerAsset <= 65536, 'invalid source frame count');
  const identity = image ? `${markerId}+n` : `${markerId}+floor(n/${framesPerAsset})`;
  const value = `(${identity})*65536+${image ? '0' : `mod(n,${framesPerAsset})`}`;
  return [`drawbox=x=0:y=0:w=${markerWidth}:h=${markerHeight}:color=black:t=fill`,
    'drawbox=x=0:y=0:w=12:h=24:color=white:t=fill',
    ...Array.from({length: 48}, (_, bit) =>
      `drawbox=x=${12 * (bit + 1)}:y=0:w=12:h=24:color=white:t=fill:enable='bitand(${value},${2 ** bit})'`)].join(',');
}

export function readFixtureMarker(rgba) {
  if (rgba.length !== markerCells * 4) return null;
  const cell = index => {
    const bytes = Array.from(rgba.slice(index * 4, index * 4 + 4));
    if (bytes[3] !== 255) return null;
    if (bytes.slice(0, 3).every(value => value > 220)) return 1;
    if (bytes.slice(0, 3).every(value => value < 35)) return 0;
    return null;
  };
  if (cell(0) !== 1 || cell(49) !== 0) return null;
  let value = 0;
  for (let bit = 0; bit < 48; bit++) {
    const valueAtBit = cell(bit + 1);
    if (valueAtBit === null) return null;
    value += valueAtBit * 2 ** bit;
  }
  const marker_id = Math.floor(value / 65536);
  return marker_id ? {marker_id, source_frame: value % 65536} : null;
}

function sourceCommand(command, args, maxBuffer = 8 * 1024 ** 2) {
  const result = spawnSync(command, args, {maxBuffer, timeout: 60_000});
  witnessRequire(result.status === 0 && !result.error && !result.stderr?.length,
    `${command} source readback failed: ${result.error?.message || result.stderr?.toString() || result.status}`);
  return result.stdout;
}

/** Decode every generated source marker and verify its actual PTS before import. */
export function verifyFixtureSource(file, {kind, marker_id, width, height, fps, frame_count}) {
  witnessRequire(['image', 'video'].includes(kind), 'source marker requires image or video');
  witnessRequire(width >= markerWidth && height >= markerHeight, 'source is smaller than the marker');
  witnessRequire(Number.isSafeInteger(frame_count) && frame_count > 0 && frame_count <= 65536, 'invalid source frame count');
  const object_id = sha256ObjectId(file);
  const probe = JSON.parse(sourceCommand('ffprobe', ['-v', 'error', '-select_streams', 'v:0',
    '-show_entries', 'stream=width,height,avg_frame_rate:frame=best_effort_timestamp_time', '-of', 'json', file]));
  witnessRequire(probe.streams?.length === 1 && probe.streams[0].width === width && probe.streams[0].height === height,
    'source dimensions differ from generation recipe');
  const frames = probe.frames || [];
  const pts_seconds = frames.map(row => Number(row.best_effort_timestamp_time));
  witnessRequire(frames.length === frame_count && pts_seconds.every((pts, index) => Number.isFinite(pts)
    && Math.abs(pts - (kind === 'image' ? 0 : index / fps)) <= 0.000001), 'source frame/PTS mapping differs from generation recipe');
  if (kind === 'video') {
    const [n, d] = probe.streams[0].avg_frame_rate.split('/').map(Number);
    witnessRequire(fps > 0 && n / d === fps, 'source FPS differs from generation recipe');
  }
  const pixels = sourceCommand('ffmpeg', ['-v', 'error', '-xerror', '-i', file, '-map', '0:v:0', '-an',
    '-vf', `crop=${markerWidth}:${markerHeight}:0:0,scale=${markerCells}:1:flags=neighbor`,
    '-fps_mode', 'passthrough', '-pix_fmt', 'rgba', '-f', 'rawvideo', 'pipe:1'], frame_count * markerCells * 4 + 1024);
  witnessRequire(pixels.length === frame_count * markerCells * 4, 'incomplete decoded source markers');
  for (let frame = 0; frame < frame_count; frame++) {
    const marker = readFixtureMarker(pixels.subarray(frame * markerCells * 4, (frame + 1) * markerCells * 4));
    witnessRequire(marker?.marker_id === marker_id && marker.source_frame === frame,
      `source object ${object_id} marker differs at frame ${frame}`);
  }
  witnessRequire(sha256ObjectId(file) === object_id, 'source changed during marker verification');
  return {object_id, kind, marker_id, width, height, fps: kind === 'image' ? null : fps,
    frame_count, pts_seconds, verified_frames: frame_count, marker_schema: witnessSchema};
}

/** Inventory only the immutable parent and the exact revisions its occurrences pin. */
export function createFixtureWitness(document, accepted, sources) {
  const parent = document?.parent_revision;
  witnessRequire(document?.project_id === accepted.project_id && document?.timeline_id === accepted.timeline_id
    && parent?.revision_id === accepted.revision_id && parent?.content_digest === accepted.content_digest
    && accepted.revision_id && accepted.content_digest && accepted.publication_id, 'canonical document differs from accepted head');
  const payload = parent.payload;
  const configuredFps = payload?.config?.output?.fps ?? payload?.output?.fps;
  // The unconfigured bootstrap uses the same explicit 30 fps default as
  // shotCompositionProjection.ts; a configured clock is never replaced.
  const fps = configuredFps === undefined ? 30 : typeof configuredFps === 'number' ? configuredFps
    : configuredFps.numerator / configuredFps.denominator;
  witnessRequire(fps === 30, 'this generated fixture requires a 30 fps timeline');
  const byObject = new Map();
  const markerIds = new Set();
  for (const source of sources) {
    witnessRequire(/^sha256:[0-9a-f]{64}$/.test(source.object_id) && !byObject.has(source.object_id), 'missing or duplicate source object');
    witnessRequire(['image', 'video', 'audio'].includes(source.kind), 'unsupported source kind');
    if (source.kind !== 'audio') {
      witnessRequire(source.marker_schema === witnessSchema && source.verified_frames === source.frame_count
        && source.frame_count > 0 && source.pts_seconds.length === source.frame_count
        && source.marker_id > 0 && !markerIds.has(source.marker_id), 'missing or duplicate verified source marker');
      markerIds.add(source.marker_id);
    }
    byObject.set(source.object_id, source);
  }
  const canonicalIds = runtimeMediaIds(document);
  witnessRequire(canonicalIds.size === byObject.size && [...canonicalIds].every(id => byObject.has(id)),
    'canonical media inventory has missing or unexpected source objects');
  const clips = [];
  let extent = 0;
  const finite = (value, label, positive = false) => {
    witnessRequire(typeof value === 'number' && Number.isFinite(value) && (positive ? value > 0 : value >= 0), `invalid ${label}`);
    return value;
  };
  const rows = (timeline, key) => {
    const direct = timeline[key], config = timeline.config?.[key];
    if (direct?.length && config?.length) witnessRequire(JSON.stringify(direct) === JSON.stringify(config), `conflicting canonical ${key}`);
    const result = direct?.length ? direct : config ?? direct ?? [];
    witnessRequire(Array.isArray(result), `missing canonical ${key}`);
    return result;
  };
  const addTimeline = (timeline, occurrence = null) => {
    const tracks = new Map(rows(timeline, 'tracks').map(row => [row.id, row]));
    const assets = timeline.registry?.assets ?? timeline.config?.registry?.assets ?? {};
    const origin = occurrence ? finite(occurrence.placement?.start_ms, 'placement start') / 1000 : 0;
    const limit = occurrence ? finite(occurrence.duration_ms, 'placement duration', true) / 1000 : Infinity;
    if (occurrence) witnessRequire((occurrence.speed ?? 1) === 1 && (occurrence.source_offset ?? 0) === 0
      && !occurrence.muted && !occurrence.time_map, 'unsupported occurrence clock or muted placement');
    for (const clip of rows(timeline, 'clips')) {
      witnessRequire(typeof clip.id === 'string' && clip.id && tracks.has(clip.track), 'clip or track identity missing');
      witnessRequire((clip.speed ?? 1) === 1 && !clip.sourceClock && !clip.time_map && !clip.loop,
        `unsupported source clock for ${clip.id}`);
      const at = finite(clip.at, 'clip start');
      const from = finite(clip.from ?? 0, 'source start');
      const hold = finite(clip.hold ?? (clip.to - from), 'clip hold', true);
      witnessRequire(at + hold <= limit + 1e-8, `child ${clip.id} exceeds its placed occurrence`);
      const asset = assets[clip.asset];
      const objectId = asset?.media_id ?? asset?.object_id;
      const source = byObject.get(objectId);
      witnessRequire(source && !(asset?.media_id && asset?.object_id && asset.media_id !== asset.object_id), `missing object-bound asset for ${clip.id}`);
      const mediaKind = (asset.type ?? asset.media_type ?? '').split('/')[0];
      witnessRequire(mediaKind === source.kind, `asset kind differs for ${clip.id}`);
      const track = tracks.get(clip.track);
      witnessRequire(!track.hidden && !track.muted && !track.source
        && track.kind === (source.kind === 'audio' ? 'audio' : 'visual'), `unsupported track for ${clip.id}`);
      const start = origin + at, end = start + hold;
      const start_frame = Math.round(start * fps), duration_frames = Math.max(1, Math.round(hold * fps));
      witnessRequire(Math.abs(start * fps - start_frame) < 1e-6 && Math.abs(from * fps - Math.round(from * fps)) < 1e-6,
        `off-grid source mapping for ${clip.id}`);
      if (source.kind === 'video') witnessRequire(from + hold <= source.frame_count / source.fps + 1e-6,
        `clip ${clip.id} exceeds verified source`);
      const identity = {occurrence_id: occurrence?.occurrence_id ?? null, clip_id: clip.id};
      witnessRequire(!clips.some(row => row.occurrence_id === identity.occurrence_id && row.clip_id === identity.clip_id), 'duplicate clip identity');
      clips.push({...identity, track_id: clip.track, object_id: objectId, kind: source.kind,
        start_frame, end_frame: start_frame + duration_frames, at_seconds: start, end_seconds: end, source_from_seconds: from});
      extent = Math.max(extent, end);
    }
  };
  addTimeline(payload);
  const occurrences = payload.occurrences ?? [];
  witnessRequire(Array.isArray(occurrences), 'missing canonical placements');
  const seenOccurrences = new Set();
  for (const occurrence of occurrences) {
    witnessRequire(occurrence.occurrence_id && !seenOccurrences.has(occurrence.occurrence_id), 'duplicate or missing occurrence identity');
    seenOccurrences.add(occurrence.occurrence_id);
    const shot = (document.shot_revisions ?? []).filter(row => row.shot_id === occurrence.shot_id && row.revision_id === occurrence.shot_revision_id);
    witnessRequire(shot.length === 1 && shot[0].content_digest, 'missing pinned shot revision');
    const internal = (document.internal_timeline_revisions ?? []).filter(row => row.revision_id === shot[0].internal_timeline_revision_id);
    witnessRequire(internal.length === 1 && internal[0].content_digest, 'missing pinned child revision');
    addTimeline(internal[0].payload, occurrence);
  }
  witnessRequire(extent > 0, 'canonical fixture contains no content');
  return {schema: witnessSchema, accepted: {...accepted}, fps, fps_source: configuredFps === undefined ? 'bootstrap default' : 'canonical output.fps',
    content_extent_seconds: extent, clips, sources, audio_level_parity: 'unproven: no independent authored-level oracle'};
}

export function sampleFixtureWitness(witness, frame) {
  witnessRequire(witness?.schema === witnessSchema && Number.isSafeInteger(frame) && frame >= 0
    && frame <= Math.ceil(witness.content_extent_seconds * witness.fps), 'invalid fixture sample');
  const active_media = witness.clips.filter(row => frame >= row.start_frame && frame < row.end_frame).map(row => {
    const source = witness.sources.find(source => source.object_id === row.object_id);
    witnessRequire(source, 'sample source is missing');
    const time = row.source_from_seconds + (frame - row.start_frame) / witness.fps;
    const source_frame = source.kind === 'audio' ? null : source.kind === 'image' ? 0
      : source.pts_seconds.findLastIndex(pts => pts <= time + 0.000001);
    witnessRequire(source.kind === 'audio' || source_frame >= 0, 'sample has no verified source PTS');
    return {...row, marker_id: source.marker_id ?? null, width: source.width ?? null, height: source.height ?? null,
      source_frame, source_pts_seconds: source_frame === null ? null : source.pts_seconds[source_frame]};
  });
  const nonMediaClips = witness.non_media_clips === undefined ? [] : witness.non_media_clips;
  witnessRequire(Array.isArray(nonMediaClips) && nonMediaClips.every(row => row
    && typeof row.clip_id === 'string' && row.clip_id && typeof row.clip_type === 'string' && row.clip_type
    && Number.isSafeInteger(row.start_frame) && row.start_frame >= 0
    && Number.isSafeInteger(row.end_frame) && row.end_frame > row.start_frame), 'invalid non-media inventory');
  // The film producer admits non-media rows only from visual tracks. Their
  // authored presence affects emptiness, without claiming their pixels match.
  const active_non_media = nonMediaClips.filter(row => frame >= row.start_frame && frame < row.end_frame)
    .map(row => ({...row}));
  return {schema: witness.schema, accepted: witness.accepted, frame, active_media, active_non_media,
    expected_empty: active_media.length === 0 && active_non_media.length === 0,
    expected_empty_visual: active_media.every(row => row.kind === 'audio') && active_non_media.length === 0};
}

/**
 * Self-contained browser function: read actual source pixels, never ready attributes.
 *
 * Remotion keeps a Sequence mounted ahead of (`premountFor`) and behind (`postmountFor`) its own
 * range so its media are ready. Those mounts are frozen on the sequence's first/last frame and
 * Remotion hides the wrapper itself (`display: none`, or `opacity: 0` with
 * `hideWhilePremounted="opacity"`, plus `pointer-events: none`), so they hold a picture that is
 * not the preview's. Classify by that authored role: read only nodes with no hidden ancestor up to
 * the composition, and report the readiness mounts instead of counting them as preview media.
 * Visible media are still read in full, so an extra visible media node still fails the count and an
 * authored object with no picture still fails as missing.
 */
export function readFixturePreview() {
  const compositions = document.querySelectorAll('[data-testid="video-editor-preview-surface"] .__remotion-player');
  if (compositions.length !== 1) throw new Error('fixture witness: missing unique Player composition');
  const composition = compositions[0];
  const revision = composition.closest('[data-preview-revision]')?.getAttribute('data-preview-revision');
  const query = new URL(location.href).searchParams;
  const player = window.__frameParityPlayer;
  if (!player || player.isPlaying()) throw new Error('fixture witness: Player is not paused');
  const mountedOutsidePicture = node => {
    for (let element = node; element && element !== composition; element = element.parentElement) {
      if (element.hidden) return true;
      const style = getComputedStyle(element);
      if (style.display === 'none' || style.visibility === 'hidden' || style.visibility === 'collapse') return true;
      if (style.opacity !== '' && Number(style.opacity) === 0) return true;
    }
    return false;
  };
  const mounted = Array.from(composition.querySelectorAll('canvas,video,img'));
  const media = mounted.filter(node => !mountedOutsidePicture(node)).map(node => {
    const kind = node.tagName.toLowerCase();
    if (kind === 'video' && (node.readyState < 2 || node.seeking)) throw new Error('fixture witness: native video not decoded');
    if (kind === 'img' && (!node.complete || !node.naturalWidth)) throw new Error('fixture witness: image not decoded');
    const width = kind === 'video' ? node.videoWidth : kind === 'img' ? node.naturalWidth : node.width;
    const height = kind === 'video' ? node.videoHeight : kind === 'img' ? node.naturalHeight : node.height;
    if (width < 600 || height < 24) throw new Error('fixture witness: invalid media dimensions');
    const probe = document.createElement('canvas');
    probe.width = 50; probe.height = 1;
    const context = probe.getContext('2d');
    if (!context) throw new Error('fixture witness: cannot inspect source marker');
    context.imageSmoothingEnabled = false;
    context.drawImage(node, 0, 0, 600, 24, 0, 0, 50, 1);
    return {kind, width, height, marker_rgba: Array.from(context.getImageData(0, 0, 50, 1).data)};
  });
  return {revision_id: revision, project_id: query.get('project'), timeline_id: query.get('timeline'),
    frame: player.getCurrentFrame(), unavailable: !!document.querySelector('[data-preview-target],[data-testid="preview-media-error"],[data-testid="preview-loading-placeholder"]'),
    non_picture_mounts: mounted.length - media.length, media};
}

export function assertFixturePreview(sample, observed) {
  witnessRequire(sample?.schema === witnessSchema && observed?.revision_id === sample.accepted.revision_id
    && observed.project_id === sample.accepted.project_id && observed.timeline_id === sample.accepted.timeline_id
    && observed.frame === sample.frame && !observed.unavailable, 'preview does not show the accepted sample revision/frame');
  const expected = sample.active_media.filter(row => row.kind !== 'audio');
  const active_non_media = sample.active_non_media === undefined ? [] : sample.active_non_media;
  witnessRequire(Array.isArray(active_non_media) && active_non_media.every(row => row
    && typeof row.clip_id === 'string' && row.clip_id && typeof row.clip_type === 'string' && row.clip_type
    && Number.isSafeInteger(row.start_frame) && row.start_frame >= 0 && row.start_frame <= sample.frame
    && Number.isSafeInteger(row.end_frame) && sample.frame < row.end_frame), 'invalid active non-media inventory');
  witnessRequire(sample.expected_empty === (sample.active_media.length === 0 && active_non_media.length === 0)
    && sample.expected_empty_visual === (expected.length === 0 && active_non_media.length === 0), 'sample empty inventory differs');
  witnessRequire(Array.isArray(observed.media) && observed.media.length === expected.length, 'missing or unexpected preview media');
  const remaining = [...expected];
  for (const media of observed.media) {
    const marker = readFixtureMarker(media.marker_rgba);
    const index = remaining.findIndex(row => row.marker_id === marker?.marker_id && row.source_frame === marker.source_frame
      && row.width === media.width && row.height === media.height
      && (row.kind === 'image' ? media.kind === 'img' : ['canvas', 'video'].includes(media.kind)));
    witnessRequire(index >= 0, 'stale or unexpected object-bound source frame');
    remaining.splice(index, 1);
  }
  return {status: 'pass', revision_id: observed.revision_id, frame: sample.frame,
    verified_visual_media: expected.length, expected_empty_visual: sample.expected_empty_visual, active_non_media,
    non_picture_mounts: observed.non_picture_mounts ?? 0,
    non_media_visual_parity: 'unproven: inventory is not visual/effect fidelity proof',
    audio_level_parity: 'unproven: no independent authored-level oracle'};
}

const sdkScript = String.raw`
import hashlib, json, os, statistics, time
from collections.abc import Mapping
from pathlib import Path
from astrid.sdk import AstridClient
from astrid.sdk.timeline.api import Timeline
from astrid.core.timeline.track_appearance import stamp_new_track_appearance

cfg = json.load(open(os.environ['SAVE_LOOP_CONFIG_PATH'], encoding='utf-8'))
project = cfg['project_id']
timeline_id = cfg['timeline_id']
control_id = cfg['one_clip_timeline_id']
media = cfg['media']
shots = cfg['shots']
large_shots = cfg['large_shots']
visual, audio = cfg['visual_tracks'], cfg['audio_tracks']
count = cfg['clip_target']
image_n, video_n = round(count * .25), round(count * .06)
audio_n = count - image_n - video_n
expected_object_ids = cfg['expected_object_ids']
expected_object_ids_by_kind = cfg['expected_object_ids_by_kind']
bootstrap_track_ids = {'V1', 'A1'}
canonical_documents = {}
last_results = {}
media_selections = {'image': [], 'video': [], 'audio': []}
media_import_receipts = []

def response_data(response):
    if isinstance(response, Mapping) and isinstance(response.get('data'), Mapping):
        return dict(response['data']), response.get('receipt')
    if isinstance(response, Mapping): return dict(response), None
    raise RuntimeError('Runtime media route returned a non-object response')

def import_media_selections(client):
    from astrid.sdk.authoring_media import _metadata

    workspace = client._remote._transport
    started = time.perf_counter()
    total = sum(len(rows) for rows in media.values())
    complete = 0
    for kind in ('image', 'video', 'audio'):
        for path in media[kind]:
            local_path = Path(path)
            metadata = _metadata(local_path)
            payload = local_path.read_bytes()
            digest = 'sha256:' + hashlib.sha256(payload).hexdigest()
            if digest != metadata['digest']:
                raise RuntimeError(f'generated {kind} media changed during import: {local_path.name}')
            key = 'p77-import-' + hashlib.sha256((project + ':' + digest).encode()).hexdigest()
            response = workspace.import_project_media(
                project, payload, media_type=metadata['media_type'], filename=metadata['filename'],
                expected_digest=digest, idempotency_key=key,
                **{name: metadata[name] for name in ('width', 'height', 'duration_seconds') if name in metadata},
            )
            imported, receipt = response_data(response)
            receipt_id = receipt.get('receipt_id') if isinstance(receipt, Mapping) else None
            if (imported.get('status') != 'completed' or imported.get('asset_id') != digest
                    or not imported.get('generation_id') or not imported.get('variant_id') or not receipt_id):
                raise RuntimeError(f'Runtime did not accept generated media import {local_path.name}')
            selectors = {'asset': imported['variant_id'], 'generation_id': imported['generation_id'],
                         'variant_id': imported['variant_id']}
            selected_response = workspace.get_project_media_selection(project, selectors)
            selected, _ = response_data(selected_response)
            if (set(selected) != {'asset', 'generation_id', 'variant_id', 'object_id', 'catalog_digest'}
                    or selected.get('object_id') != digest
                    or selected.get('generation_id') != imported['generation_id']
                    or selected.get('variant_id') != imported['variant_id']):
                raise RuntimeError(f'Runtime selection did not match imported generated media {local_path.name}')
            media_selections[kind].append(selected)
            media_import_receipts.append({
                'kind': kind, 'object_id': digest, 'generation_id': imported['generation_id'],
                'variant_id': imported['variant_id'],
                'receipt_id': receipt_id,
            })
            complete += 1
            if complete % 50 == 0 or complete == total:
                print(f'accepted media imports {complete}/{total} in {(time.perf_counter() - started) * 1000:.1f} ms receipt={receipt_id}', flush=True)
    return (time.perf_counter() - started) * 1000

def runtime_payload(doc):
    return ((doc.get('parent_revision') or {}).get('payload')
            if isinstance(doc.get('parent_revision'), dict) else None) or {}

def root_clips(doc):
    parent = doc.get('parent') or runtime_payload(doc)
    config = parent.get('config', {}) or {}
    rows = parent.get('clips')
    if not isinstance(rows, list) or not rows: rows = config.get('clips', [])
    return rows if isinstance(rows, list) else []

def root_tracks(doc):
    parent = doc.get('parent') or runtime_payload(doc)
    rows = parent.get('tracks')
    if not isinstance(rows, list): rows = (parent.get('config', {}) or {}).get('tracks', [])
    return rows if isinstance(rows, list) else []

def placement_rows(doc):
    rows = doc.get('placements')
    if not isinstance(rows, list):
        parent = doc.get('parent') or runtime_payload(doc)
        rows = parent.get('occurrences', [])
    return rows if isinstance(rows, list) else []

def registry_assets(doc):
    parent = doc.get('parent') or runtime_payload(doc)
    registry = parent.get('registry', (parent.get('config', {}) or {}).get('registry', {}))
    return registry.get('assets', {}) if isinstance(registry, dict) else {}

def canonical_media_ids(doc):
    found = set()
    def walk(value):
        if isinstance(value, dict):
            for key, child in value.items():
                if key in {'media_id', 'object_id'} and isinstance(child, str) and child.startswith('sha256:'):
                    found.add(child)
                walk(child)
        elif isinstance(value, list):
            for child in value: walk(child)
    walk(doc)
    return found

def canonical_document_bytes(doc):
    return len(json.dumps(doc, sort_keys=True, separators=(',', ':'),
                          ensure_ascii=False, allow_nan=False).encode('utf-8'))

batch_size = 12
outbox_root = cfg['outbox_root']
receipts = []

def commit_batch(tl, timeline, label, key, edit, command_count):
    started = time.perf_counter()
    result = tl.commit(edit, label=label, idempotency_key=key)
    elapsed_ms = (time.perf_counter() - started) * 1000
    data = result.get('data', {})
    receipt = result.get('receipt', {})
    row = {'timeline_id': timeline, 'label': label, 'command_count': command_count,
           'status': data.get('status'),
           'receipt_id': receipt.get('receipt_id'),
           'accepted_revision_id': data.get('accepted_revision_id'),
           'elapsed_ms': elapsed_ms}
    if not row['receipt_id'] or not row['accepted_revision_id'] or row['status'] == 'preview':
        raise RuntimeError(f'{label} omitted accepted receipt or revision')
    document = data.get('canonical_document')
    parent_revision = document.get('parent_revision', {}) if isinstance(document, dict) else {}
    if (not isinstance(document, dict) or document.get('project_id') != project
            or document.get('timeline_id') != timeline
            or not isinstance(parent_revision, dict) or parent_revision.get('revision_id') != row['accepted_revision_id']
            or not parent_revision.get('content_digest')):
        raise RuntimeError(f'{label} omitted its matching canonical Runtime document')
    row['content_digest'] = parent_revision['content_digest']
    receipts.append(row)
    canonical_documents[timeline] = document
    last_results[timeline] = row
    print(f"accepted {label}: {command_count} commands elapsed={elapsed_ms:.1f}ms receipt={row['receipt_id']} revision={row['accepted_revision_id']}", flush=True)

def stage_child_media(t, owner, row, pin, kind):
    # Mirror the SDK's own t.add() media path for a child clip. Each tl.commit()
    # evaluation is a fresh commit session with no verified media, so verify the
    # exact selection through the Runtime first (media_add._selection, as t.add
    # does for a selection mapping), then stage the command captured, so the
    # submitted command carries the recorder's created claims that the Runtime
    # provider authenticates. A raw t.command() has neither.
    from astrid.sdk.timeline.media_add import _selection
    selection, verified = _selection(t.session, t.bundle, pin)
    if selection != pin or verified.get('selection') != pin:
        raise RuntimeError(f'Runtime verification differs from the imported {kind} selection')
    if str(verified.get('media_type', '')).split('/', 1)[0] != kind:
        raise RuntimeError(f'Runtime verified child media is not {kind}')
    verified_media = [item for item in t._verified_media if item.get('selection') != pin]
    verified_media.append({**verified, 'object_id': pin['object_id'],
                           'pin': {'media_id': pin['object_id'], 'content_digest': pin['object_id']}})
    t._capture_free_edits()
    t._append([{'schema_version': 1, 'op': 'occurrence.add-media', 'version': '1',
                'select': owner, 'args': {'row': row, 'media': pin},
                'intent': {'ownership': 'occurrence'}}],
              label='Add generated child media', verified_media=verified_media, capture=True)
    t._verified_media = verified_media

def populate(timeline, *, control=False):
    targets = {'video': [], 'audio': [], 'image': []}
    with AstridClient.open_existing_from_launcher() as client:
        tl = Timeline.open(project, timeline, client=client,
                           outbox_path=os.path.join(outbox_root, f'{timeline}.json'))
        initial_tracks = root_tracks(tl.document())
        initial = {row.get('id'): row for row in initial_tracks if isinstance(row, dict)}
        if (len(initial_tracks) != 2 or set(initial) != bootstrap_track_ids
                or initial['V1'].get('kind') != 'visual' or initial['A1'].get('kind') != 'audio'):
            raise RuntimeError(f'expected Runtime bootstrap tracks V1 visual and A1 audio; got {initial_tracks!r}')
        track_rows = [] if control else (
            [(track, 'visual') for track in visual if track not in initial]
            + [(track, 'audio') for track in audio if track not in initial])
        def make_tracks(t):
            for track, kind in track_rows: t.track(track, kind=kind)
        if track_rows:
            commit_batch(tl, timeline, 'Add missing fixture tracks', f'p77-{timeline}-tracks', make_tracks, len(track_rows))
        media_import_elapsed_ms = import_media_selections(client) if not control else 0

        if control:
            clip_rows = [('video', 0, visual[0], 10, 4, 'control-video-0000')]
        else:
            clip_rows = []
            for i in range(count):
                if i < image_n:
                    kind, index = 'image', i
                    track, at, hold = visual[1 + (i % 4)], (i // 4) * 6, 5
                elif i < image_n + video_n:
                    kind, index = 'video', i - image_n
                    track, at, hold = visual[5], (i - image_n) * 5.2, 4
                else:
                    kind, index = 'audio', i - image_n - video_n
                    audio_index = index
                    track, at, hold = audio[audio_index % len(audio)], (audio_index // len(audio)) * 1.4, .8
                clip_rows.append((kind, index, track, at, hold, f'fixture-{kind}-{i:04d}'))

        for start in range(0, len(clip_rows), batch_size):
            batch = clip_rows[start:start + batch_size]
            def make_clips(t, batch=batch):
                for kind, index, track, at, hold, clip_id in batch:
                    try:
                        t.add(media_selections[kind][index], at=at, hold=hold, track=track, id=clip_id)
                    except Exception as error:
                        raise RuntimeError(f'{kind} media {index}, clip {clip_id}, hold {hold}: {error}') from error
                    targets[kind].append(clip_id)
            commit_batch(tl, timeline, f'Add fixture clips {start + 1}-{start + len(batch)}',
                         f'p77-{timeline}-clips-{start}', make_clips, len(batch))
        if not control:
            for start in range(0, len(shots), batch_size):
                batch = list(enumerate(shots))[start:start + batch_size]
                def make_occurrences(t, batch=batch):
                    for i, shot in batch:
                        occurrence_id = f'fixture-occurrence-{i:02d}'
                        t.command({
                            'schema_version': 1, 'op': 'occurrence.create', 'version': '1',
                            'select': 'parent',
                            'args': {'occurrence_id': occurrence_id,
                                     'shot_id': shot['shot_id'], 'name': shot['name'],
                                     'track': visual[0], 'on': shot.get('on', i * 4.25), 'duration': shot.get('duration', 4)},
                            'created': [f"shot:{shot['shot_id']}", f'occurrence:{occurrence_id}'],
                        }, label='Create generated fixture shot occurrence')
                commit_batch(tl, timeline, f'Create fixture shots {start + 1}-{start + len(batch)}',
                             f'p77-{timeline}-shots-{start}', make_occurrences, len(batch))
        if not control and large_shots:
            for i, shot in enumerate(shots[46:], start=46):
                owner = f'occurrence:fixture-occurrence-{i:02d}'
                def child_tracks(t):
                    for track, kind in (('LV', 'visual'), ('LA', 'audio')):
                        row = stamp_new_track_appearance({'id': track, 'kind': kind, 'label': track})
                        t.command({'schema_version': 1, 'op': 'track.create', 'version': '1',
                                   'select': owner, 'args': {'row': row},
                                   'intent': {}}, label='Create child track')
                commit_batch(tl, timeline, f'Add child tracks {i}', f'p77-{timeline}-child-tracks-{i}', child_tracks, 2)
                for start in range(0, 32, 8):
                    def add_children(t, start=start):
                        for j in range(start, start + 8):
                            kind = 'video' if j % 2 == 0 else 'audio'
                            pin = media_selections[kind][-1]
                            row = {'id': f'large-child-{i}-{j:02d}', 'clipType': 'media' if kind == 'video' else 'audio',
                                   'track': 'LV' if kind == 'video' else 'LA', 'asset': pin['asset'],
                                   'at': (j // 2) * 30, 'hold': 30, 'from': 0, 'to': 30, 'speed': 1}
                            stage_child_media(t, owner, row, pin, kind)
                    commit_batch(tl, timeline, f'Add children {i} {start}', f'p77-{timeline}-children-{i}-{start}', add_children, 8)
        document = canonical_documents[timeline]
        actual_tracks = root_tracks(document)
        visual_count = sum(row.get('kind') == 'visual' for row in actual_tracks)
        audio_count = sum(row.get('kind') == 'audio' for row in actual_tracks)
        if not control and (len(actual_tracks) != 9 or visual_count != 6 or audio_count != 3
                            or {row.get('id') for row in actual_tracks} != set(visual + audio)):
            raise RuntimeError(f'expected exactly 9 fixture tracks (6 visual, 3 audio); got {actual_tracks!r}')
        if control and (len(actual_tracks) != 2 or visual_count != 1 or audio_count != 1):
            raise RuntimeError(f'expected two bootstrap control tracks; got {actual_tracks!r}')
        actual_ids = canonical_media_ids(document)
        required_ids = set(expected_object_ids if not control else expected_object_ids_by_kind['video'][:1])
        missing_ids = sorted(required_ids - actual_ids)
        if missing_ids: raise RuntimeError(f'accepted Runtime document is missing {len(missing_ids)} expected media identities')
        unexpected_ids = sorted(actual_ids - required_ids)
        if unexpected_ids: raise RuntimeError(f'accepted Runtime document contains {len(unexpected_ids)} unexpected media identities')
        clip_id = targets['video'][0]
        clip = next((row for row in root_clips(document) if row.get('id') == clip_id), None)
        if clip is None: raise RuntimeError(f'public SDK document has no clip {clip_id}')
        initial = float(clip.get('at', 0))
        warm_times = []
        for i in range(5):
            target = initial + (1 / 30 if i % 2 == 0 else 0)
            def move_clip(t, target=target): t.move(f'parent/clip:{clip_id}', target)
            commit_batch(tl, timeline, 'Warm fixture clip move',
                         f'p77-warm-move-{timeline}-{clip_id}-{i}', move_clip, 1)
            warm_times.append(receipts[-1]['elapsed_ms'])
        document = canonical_documents[timeline]
        actual_staged_track_count = len({row.get('id') for row in root_tracks(document)} - bootstrap_track_ids)
        if actual_staged_track_count != len(track_rows):
            raise RuntimeError(f'staged {len(track_rows)} tracks but Runtime document contains {actual_staged_track_count}')
    return document, targets, warm_times, actual_staged_track_count, actual_tracks, media_import_elapsed_ms

heavy_doc, heavy_targets, heavy_times, created_track_count, heavy_track_rows, media_import_elapsed_ms = populate(timeline_id)
control_doc, control_targets, control_times, _, control_track_rows, _ = populate(control_id, control=True)
doc_bytes = canonical_document_bytes(heavy_doc)
control_bytes = canonical_document_bytes(control_doc)
assets = registry_assets(heavy_doc)
clips = {row.get('id'): row for row in root_clips(heavy_doc) if isinstance(row, dict)}
tracks = {row.get('id'): row for row in root_tracks(heavy_doc) if isinstance(row, dict)}
for wanted in visual + audio:
    row = tracks.get(wanted)
    if row is None: raise RuntimeError(f'published document omitted track {wanted}')
    expected = 'audio' if wanted in audio else 'visual'
    if row.get('kind') != expected: raise RuntimeError(f'published track {wanted} has kind {row.get("kind")}, expected {expected}')
def clip_targets(ids, role):
    found = []
    for clip_id in ids:
        row = clips.get(clip_id)
        if row is None: raise RuntimeError(f'published document omitted clip {clip_id}')
        found.append({'clip_id': row['id'], 'track_id': row.get('track'),
                      'track_role': role, 'at_seconds': row.get('at')})
    return found
occurrences = []
for shot in shots:
    row = next((row for row in placement_rows(heavy_doc)
                if isinstance(row, dict) and row.get('shot_id') == shot['shot_id']), None)
    if row is None: raise RuntimeError(f'published document omitted occurrence for {shot["shot_id"]}')
    occurrences.append({'occurrence_id': row['occurrence_id'], 'shot_id': row['shot_id'],
                        'track_id': row.get('track'), 'track_role': 'visual', 'name': shot['name']})
if {row['track_id'] for row in occurrences} != {'V1'}:
    raise RuntimeError('fixture shot occurrences do not use reserved placement lane V1')
large_measurement = None
if large_shots:
    per_shot = []
    for i, shot in enumerate(shots[46:], start=46):
        occurrence = next(row for row in placement_rows(heavy_doc) if row.get('occurrence_id') == f'fixture-occurrence-{i:02d}')
        if occurrence.get('duration_ms') != 480000:
            raise RuntimeError(f'large shot {i} occurrence duration differs from 480000 ms')
        shot_revision = next(row for row in heavy_doc['shot_revisions']
                             if row['shot_id'] == shot['shot_id'] and row['revision_id'] == occurrence['shot_revision_id'])
        internal = next(row['payload'] for row in heavy_doc['internal_timeline_revisions']
                        if row['revision_id'] == shot_revision['internal_timeline_revision_id'])
        children = internal.get('clips', [])
        expected = {f'large-child-{i}-{j:02d}' for j in range(32)}
        def matches_child(row):
            j = int(row['id'].rsplit('-', 1)[1])
            kind = 'video' if j % 2 == 0 else 'audio'
            return (row.get('hold') == 30 and row.get('at') == (j // 2) * 30
                    and row.get('from') == 0 and row.get('to') == 30 and row.get('speed') == 1
                    and row.get('track') == ('LV' if kind == 'video' else 'LA')
                    and row.get('asset') == media_selections[kind][-1]['asset'])
        if {row.get('id') for row in children} != expected or not all(matches_child(row) for row in children):
            raise RuntimeError(f'large shot {i} child identities or durations differ')
        if {row.get('id') for row in internal.get('tracks', [])} != {'LV', 'LA'}:
            raise RuntimeError(f'large shot {i} child tracks differ')
        if any(row.get('app', {}).get('scaleAppliesToPositionedClips') is not True
               or type(row.get('app', {}).get('clipPlacementVersion')) is not int
               or row['app']['clipPlacementVersion'] != 1 for row in internal['tracks']):
            raise RuntimeError(f'large shot {i} child track appearance markers differ')
        if canonical_media_ids(internal) != {media_selections[k][-1]['object_id'] for k in ('video', 'audio')}:
            raise RuntimeError(f'large shot {i} media identities differ')
        per_shot.append({'shot_id': shot['shot_id'], 'occurrence_id': occurrence['occurrence_id'],
                         'occurrence_duration_ms': occurrence['duration_ms'],
                         'child_clips': len(children), 'child_tracks': len(internal['tracks']), 'child_hold_seconds': 30})
    large_measurement = {'shots': per_shot, 'child_clip_count': sum(row['child_clips'] for row in per_shot),
                         'child_commit_count': sum('child' in row['label'].lower() for row in receipts),
                         'child_commit_elapsed_ms': sum(row['elapsed_ms'] for row in receipts if 'child' in row['label'].lower())}
measurement = {
    '_canonical_document': heavy_doc,
    'large_shots': large_measurement,
    'accepted_prefix_asset_counts': {'image': image_n, 'video': video_n, 'audio': audio_n},
    'clip_count': len(root_clips(heavy_doc)), 'document_bytes': doc_bytes,
    'document_bytes_source': 'accepted Runtime response data.canonical_document, canonical JSON',
    'registry_asset_count': len(assets),
    'created_track_count': created_track_count,
    'total_track_count': len(heavy_track_rows),
    'visual_track_count': sum(row.get('kind') == 'visual' for row in heavy_track_rows),
    'audio_track_count': sum(row.get('kind') == 'audio' for row in heavy_track_rows),
    'placement_lane_id': 'V1',
    'sdk_commit_batch_size': batch_size,
    'media_import_count': len(media_import_receipts),
    'media_import_receipt_count': sum(bool(row.get('receipt_id')) for row in media_import_receipts),
    'media_import_elapsed_ms': media_import_elapsed_ms,
    'clip_commit_elapsed_ms': sum(row['elapsed_ms'] for row in receipts if row['timeline_id'] == timeline_id and row['label'].startswith('Add fixture clips')),
    'shot_commit_elapsed_ms': sum(row['elapsed_ms'] for row in receipts if row['timeline_id'] == timeline_id and row['label'].startswith('Create fixture shots')),
    'accepted_commit_receipts': receipts,
    'accepted_heavy_head': last_results[timeline_id],
    'runtime_object_ids': sorted(canonical_media_ids(heavy_doc)),
    'heavy_warm_move_samples_ms': heavy_times,
    'one_clip_warm_move_samples_ms': control_times,
    'heavy_warm_move_median_ms': statistics.median(heavy_times),
    'one_clip_warm_move_median_ms': statistics.median(control_times),
    'warm_move_median_ratio': statistics.median(heavy_times) / statistics.median(control_times),
    'one_clip_document_bytes': control_bytes, 'one_clip_count': len(root_clips(control_doc)),
    'named': {'tracks': [{'id': row['id'], 'label': row.get('label', row['id']),
                          'kind': row['kind'], **({'role': row['role']} if 'role' in row else {})}
                         for row in root_tracks(heavy_doc) if row.get('id') in visual + audio],
              'video': clip_targets(heavy_targets['video'], 'video'),
              'audio': clip_targets(heavy_targets['audio'], 'audio'),
              'image': clip_targets(heavy_targets['image'][:1], 'image'),
              'occurrences': occurrences},
}
with open(os.environ['SAVE_LOOP_MEASUREMENT_PATH'], 'w', encoding='utf-8') as out:
    json.dump(measurement, out)
print(json.dumps(measurement, sort_keys=True))
`;

/** Film sources retain the existing duration/rate recipe, with independent object/frame markers. */
export function filmWitnessMedia({media, shape, mediaSize, markerBase}) {
  const {width, height} = mediaSize;
  witnessRequire(width >= markerWidth && height >= markerHeight, 'film media is smaller than the source marker');
  witnessRequire(Number.isSafeInteger(markerBase) && markerBase > 0 && markerBase + 3 < 2 ** 32, 'invalid film marker identities');
  witnessRequire(media.image?.length === 2 && media.video?.length === 2 && media.audio?.length === 1,
    'film witness requires both same-kind swap sources and narration');
  const {audioDuration, videoDuration} = filmMediaDurations(shape);
  const recipes = [...media.image.map((file, index) => ({file, kind: 'image', marker_id: markerBase + index,
    width, height, fps: 1, frame_count: 1})),
  ...media.video.map((file, index) => ({file, kind: 'video', marker_id: markerBase + 2 + index,
    width, height, fps: 15, frame_count: videoDuration * 15}))];
  const commands = filmMediaCommands(mediaSize, media.video[0], media.audio[0], media.image[0], media.video[1], media.image[1],
    audioDuration, videoDuration).map(args => {
    const recipe = recipes.find(row => row.file === args.at(-1));
    if (!recipe) return args;
    const marker = fixtureMarkerFilter({markerId: recipe.marker_id, framesPerAsset: recipe.frame_count, image: recipe.kind === 'image'});
    // At the existing bounded bitrate, full-size testsrc motion can otherwise
    // destroy marker cells. Protect only their region; retain rate/size limits
    // and still independently decode every frame before any import.
    const encoding = args.slice(0, -2);
    if (recipe.kind === 'video') encoding[encoding.indexOf('-preset') + 1] = 'veryfast';
    return [...encoding, '-vf', marker + (recipe.kind === 'video'
      ? `,addroi=x=0:y=0:w=${markerWidth}:h=${markerHeight}:qoffset=-1` : ''),
    ...(recipe.kind === 'video' ? ['-aq-mode', '1'] : []), ...args.slice(-2)];
  });
  return {commands, recipes, audioDuration};
}

/** Join the already verified SDK closure to a fresh public head, before any render. */
export function attachFilmFixtureWitness(measurement, verified, sources) {
  const document = measurement?._canonical_document, head = measurement?.accepted_head;
  const project_id = measurement?.project_id, timeline_id = measurement?.timeline_id;
  witnessRequire(project_id && timeline_id && head?.revision_id && head?.publication_id
    && /^sha256:[0-9a-f]{64}$/.test(head?.content_digest), 'missing film accepted revision/publication/digest');
  witnessRequire(verified?.project_id === project_id && verified?.timeline_id === timeline_id
    && verified?.head?.revision_id === head.revision_id && verified?.head?.publication_id === head.publication_id
    && document?.project_id === project_id && document?.timeline_id === timeline_id
    && document?.parent_revision?.revision_id === head.revision_id
    && document?.parent_revision?.content_digest === head.content_digest,
  'film canonical document differs from accepted revision/publication/digest');
  witnessRequire(verified.canonical_document && canonicalJson(verified.canonical_document) === canonicalJson(document),
    'film public readback differs from the verified accepted closure');
  const accepted = {project_id, timeline_id, revision_id: head.revision_id, publication_id: head.publication_id,
    content_digest: head.content_digest};
  const byObject = new Map(), markerIds = new Set();
  for (const source of sources) {
    witnessRequire(/^sha256:[0-9a-f]{64}$/.test(source.object_id) && !byObject.has(source.object_id)
      && ['image', 'video', 'audio'].includes(source.kind), 'missing or duplicate film source object');
    if (source.kind !== 'audio') {
      witnessRequire(source.marker_schema === witnessSchema && Number.isSafeInteger(source.frame_count)
        && source.frame_count > 0 && source.frame_count <= 65536 && source.verified_frames === source.frame_count
        && Number.isSafeInteger(source.marker_id) && source.marker_id > 0 && source.marker_id < 2 ** 32
        && !markerIds.has(source.marker_id) && source.width >= markerWidth && source.height >= markerHeight
        && Array.isArray(source.pts_seconds) && source.pts_seconds.length === source.frame_count
        && (source.kind === 'image' ? source.frame_count === 1 : source.fps === 15)
        && source.pts_seconds.every((pts, index) => Number.isFinite(pts)
          && Math.abs(pts - (source.kind === 'image' ? 0 : index / source.fps)) <= 0.000001),
      'missing or inconsistent independently verified film source marker/PTS');
      markerIds.add(source.marker_id);
    }
    byObject.set(source.object_id, source);
  }
  const objectIds = [...runtimeMediaIds(document)].sort();
  witnessRequire(objectIds.length === byObject.size && objectIds.every(id => byObject.has(id)),
    'film canonical media inventory has missing or unexpected source objects');
  const imports = measurement.media;
  witnessRequire(Array.isArray(imports) && imports.length === byObject.size
    && new Set(imports.map(row => row.selection?.object_id)).size === byObject.size
    && imports.every(row => row.receipt_id && row.selection?.asset && row.selection?.generation_id
      && row.selection?.variant_id && byObject.get(row.selection?.object_id)?.kind === row.kind),
  'film imports differ from independently verified source objects');
  const rows = (timeline, key) => {
    const direct = timeline?.[key], config = timeline?.config?.[key];
    if (direct !== undefined && config !== undefined) witnessRequire(canonicalJson(direct) === canonicalJson(config), `conflicting film ${key}`);
    const value = direct ?? config;
    witnessRequire(Array.isArray(value), `missing film ${key}`);
    return value;
  };
  const finite = (value, label, positive = false) => {
    witnessRequire(typeof value === 'number' && Number.isFinite(value) && (positive ? value > 0 : value >= 0), `invalid film ${label}`);
    return value;
  };
  const parent = document.parent_revision.payload;
  witnessRequire(parent?.config?.output?.fps === 30, 'film witness requires canonical 30 fps output');
  const fps = 30, clips = [], nonMediaClips = [], identities = new Set();
  let extent = 0;
  const addTimeline = (timeline, occurrence = null, hardEnd = Infinity) => {
    const tracks = new Map(rows(timeline, 'tracks').map(row => [row.id, row]));
    const assets = timeline.registry?.assets ?? {};
    const origin = occurrence ? finite(occurrence.placement?.start_ms, 'placement start') / 1000 : 0;
    for (const clip of rows(timeline, 'clips')) {
      const identity = `${occurrence?.occurrence_id ?? 'parent'}\0${clip.id}`;
      const track = tracks.get(clip.track);
      witnessRequire(clip.id && !identities.has(identity) && track && !track.hidden && !track.muted && track.role !== 'source'
        && !clip.hidden && !clip.disabled && !clip.deleted && clip.enabled !== false && clip.active !== false,
      'unsupported or duplicate film clip/track identity');
      identities.add(identity);
      witnessRequire((clip.speed ?? 1) === 1 && !clip.sourceClock && !clip.time_map && !clip.loop
        && clip.at_ms === undefined && clip.duration_ms === undefined && clip.duration === undefined,
      `unsupported film source clock for ${clip.id}`);
      const at = finite(clip.at, 'clip start'), hold = finite(clip.hold, 'clip hold', true);
      const start = origin + at, end = start + hold;
      // Stored occurrence duration is a soft wall: the existing film deliberately
      // contains an overrun. Accept its authored content only up to the next shot.
      const start_frame = Math.round(start * fps), end_frame = start_frame + Math.max(1, Math.round(hold * fps));
      // Placements are stored in rounded milliseconds. Compare the actual 30 fps
      // boundaries so sub-millisecond rounding cannot invent a crossing.
      witnessRequire(end_frame <= Math.round(hardEnd * fps), `film child ${clip.id} crosses the next same-lane occurrence`);
      const row = {clip_id: clip.id, occurrence_id: occurrence?.occurrence_id ?? null, track_id: clip.track,
        start_frame, end_frame, at_seconds: start, end_seconds: end};
      extent = Math.max(extent, end);
      if (!['media', 'audio'].includes(clip.clipType)) {
        witnessRequire(!occurrence && track.kind === 'visual' && !clip.asset && runtimeMediaIds(clip).size === 0
          && ['element-built-in', 'element-collection-pack', 'element-project-pack'].includes(clip.id),
        `unresolved non-media film clip ${clip.id}`);
        const label = clip.id === 'element-collection-pack' ? 'collection' : clip.id === 'element-project-pack' ? 'project' : null;
        witnessRequire(label ? measurement.packs?.[label]?.element
          && canonicalJson(clip.elementRef) === canonicalJson(measurement.packs[label].element)
          : clip.clipType === 'text-card' && !clip.elementRef, `film element identity differs for ${clip.id}`);
        nonMediaClips.push({...row, clip_type: clip.clipType, ...(clip.elementRef ? {element_ref: clip.elementRef} : {})});
        continue;
      }
      const asset = assets[clip.asset], objectId = asset?.media_id;
      const source = byObject.get(objectId);
      witnessRequire(source && (!asset.object_id || asset.object_id === objectId) && asset.type === source.kind
        && track.kind === (source.kind === 'audio' ? 'audio' : 'visual'), `missing object-bound film asset for ${clip.id}`);
      const imported = imports.find(row => row.selection.object_id === objectId)?.selection;
      witnessRequire(asset.generationId === imported.generation_id && asset.variantId === imported.variant_id,
        `film asset selection differs for ${clip.id}`);
      const from = finite(clip.from, 'source start'), to = finite(clip.to, 'source end', true);
      witnessRequire(Math.abs(to - from - hold) < 1e-8 && Math.abs(from * fps - Math.round(from * fps)) < 1e-6,
        `ambiguous film source trim for ${clip.id}`);
      if (source.kind !== 'audio') witnessRequire(asset.resolution === `${source.width}x${source.height}`,
        `film asset dimensions differ for ${clip.id}`);
      if (source.kind === 'video') witnessRequire(to <= source.frame_count / source.fps + 1e-6
        && asset.duration === source.frame_count / source.fps, `film clip ${clip.id} exceeds verified source`);
      clips.push({...row, object_id: objectId, kind: source.kind, source_from_seconds: from});
    }
  };
  addTimeline(parent);
  const occurrences = rows(parent, 'occurrences'), occurrenceIds = new Set();
  for (const occurrence of occurrences) {
    witnessRequire(occurrence.occurrence_id && !occurrenceIds.has(occurrence.occurrence_id)
      && (occurrence.speed ?? 1) === 1 && (occurrence.source_offset ?? 0) === 0 && !occurrence.muted && !occurrence.time_map
      && (!occurrence.transform || Object.keys(occurrence.transform).length === 0), 'unsupported film occurrence identity/clock');
    occurrenceIds.add(occurrence.occurrence_id);
    finite(occurrence.duration_ms, 'stored placement duration', true);
    const shot = (document.shot_revisions ?? []).filter(row => row.shot_id === occurrence.shot_id && row.revision_id === occurrence.shot_revision_id);
    witnessRequire(shot.length === 1 && /^sha256:[0-9a-f]{64}$/.test(shot[0].content_digest), 'missing pinned film shot revision');
    const internal = (document.internal_timeline_revisions ?? []).filter(row => row.revision_id === shot[0].internal_timeline_revision_id);
    witnessRequire(internal.length === 1 && /^sha256:[0-9a-f]{64}$/.test(internal[0].content_digest)
      && internal[0].payload?.output?.fps === fps, 'missing pinned film child revision');
    const pins = document.dependency_manifest;
    witnessRequire(pins?.shots?.some(row => row.shot_id === shot[0].shot_id && row.revision_id === shot[0].revision_id
      && row.content_digest === shot[0].content_digest && row.internal_timeline_revision_id === internal[0].revision_id)
      && pins?.internal_timelines?.some(row => row.revision_id === internal[0].revision_id && row.content_digest === internal[0].content_digest),
    'film child revision differs from accepted dependency manifest');
    const following = occurrences.filter(row => row.occurrence_id !== occurrence.occurrence_id && row.track === occurrence.track
      && row.placement.start_ms >= occurrence.placement.start_ms).map(row => row.placement.start_ms / 1000);
    addTimeline(internal[0].payload, occurrence, Math.min(Infinity, ...following));
  }
  const content_extent_seconds = Math.round(extent * 1000) / 1000;
  witnessRequire(content_extent_seconds > 0 && content_extent_seconds === measurement.measurements?.content_extent_seconds,
    'film accepted content extent differs from readback');
  witnessRequire(clips.length + nonMediaClips.length === measurement.measurements.child_clips + measurement.measurements.parent_clips,
    'film accepted clip inventory differs from readback');
  const witness = {schema: witnessSchema, accepted, fps, fps_source: 'canonical output.fps', content_extent_seconds,
    clips, sources, non_media_clips: nonMediaClips, audio_level_parity: 'unproven: no independent authored-level oracle'};
  // Explicit empty samples come from gaps in the accepted inventory, including
  // non-media elements, plus its half-open terminal boundary. Never infer them
  // from a blank canvas or from missing media in the browser.
  const boundaries = [...new Set([0, ...[...clips, ...nonMediaClips].flatMap(row => [row.start_frame, row.end_frame]),
    Math.ceil(content_extent_seconds * fps)])].filter(frame => frame <= Math.ceil(content_extent_seconds * fps)).sort((a, b) => a - b);
  witness.expected_empty_samples = boundaries.filter(frame => ![...clips, ...nonMediaClips].some(row => frame >= row.start_frame && frame < row.end_frame))
    .map(frame => sampleFixtureWitness(witness, frame));
  const {_canonical_document, ...retained} = measurement;
  return {...retained, accepted_head: {...head, content_digest: accepted.content_digest},
    measurements: {...measurement.measurements, runtime_object_ids: objectIds, source_frame_witness: witness}};
}

async function buildFilm({resolvedRoot, ports, shape}) {
  const dir = fs.mkdtempSync(path.join(scratch, 'film-media-'));
  const media = {image: [path.join(dir, 'image.png'), path.join(dir, 'image-2.png')], video: [path.join(dir, 'video.mp4'), path.join(dir, 'video-2.mp4')],
    audio: [path.join(dir, 'audio.wav')]};
  const markerBase = 1 + Number.parseInt(randomUUID().slice(0, 8), 16) % (2 ** 32 - 4);
  const sourceMedia = filmWitnessMedia({media, shape, mediaSize, markerBase});
  for (const args of sourceMedia.commands)
    await run('ffmpeg', ['-hide_banner', '-loglevel', 'error', ...args]);
  checkFilmMediaSizes(Object.values(media).flat());
  const sources = [...sourceMedia.recipes.map(({file, ...recipe}) => verifyFixtureSource(file, recipe)),
    {kind: 'audio', object_id: sha256ObjectId(media.audio[0])}];
  const bytes = Object.values(media).flat().reduce((sum, file) => sum + fs.statSync(file).size, 0);
  if (bytes > 1024 ** 3 || freeBytes() - bytes < 15 * 1024 ** 3)
    throw new Error('generated media exceeds 1 GiB or estimated import would cross the 15 GiB floor');
  const nonce = randomUUID().slice(0, 8);
  const reply = await post(baseUrl, '/v1/projects', {name: `Film fixture ${nonce}`,
    slug: `film-fixture-${nonce}`, metadata: {purpose: 'synthetic film-shaped fixture'}}, `film-project-${nonce}`);
  const projectId = findString(reply, 'project_id') || findString(reply, 'id');
  if (!projectId) throw new Error('Runtime omitted created project id');
  const timelineId = `film-shaped-${nonce}`;
  const collectionPackPath = process.env.SAVE_LOOP_COLLECTION_PACK;
  if (!collectionPackPath) throw new Error('SAVE_LOOP_COLLECTION_PACK must name the installed astrid_motion fixture pack');
  const versionsDir = path.resolve(resolvedRoot, 'program/versions');
  const versions = fs.readdirSync(versionsDir).filter(name => name !== 'current'
    && fs.existsSync(path.join(versionsDir, name, 'py/bin/python')));
  if (versions.length !== 1) throw new Error(`expected one pinned SDK Python below ${versionsDir}; found ${versions.length}`);
  const python = path.join(versionsDir, versions[0], 'py/bin/python');
  const runtimeCli = path.join(versionsDir, versions[0], 'py/bin/astrid-runtime');
  const stackTmp = path.resolve(resolvedRoot, 'tmp');
  const xdgData = path.resolve(resolvedRoot, 'home/.local/share');
  const xdgConfig = path.resolve(resolvedRoot, 'home/.config');
  for (const directory of [stackTmp, xdgData, xdgConfig]) fs.mkdirSync(directory, {recursive: true});
  const configPath = path.join(scratch, `film-config-${nonce}.json`);
  const measurementPath = path.join(scratch, `film-measurement-${nonce}.json`);
  fs.writeFileSync(configPath, JSON.stringify({project_id: projectId, timeline_id: timelineId, clip_target: clipTarget, media, shape, collection_pack_path: collectionPackPath, omit_ambiguous_anchors: !!omitAmbiguousAnchors,
    node: process.execPath, film_import_module: new URL('./film-import.mjs', import.meta.url).href,
    outbox_root: path.join(scratch, `film-outbox-${nonce}`)}));
  try {
    await run(python, ['-I', path.join(here, 'film_builder.py')], {env: {...process.env,
      HOME: path.resolve(resolvedRoot, 'home'), TMPDIR: stackTmp, XDG_DATA_HOME: xdgData,
      XDG_CONFIG_HOME: xdgConfig, ASTRID_RUNTIME_DATA_ROOT: path.resolve(resolvedRoot, 'data'),
      ASTRID_RUNTIME_DOOR_PORT: String(ports.door), ASTRID_RUNTIME_CLI: runtimeCli,
      ASTRID_RUNTIME_LAUNCHER: runtimeCli, SAVE_LOOP_CONFIG_PATH: configPath,
      SAVE_LOOP_MEASUREMENT_PATH: measurementPath}});
  } finally { fs.rmSync(configPath, {force: true}); }
  let measurement = JSON.parse(fs.readFileSync(measurementPath, 'utf8'));
  const index = await get(baseUrl, `/v1/projects/${encodeURIComponent(projectId)}/timelines`);
  const head = (index.items || []).find(row => row.timeline_id === timelineId);
  if (!head || head.head_revision_id !== measurement.accepted_head.revision_id ||
      head.head_publication_id !== measurement.accepted_head.publication_id)
    throw new Error('public Runtime head does not match accepted film fixture head');
  const verified = await get(baseUrl, `/v1/projects/${encodeURIComponent(projectId)}/timelines/${encodeURIComponent(timelineId)}/verified-head`);
  measurement = attachFilmFixtureWitness(measurement, verified, sources);
  const manifest = {schema_version: 1, variant, project_id: projectId, timeline_id: timelineId,
    ...measurement, media_size: mediaSize, generated_media_bytes: bytes,
    pending: ['render proof']};
  const manifestPath = path.join(scratch, `manifest-${projectId}.json`);
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
  console.log(`Manifest: ${manifestPath}`);
}

async function main() {
  const shape = variant === 'film-shaped' ? filmFixtureShape(clipTarget, {contentExtent}) : null;
  if (variant === 'film-shaped' && prepareMedia) {
    fs.mkdirSync(scratch, {recursive: true});
    assertDisk();
    const dir = fs.mkdtempSync(path.join(scratch, 'film-media-'));
    const video = path.join(dir, 'video.mp4');
    const audio = path.join(dir, 'audio.wav');
    const image = path.join(dir, 'image.png');
    const {audioDuration, videoDuration} = filmMediaDurations(shape);
    for (const args of filmMediaCommands(mediaSize, video, audio, image, undefined, undefined, audioDuration, videoDuration))
      await run('ffmpeg', ['-hide_banner', '-loglevel', 'error', ...args]);
    checkFilmMediaSizes([video, audio, image]);
    const bytes = [video, audio, image].reduce((total, file) => total + fs.statSync(file).size, 0);
    if (bytes > 1024 ** 3 || freeBytes() - bytes < 15 * 1024 ** 3)
      throw new Error('generated media exceeds 1 GiB or estimated import would cross the 15 GiB floor');
    console.log(JSON.stringify({variant, status: 'media-only', clip_count: clipTarget, media_size: mediaSize,
      video, audio, image, object_ids: [sha256ObjectId(video), sha256ObjectId(audio), sha256ObjectId(image)]}, null, 2));
    return;
  }
  if (!root || !baseUrl) throw new Error('set SAVE_LOOP_ROOT and SAVE_LOOP_BASE_URL for the isolated SL-1 stack');
  const origin = new URL(baseUrl);
  if (!['http:', 'https:'].includes(origin.protocol)) throw new Error('SAVE_LOOP_BASE_URL must use HTTP or HTTPS');
  if (!['localhost', '127.0.0.1', '[::1]'].includes(origin.hostname))
    throw new Error('save-loop fixture creation requires the owned local isolated stack');
  if (origin.pathname !== '/' || origin.search || origin.hash) throw new Error('SAVE_LOOP_BASE_URL must be a local origin without a path or query');
  if (variant !== 'film-shaped' && (!Number.isInteger(clipTarget) || clipTarget < STANDARD_MINIMUM_CLIPS))
    throw new Error(`SAVE_LOOP_CLIPS must be an integer >= ${STANDARD_MINIMUM_CLIPS}`);
  const resolvedRoot = fs.realpathSync(root);
  const marker = path.join(resolvedRoot, '.sl1-stack-owned');
  if (resolvedRoot !== path.resolve(root) || !fs.existsSync(marker)
      || fs.readFileSync(marker, 'utf8') !== `astrid-app-sl1-stack-v1 ${resolvedRoot}`)
    throw new Error('SAVE_LOOP_ROOT must be the exact owned isolated stack');
  const pid = fs.readFileSync(path.join(resolvedRoot, 'editor.pid'), 'utf8').trim();
  if (!/^\d+$/.test(pid)) throw new Error('owned stack editor PID is invalid');
  const ps = spawnSync('ps', ['-p', pid, '-o', 'args='], {encoding: 'utf8'});
  const cwd = process.platform === 'darwin'
    ? spawnSync('lsof', ['-a', '-p', pid, '-d', 'cwd', '-Fn'], {encoding: 'utf8'}).stdout?.split('\n').find(line => line.startsWith('n'))?.slice(1)
    : fs.realpathSync(`/proc/${pid}/cwd`);
  if (ps.status !== 0 || !ps.stdout.includes('dev-local-workspace.mjs')
      || !ps.stdout.includes(path.join(resolvedRoot, 'data')) || cwd !== repo)
    throw new Error('editor process does not match the owned stack and App checkout');
  const ports = stackPorts(root);
  if (Number(origin.port) !== ports.editor) throw new Error(`SAVE_LOOP_BASE_URL port must match this stack's editor port ${ports.editor}`);
  fs.mkdirSync(scratch, {recursive: true});
  assertDisk();
  const diskBefore = freeBytes();
  if (variant === 'film-shaped') return buildFilm({resolvedRoot, ports, shape});
  // Version the cache so ordinary, unmarked Plan 77 media is never relabelled
  // as proof. Retain the random marker identity with these immutable sources.
  const mediaRoot = path.join(scratch, `generated-media-${witnessSchema}-${clipTarget}`);
  fs.mkdirSync(mediaRoot, {recursive: true});
  const markerPath = path.join(mediaRoot, 'marker-identity.json');
  if (!fs.existsSync(markerPath)) fs.writeFileSync(markerPath,
    JSON.stringify({schema: witnessSchema, first: 1 + parseInt(randomUUID().slice(0, 8), 16) % (2 ** 32 - clipTarget - 2)}));
  const markerIdentity = JSON.parse(fs.readFileSync(markerPath, 'utf8'));
  const firstMarker = markerIdentity.first;
  witnessRequire(markerIdentity.schema === witnessSchema && Number.isSafeInteger(firstMarker) && firstMarker > 0
    && firstMarker + imageCount + videoCount < 2 ** 32, 'invalid generated media marker identities');
  const images = await mediaPool({dir: path.join(mediaRoot, 'images'), prefix: 'image-', suffix: '.png', count: imageCount,
    ffmpegArgs: pattern => ['-f', 'lavfi', '-i', `color=c=red:s=1920x1080:r=1:d=${imageCount}`,
      '-vf', `fps=1,hue=h='2*n',${fixtureMarkerFilter({markerId: firstMarker, image: true})}`,
      '-frames:v', String(imageCount), '-start_number', '0', '-y', pattern]});
  stampGeneratedPngs(images);
  const videos = await mediaPool({dir: path.join(mediaRoot, 'videos'), prefix: 'video-', suffix: '.mp4', count: videoCount,
    ffmpegArgs: pattern => ['-f', 'lavfi', '-i', `color=c=red:s=1920x1080:r=30:d=${videoCount * 5}`,
      '-vf', `hue=h='2*n',${fixtureMarkerFilter({markerId: firstMarker + imageCount, framesPerAsset: 150})}`,
      '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
      '-g', '30', '-force_key_frames', 'expr:gte(t,n_forced*5)', '-f', 'segment', '-segment_time', '5',
      '-segment_format', 'mp4', '-reset_timestamps', '1', '-y', pattern]});
  await stampGeneratedVideos(videos);
  const audios = await mediaPool({dir: path.join(mediaRoot, 'audio'), prefix: 'audio-', suffix: '.wav', count: audioCount,
    ffmpegArgs: pattern => ['-f', 'lavfi', '-i', `aevalsrc=sin(2*PI*(440+floor(t))*t):s=44100:d=${audioCount}`,
      '-f', 'segment', '-segment_time', '1', '-segment_format', 'wav', '-reset_timestamps', '1', '-y', pattern]});
  if (largeShots) {
    const dir = path.join(mediaRoot, 'large');
    fs.mkdirSync(dir, {recursive: true});
    const video = path.join(dir, 'long-video.mp4');
    const audio = path.join(dir, 'long-audio.wav');
    assertDisk();
    await run('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i',
      'testsrc2=s=1280x720:r=15:d=90', '-vf', fixtureMarkerFilter({markerId: firstMarker + imageCount + videoCount, framesPerAsset: 1350}),
      '-c:v', 'libx264', '-preset', 'ultrafast',
      '-pix_fmt', 'yuv420p', '-y', video]);
    assertDisk();
    await run('ffmpeg', ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i',
      'sine=frequency=317:sample_rate=44100:duration=90', '-y', audio]);
    videos.push(video); audios.push(audio);
    const bytes = [...images, ...videos, ...audios].reduce((sum, file) => sum + fs.statSync(file).size, 0);
    if (bytes > 1024 ** 3 || freeBytes() - bytes < 15 * 1024 ** 3)
      throw new Error('generated media exceeds 1 GiB or estimated import would cross the 15 GiB floor');
  }
  assertUniqueAssets(images, 'image');
  assertUniqueAssets(videos, 'video');
  assertUniqueAssets(audios, 'audio');
  const objectIdsByKind = {
    image: images.map(sha256ObjectId),
    video: videos.map(sha256ObjectId),
    audio: audios.map(sha256ObjectId),
  };
  const expectedObjectIds = [...objectIdsByKind.image, ...objectIdsByKind.video, ...objectIdsByKind.audio];
  if (expectedObjectIds.length !== clipTarget + (largeShots ? 2 : 0) || new Set(expectedObjectIds).size !== expectedObjectIds.length)
    throw new Error(`expected ${clipTarget} unique generated media object identities; got ${expectedObjectIds.length}`);
  const dropFiles = images.slice(0, 3);
  const dropObjectIds = dropFiles.map(sha256ObjectId);
  if (dropFiles.length !== 3 || dropObjectIds.some((id, index) => id !== objectIdsByKind.image[index]))
    throw new Error('drop file identities are not paired with their generated Runtime object IDs');
  const sourceWitnesses = [
    ...images.map((file, index) => verifyFixtureSource(file, {kind: 'image', marker_id: firstMarker + index,
      width: 1920, height: 1080, frame_count: 1})),
    ...videos.map((file, index) => verifyFixtureSource(file, {kind: 'video', marker_id: firstMarker + imageCount + index,
      width: index < videoCount ? 1920 : 1280, height: index < videoCount ? 1080 : 720,
      fps: index < videoCount ? 30 : 15, frame_count: index < videoCount ? 150 : 1350})),
    ...objectIdsByKind.audio.map(object_id => ({object_id, kind: 'audio'})),
  ];
  witnessRequire(sourceWitnesses.every(row => expectedObjectIds.includes(row.object_id)), 'verified source changed before import');
  assertDisk();

  const nonce = randomUUID().slice(0, 8);
  const projectReply = await post(baseUrl, '/v1/projects', {
    name: `Save loop fixture ${nonce}`, slug: `save-loop-fixture-${nonce}`,
    metadata: {purpose: 'synthetic Plan 77 save-loop fixture'},
  }, `p77-project-${nonce}`);
  const projectId = findString(projectReply, 'project_id') || findString(projectReply, 'id');
  if (!projectId) throw new Error(`Runtime omitted created project id: ${JSON.stringify(projectReply).slice(0, 400)}`);
  const timelineId = `save-loop-heavy-${nonce}`;
  const oneClipTimelineId = `save-loop-one-${nonce}`;
  const doorPort = ports.door;
  const createTimeline = async (id, name) => {
    const response = await post(baseUrl, `/v1/projects/${encodeURIComponent(projectId)}/timelines`,
      {timeline_id: id, name}, `p77-${id}`);
    if (findString(response, 'timeline_id') !== id) throw new Error(`Runtime did not confirm timeline id ${id}`);
  };
  await createTimeline(timelineId, 'Generated heavy timeline');
  await createTimeline(oneClipTimelineId, 'One-clip timing control');
  const shots = Array.from({length: 46}, (_, i) => ({
    shot_id: `fixture-shot-${nonce}-${String(i + 1).padStart(2, '0')}`,
    name: `Fixture shot ${String(i + 1).padStart(2, '0')}`,
  }));

  if (largeShots) for (let i = 0; i < 3; i++) shots.push({
    shot_id: `large-shot-${nonce}-${i}`, name: `Large shot ${i + 1}`,
    on: 200 + i * 481, duration: 480,
  });

  const versionsDir = path.resolve(root, 'program/versions');
  const installedVersions = fs.readdirSync(versionsDir).filter(name => name !== 'current'
    && fs.existsSync(path.join(versionsDir, name, 'py/bin/python')));
  if (installedVersions.length !== 1) throw new Error(`expected one pinned SDK Python below ${versionsDir}; found ${installedVersions.length}`);
  const python = path.join(versionsDir, installedVersions[0], 'py/bin/python');
  const runtimeCli = path.join(versionsDir, installedVersions[0], 'py/bin/astrid-runtime');
  const stackTmp = path.resolve(root, 'tmp');
  const xdgData = path.resolve(root, 'home/.local/share');
  const xdgConfig = path.resolve(root, 'home/.config');
  fs.mkdirSync(stackTmp, {recursive: true});
  fs.mkdirSync(xdgData, {recursive: true});
  fs.mkdirSync(xdgConfig, {recursive: true});
  const configPath = path.join(scratch, `config-${nonce}.json`);
  const scriptPath = path.join(scratch, `build-${nonce}.py`);
  const measurementPath = path.join(scratch, `measurement-${nonce}.json`);
  const outboxRoot = path.join(scratch, `outbox-${nonce}`);
  fs.mkdirSync(outboxRoot, {recursive: true});
  const media = {image: images, video: videos, audio: audios};
  const expectedObjectIdsByKind = objectIdsByKind;
  fs.writeFileSync(configPath, JSON.stringify({project_id: projectId, timeline_id: timelineId,
    one_clip_timeline_id: oneClipTimelineId, clip_target: clipTarget, media, shots, large_shots: largeShots,
    visual_tracks: visualTracks, audio_tracks: audioTracks, outbox_root: outboxRoot,
    expected_object_ids: expectedObjectIds, expected_object_ids_by_kind: expectedObjectIdsByKind}));
  fs.writeFileSync(scriptPath, sdkScript, {mode: 0o600});
  try {
    await run(python, ['-I', scriptPath], {env: {...process.env,
      HOME: path.resolve(root, 'home'), TMPDIR: stackTmp, XDG_DATA_HOME: xdgData,
      XDG_CONFIG_HOME: xdgConfig, ASTRID_RUNTIME_DATA_ROOT: path.resolve(root, 'data'),
      ASTRID_RUNTIME_DOOR_PORT: String(doorPort), ASTRID_RUNTIME_CLI: runtimeCli,
      ASTRID_RUNTIME_LAUNCHER: runtimeCli,
      SAVE_LOOP_CONFIG_PATH: configPath, SAVE_LOOP_MEASUREMENT_PATH: measurementPath}});
  } finally {
    fs.rmSync(scriptPath, {force: true});
    fs.rmSync(configPath, {force: true});
  }
  const measurement = JSON.parse(fs.readFileSync(measurementPath, 'utf8'));
  fs.rmSync(measurementPath, {force: true});
  const timelineIndex = await get(baseUrl, `/v1/projects/${encodeURIComponent(projectId)}/timelines`);
  const head = (timelineIndex.items || []).find(row => row.timeline_id === timelineId);
  if (!head?.head_revision_id || !head?.head_publication_id)
    throw new Error('public Runtime timeline index omitted the fixture head revision or publication');
  const headRevisionRoute = `/v1/projects/${encodeURIComponent(projectId)}/timelines/${encodeURIComponent(timelineId)}`
    + `/composition-revisions/${encodeURIComponent(head.head_revision_id)}`;
  const headRevision = await get(baseUrl, headRevisionRoute);
  if (headRevision.revision_id !== head.head_revision_id
      || headRevision.revision_id !== measurement.accepted_heavy_head.accepted_revision_id
      || headRevision.content_digest !== measurement.accepted_heavy_head.content_digest
      || head.head_publication_id !== measurement.accepted_heavy_head.receipt_id)
    throw new Error('public Runtime head does not match the final accepted SDK receipt and canonical document');
  const headObjectIds = [...runtimeMediaIds(headRevision.payload)].sort();
  const parentObjectIds = largeShots ? expectedObjectIds.filter(id => ![objectIdsByKind.video.at(-1), objectIdsByKind.audio.at(-1)].includes(id)) : expectedObjectIds;
  const missingHeadIds = parentObjectIds.filter(objectId => !headObjectIds.includes(objectId));
  const unexpectedHeadIds = headObjectIds.filter(objectId => !parentObjectIds.includes(objectId));
  if (missingHeadIds.length || unexpectedHeadIds.length)
    throw new Error(`public Runtime head media identity set differs (missing ${missingHeadIds.length}, unexpected ${unexpectedHeadIds.length})`);
  measurement.actual_head = {revision_id: headRevision.revision_id,
    publication_id: head.head_publication_id, content_digest: headRevision.content_digest,
    verified_object_id_count: headObjectIds.length, route: `/api/runtime${headRevisionRoute}`};
  const sourceWitness = createFixtureWitness(measurement._canonical_document,
    {project_id: projectId, timeline_id: timelineId, ...measurement.actual_head}, sourceWitnesses);
  measurement.content_extent_seconds = sourceWitness.content_extent_seconds;
  measurement.source_frame_witness = sourceWitness;
  delete measurement._canonical_document;
  assertDisk();
  const {named, ...measuredValues} = measurement;
  const missed = [
    measurement.clip_count < clipTarget && `clips ${measurement.clip_count} against ${clipTarget}`,
    measurement.document_bytes < byteTarget && `document ${measurement.document_bytes} bytes against ${byteTarget} (${documentBytesSource})`,
    !(measurement.warm_move_median_ratio >= ratioTarget) && `warm-move ratio ${measurement.warm_move_median_ratio} against ${ratioTarget}`,
  ].filter(Boolean);
  const passed = missed.length === 0;
  const manifest = {
    schema_version: 1,
    variant,
    project_id: projectId,
    timeline_id: timelineId,
    one_clip_timeline_id: oneClipTimelineId,
    tracks: {
      visual: named.tracks.filter(row => row.kind === 'visual'),
      audio: named.tracks.filter(row => row.kind === 'audio'),
      occurrence_track_id: named.occurrences[0].track_id,
    },
    clips: {
      video: {primary: named.video[0], repeated_delete_and_split: named.video.slice(1, 10)},
      audio: {primary: named.audio[0], additional: named.audio.slice(1, 10)},
      image: named.image[0],
      shot_occurrences: named.occurrences,
    },
    shots,
    media: {synthetic: true, asset_counts: {image: images.length, video: videos.length, audio: audios.length},
      retained_object_ids: parentObjectIds, drop_files: dropFiles,
      drop_object_ids: dropObjectIds},
    measurement: {...measuredValues, targets: {clip_count: clipTarget, document_bytes: byteTarget,
      document_bytes_source: documentBytesSource, warm_move_median_ratio: ratioTarget},
    profile_document_bytes: profileDocumentBytes,
    profile_document_bytes_met: measurement.document_bytes >= profileDocumentBytes,
    status: passed ? 'pass' : 'fail', ...(passed ? {} : {missed})},
    live_proof: {stack_url: baseUrl, generated_at: new Date().toISOString(), second_machine: 'pending'},
  };
  if (largeShots) Object.assign(manifest.measurement.large_shots, {
    child_object_ids: [objectIdsByKind.video.at(-1), objectIdsByKind.audio.at(-1)],
    generated_media_bytes: [...images, ...videos, ...audios].reduce((n, file) => n + fs.statSync(file).size, 0),
    unique_imported_object_count: expectedObjectIds.length, disk_before_bytes: diskBefore,
    disk_after_bytes: freeBytes(), build_wall_ms: Date.now() - startedAt,
  });
  const manifestPath = path.join(scratch, `manifest-${projectId}.json`);
  fs.writeFileSync(manifestPath, JSON.stringify(manifest, null, 2) + '\n');
  console.log(`Manifest: ${manifestPath}`);
  console.log(`Video target: ${named.video[0].clip_id}`);
  console.log(`Audio target: ${named.audio[0].clip_id}`);
  console.log(JSON.stringify(manifest.measurement, null, 2));
  if (measurement.document_bytes < profileDocumentBytes)
    console.log(`Document ${measurement.document_bytes} bytes is below the ${profileDocumentBytes}-byte owner profile; `
      + 'this fixture reproduces the profile clip count and track layout, not its document size.');
  if (!passed) throw new Error(`measured fixture misses target: ${missed.join('; ')}; manifest retained at ${manifestPath}`);
}

if (invoked) main().catch(error => { console.error(`build-fixture: ${error.message}`); process.exitCode = 1; });
