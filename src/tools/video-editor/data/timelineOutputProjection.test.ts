import { describe, expect, it } from 'vitest';
import { BUILTIN_TIMELINE_STATUSES, type ResolvedTimelineConfig } from '@/tools/video-editor/types/index.ts';
import { buildTimelineStatusRegistry } from './timelineStatusRegistry.ts';
import {
  InvalidTrackRoleError,
  outputTimeline,
  outputTrackIds,
  outputClipBelongsToTrack,
  projectOutputTimelineConfig,
  trackRole,
} from './timelineOutputProjection.ts';

const config = (overrides: Partial<ResolvedTimelineConfig> = {}): ResolvedTimelineConfig => ({
  output: { resolution: '1280x720', fps: 30, file: 'out.mp4' },
  tracks: [
    { id: 'source', kind: 'visual', label: 'Interview', status: 'reference' },
    { id: 'output', kind: 'visual', label: 'Cut' },
  ],
  clips: [
    { id: 'source-clip', track: 'source', at: 0, hold: 90, asset: 'missing-source' },
    { id: 'output-clip', track: 'output', at: 0, hold: 10, asset: 'cut' },
  ],
  registry: {},
  ...overrides,
});

describe('timeline output projection', () => {
  it('preserves identity only when both the clips and lanes already equal the export view', () => {
    const authored = config({
      tracks: [{ id: 'output', kind: 'visual', label: 'Cut', status: 'output' }],
      clips: [{ id: 'approved', track: 'output', at: 0, hold: 2 }],
    });
    expect(projectOutputTimelineConfig(authored).config).toBe(authored);
    const emptyDraft = { ...authored, tracks: [...authored.tracks, { id: 'draft', kind: 'visual' as const, label: 'Draft', status: 'draft' as const }] };
    expect(projectOutputTimelineConfig(emptyDraft).config).toEqual(authored);
    expect(projectOutputTimelineConfig(emptyDraft).excludedClipIds).toEqual([]);
    expect(emptyDraft.tracks).toHaveLength(2);
  });

  it('defaults omitted statuses to output and excludes reference clips without mutating authored data', () => {
    const authored = config();
    const projected = projectOutputTimelineConfig(authored);

    expect(trackRole(authored.tracks[1]!)).toBe('output');
    expect(projected.config.clips.map((clip) => clip.id)).toEqual(['output-clip']);
    expect(projected.excludedClipIds).toEqual(['source-clip']);
    expect(projected.config.tracks.map((track) => track.id)).toEqual(['output']);
    expect(authored.clips).toHaveLength(2);
  });

  it('preserves repeated IDs across separate documents because filtering is local', () => {
    const parent = outputTimeline({
      tracks: [{ id: 'V1', kind: 'visual', label: 'Parent', status: 'reference' }],
      clips: [{ id: 'parent', track: 'V1' }],
    });
    const child = outputTimeline({
      tracks: [{ id: 'V1', kind: 'visual', label: 'Child' }],
      clips: [{ id: 'child', track: 'V1' }],
    });

    expect(parent.clips).toEqual([]);
    expect(child.clips).toEqual([{ id: 'child', track: 'V1' }]);
  });

  it('fails closed for an explicit invalid role', () => {
    expect(() => trackRole({ id: 'bad', role: 'draft' as never })).toThrow(InvalidTrackRoleError);
    expect(() => outputTimeline({
      tracks: [{ id: 'bad', kind: 'visual', label: 'Bad', role: 'draft' }],
      clips: [],
    })).toThrow(InvalidTrackRoleError);
  });
});

describe('authored status in the output projection', () => {
  it.each(['source', 'unknown', 'x-', 'x-Bad'])('refuses invalid status %s on tracks and clips', (status) => {
    for (const kind of ['tracks', 'clips'] as const) {
      const authored = config();
      Object.assign(authored[kind][0], { status });
      expect(() => outputTimeline(authored)).toThrow(/invalid status/i);
      expect(() => projectOutputTimelineConfig(authored)).toThrow(/invalid status/i);
    }
  });

  it.each(['source', 'output', null])('refuses legacy role %s even alongside a valid status', (role) => {
    for (const kind of ['tracks', 'clips'] as const) {
      const authored = config();
      Object.assign(authored[kind][0], { status: 'output', role });
      expect(() => outputTimeline(authored)).toThrow(InvalidTrackRoleError);
      expect(() => projectOutputTimelineConfig(authored)).toThrow(InvalidTrackRoleError);
    }
  });

  it('honours clip overrides on both reference and output tracks', () => {
    const authored = config();
    authored.clips[0].status = 'output';
    authored.clips[1].status = 'guide';
    const projected = projectOutputTimelineConfig(authored);
    expect(projected.config.clips).toEqual([authored.clips[0]]);
    expect(outputTimeline(authored).clips).toEqual(projected.config.clips);
    expect(projected.config.tracks).toContainEqual(authored.tracks[0]);
    expect(projected.excludedClipIds).toEqual([authored.clips[1].id]);
  });
});

describe('registry-driven output projection', () => {
  const declaration = (id: string, renders: boolean) => ({
    id, label: id, colour: '#123abc', renders, description: 'Project status',
  });

  it('uses the document registry for explicit clips, inherited tracks and overrides', () => {
    const authored = config({
      meta: { astrid: { statuses: [declaration('x-foo', true), declaration('x-muted', false)] } },
      tracks: [
        { id: 'keep', kind: 'visual', label: 'Keep', status: 'x-foo' },
        { id: 'drop', kind: 'visual', label: 'Drop', status: 'x-muted' },
        { id: 'default', kind: 'visual', label: 'Default' },
      ],
      clips: [
        { id: 'inherits-keep', track: 'keep', at: 0, hold: 1 },
        { id: 'inherits-drop', track: 'drop', at: 0, hold: 1 },
        { id: 'explicit-keep', track: 'drop', at: 1, hold: 1, status: 'x-foo' },
        { id: 'explicit-drop', track: 'keep', at: 1, hold: 1, status: 'x-muted' },
        { id: 'default-keep', track: 'default', at: 0, hold: 1 },
        { id: 'undeclared', track: 'default', at: 1, hold: 1, status: 'x-undeclared' },
      ],
    });
    const before = structuredClone(authored);
    const projected = projectOutputTimelineConfig(authored);
    expect(projected.config.clips.map(clip => clip.id)).toEqual(['inherits-keep', 'explicit-keep', 'default-keep']);
    expect(projected.excludedClipIds).toEqual(['inherits-drop', 'explicit-drop', 'undeclared']);
    expect(projected.config.tracks.map(track => track.id)).toEqual(['keep', 'drop', 'default']);
    expect(projected.config.meta).toEqual(authored.meta);
    expect(outputTimeline(authored).clips).toEqual(projected.config.clips);
    expect([...outputTrackIds(authored)]).toEqual(['keep', 'default']);
    const registry = buildTimelineStatusRegistry(authored.meta);
    expect(authored.clips.filter(clip => outputClipBelongsToTrack(clip, authored.tracks, registry))).toEqual(projected.config.clips);
    expect(authored).toEqual(before);
  });

  it('does not leak a custom rendering declaration into a different timeline', () => {
    const authored = config({
      meta: { astrid: { statuses: [declaration('x-foo', true)] } },
      clips: [{ id: 'custom', track: 'output', at: 0, hold: 1, status: 'x-foo' }],
    });
    expect(projectOutputTimelineConfig(authored).hasOutputContent).toBe(true);
    expect(projectOutputTimelineConfig({ ...authored, meta: { astrid: { statuses: [declaration('x-foo', false)] } } }).hasOutputContent).toBe(false);
    expect(projectOutputTimelineConfig({ ...authored, meta: undefined }).hasOutputContent).toBe(false);
  });

  it('preserves the built-in-only output predicate for every track and clip status', () => {
    const statuses = [undefined, ...BUILTIN_TIMELINE_STATUSES] as const;
    for (const trackStatus of statuses) {
      for (const clipStatus of statuses) {
        const authored = config({
          tracks: [{ id: 'lane', kind: 'visual', label: 'Lane', ...(trackStatus === undefined ? {} : { status: trackStatus }) }],
          clips: [{ id: 'clip', track: 'lane', at: 0, hold: 1, ...(clipStatus === undefined ? {} : { status: clipStatus }) }],
        });
        const expected = (clipStatus ?? trackStatus ?? 'output') === 'output';
        const expectedTrack = (trackStatus ?? 'output') === 'output';
        const projected = projectOutputTimelineConfig(authored);
        expect(projected.hasOutputContent).toBe(expected);
        expect(projected.config.clips).toEqual(expected ? authored.clips : []);
        expect(projected.config.tracks).toEqual(expected || expectedTrack ? authored.tracks : []);
        expect(projected.excludedClipIds).toEqual(expected ? [] : ['clip']);
        expect(outputTimeline(authored).clips).toEqual(projected.config.clips);
      }
    }
  });
});

describe('custom status export parity', () => {
  it.each([false, true])('requires a document declaration for pack status (declared: %s)', (declaredInDocument) => {
    // Paired with Agent test_export_custom_status_requires_document_declaration.
    // The Agent fixture installs a pack with this rendering declaration; the
    // portable document either includes it in meta or references it alone.
    const row = {
      id: 'x-pack-final', label: 'Pack final', colour: '#123456',
      renders: true, description: 'Approved by the pack.',
    };
    const authored = config({
      ...(declaredInDocument ? { meta: { astrid: { statuses: [row] } } } : {}),
      tracks: [
        { id: 'main', kind: 'visual', label: 'Main' },
        { id: 'reference', kind: 'visual', label: 'Reference', status: 'x-pack-final' },
        { id: 'unknown', kind: 'visual', label: 'Unknown', status: 'x-undeclared' },
      ],
      clips: [
        { id: 'keep', track: 'main', at: 0, hold: 2 },
        { id: 'ref', track: 'reference', at: 0, hold: 2 },
        { id: 'unknown-inherited', track: 'unknown', at: 0, hold: 2 },
        { id: 'unknown-explicit', track: 'main', at: 0, hold: 2, status: 'x-undeclared' },
        { id: 'pack-explicit', track: 'main', at: 0, hold: 2, status: 'x-pack-final' },
        { id: 'override', track: 'unknown', at: 0, hold: 2, status: 'output' },
      ],
    });
    const before = structuredClone(authored);
    const projected = projectOutputTimelineConfig(authored);
    const expected = declaredInDocument ? ['keep', 'ref', 'pack-explicit', 'override'] : ['keep', 'override'];
    expect(projected.config.clips.map(clip => clip.id)).toEqual(expected);
    expect(outputTimeline(authored).clips).toEqual(projected.config.clips);
    expect(authored).toEqual(before);
  });
});
