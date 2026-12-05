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
  readFixturePreview, sampleFixtureWitness, verifyFixtureSource} from '../../scripts/save-loop/build-fixture.mjs';

const repo = fileURLToPath(new URL('../..', import.meta.url));
const accepted = {project_id: 'p87-fixture', timeline_id: 'heavy', revision_id: 'accepted-r1',
  publication_id: 'accepted-publication', content_digest: 'sha256:' + 'd'.repeat(64)};
const audioId = 'sha256:' + createHash('sha256').update('inventory only; no authored audio oracle').digest('hex');
let directory: string;
let sources: any[];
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
    const source = sources.find(row => '/' + path.basename(row.file) === url.pathname);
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

async function showSource(index: number, sourceFrame: number, canvas = false) {
  const source = sources[index];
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
