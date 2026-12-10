import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import layeringFixture from './shot-layering-v1.fixture.json';
import compositionFixture from './shotComposition.fixture.json';
import { createShotCompositionAdapter } from './shotCompositionAdapter.ts';
import { CanonicalCompositionProjectionError, projectCanonicalComposition } from './shotCompositionProjection.ts';
import { projectOutputTimelineConfig } from './timelineOutputProjection.ts';
import { coversFrame, visualSeamSourceTrack } from './visualSeamCoverage.ts';
import type { ResolvedTimelineConfig, TimelineClip } from '@/tools/video-editor/types/index.ts';
import { getClipTimelineDuration } from '@/tools/video-editor/lib/config-utils.ts';

// Exact shared Agent/Runtime fixture bytes.
const canonicalPath = 'conformance/fixtures/shot-layering-v1.json';
const canonicalSha256 = '60fda3c26cedc5319a0e80d07348594d33eda0e79675c7c3523658fdf686ba03';

type LayeringCase = typeof layeringFixture.cases[number];

function projectCase(testCase: LayeringCase, app?: ResolvedTimelineConfig['app']) {
  const input = structuredClone(testCase.input);
  for (const revision of input.shot_revisions) Object.assign(revision.internal_timeline_revision.timeline, {output: {resolution: '1920x1080', fps: 30, file: 'layers.mp4'}});
  const composition = createShotCompositionAdapter({ load: async () => input }).prepare(input);
  const parent = testCase.input.parent_composition.config;
  const base: ResolvedTimelineConfig = {
    output: { resolution: '1920x1080', fps: 30, file: 'layers.mp4' },
    tracks: parent.tracks.map((track) => ({ label: track.id, ...track, kind: track.kind as 'visual' | 'audio' })),
    clips: parent.clips.map((clip) => ({
      ...clip, clipType: clip.clip_type, asset: clip.asset_id, at: clip.at_ms / 1000, hold: clip.duration_ms / 1000,
    })),
    registry: parent.registry.assets as ResolvedTimelineConfig['registry'],
    ...('meta' in parent ? { meta: parent.meta as ResolvedTimelineConfig['meta'] } : {}),
    app,
  };
  return projectCanonicalComposition(composition, base);
}

describe('shared Runtime shot-layering projection cases', () => {
  it('keeps an exact-byte Runtime fixture copy with a pinned canonical hash', () => {
    const bytes = readFileSync(resolve('src/tools/video-editor/data/shot-layering-v1.fixture.json'));
    expect(createHash('sha256').update(bytes).digest('hex')).toBe(canonicalSha256);
    // A Runtime checkout is optional for standalone App tests, as with other
    // colocated projection fixtures. Qualification also compares canonical bytes.
    const checkout = process.env.ASTRID_RUNTIME_CHECKOUT;
    if (checkout) {
      const file = resolve(checkout, canonicalPath);
      if (existsSync(file)) expect(bytes.equals(readFileSync(file))).toBe(true);
    }
    const canonicalFile = process.env.SHOT_LAYERING_CANONICAL_FIXTURE;
    if (canonicalFile) {
      expect(bytes.equals(readFileSync(canonicalFile))).toBe(true);
    }
  });

  it('retains parent-lane gap admission and authored pauses between separate groups', () => {
    const testCase = layeringFixture.cases.find((entry) => entry.id === 'two-shots-one-row')!;
    const report = (app?: ResolvedTimelineConfig['app']) => projectCase(testCase, app).config.app?.visualSeamContract as {
      report: { structuralIssues: string[]; blocked: boolean };
    };
    expect(report().report.structuralIssues).toHaveLength(1);
    expect(report().report.blocked).toBe(true);
    const gaps = [{ kind: 'pause', track: 'picture', startFrame: 60, endFrame: 75 }];
    expect(report({ visualSeamContract: { gaps } }).report.structuralIssues).toEqual([]);
    expect(report({ visualSeamContract: { gaps: [{ ...gaps[0], endFrame: 76 }] } }).report.blocked).toBe(true);
  });

  it('keeps canonical guide visuals grouped and excludes them from output', () => {
    const testCase = layeringFixture.cases.find((entry) => entry.id === 'film-picture-over-type')!;
    const { config } = projectCase(testCase);
    const track = config.tracks.find((entry) => entry.id === 'occ-vision~source-plate');
    const clip = config.clips.find((entry) => entry.id === 'occ-vision:vision-source-plate')!;
    expect(track).toMatchObject({
      status: 'guide', app: { group: { id: 'occ-vision', sourceTrack: 'source-plate' } },
    });
    expect(clip).toMatchObject({
      track: 'occ-vision~source-plate', asset: 'vision-footage', assetEntry: { file: 'object-vision-footage' },
    });
    expect(coversFrame(clip, track, config)).toBe(false);
    expect(visualSeamSourceTrack(track)).toBe('source-plate');
    const outputTrack = config.tracks.find((entry) => entry.id === 'occ-vision~plate');
    const outputClip = config.clips.find((entry) => entry.id === 'occ-vision:vision-plate')!;
    expect(outputTrack?.status).toBe('output');
    expect(config.tracks.find((entry) => entry.id === 'occ-vision~type')?.status).toBe('output');
    expect(coversFrame(outputClip, outputTrack, config)).toBe(true);
    const output = projectOutputTimelineConfig(config);
    expect(output.excludedClipIds).toEqual([clip.id]);
    expect(output.config.clips).not.toContainEqual(clip);
    expect(output.config.clips).toContainEqual(outputClip);
    expect(output.config.tracks).not.toContainEqual(track);
    expect(output.config.tracks).toContainEqual(outputTrack);
    expect(config.clips).toContainEqual(clip);
    expect(testCase.input.shot_revisions[0].internal_timeline_revision.timeline.tracks)
      .toContainEqual({ id: 'source-plate', kind: 'visual', status: 'guide' });
  });


  it('retains a shot placed on a declared rendering custom parent lane', () => {
    const testCase = structuredClone(layeringFixture.cases.find((entry) => entry.id === 'film-picture-over-type')!);
    const parent = testCase.input.parent_composition.config;
    const declaration = { id: 'x-ship', label: 'Ship', colour: '#22c55e', renders: true, description: 'Included in export.' };
    Object.assign(parent, { meta: { astrid: { statuses: [declaration] } } });
    Object.assign(parent.tracks.find((track) => track.id === 'picture')!, { status: 'x-ship' });
    const before = JSON.stringify(testCase);
    const projection = projectCase(testCase);
    const { config } = projection;
    expect(config.meta).toMatchObject({ astrid: { statuses: [declaration] } });
    expect(config.tracks.find((track) => track.id === 'picture')).toMatchObject({ status: 'x-ship' });
    expect(config.tracks.map((track) => track.id)).toEqual(testCase.expected.track_order);
    expect(config.clips.map((clip) => clip.id).sort()).toEqual([
      'clip-0', 'occ-vision:vision-audio', 'occ-vision:vision-plate',
      'occ-vision:vision-source-plate', 'occ-vision:vision-title',
    ]);
    expect(projection.occurrenceIdentities.get('occ-vision')).toBeDefined();
    const output = projectOutputTimelineConfig(config);
    expect(output.config.clips.map((clip) => clip.id).sort()).toEqual([
      'clip-0', 'occ-vision:vision-audio', 'occ-vision:vision-plate', 'occ-vision:vision-title',
    ]);
    expect(output.excludedClipIds).toEqual(['occ-vision:vision-source-plate']);
    expect(JSON.stringify(testCase)).toBe(before);
  });

  it('keeps a draft loose parent clip in the authored projection and removes it only at output', () => {
    const testCase = structuredClone(layeringFixture.cases.find((entry) => entry.id === 'film-picture-over-type')!);
    Object.assign(testCase.input.parent_composition.config.clips.find((clip) => clip.id === 'clip-0')!, { status: 'draft' });
    const before = JSON.stringify(testCase);
    const { config } = projectCase(testCase);
    expect(config.clips.map((clip) => clip.id).sort()).toEqual([
      'clip-0', 'occ-vision:vision-audio', 'occ-vision:vision-plate',
      'occ-vision:vision-source-plate', 'occ-vision:vision-title',
    ]);
    expect(config.clips.find((clip) => clip.id === 'clip-0')).toMatchObject({
      status: 'draft', track: 'type', asset: 'otter-crate',
    });
    expect(config.registry).toHaveProperty('otter-crate');
    const output = projectOutputTimelineConfig(config);
    expect(output.config.clips.map((clip) => clip.id).sort()).toEqual([
      'occ-vision:vision-audio', 'occ-vision:vision-plate', 'occ-vision:vision-title',
    ]);
    expect([...output.excludedClipIds].sort()).toEqual(['clip-0', 'occ-vision:vision-source-plate']);
    expect(output.config.registry).not.toHaveProperty('otter-crate');
    expect(config.clips.find((clip) => clip.id === 'clip-0')?.status).toBe('draft');
    expect(config.registry).toHaveProperty('otter-crate');
    expect(JSON.stringify(testCase)).toBe(before);
  });

  it('resolves audio statuses per occurrence without changing shared parent lanes', () => {
    const testCase = layeringFixture.cases.find((entry) => entry.id === 'audio-status-inheritance')!;
    const expected = testCase.expected;
    if (!('audio_clip_statuses' in expected) || !expected.audio_clip_statuses
      || !('output_clip_ids' in expected) || !expected.output_clip_ids) {
      throw new Error('Missing audio status conformance oracle');
    }
    const { config } = projectCase(testCase);
    for (const [rawId, status] of Object.entries(expected.audio_clip_statuses)) {
      expect(config.clips.find((clip) => clip.id === `occ-vision:${rawId}`)?.status).toBe(status);
    }
    for (const track of testCase.input.parent_composition.config.tracks) {
      expect(config.tracks.find((entry) => entry.id === track.id)).toMatchObject(track);
    }
    const output = projectOutputTimelineConfig(config);
    expect(output.config.clips.map((clip) => clip.id).sort()).toEqual([...expected.output_clip_ids].sort());
    expect(config.clips.find((clip) => clip.id === 'occ-vision:vision-audio')).toBeDefined();
  });

  it.each(['child-audio-parent-visual', 'child-visual-parent-audio'])('preserves App playback timing for %s', (caseId) => {
    const testCase = layeringFixture.cases.find((entry) => entry.id === caseId)!;
    const { config } = projectCase(testCase);
    const visual = caseId === 'child-visual-parent-audio';
    // App derives the occurrence extent from child content (4s); the shared
    // fixture's stored 2s placement remains provenance, not a playback cap.
    const expected = [
      { id: 'trim-inherited', from: visual ? 0.475 : 0.125, to: visual ? 2.475 : 2.125, hold: undefined, speed: visual ? 1.5 : undefined, durationMs: 2000, timelineDuration: visual ? 2 / 1.5 : 2 },
      { id: 'hold-inherited', from: visual ? 0.475 : 0.125, to: undefined, hold: 4, speed: visual ? 1.5 : undefined, durationMs: 4000, timelineDuration: visual ? 4 / 1.5 : 4 },
      { id: 'trim-child-speed', from: visual ? 0.475 : 0.125, to: visual ? 4.475 : 4.125, hold: undefined, speed: 2, durationMs: 4000, timelineDuration: 2 },
      { id: 'hold-child-speed', from: visual ? 0.475 : 0.125, to: undefined, hold: 4, speed: 2, durationMs: 4000, timelineDuration: 2 },
      { id: 'compatible-audio', from: 0.125, to: 2.125, hold: undefined, speed: undefined, durationMs: 2000, timelineDuration: 2 },
    ];
    for (const { id, durationMs, timelineDuration, ...timing } of expected) {
      const clip = config.clips.find((entry) => entry.id === `occ-collision:${id}`)!;
      expect(clip).toBeDefined();
      expect(clip.at).toBe(1);
      expect({ from: clip.from, to: clip.to, hold: clip.hold, speed: clip.speed }).toStrictEqual(timing);
      expect(getClipTimelineDuration(clip)).toBeCloseTo(timelineDuration, 6);
      expect(clip.app?.canonicalTiming).toStrictEqual({
        sourceOffsetMs: 350, occurrenceSpeed: 1.5, speed: timing.speed ?? 1,
        gain: 1, muted: false, durationMs, occurrenceTrackId: 'picture',
        occurrenceStartMs: 1000, occurrenceDurationMs: 4000, storedOccurrenceDurationMs: 2000,
      });
    }
    expect(config.clips.find((clip) => clip.id === 'parent-clip')).toMatchObject({ at: 0.5, hold: 1, track: 'shared' });
  });

  it.each(layeringFixture.cases)('$id', (testCase) => {
    const before = JSON.stringify(testCase);
    const projection = projectCase(testCase);
    const { config } = projection;
    const trackIds = new Set(config.tracks.map((track) => track.id));
    expect(trackIds.size).toBe(config.tracks.length);
    expect(config.clips.every((clip) => trackIds.has(clip.track))).toBe(true);
    expect(config.tracks.map((track) => track.id)).toEqual(testCase.expected.track_order);
    if ('track_kinds' in testCase.expected) {
      expect(Object.fromEntries(config.tracks.map((track) => [track.id, track.kind])))
        .toEqual(testCase.expected.track_kinds);
    }
    expect(config.tracks.filter((track) => track.app?.group).map(({ id, app, status }) => ({ id, app, ...(status ? { status } : {}) })))
      .toEqual(testCase.expected.group_tracks.map(track => ({...track, app: {...track.app, scaleAppliesToPositionedClips: true, clipPlacementVersion: 1}})));
    expect(projection.warnings).toEqual(testCase.expected.warnings);
    expect(config.app?.canonicalComposition).toMatchObject({ warnings: testCase.expected.warnings });
    expect(Object.fromEntries(config.clips.map((clip) => [
      projection.clipIdentities.get(clip.id)?.rawClipId ?? clip.id, clip.track,
    ]))).toEqual(testCase.expected.clip_tracks);
    for (const parentTrack of testCase.input.parent_composition.config.tracks) {
      expect(config.tracks.find((track) => track.id === parentTrack.id)).toMatchObject(parentTrack);
    }
    for (const occurrence of testCase.input.occurrences) {
      const shot = testCase.input.shot_revisions.find((revision) => revision.shot_id === occurrence.shot_id && revision.revision_id === occurrence.revision_id)!;
      const timeline = shot.internal_timeline_revision.timeline;
      const group = config.tracks.filter((track) => (track.app?.group as { id: string } | undefined)?.id === occurrence.occurrence_id);
      const indices = group.map((track) => config.tracks.indexOf(track));
      expect(indices).toEqual(indices.map((_, index) => indices[0] + index));
      for (const rawClip of timeline.clips) {
        const clip = config.clips.find((entry) => entry.id === `${occurrence.occurrence_id}:${rawClip.id}`)!;
        expect(clip).toBeDefined();
        // Trim/speed collision vectors have exact App timing assertions above.
        if (!('from' in rawClip)) {
          expect(clip).toMatchObject({ at: (occurrence.at_ms + rawClip.at_ms) / 1000, hold: rawClip.duration_ms / 1000 });
        }
        if (rawClip.track === 'audio') {
          expect(clip.track).toBe('audio');
          expect(clip.volume).toBeUndefined();
          expect(clip.speed).toBeUndefined();
          expect(config.tracks.filter((track) => track.id === 'audio')).toHaveLength(1);
          expect(config.tracks.find((track) => track.id === 'audio')?.app?.group).toBeUndefined();
        }
      }
    }
    if ('transparent_windows_ms' in testCase.expected) {
      for (const [start, end] of testCase.expected.transparent_windows_ms) {
        const groupIds = new Set(testCase.expected.group_tracks.map((track) => track.id));
        const visuals = config.clips.filter((clip) => groupIds.has(clip.track));
        expect(visuals.some((clip) => clip.at * 1000 < end && (clip.at + (clip.hold ?? 0)) * 1000 > start)).toBe(false);
      }
    }
    expect(JSON.stringify(testCase)).toBe(before);
  });
});

const placementMessage = 'Shot opacity and transforms are not supported yet. Remove them from the shot placement to render this timeline.';

describe('shot placement compositing admission', () => {
  it.each([{ transform: { opacity: 0.5 } }, { transform: { x: 0 } }, { transform: { scale: 1.2 } }, { transform: { cropLeft: 0 } }, { opacity: 0 }])('refuses picture-changing %j', (placement) => {
    const graph = structuredClone(compositionFixture);
    Object.assign(graph.occurrences[0], placement);
    const composition = createShotCompositionAdapter({ load: async () => graph }).prepare(graph);
    expect(() => projectCanonicalComposition(composition)).toThrow(placementMessage);
    try { projectCanonicalComposition(composition); } catch (error) {
      expect(error).toBeInstanceOf(CanonicalCompositionProjectionError);
      expect(error).toMatchObject({ code: 'unsupported_placement', occurrenceId: 'occ-1' });
    }
  });

  it.each([{}, { transform: {} }, { transform: { futureHint: 'preserve' } }, { transform: { opacity: 1 } }, { transform: { scale: 1 } }, { opacity: 1 }, { transform: null, opacity: null }, { transform: '', opacity: '' }, { transform: [], opacity: {} }])('accepts no-op %j and keeps child opacity', (placement) => {
    const graph = structuredClone(compositionFixture);
    Object.assign(graph.occurrences[0], placement);
    const composition = createShotCompositionAdapter({ load: async () => graph }).prepare(graph);
    const first = composition.occurrences[0];
    const timeline = first.revision.internal_timeline_revision as { timeline: { tracks: unknown[] } };
    const local = {
      ...composition,
      occurrences: [{ ...first, revision: { ...first.revision, internal_timeline_revision: {
        timeline: { ...timeline.timeline, clips: [{ id: 'child', clipType: 'media', track: 'video', at: 0, hold: 1, opacity: 0.4, width: 100 }] },
      } } }],
    };
    const child = projectCanonicalComposition(local).config.clips[0] as TimelineClip;
    expect(child).toMatchObject({ opacity: 0.4, width: 100, track: 'occ-1~video' });
  });
});
