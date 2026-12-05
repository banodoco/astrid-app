// @vitest-environment node
import {afterAll, afterEach, beforeAll, describe, expect, it} from 'vitest';
import {spawnSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {chromium, type Browser, type Page} from '@playwright/test';
import {assertFixturePreview, createFixtureWitness, fixtureMarkerFilter, readFixtureMarker,
  readFixturePreview, sampleFixtureWitness, verifyFixtureSource, attachFilmFixtureWitness,
  filmWitnessMedia} from '../../scripts/save-loop/build-fixture.mjs';
import {filmFixtureShape, filmMediaDurations, checkFilmMediaSizes} from '../../scripts/save-loop/film-shape.mjs';
import {prepareFilmImport, planFilmImport, revisionDigest} from '../../scripts/save-loop/film-import.mjs';

const repo = fileURLToPath(new URL('../..', import.meta.url));
const accepted = {project_id: 'p87-fixture', timeline_id: 'heavy', revision_id: 'accepted-r1',
  publication_id: 'accepted-publication', content_digest: 'sha256:' + 'd'.repeat(64)};
const audioId = 'sha256:' + createHash('sha256').update('inventory only; no authored audio oracle').digest('hex');
let directory: string;
let sources: any[];
const filmSources: any[] = [];
let browser: Browser;
let server: http.Server;
let origin: string;
let page: Page | undefined;

function run(program: string, args: string[], options: Record<string, unknown> = {}) {
  const result = spawnSync(program, args, {encoding: 'utf8', timeout: 60_000, maxBuffer: 8 * 1024 ** 2, ...options});
  expect(result.error, `${program}: ${result.stderr}`).toBeUndefined();
  expect(result.status, `${program}: ${result.stderr}\n${result.stdout}`).toBe(0);
  return result.stdout;
}

function makeSource(name: string, marker_id: number, kind: 'image' | 'video', fps = 30) {
  const file = path.join(directory, name);
  const frames = kind === 'image' ? 1 : fps * 3;
  run('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', `testsrc2=s=640x96:r=${fps}:d=3`,
    '-vf', fixtureMarkerFilter({markerId: marker_id, framesPerAsset: frames, image: kind === 'image'}),
    '-frames:v', String(frames), ...(kind === 'image' ? [] : ['-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-g', '30']),
    '-threads', '1', '-y', file]);
  return {...verifyFixtureSource(file, {kind, marker_id, width: 640, height: 96, fps, frame_count: frames}), file};
}

function canonical(child = false) {
  const assets = Object.fromEntries(sources.map((source, index) => [`asset-${index}`,
    {media_id: source.object_id, type: source.kind, content_sha256: source.object_id}]));
  assets.audio = {media_id: audioId, type: 'audio', content_sha256: audioId};
  const tracks = [{id: 'V', kind: 'visual'}, {id: 'A', kind: 'audio'}];
  return {project_id: accepted.project_id, timeline_id: accepted.timeline_id,
    parent_revision: {revision_id: accepted.revision_id, content_digest: accepted.content_digest, payload: {
      config: {output: {fps: {numerator: 30, denominator: 1}}}, tracks, registry: {assets},
      clips: [
        {id: 'moved-video', asset: 'asset-0', track: 'V', at: 1 / 30, hold: 1, from: 0.2, speed: 1},
        {id: 'image', asset: 'asset-1', track: 'V', at: 3, hold: 0.5},
        {id: 'other-video', asset: 'asset-2', track: 'V', at: 4, hold: 1, from: 0},
        {id: 'audio-tail', asset: 'audio', track: 'A', at: 6, hold: 1, from: 0},
      ],
      // The unplaced child revision and this empty late shot are not content.
      occurrences: [{occurrence_id: 'empty', shot_id: 'empty-shot', shot_revision_id: 'empty-r1',
        placement: {start_ms: 50000}, duration_ms: 10000, source_offset: 0, speed: 1},
      ...(child ? [{occurrence_id: 'placed', shot_id: 'shot', shot_revision_id: 'shot-r1',
        placement: {start_ms: 10000}, duration_ms: 4000, source_offset: 0, speed: 1}] : [])],
    }},
    shot_revisions: [
      {shot_id: 'empty-shot', revision_id: 'empty-r1', content_digest: 'empty-digest', internal_timeline_revision_id: 'empty-child'},
      {shot_id: 'shot', revision_id: 'shot-r1', content_digest: 'shot-digest', internal_timeline_revision_id: 'child-r1'},
    ],
    internal_timeline_revisions: [
      {revision_id: 'empty-child', content_digest: 'empty-child-digest', payload: {clips: [], tracks}},
      {revision_id: 'child-r1', content_digest: 'child-digest', payload: {tracks, registry: {assets},
        clips: [{id: 'child-video', asset: 'asset-3', track: 'V', at: 1, hold: 1, from: 0.4, to: 1.4, speed: 1}]}},
    ],
  };
}

function witness(child = false) {
  return createFixtureWitness(canonical(child), accepted, [...sources.map(({file: _file, ...source}) => source), {object_id: audioId, kind: 'audio'}]);
}

beforeAll(async () => {
  directory = fs.mkdtempSync(path.join(os.tmpdir(), 'p87-source-witness-'));
  sources = [makeSource('video.mp4', 100001, 'video'), makeSource('image.png', 100002, 'image'),
    makeSource('other.mp4', 100003, 'video'), makeSource('child.mp4', 100004, 'video', 15)];
  server = http.createServer((request, response) => {
    const url = new URL(request.url!, 'http://fixture.invalid');
    const source = [...sources, ...filmSources].find(row => '/' + path.basename(row.file) === url.pathname);
    if (source) {
      const bytes = fs.readFileSync(source.file);
      // Chromium probes with Range: bytes=0-. Ignoring it with a 200 response
      // leaves this fixture's seekable range at [0, 0], even when fully buffered.
      // A seek then completes at frame zero instead of the requested source PTS.
      const range = request.headers.range;
      const match = range?.match(/^bytes=(\d+)-(\d*)$/);
      const start = range ? Number(match?.[1] ?? NaN) : 0;
      const end = match?.[2] ? Math.min(Number(match[2]), bytes.length - 1) : bytes.length - 1;
      if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || start > end) {
        response.writeHead(416, {'Content-Range': `bytes */${bytes.length}`, 'Content-Length': 0});
        response.end();
        return;
      }
      response.writeHead(range ? 206 : 200, {
        'Content-Type': source.kind === 'image' ? 'image/png' : 'video/mp4',
        'Accept-Ranges': 'bytes', 'Content-Length': end - start + 1,
        ...(range ? {'Content-Range': `bytes ${start}-${end}/${bytes.length}`} : {}),
      });
      response.end(bytes.subarray(start, end + 1));
      return;
    }
    response.writeHead(200, {'Content-Type': 'text/html'});
    response.end(`<div data-testid="video-editor-preview-surface" data-preview-revision="${accepted.revision_id}"><div class="__remotion-player"></div></div>`);
  });
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${(server.address() as {port: number}).port}`;
});

afterEach(async () => {await page?.close(); page = undefined;});
afterAll(async () => {
  await browser?.close();
  await new Promise<void>(resolve => server ? server.close(() => resolve()) : resolve());
  if (directory) fs.rmSync(directory, {recursive: true, force: true});
});

async function preview(frame: number) {
  page = await browser.newPage();
  await page.goto(`${origin}/fixture?project=${accepted.project_id}&timeline=${accepted.timeline_id}`);
  await page.evaluate(frame => {
    (window as any).__frameParityPlayer = {getCurrentFrame: () => frame, isPlaying: () => false};
  }, frame);
  return page;
}

async function showSource(index: number, sourceFrame: number, canvas = false, pool = sources) {
  const source = pool[index];
  await page!.evaluate(async ({url, kind, seconds, canvas}) => {
    const element = document.createElement(kind === 'image' ? 'img' : 'video') as HTMLImageElement | HTMLVideoElement;
    const ready = new Promise<void>((resolve, reject) => {
      element.addEventListener(kind === 'image' ? 'load' : 'loadeddata', () => resolve(), {once: true});
      element.addEventListener('error', () => reject(new Error('fixture media failed')), {once: true});
    });
    element.src = url;
    const host = document.querySelector('.__remotion-player')!;
    host.appendChild(element);
    await ready;
    if (element instanceof HTMLVideoElement && seconds > 0) {
      const seekable = Array.from({length: element.seekable.length}, (_, index) =>
        [element.seekable.start(index), element.seekable.end(index)]);
      if (!seekable.some(([start, end]) => seconds >= start && seconds <= end)) {
        throw new Error(`fixture source PTS ${seconds} is outside seekable ranges ${JSON.stringify(seekable)}`);
      }
      const seeked = new Promise<void>(resolve => element.addEventListener('seeked', () => resolve(), {once: true}));
      element.currentTime = seconds;
      await seeked;
      if (Math.abs(element.currentTime - seconds) > 0.000001) {
        throw new Error(`fixture seek landed at ${element.currentTime} instead of ${seconds}`);
      }
    }
    if (canvas) {
      const decoded = document.createElement('canvas');
      decoded.width = 640; decoded.height = 96;
      decoded.getContext('2d')!.drawImage(element, 0, 0);
      host.replaceChild(decoded, element);
    }
  }, {url: `${origin}/${path.basename(source.file)}`, kind: source.kind,
    seconds: source.kind === 'image' ? 0 : sourceFrame / source.fps + 0.0001, canvas});
}

describe('Plan 87 canonical fixture extent and active-media inventory', () => {
  it('uses accepted root content, including the audio tail, without counting empty shots or unplaced children', () => {
    const result = witness();
    expect(result.content_extent_seconds).toBe(7);
    expect(result.accepted).toEqual(accepted);
    expect(result.clips).toHaveLength(4);
    expect(result.audio_level_parity).toMatch(/^unproven/);
  });
  it('uses the pinned placed-child content and preserves its occurrence identity', () => {
    const result = witness(true);
    expect(result.content_extent_seconds).toBe(12);
    const sample = sampleFixtureWitness(result, 336);
    expect(sample.active_media).toEqual([expect.objectContaining({occurrence_id: 'placed', clip_id: 'child-video',
      object_id: sources[3].object_id, source_frame: 9, source_pts_seconds: 0.6})]);
  });
  it('maps the accepted warm move and source trim to actual verified source PTS', () => {
    const result = witness();
    expect(sampleFixtureWitness(result, 0).expected_empty).toBe(true);
    expect(sampleFixtureWitness(result, 1).active_media[0].source_frame).toBe(6);
    expect(sampleFixtureWitness(result, 13).active_media[0]).toMatchObject({source_frame: 18, source_pts_seconds: 0.6});
    expect(sampleFixtureWitness(result, 30).active_media).toHaveLength(1);
    expect(sampleFixtureWitness(result, 31).expected_empty).toBe(true);
  });
  it('records authored empty samples and distinguishes audio-only samples from a wholly empty timeline frame', () => {
    expect(sampleFixtureWitness(witness(), 60)).toMatchObject({active_media: [], expected_empty: true, expected_empty_visual: true});
    expect(sampleFixtureWitness(witness(), 190)).toMatchObject({expected_empty: false, expected_empty_visual: true,
      active_media: [expect.objectContaining({kind: 'audio', object_id: audioId, source_frame: null})]});
  });
  it('refuses changed head identity, missing pinned children and unresolved assets', () => {
    expect(() => createFixtureWitness(canonical(), {...accepted, revision_id: 'stale'}, sources)).toThrow(/accepted head/);
    const missing = canonical(true);
    missing.internal_timeline_revisions = missing.internal_timeline_revisions.slice(0, 1);
    expect(() => createFixtureWitness(missing, accepted, [...sources, {object_id: audioId, kind: 'audio'}])).toThrow(/pinned child/);
    const unresolved = canonical();
    unresolved.parent_revision.payload.clips[0].asset = 'missing';
    expect(() => createFixtureWitness(unresolved, accepted, [...sources, {object_id: audioId, kind: 'audio'}])).toThrow(/object-bound asset/);
  });
  it('refuses missing or unexpected source objects and duplicate marker identities', () => {
    expect(() => createFixtureWitness(canonical(), accepted, sources)).toThrow(/missing or unexpected/);
    expect(() => createFixtureWitness(canonical(), accepted, [...sources, {object_id: audioId, kind: 'audio'},
      {object_id: 'sha256:' + 'e'.repeat(64), kind: 'audio'}])).toThrow(/missing or unexpected/);
    const duplicate = [...sources.map(row => ({...row})), {object_id: audioId, kind: 'audio'}];
    duplicate[1].marker_id = duplicate[0].marker_id;
    expect(() => createFixtureWitness(canonical(), accepted, duplicate)).toThrow(/duplicate verified source marker/);
  });
  it('fails closed on unsupported timing instead of guessing a source frame', () => {
    const changed = canonical(true);
    changed.parent_revision.payload.occurrences[1].source_offset = 100;
    expect(() => createFixtureWitness(changed, accepted, [...sources, {object_id: audioId, kind: 'audio'}])).toThrow(/unsupported occurrence clock/);
    expect(() => sampleFixtureWitness(witness(), -1)).toThrow(/invalid fixture sample/);
  });
});

describe('Plan 87 independently decoded source markers', () => {
  it('binds every frame and its PTS to each generated object, including 15 fps child media', () => {
    expect(new Set(sources.map(row => row.object_id)).size).toBe(4);
    expect(sources.map(row => row.verified_frames)).toEqual([90, 1, 90, 45]);
    for (const source of sources) expect(source.object_id).toBe('sha256:' + createHash('sha256').update(fs.readFileSync(source.file)).digest('hex'));
  });
  it('rejects a wrong object marker, wrong frame count and unmarked pixels', () => {
    const source = sources[0];
    expect(() => verifyFixtureSource(source.file, {...source, marker_id: 100003})).toThrow(/marker differs/);
    expect(() => verifyFixtureSource(source.file, {...source, frame_count: 91})).toThrow(/frame\/PTS mapping/);
    expect(readFixtureMarker(new Uint8Array(200))).toBeNull();
    const plain = path.join(directory, 'unmarked.png');
    run('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=red:s=640x96', '-frames:v', '1', '-threads', '1', '-y', plain]);
    expect(() => verifyFixtureSource(plain, {kind: 'image', marker_id: 100002, width: 640, height: 96, frame_count: 1})).toThrow(/marker differs/);
  });
  it('verifies the builder pool mapping across segmented video and successive PNG objects', () => {
    run('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=red:s=640x96:r=30:d=10',
      '-vf', `hue=h='2*n',${fixtureMarkerFilter({markerId: 200001, framesPerAsset: 150})}`,
      '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-g', '30',
      '-force_key_frames', 'expr:gte(t,n_forced*5)', '-f', 'segment', '-segment_time', '5',
      '-segment_format', 'mp4', '-reset_timestamps', '1', '-threads', '1', '-y', path.join(directory, 'segment-%04d.mp4')]);
    for (let index = 0; index < 2; index++) {
      const source = verifyFixtureSource(path.join(directory, `segment-${String(index).padStart(4, '0')}.mp4`),
        {kind: 'video', marker_id: 200001 + index, width: 640, height: 96, fps: 30, frame_count: 150});
      expect(source.verified_frames).toBe(150);
      expect(source.pts_seconds[0]).toBe(0);
      expect(source.pts_seconds[149]).toBeCloseTo(149 / 30, 6);
    }
    run('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'color=red:s=640x96:r=1:d=2',
      '-vf', `fps=1,hue=h='2*n',${fixtureMarkerFilter({markerId: 300001, image: true})}`,
      '-frames:v', '2', '-start_number', '0', '-threads', '1', '-y', path.join(directory, 'still-%04d.png')]);
    for (let index = 0; index < 2; index++) expect(verifyFixtureSource(path.join(directory, `still-${String(index).padStart(4, '0')}.png`),
      {kind: 'image', marker_id: 300001 + index, width: 640, height: 96, frame_count: 1}).verified_frames).toBe(1);
  });
});

describe('Plan 87 browser source readback (CPU fixture, not a live App render)', () => {
  beforeAll(async () => {
    browser = await chromium.launch({headless: true, args: ['--disable-gpu'],
      ...(process.env.SAVE_LOOP_TEST_CHROME ? {executablePath: process.env.SAVE_LOOP_TEST_CHROME} : {})});
  });
  it('serves exact byte ranges for seekable video fixtures', async () => {
    const bytes = fs.readFileSync(sources[0].file);
    const url = `${origin}/${path.basename(sources[0].file)}`;
    for (const [range, start, end] of [['bytes=0-', 0, bytes.length - 1], ['bytes=8-23', 8, 23]] as const) {
      const response = await fetch(url, {headers: {Range: range}});
      expect(response.status).toBe(206);
      expect(response.headers.get('accept-ranges')).toBe('bytes');
      expect(response.headers.get('content-range')).toBe(`bytes ${start}-${end}/${bytes.length}`);
      expect(response.headers.get('content-length')).toBe(String(end - start + 1));
      expect(Buffer.from(await response.arrayBuffer())).toEqual(bytes.subarray(start, end + 1));
    }
    const unsatisfiable = await fetch(url, {headers: {Range: `bytes=${bytes.length}-`}});
    expect(unsatisfiable.status).toBe(416);
    expect(unsatisfiable.headers.get('content-range')).toBe(`bytes */${bytes.length}`);
    expect((await unsatisfiable.arrayBuffer()).byteLength).toBe(0);
  });
  it.each([false, true])('accepts verified frame 18 from a real decoded video (canvas=%s)', async canvas => {
    await preview(13); await showSource(0, 18, canvas);
    expect(assertFixturePreview(sampleFixtureWitness(witness(), 13), await page!.evaluate(readFixturePreview)))
      .toMatchObject({status: 'pass', verified_visual_media: 1, audio_level_parity: expect.stringMatching(/^unproven/)});
  });
  it('accepts a pinned placed-child frame from the 15 fps source', async () => {
    await preview(336); await showSource(3, 9, true);
    expect(assertFixturePreview(sampleFixtureWitness(witness(true), 336), await page!.evaluate(readFixturePreview)).status).toBe('pass');
  });
  it.each([false, true])('refuses a stale frame even with a ready Player/native video (canvas=%s)', async canvas => {
    await preview(13); await showSource(0, 0, canvas);
    const readback = await page!.evaluate(readFixturePreview);
    expect(readback.frame).toBe(13);
    expect(readFixtureMarker(readback.media[0].marker_rgba)?.source_frame).toBe(0);
    expect(() => assertFixturePreview(sampleFixtureWitness(witness(), 13), readback)).toThrow(/stale or unexpected/);
  });
  it('refuses the same frame number from a different source object', async () => {
    await preview(13); await showSource(2, 18, true);
    const readback = await page!.evaluate(readFixturePreview);
    expect(readFixtureMarker(readback.media[0].marker_rgba)?.source_frame).toBe(18);
    expect(() => assertFixturePreview(sampleFixtureWitness(witness(), 13), readback)).toThrow(/object-bound/);
  });
  it('refuses missing media and refuses unexpected media at an accepted expected-empty sample', async () => {
    await preview(13);
    const missing = await page!.evaluate(readFixturePreview);
    expect(() => assertFixturePreview(sampleFixtureWitness(witness(), 13), missing)).toThrow(/missing or unexpected preview media/);
    await page!.evaluate(() => {(window as any).__frameParityPlayer.getCurrentFrame = () => 60;});
    expect(assertFixturePreview(sampleFixtureWitness(witness(), 60), await page!.evaluate(readFixturePreview)))
      .toMatchObject({status: 'pass', expected_empty_visual: true, verified_visual_media: 0});
    await showSource(0, 0, true);
    const unexpected = await page!.evaluate(readFixturePreview);
    expect(() => assertFixturePreview(sampleFixtureWitness(witness(), 60), unexpected)).toThrow(/missing or unexpected preview media/);
  });
  it('verifies still-image identity and refuses a stale accepted revision', async () => {
    await preview(95); await showSource(1, 0);
    const sample = sampleFixtureWitness(witness(), 95);
    expect(assertFixturePreview(sample, await page!.evaluate(readFixturePreview)).status).toBe('pass');
    await page!.locator('[data-preview-revision]').evaluate(node => node.setAttribute('data-preview-revision', 'old-r0'));
    const stale = await page!.evaluate(readFixturePreview);
    expect(() => assertFixturePreview(sample, stale)).toThrow(/accepted sample revision\/frame/);
  });
});

it('preserves all existing builder fixture, film-shaped and film-content assertions', () => {
  // These node:test files are outside the hosted selector grammar. Run their
  // complete unchanged suites here, preserving subprocess status and counts.
  // Workspace scratch also preserves the film builder's existing 15 GiB floor.
  const scratch = fs.mkdtempSync(path.join(repo, '.p87-existing-fixture-tests-'));
  try {
    const output = run(process.execPath, ['--test', 'scripts/save-loop/fixture-targets.test.mjs',
      'scripts/save-loop/film-shape.test.mjs', 'scripts/save-loop/film-content-extent.test.mjs'],
    {cwd: repo, env: {...process.env, TMPDIR: scratch}});
    expect(output).toMatch(/(?:#|ℹ) tests 23/);
    expect(output).toMatch(/(?:#|ℹ) pass 23/);
    expect(output).toMatch(/(?:#|ℹ) skipped 0/);
  } finally {fs.rmSync(scratch, {recursive: true, force: true});}
});

// Controlled canonical responses exercise the producer contract without a live
// Runtime or render. The media bytes and every decoded marker/PTS are real.
function makeFilmSources(count: number) {
  const media = {image: [0, 1].map(n => path.join(directory, `film-${count}-image-${n}.png`)),
    video: [0, 1].map(n => path.join(directory, `film-${count}-video-${n}.mp4`)),
    audio: [path.join(directory, `film-${count}-audio.wav`)]};
  const recipe = filmWitnessMedia({media, shape: filmFixtureShape(count),
    mediaSize: {width: 640, height: 96}, markerBase: 400000 + count * 10});
  for (const command of recipe.commands) run('ffmpeg', ['-v', 'error', ...command]);
  checkFilmMediaSizes(Object.values(media).flat());
  const pool = recipe.recipes.map(({file, ...descriptor}) => ({...verifyFixtureSource(file, descriptor), file}));
  pool.push({kind: 'audio', object_id: 'sha256:' + createHash('sha256').update(fs.readFileSync(media.audio[0])).digest('hex'),
    file: media.audio[0], duration_seconds: recipe.audioDuration});
  filmSources.push(...pool);
  return pool;
}

function filmCase(pool: any[], count = 23, contentExtent = false) {
  const pins = pool.map((source, i) => ({asset: `film-asset-${i}`, generation_id: `film-generation-${i}`,
    variant_id: `film-variant-${i}`, object_id: source.object_id,
    metadata: source.kind === 'audio' ? {duration_seconds: source.duration_seconds}
      : {width: source.width, height: source.height,
        ...(source.kind === 'video' ? {duration_seconds: source.frame_count / source.fps} : {})}}));
  const shape = filmFixtureShape(count, {contentExtent});
  const collection = {id: 'am-type', source: 'collection', collection: 'fixture-collection', version: '1'};
  const project = {id: 'fixture-project-element', source: 'project', document_id: 'fixture-pack', version: 1};
  const prepared = prepareFilmImport({projectId: accepted.project_id, timelineId: accepted.timeline_id, shape,
    selections: pins.slice(2, 4), mediaSize: {width: 640, height: 96}, collectionElement: collection,
    legacyWord: {documentId: 'film-transcript', text: 'w0001', at: 0.1,
      content: {schema: 'media.transcript/v1', media_id: pins[4].object_id, source_id: 'film-line'}},
    narration: {selection: pins[4], image: pins[0], overlayImage: pins[1],
      words: [{text: 'w0001', at: 0.1}, {text: 'w0002', at: 1.1}, {text: 'repeat', at: 0.01}, {text: 'repeat', at: 0.05}],
      splitAt: {gapStart: 0.2, gapEnd: 0.7}, ...(contentExtent ? {} : {end: 1.2})}});
  const pub = prepared.publication, parent = pub.parent_composition;
  // Model the accepted post-import anchor/pack changes, not their old recipe.
  parent.clips.find(row => row.id === 'element-built-in').at = 4.3;
  Object.assign(parent.clips.find(row => row.id === 'element-project-pack'), {clipType: project.id, elementRef: project});
  const document = {project_id: accepted.project_id, timeline_id: accepted.timeline_id,
    parent_revision: {revision_id: 'film-accepted-r1', content_digest: revisionDigest(parent), payload: parent},
    shot_revisions: pub.shot_revisions, internal_timeline_revisions: pub.internal_timeline_revisions,
    dependency_manifest: pub.dependency_manifest};
  const head = {revision_id: document.parent_revision.revision_id, publication_id: 'film-accepted-publication',
    content_digest: document.parent_revision.content_digest};
  const measurement = {project_id: accepted.project_id, timeline_id: accepted.timeline_id, accepted_head: head,
    _canonical_document: document, render_verified: false,
    measurements: {...planFilmImport(prepared), duration_seconds: planFilmImport(prepared).occurrence_extent_seconds},
    media: pool.map((source, i) => ({kind: source.kind, selection: pins[i], receipt_id: `film-import-${i}`})),
    packs: {collection: {element: collection}, project: {element: project}}};
  const verified = structuredClone({project_id: accepted.project_id, timeline_id: accepted.timeline_id, head, canonical_document: document});
  const descriptors = pool.map(({file: _file, duration_seconds: _duration, ...source}) => source);
  return {measurement, verified, descriptors};
}

function filmResult(input: ReturnType<typeof filmCase>) {
  return attachFilmFixtureWitness(input.measurement, input.verified, input.descriptors);
}

describe('Plan 87 film-shaped independent source and accepted-inventory witness', () => {
  let small: any[], large: any[];
  beforeAll(async () => {
    small = makeFilmSources(23); large = makeFilmSources(621);
    if (!browser) browser = await chromium.launch({headless: true, args: ['--disable-gpu'],
      ...(process.env.SAVE_LOOP_TEST_CHROME ? {executablePath: process.env.SAVE_LOOP_TEST_CHROME} : {})});
  });

  it('decodes all film source frames at actual 15 fps and binds both same-kind swaps to distinct objects', () => {
    for (const [pool, count] of [[small, 23], [large, 621]] as const) {
      const {videoDuration, audioDuration} = filmMediaDurations(filmFixtureShape(count));
      expect(new Set(pool.map(row => row.object_id)).size).toBe(5);
      expect(pool.slice(0, 4).map(row => row.verified_frames)).toEqual([1, 1, videoDuration * 15, videoDuration * 15]);
      for (const source of pool) expect(source.object_id).toBe('sha256:' + createHash('sha256').update(fs.readFileSync(source.file)).digest('hex'));
      for (const source of pool.slice(2, 4)) {
        expect(source.fps).toBe(15);
        expect(source.pts_seconds[9]).toBe(0.6);
        expect(source.pts_seconds.at(-1)).toBeCloseTo(videoDuration - 1 / 15, 6);
        expect(fs.statSync(source.file).size).toBeLessThan(10 * 1024 ** 2);
      }
      expect(pool[4].duration_seconds).toBe(audioDuration);
    }
    expect(() => verifyFixtureSource(small[2].file, {...small[2], marker_id: small[3].marker_id})).toThrow(/marker differs/);
  });

  it('keeps every marker readable at the default 1280x720 size and longest film-source duration within the existing video budget', () => {
    const media = {image: ['default-image.png', 'default-image-2.png'].map(name => path.join(directory, name)),
      video: ['default-video.mp4', 'default-video-2.mp4'].map(name => path.join(directory, name)),
      audio: [path.join(directory, 'default-audio.wav')]};
    const recipe = filmWitnessMedia({media, shape: filmFixtureShape(23, {contentExtent: true}),
      mediaSize: {width: 1280, height: 720}, markerBase: 900001});
    run('ffmpeg', ['-v', 'error', ...recipe.commands.find(command => command.at(-1) === media.video[0])]);
    const {file, ...descriptor} = recipe.recipes.find(row => row.file === media.video[0]);
    expect(verifyFixtureSource(file, descriptor)).toMatchObject({width: 1280, height: 720, fps: 15, frame_count: 2880, verified_frames: 2880});
    expect(fs.statSync(file).size).toBeLessThan(10 * 1024 ** 2);
    checkFilmMediaSizes([file]);
  });

  it.each([[23, false], [23, true], [621, false], [621, true]] as const)(
    'inventories accepted root and placed children without rewriting film geometry (clips=%s, content=%s)', (count, contentExtent) => {
      const input = filmCase(count === 23 ? small : large, count, contentExtent);
      const before = JSON.stringify(input);
      const result = filmResult(input), proof = result.measurements.source_frame_witness;
      expect(JSON.stringify(input)).toBe(before);
      expect(result._canonical_document).toBeUndefined();
      expect(result.measurement).toBeUndefined(); // Preserve the established film manifest spelling.
      expect(result.render_verified).toBe(false);
      expect(proof.accepted).toEqual({project_id: accepted.project_id, timeline_id: accepted.timeline_id, ...input.measurement.accepted_head});
      expect(proof.clips).toHaveLength(count - 3);
      expect(proof.non_media_clips.map(row => row.clip_id)).toEqual(['element-built-in', 'element-collection-pack', 'element-project-pack']);
      expect(proof.non_media_clips[0].start_frame).toBe(129);
      expect(proof.clips.filter(row => row.occurrence_id === null)).toHaveLength(2);
      expect(result.measurements.runtime_object_ids).toEqual(input.descriptors.map(row => row.object_id).sort());
      expect(proof.content_extent_seconds).toBe(result.measurements.content_extent_seconds);
      expect(result.measurements.occurrence_extent_seconds).toBe(195.967);
      if (count === 23) expect(proof.content_extent_seconds).toBe(contentExtent ? 195.967 : 18);
      const parent = input.measurement._canonical_document.parent_revision.payload;
      const firstEnd = parent.occurrences[0].duration_ms / 1000;
      expect(proof.clips.some(row => row.occurrence_id === 'heavy-occ-0' && row.end_seconds > firstEnd)).toBe(true);
      expect(proof.audio_level_parity).toMatch(/^unproven/);
    });

  it('maps known authored child time to object-bound source frame 9 / PTS 0.6 and retains long content', () => {
    const proof = filmResult(filmCase(small)).measurements.source_frame_witness;
    expect(sampleFixtureWitness(proof, 18).active_media).toEqual([0, 1].map(i => expect.objectContaining({
      clip_id: `footage-0-${i}`, occurrence_id: 'heavy-occ-0', object_id: small[2 + i].object_id,
      source_frame: 9, source_pts_seconds: 0.6})));
    const extended = filmResult(filmCase(small, 23, true)).measurements.source_frame_witness;
    expect(sampleFixtureWitness(extended, 5700).active_media.find(row => row.clip_id === 'footage-1-1'))
      .toMatchObject({object_id: small[3].object_id, source_frame: 2770, source_pts_seconds: 184.666667});
    expect(sampleFixtureWitness(proof, 148).active_media.filter(row => row.kind === 'audio'))
      .toEqual([expect.objectContaining({clip_id: 'narration-later', source_from_seconds: 0.7, start_frame: 147, source_frame: null})]);
  });

  it('publishes explicit empty gaps and terminal samples from the accepted inventory, including non-media elements', () => {
    const proof = filmResult(filmCase(small)).measurements.source_frame_witness;
    expect(proof.expected_empty_samples.map(row => row.frame)).toEqual([189, 450, 540]);
    for (const sample of proof.expected_empty_samples) {
      expect(sample.accepted).toEqual(proof.accepted);
      expect(sample).toMatchObject({active_media: [], expected_empty: true, expected_empty_visual: true});
      expect([...proof.clips, ...proof.non_media_clips].some(row => sample.frame >= row.start_frame && sample.frame < row.end_frame)).toBe(false);
    }
    expect(sampleFixtureWitness(proof, 132).active_media.filter(row => row.kind === 'audio')).toHaveLength(0);
  });

  it.each([[180, 'element-built-in'], [420, 'element-collection-pack'], [510, 'element-project-pack']] as const)(
    'keeps authored non-media-only frame %s nonempty (%s)', (frame, clipId) => {
      const proof = filmResult(filmCase(small)).measurements.source_frame_witness;
      const sample = sampleFixtureWitness(proof, frame);
      expect(sample.accepted).toEqual(proof.accepted);
      expect(sample.active_media).toEqual([]);
      expect(sample.active_non_media).toEqual([proof.non_media_clips.find(row => row.clip_id === clipId)]);
      expect(sample).toMatchObject({expected_empty: false, expected_empty_visual: false});
      expect(proof.expected_empty_samples.some(row => row.frame === frame)).toBe(false);
    });

  it('uses half-open non-media boundaries and keeps genuine empty frames and the audio-only boundary distinct', () => {
    const proof = filmResult(filmCase(small)).measurements.source_frame_witness;
    const before = JSON.stringify(proof);
    const controls = [
      [128, [], false, true], // Narration is active just before the built-in visual starts.
      [129, ['element-built-in'], false, false],
      [188, ['element-built-in'], false, false],
      [189, [], true, true],
      [389, [], true, true],
      [390, ['element-collection-pack'], false, false],
      [449, ['element-collection-pack'], false, false],
      [450, [], true, true],
      [479, [], true, true],
      [480, ['element-project-pack'], false, false],
      [539, ['element-project-pack'], false, false],
      [540, [], true, true],
    ] as const;
    for (const [frame, ids, expected_empty, expected_empty_visual] of controls) {
      const sample = sampleFixtureWitness(proof, frame);
      expect(sample.active_non_media.map(row => row.clip_id), `frame ${frame}`).toEqual(ids);
      expect(sample, `frame ${frame}`).toMatchObject({expected_empty, expected_empty_visual});
      if (expected_empty) expect(sample.active_media).toEqual([]);
    }
    expect(sampleFixtureWitness(proof, 128).active_media.map(row => row.kind)).toEqual(['audio']);
    expect(JSON.stringify(proof)).toBe(before);
  });

  it('refuses malformed non-media inventory rather than deriving an authored empty frame from it', () => {
    const proof = filmResult(filmCase(small)).measurements.source_frame_witness;
    for (const inventory of [null, {}, [null], [{...proof.non_media_clips[1], start_frame: NaN}],
      [{...proof.non_media_clips[1], end_frame: 390}], [{...proof.non_media_clips[1], clip_id: ''}]]) {
      expect(() => sampleFixtureWitness({...proof, non_media_clips: inventory}, 420)).toThrow(/invalid non-media inventory/);
    }
  });

  it('refuses stale scope, revision, publication, digest and a changed public canonical closure', () => {
    for (const key of ['project_id', 'timeline_id']) {
      const input = filmCase(small); input.verified[key] = 'stale';
      expect(() => filmResult(input)).toThrow(/accepted revision\/publication\/digest/);
    }
    for (const key of ['revision_id', 'publication_id']) {
      const input = filmCase(small); input.verified.head[key] = 'stale';
      expect(() => filmResult(input)).toThrow(/accepted revision\/publication\/digest/);
    }
    const digest = filmCase(small); digest.measurement.accepted_head.content_digest = 'sha256:' + '0'.repeat(64);
    expect(() => filmResult(digest)).toThrow(/accepted revision\/publication\/digest/);
    const body = filmCase(small); body.verified.canonical_document.internal_timeline_revisions[0].payload.clips[0].from = 1;
    expect(() => filmResult(body)).toThrow(/public readback differs/);
  });

  it('refuses missing, unexpected, duplicate and unverifiable film sources or import selections', () => {
    const missing = filmCase(small); missing.descriptors.pop();
    expect(() => filmResult(missing)).toThrow(/missing or unexpected source objects/);
    const unexpected = filmCase(small); unexpected.descriptors.push({kind: 'audio', object_id: audioId});
    expect(() => filmResult(unexpected)).toThrow(/missing or unexpected source objects/);
    const duplicate = filmCase(small); duplicate.descriptors[1].marker_id = duplicate.descriptors[0].marker_id;
    expect(() => filmResult(duplicate)).toThrow(/verified film source marker\/PTS/);
    const pts = filmCase(small); pts.descriptors[2] = structuredClone(pts.descriptors[2]); pts.descriptors[2].pts_seconds[9] = 0;
    expect(() => filmResult(pts)).toThrow(/verified film source marker\/PTS/);
    for (const field of ['receipt_id', 'generation_id', 'variant_id']) {
      const input = filmCase(small);
      if (field === 'receipt_id') delete input.measurement.media[0][field]; else delete input.measurement.media[0].selection[field];
      expect(() => filmResult(input)).toThrow(/film imports differ/);
    }
  });

  it('refuses unresolved child pins, assets, elements, unsupported clocks and next-shot crossings', () => {
    for (const fault of ['child', 'asset', 'element', 'clock', 'crossing', 'extent']) {
      const input = filmCase(small), doc = input.measurement._canonical_document;
      if (fault === 'child') doc.dependency_manifest.internal_timelines[0].content_digest = 'sha256:' + 'e'.repeat(64);
      if (fault === 'asset') doc.internal_timeline_revisions[0].payload.clips[0].asset = 'unresolved';
      if (fault === 'element') doc.parent_revision.payload.clips.find(row => row.id === 'element-project-pack').elementRef = {id: 'unexpected'};
      if (fault === 'clock') doc.parent_revision.payload.occurrences[0].source_offset = 100;
      if (fault === 'crossing') doc.internal_timeline_revisions[0].payload.clips[0].hold = 5;
      if (fault === 'extent') input.measurement.measurements.content_extent_seconds = 196;
      input.verified.canonical_document = structuredClone(doc);
      expect(() => filmResult(input)).toThrow(/film child revision differs|object-bound film asset|element identity differs|occurrence identity\/clock|crosses the next|content extent differs/);
    }
  });

  const filmPreview = async (frame: number) => {
    await preview(frame);
    await page!.locator('[data-preview-revision]').evaluate(node => node.setAttribute('data-preview-revision', 'film-accepted-r1'));
  };

  it('carries frame-420 authored inventory through source readback without claiming effect fidelity or allowing unexpected media', async () => {
    const proof = filmResult(filmCase(small)).measurements.source_frame_witness;
    const sample = sampleFixtureWitness(proof, 420);
    await filmPreview(420);
    // This controlled browser has no source media. The pack's authored presence
    // comes from the canonical witness; its pixels are not proved by this check.
    const observed = await page!.evaluate(readFixturePreview);
    expect(observed.media).toEqual([]);
    expect(assertFixturePreview(sample, observed)).toMatchObject({status: 'pass', verified_visual_media: 0,
      active_non_media: sample.active_non_media, expected_empty_visual: false,
      non_media_visual_parity: expect.stringMatching(/^unproven/)});
    for (const field of ['expected_empty', 'expected_empty_visual']) {
      expect(() => assertFixturePreview({...sample, [field]: true}, observed)).toThrow(/sample empty inventory differs/);
    }
    expect(() => assertFixturePreview({...sample, active_non_media: []}, observed)).toThrow(/sample empty inventory differs/);
    expect(() => assertFixturePreview({...sample, active_non_media: [{...sample.active_non_media[0], start_frame: 421}]}, observed))
      .toThrow(/invalid active non-media inventory/);
    await showSource(0, 0, false, small);
    const unexpected = await page!.evaluate(readFixturePreview);
    expect(() => assertFixturePreview(sample, unexpected)).toThrow(/missing or unexpected preview media/);
  });

  it('preserves standard audio-only sampling and readback when the witness has no non-media inventory', async () => {
    const proof = witness();
    expect(proof.non_media_clips).toBeUndefined();
    expect(sampleFixtureWitness(proof, 60)).toMatchObject({active_non_media: [], expected_empty: true, expected_empty_visual: true});
    const sample = sampleFixtureWitness(proof, 190);
    expect(sample).toMatchObject({active_non_media: [], expected_empty: false, expected_empty_visual: true});
    await preview(190);
    const observed = await page!.evaluate(readFixturePreview);
    const result = assertFixturePreview(sample, observed);
    expect(result).toMatchObject({status: 'pass', verified_visual_media: 0, expected_empty_visual: true, active_non_media: []});
    const {active_non_media: _nonMedia, ...legacyMediaOnlySample} = sample;
    expect(assertFixturePreview(legacyMediaOnlySample, observed)).toEqual(result);
  });

  it.each([false, true])('reads both real film video objects at source frame 9 (canvas=%s)', async canvas => {
    const sample = sampleFixtureWitness(filmResult(filmCase(small)).measurements.source_frame_witness, 18);
    await filmPreview(18);
    await showSource(2, 9, canvas, small); await showSource(3, 9, canvas, small);
    expect(assertFixturePreview(sample, await page!.evaluate(readFixturePreview)))
      .toMatchObject({status: 'pass', verified_visual_media: 2, audio_level_parity: expect.stringMatching(/^unproven/)});
  });
  it('reads the two distinct still objects at the accepted root overlay and placed-child sample', async () => {
    const sample = sampleFixtureWitness(filmResult(filmCase(small)).measurements.source_frame_witness, 130);
    expect(sample.active_media.filter(row => row.kind !== 'audio').map(row => [row.object_id, row.source_frame]))
      .toEqual([[small[1].object_id, 0], [small[0].object_id, 0]]);
    await filmPreview(130); await showSource(0, 0, false, small); await showSource(1, 0, false, small);
    expect(assertFixturePreview(sample, await page!.evaluate(readFixturePreview)))
      .toMatchObject({status: 'pass', verified_visual_media: 2});
  });
  it.each([false, true])('refuses a stale film video with a current Player frame (canvas=%s)', async canvas => {
    const sample = sampleFixtureWitness(filmResult(filmCase(small)).measurements.source_frame_witness, 18);
    await filmPreview(18);
    await showSource(2, 0, canvas, small); await showSource(3, 9, canvas, small);
    const observed = await page!.evaluate(readFixturePreview);
    expect(observed.frame).toBe(18);
    expect(readFixtureMarker(observed.media[0].marker_rgba)?.source_frame).toBe(0);
    expect(() => assertFixturePreview(sample, observed)).toThrow(/stale or unexpected/);
  });
  it('refuses a duplicated same-kind object, missing media, stale revision, and unexpected media at an explicit empty sample', async () => {
    const proof = filmResult(filmCase(small)).measurements.source_frame_witness, sample = sampleFixtureWitness(proof, 18);
    await filmPreview(18); await showSource(2, 9, true, small);
    async function read() {return page!.evaluate(readFixturePreview);}
    const observedMissing = await read();
    expect(() => assertFixturePreview(sample, observedMissing)).toThrow(/missing or unexpected preview media/);
    await showSource(2, 9, true, small);
    const observedDuplicate = await read();
    expect(() => assertFixturePreview(sample, observedDuplicate)).toThrow(/object-bound/);
    await page!.locator('.__remotion-player').evaluate(node => node.replaceChildren());
    await showSource(2, 9, true, small); await showSource(3, 9, true, small);
    expect(assertFixturePreview(sample, await read()).status).toBe('pass');
    await page!.locator('[data-preview-revision]').evaluate(node => node.setAttribute('data-preview-revision', 'old-film'));
    const stale = await read();
    expect(() => assertFixturePreview(sample, stale)).toThrow(/accepted sample revision\/frame/);
    await page!.close(); page = undefined;
    const empty = proof.expected_empty_samples[0];
    await filmPreview(empty.frame);
    expect(assertFixturePreview(empty, await read())).toMatchObject({status: 'pass', verified_visual_media: 0});
    await showSource(0, 0, false, small);
    const unexpected = await read();
    expect(() => assertFixturePreview(empty, unexpected)).toThrow(/missing or unexpected preview media/);
  });

  it('checks Python accepted payload digests before exporting the closure, including fractional and integral floats', () => {
    const output = run('python3', ['-c', `
import copy, hashlib, json, runpy, sys
scope = runpy.run_path('scripts/save-loop/film-readback.test.py', run_name='fixture_test_module')
builder = scope['film_builder']
builder._digest = lambda value: 'sha256:' + hashlib.sha256(json.dumps(value, sort_keys=True, separators=(',', ':'), ensure_ascii=False).encode()).hexdigest()
verified = json.load(sys.stdin)
doc = verified['canonical_document']
rows = [doc['parent_revision'], *doc['shot_revisions'], *doc['internal_timeline_revisions']]
rows[0]['payload']['float_encoding_control'] = [1.0, 1 / 30]
for row in rows:
    row['content_digest'] = builder._digest(row['payload'])
basis = builder.film_witness_basis(verified, 'p87-fixture', 'heavy')
assert basis['_canonical_document'] == doc
assert basis['accepted_head']['content_digest'] == doc['parent_revision']['content_digest']
for row in rows:
    original = copy.deepcopy(row['payload'])
    row['payload']['unexpected'] = True
    try:
        builder.film_witness_basis(verified, 'p87-fixture', 'heavy')
    except RuntimeError as error:
        assert 'digest mismatch' in str(error)
    else:
        raise AssertionError('accepted changed payload with stale digest')
    row['payload'] = original
for section, key in [(verified, 'project_id'), (doc, 'timeline_id'), (verified['head'], 'revision_id'), (verified['head'], 'publication_id')]:
    original = section[key]
    section[key] = ''
    try:
        builder.film_witness_basis(verified, 'p87-fixture', 'heavy')
    except RuntimeError as error:
        assert 'identity mismatch' in str(error)
    else:
        raise AssertionError('accepted stale head identity')
    section[key] = original
print('verified accepted closure and refused every stale payload/head control')
`], {cwd: repo, input: JSON.stringify(filmCase(small).verified)});
    expect(output).toContain('verified accepted closure and refused every stale payload/head control');
  });
});

it('preserves the existing film import, narration, anchor, pack-shape and Python readback assertions', () => {
  const output = run(process.execPath, ['--test', 'scripts/save-loop/film-import.test.mjs',
    'scripts/save-loop/film-narration-extent.test.mjs', 'scripts/save-loop/film-unique-anchors.test.mjs',
    'scripts/save-loop/film-pack-shape.test.mjs'], {cwd: repo});
  expect(output).toMatch(/(?:#|ℹ) tests 13/);
  expect(output).toMatch(/(?:#|ℹ) pass 13/);
  expect(output).toMatch(/(?:#|ℹ) skipped 0/);
  const python = run('python3', ['-c', "import runpy,sys;sys.stderr=sys.stdout;runpy.run_path('scripts/save-loop/film-readback.test.py',run_name='__main__')"], {cwd: repo});
  expect(python).toContain('Ran 3 tests');
  expect(python).toMatch(/\bOK\b/);
});
