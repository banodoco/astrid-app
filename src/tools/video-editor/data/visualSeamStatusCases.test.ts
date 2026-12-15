import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {describe, expect, it} from 'vitest';
import type {ResolvedTimelineClip, ResolvedTimelineConfig, TrackDefinition} from '@/tools/video-editor/types/index.ts';
import {analyzeVisualSeams} from './visualSeamContract.ts';
import {coversFrame} from './visualSeamCoverage.ts';
import {projectOutputTimelineConfig} from './timelineOutputProjection.ts';
import {visualSeamOwners} from './portableVisualSeamIntent.ts';

/** Runtime's recorded outcome, shared byte-for-byte with tests/test_visual_seam_status_cases.py. */
type Span = [sourceClipId: string, startFrame: number, endFrame: number, primary: boolean, coversFrame: boolean];
type Expect = {
  spans: Span[];
  occurrenceEndFrame: number;
  issues: [code: string, startFrame: number | null, endFrame: number | null][];
  /** [materialized id, hold seconds] for the clips export keeps. */
  retained?: [id: string, hold: number][];
  /** Runtime's export refusal for a source-only child. */
  refused?: string;
};
type StatusCase = {
  id: string;
  parentStatuses?: Array<Record<string, unknown>>;
  parent: {config: ResolvedTimelineConfig; clips: never[]; registry: {assets: object}; occurrences: [{
    occurrence_id: string; track: string; duration_ms: number; status?: string}]};
  child: {tracks: TrackDefinition[]; clips: ResolvedTimelineClip[]; registry: {assets: Record<string, object>}};
  expect: Expect;
};

const OCCURRENCE = 'o-0';

/**
 * The resolved config the canonical projection produces for one occurrence,
 * built with projectClip's documented rules: a child clip becomes
 * `<occurrence>:<clipId>` on the grouped lane `<occurrence>~<lane>`, keeps its
 * authored length as `hold`, and inherits its lane's status, then the
 * occurrence's, when it declares none of its own.
 */
function resolvedConfig(testCase: StatusCase): ResolvedTimelineConfig {
  const {parent, child, parentStatuses} = structuredClone(testCase);
  if (parentStatuses) parent.config.meta = {astrid: {statuses: parentStatuses}};
  const occurrence = parent.occurrences[0]!;
  const laneStatus = new Map(child.tracks.map(track => [track.id, track.status]));
  const parentLane = new Map(parent.config.tracks.map(track => [track.id, track.status]));
  const tracks: TrackDefinition[] = parent.config.tracks.map(track => ({...track}));
  for (const track of child.tracks) {
    tracks.push({
      id: `${OCCURRENCE}~${track.id}`, kind: 'visual', label: track.id,
      // An authored child lane owns the occurrence's clips even when its id
      // collides with a parent lane of a different status.
      status: track.status ?? parentLane.get(track.id) ?? occurrence.status ?? 'output',
      app: {group: {id: OCCURRENCE, sourceTrack: track.id}},
    });
  }
  const clips = child.clips.map(clip => {
    const lane = laneStatus.get(clip.track);
    const status = clip.status ?? lane ?? occurrence.status;
    const resolved: ResolvedTimelineClip = {
      ...clip, id: `${OCCURRENCE}:${clip.id}`, track: `${OCCURRENCE}~${clip.track}`,
      ...(status !== undefined ? {status: status as ResolvedTimelineClip['status']} : {}),
      app: {canonical: {parentDocumentId: 'main', occurrenceId: OCCURRENCE, sourceClipId: clip.id},
        canonicalTiming: {occurrenceStartMs: 0, occurrenceDurationMs: occurrence.duration_ms, occurrenceTrackId: occurrence.track}},
    };
    return resolved;
  });
  return {...parent.config, clips, tracks, registry: {...child.registry.assets}};
}

function statusCases(): StatusCase[] {
  const checkout = process.env.ASTRID_RUNTIME_CHECKOUT;
  expect(checkout, 'set ASTRID_RUNTIME_CHECKOUT to an Astrid Runtime checkout').toBeTruthy();
  return (JSON.parse(readFileSync(resolve(checkout!, 'conformance/fixtures/visual-seam-status-cases-v1.json'), 'utf8')) as {cases: StatusCase[]}).cases;
}

describe('paired App and Runtime visual seam status cases', () => {
  it('covers every required status case', () => {
    expect(statusCases().map(testCase => testCase.id)).toEqual(expect.arrayContaining([
      'explicit-output-clip-on-a-guide-lane', 'draft-clip-on-an-output-lane', 'draft-occurrence',
      'colliding-guide-child-lane', 'declared-renders-true-custom-lane',
    ]));
  });

  it.each(statusCases().map(testCase => [testCase.id, testCase] as const))('%s', (_id, testCase) => {
    // `recorded` is Runtime's outcome; naming it `expect` would shadow vitest's matcher.
    const recorded = testCase.expect;
    const config = resolvedConfig(testCase);
    const sourceId = (clip: ResolvedTimelineClip) => String(clip.app?.canonical?.sourceClipId);
    const laneOf = (clip: ResolvedTimelineClip) => config.tracks.find(track => track.id === clip.track);

    // Picture classification and full-frame coverage agree with Runtime, clip by clip.
    const expected = new Map(recorded.spans.map(([id, , , primary, covers]) => [id, [primary, covers] as const]));
    for (const clip of config.clips) {
      const [primary, covers] = expected.get(sourceId(clip)) ?? [false, false];
      const owner = visualSeamOwners(config, true).find(candidate => candidate.clipId === clip.id
        && candidate.path.includes('clip'))!;
      expect([owner.primary, coversFrame(clip, laneOf(clip), config)], `${sourceId(clip)} picture, coverage`)
        .toEqual([primary, covers]);
    }

    // Export retains the same clips for the same duration as Runtime recorded.
    const output = projectOutputTimelineConfig(config);
    const retained = output.config.clips
      .map(clip => [sourceId(clip), clip.hold] as [string, number | undefined]);
    if (recorded.refused) {
      // A child with nothing to render exports none of its clips.
      expect(retained).toEqual([]);
    } else {
      expect(retained.map(([id]) => id).sort()).toEqual(recorded.retained!.map(([id]) => id.slice(`${OCCURRENCE}:`.length)).sort());
      for (const [id, hold] of recorded.retained!) {
        expect(retained.find(([source]) => source === id.slice(`${OCCURRENCE}:`.length))![1], `${id} duration`).toBe(hold);
      }
    }

    // Extent: retained picture reaches exactly as far as Runtime's occurrence
    // extent. With no retained picture, the occurrence keeps its authored
    // fallback, which Runtime reports as the empty-child-picture range.
    const pictureEnd = Math.max(0, ...visualSeamOwners(config, true).filter(owner => owner.primary && coversFrame(
      owner.clip as ResolvedTimelineClip, config.tracks.find(track => track.id === owner.clip.track), config)).map(owner => owner.endFrame));
    const report = analyzeVisualSeams(config);
    const empty = report.structuralFindings.find(finding => finding.code === 'boundary/empty-child-picture');
    expect(empty ? empty.endFrame : pictureEnd, 'occurrence extent in frames').toBe(recorded.occurrenceEndFrame);

    // Diagnostics carry the same codes over the same frames.
    expect(report.structuralFindings.map(finding => [finding.code, finding.startFrame, finding.endFrame]))
      .toEqual(recorded.issues.map(([code, startFrame, endFrame]) => [code, startFrame, endFrame]));
    expect(report.blocked).toBe(recorded.issues.length > 0);
  });
});
