import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { resolveClipPlacement } from '@banodoco/timeline-composition';
import { getClipDurationInFrames, getTimelineDurationInFrames, secondsToFrames } from '@/tools/video-editor/lib/config-utils.ts';
import type { ResolvedTimelineConfig, TimelineStatus } from '@/tools/video-editor/types/index.ts';
import { projectOutputTimelineConfig } from './timelineOutputProjection.ts';
import { projectPreviewTimelineConfig } from '../components/PreviewPanel/usePreviewTimelineView.ts';

// TS-19 phase 2 (App side). The fixture bytes are the phase-1 Agent
// fixture (astrid-agent tests/fixtures/timeline-status/minkhole_structure/
// structure.json, commit a2d475a7): the Minkhole cut's structure with the
// ruled mapping approved take -> output, other takes -> draft, plan
// inputs -> guide, previs -> previs; takes on V1, inputs/previs on V2.
// minkholeConfig() mirrors the phase-1 builder's timeline.json exactly
// (same ids, lanes, timings, statuses, asset stems).
const FIXTURE = resolve(import.meta.dirname, '../../../../tests/fixtures/timeline-status/minkhole_structure/structure.json');
const FIXTURE_SHA256 = '368404b9ff9d9e6ecaafa95fa9c260b5d783cc9f5d9995f4cbe5709567171346';
const FPS = 24;
const LANES = [
  ['V1', 'visual'], ['V2', 'visual'],
  ['A1', 'audio'], ['A2', 'audio'], ['A3', 'audio'],
  ['A4', 'audio'], ['A5', 'audio'], ['A6', 'audio'], ['VO1', 'audio'],
] as const;

interface Occurrence {
  clip_id: string;
  object_id: string;
  lane: string;
  at_s: number;
  duration_s: number;
  status: TimelineStatus;
}

function loadOccurrences(): Occurrence[] {
  return (JSON.parse(readFileSync(FIXTURE).toString()) as { occurrences: Occurrence[] }).occurrences;
}

function placeholderStem(occ: Occurrence): string {
  return `${occ.object_id}-${String(Math.round(occ.duration_s * 1000)).padStart(6, '0')}`;
}

function minkholeConfig(): ResolvedTimelineConfig {
  const occurrences = loadOccurrences();
  const registry: Record<string, unknown> = {};
  for (const occ of occurrences) {
    registry[placeholderStem(occ)] = { src: `media/${placeholderStem(occ)}.mp4`, type: 'video/mp4' };
  }
  return {
    output: { resolution: '640x360', fps: FPS, file: 'export.mp4' },
    tracks: LANES.map(([id, kind]) => ({ id, kind, label: id })),
    clips: occurrences.map((occ) => ({
      id: occ.clip_id,
      track: occ.lane,
      clipType: 'media',
      asset: placeholderStem(occ),
      assetEntry: { src: `media/${placeholderStem(occ)}.mp4`, type: 'video/mp4', resolution: '640x360' },
      at: occ.at_s,
      from: 0,
      to: occ.duration_s,
      hold: occ.duration_s,
      status: occ.status,
    })),
    registry: registry as ResolvedTimelineConfig['registry'],
  };
}

function expectFixtureBytesPinned(): void {
  const bytes = readFileSync(FIXTURE);
  expect(createHash('sha256').update(bytes).digest('hex')).toBe(FIXTURE_SHA256);
}

const OUTPUT_IDS = [
  'cut-s01b.take1', 'cut-s02.take0', 'cut-s03.take0', 'cut-s04.take0',
  'cut-s06.take1', 'cut-s07.take2', 'cut-s08.take3', 'cut-s15.take0',
  'cut-s16.take0', 'cut-s17.take0', 'cut-s18.take0', 'cut-s19.take0', 'cut-s20.take0',
];

describe('TS-19 Minkhole fixture: Everything view', () => {
  it('keeps every lane and every clip (94 occurrences, 9 tracks)', () => {
    expectFixtureBytesPinned();
    const config = minkholeConfig();
    const everything = projectPreviewTimelineConfig(config, { mode: 'everything', soloTrackId: null });
    expect(everything).toBe(config);
    expect(everything.tracks.map((track) => track.id)).toEqual(LANES.map(([id]) => id));
    expect(everything.clips).toHaveLength(94);
    const byStatus = new Map<string, number>();
    for (const clip of everything.clips) byStatus.set(clip.status!, (byStatus.get(clip.status!) ?? 0) + 1);
    expect(Object.fromEntries(byStatus)).toEqual({ output: 13, draft: 7, guide: 69, previs: 5 });
    const byLane = new Map<string, number>();
    for (const clip of everything.clips) byLane.set(clip.track, (byLane.get(clip.track) ?? 0) + 1);
    expect(Object.fromEntries(byLane)).toEqual({ V1: 20, V2: 74 });
    // Everything spans the whole authored timeline: last clip ends at 1365 frames.
    expect(getTimelineDurationInFrames(everything, FPS)).toBe(1365);
  });

  it('solos exactly one lane in Everything and never filters Output only by solo', () => {
    const config = minkholeConfig();
    const soloV2 = projectPreviewTimelineConfig(config, { mode: 'everything', soloTrackId: 'V2' });
    expect(soloV2.tracks.map((track) => track.id)).toEqual(['V2']);
    expect(soloV2.clips).toHaveLength(74);
    expect(new Set(soloV2.clips.map((clip) => clip.status))).toEqual(new Set(['guide', 'previs']));
    const soloEmpty = projectPreviewTimelineConfig(config, { mode: 'everything', soloTrackId: 'A1' });
    expect(soloEmpty.clips).toEqual([]);
    const output = projectPreviewTimelineConfig(config, { mode: 'output', soloTrackId: 'V2' });
    expect(output.clips.map((clip) => clip.id)).toEqual(OUTPUT_IDS);
  });
});

describe('TS-19 Minkhole fixture: Output-only projection (the render report)', () => {
  it('lists exactly the 13 output clips in placement order and excludes the other 81', () => {
    const config = minkholeConfig();
    const before = structuredClone(config);
    const projected = projectOutputTimelineConfig(config);
    expect(projected.hasOutputContent).toBe(true);
    expect(projected.config.clips.map((clip) => clip.id)).toEqual(OUTPUT_IDS);
    expect(projected.excludedClipIds).toHaveLength(81);
    expect(new Set(projected.excludedClipIds)).toEqual(
      new Set(config.clips.filter((clip) => clip.status !== 'output').map((clip) => clip.id)),
    );
    // Tracks are statusless (default output), so every lane stays for inspection.
    expect(projected.config.tracks.map((track) => track.id)).toEqual(LANES.map(([id]) => id));
    expect(config).toEqual(before);
  });
});

describe('TS-19 frame timing: preview and Agent export at every absolute index', () => {
  // TS-19 phase 5: "frame for frame" means the same frame count and the
  // same frame at every index. Both sides keep authored placements:
  // output clips sit at their timeline instants and the two planned
  // shots without an approved take (s05, s14) are black gaps in both
  // the preview and the real Agent export (1269 frames). The phase-1
  // gapless 1095-frame concat was the Agent test harness's own
  // construction, not the Agent renderer (see TS19-PHASE5-REPORT.md).
  const STARTS = [0, 286, 348, 415, 571, 648, 694, 969, 1017, 1077, 1137, 1197, 1245];
  const DURATIONS = [286, 62, 67, 60, 77, 46, 197, 48, 60, 60, 60, 48, 24];

  it('places output clips at authored frames with exactly two gaps (174 frames)', () => {
    const config = minkholeConfig();
    const output = projectOutputTimelineConfig(config).config;
    expect(output.clips.map((clip) => secondsToFrames(clip.at, FPS))).toEqual(STARTS);
    expect(output.clips.map((clip) => getClipDurationInFrames(clip, FPS))).toEqual(DURATIONS);
    expect(getTimelineDurationInFrames(output, FPS)).toBe(1269);
    const spans = output.clips.map((clip, i) => [STARTS[i]!, STARTS[i]! + DURATIONS[i]!] as const);
    const gaps: Array<[number, number]> = [];
    let cursor = 0;
    for (const [start, end] of spans) {
      if (start > cursor) gaps.push([cursor, start]);
      expect(start).toBeGreaterThanOrEqual(cursor); // no overlaps
      cursor = end;
    }
    expect(gaps).toEqual([[475, 571], [891, 969]]);
    expect(gaps.reduce((sum, [a, b]) => sum + (b - a), 0)).toBe(174);
    expect(DURATIONS.reduce((a, b) => a + b, 0)).toBe(1095);
  });

  it('assigns every absolute index to its segment source frame or a black gap', () => {
    const config = minkholeConfig();
    const output = projectOutputTimelineConfig(config).config;
    const total = getTimelineDurationInFrames(output, FPS);
    expect(total).toBe(1269);
    // Owner of each absolute index: "clipId#sourceOffset" inside a
    // segment span, null inside a gap. Preview and export agree by
    // absolute index, so this one table is both sides' expectation.
    const owners: Array<string | null> = Array.from({ length: total }, () => null);
    output.clips.forEach((clip, i) => {
      for (let offset = 0; offset < DURATIONS[i]!; offset += 1) {
        owners[STARTS[i]! + offset] = `${clip.id}#${offset}`;
      }
    });
    for (let index = 0; index < total; index += 1) {
      const segment = STARTS.findLastIndex((start) => start <= index);
      const inSegment = segment >= 0 && index < STARTS[segment]! + DURATIONS[segment]!;
      if (inSegment) {
        expect(owners[index]).toBe(`${OUTPUT_IDS[segment]}#${index - STARTS[segment]!}`);
      } else {
        expect(owners[index]).toBeNull();
        expect((index >= 475 && index < 571) || (index >= 891 && index < 969)).toBe(true);
      }
    }
    expect(owners.filter((owner) => owner !== null)).toHaveLength(1095);
    expect(owners.filter((owner) => owner === null)).toHaveLength(174);
  });
});

// TS-19 phase 7 (n9): one scaled/offset clip. The Agent ffmpeg renderer
// refuses x/y/width/height and routes the whole timeline to Remotion, so
// the preview and the Remotion export must place the clip identically
// through the shared timeline-composition placement semantics.
describe('TS-19 scaled clip placement', () => {
  const SCALED = { x: 32, y: 18, width: 512, height: 288, fit: 'contain' } as const;

  it('keeps the transform through the Output-only projection', () => {
    const config = minkholeConfig();
    const target = config.clips.find((clip) => clip.id === 'cut-s02.take0');
    expect(target).toBeDefined();
    Object.assign(target!, { ...SCALED });
    const output = projectOutputTimelineConfig(config).config;
    const projected = output.clips.find((clip) => clip.id === 'cut-s02.take0');
    expect(projected).toMatchObject({ ...SCALED });
  });

  it('resolves the authored box on the 640x360 canvas', () => {
    const placement = resolveClipPlacement({
      clip: { id: 'cut-s02.take0', ...SCALED },
      track: { id: 'V1' },
      canvas: { width: 640, height: 360 },
      intrinsic: { width: 640, height: 360 },
    });
    expect(placement.local.full).toEqual({ x: 32, y: 18, width: 512, height: 288 });
    expect(placement.output.finalClip).toEqual({ x: 32, y: 18, width: 512, height: 288 });
  });
});
