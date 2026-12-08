import { describe, expect, it } from 'vitest';

import fixture from '../data/shotComposition.fixture.json';
import { createShotCompositionAdapter } from '../data/shotCompositionAdapter.ts';
import { projectCanonicalComposition } from '../data/shotCompositionProjection.ts';
import { buildTimelineData } from './timeline-data';
import { createTimelineReader } from './timeline-reader.ts';
import { playedAssetRegistry, playedShotComposition, summarizeShotPlacements } from './timeline-shot-summaries.ts';

const prepared = createShotCompositionAdapter({ load: async () => fixture }).prepare(fixture);

describe('shot placements for timeline readers', () => {
  it('lists every placement in timeline order with the clips it plays, mapped to timeline seconds', () => {
    const shots = summarizeShotPlacements(prepared, null)!;
    const played = projectCanonicalComposition(prepared).config;
    expect(shots.map((shot) => shot.at)).toEqual([...shots.map((shot) => shot.at)].sort((a, b) => a - b));
    expect(new Set(shots.map((shot) => shot.id))).toEqual(new Set(prepared.occurrences.map((occurrence) => occurrence.occurrenceId)));
    const summarized = shots.flatMap((shot) => shot.clips.map((clip) => ({ shot, clip })));
    expect(summarized.length).toBeGreaterThan(0);
    for (const { shot, clip } of summarized) {
      expect(shot.name.length).toBeGreaterThan(0);
      expect(clip.id.startsWith(`${shot.id}:`)).toBe(true);
      const source = played.clips.find((candidate) => candidate.id === clip.id)!;
      expect(clip.at).toBe(source.at);
      expect(clip.assetKey).toBe(source.asset);
      expect(clip.sourceOffset).toBe(source.from ?? 0);
    }
  });

  it('feeds reader snapshots, recomputing only when the played composition changes', async () => {
    const data = await buildTimelineData({ output: { resolution: '1920x1080', fps: 30, file: 'out.mp4' }, tracks: [], clips: [] }, { assets: {} });
    let composition: typeof prepared | null = prepared;
    const reader = createTimelineReader({ data, shotComposition: () => composition });
    const first = reader.snapshot();
    expect(first.shots).toEqual(summarizeShotPlacements(prepared, data.resolvedConfig));
    expect(reader.snapshot()).toBe(first);
    composition = null;
    expect(reader.snapshot().shots).toBeUndefined();
  });

  it('plays the child-shot draft first, and only for local canonical editors', () => {
    const draft = { composition: { ...prepared } } as never;
    expect(playedShotComposition(null, { shotComposition: {} as never, canonicalComposition: prepared })).toBe(prepared);
    expect(playedShotComposition(null, { shotComposition: {} as never, canonicalComposition: prepared, canonicalDraft: draft })).toBe((draft as { composition: unknown }).composition);
    expect(playedShotComposition('user', { shotComposition: {} as never, canonicalComposition: prepared })).toBeNull();
    expect(playedShotComposition(null, { canonicalComposition: prepared })).toBeNull();
  });

  it('resolves the media identity of assets that only exist inside shots', () => {
    const registry = playedAssetRegistry(prepared, null)!;
    const assetKey = summarizeShotPlacements(prepared, null)!.flatMap((shot) => shot.clips).find((clip) => clip.assetKey)?.assetKey;
    expect(assetKey).toBeDefined();
    expect(registry.assets[assetKey!]?.media_id).toBeTruthy();
    expect(playedAssetRegistry(null, null)).toBeUndefined();
  });
});

describe('TS-15 effective status in placed-shot summaries', () => {
  it('uses the original child lane and occurrence status, while explicit clip output wins', () => {
    const authored = {
      ...fixture,
      occurrences: fixture.occurrences.map(occurrence => occurrence.occurrence_id === 'occ-1' || occurrence.occurrence_id === 'occ-4'
        ? { ...occurrence, status: 'draft' } : occurrence),
      shot_revisions: fixture.shot_revisions.map(revision => {
        if (revision.shot_id !== 'shot-alpha' || revision.revision_id !== 'rev-a') return revision;
        const internal = revision.internal_timeline_revision;
        return { ...revision, internal_timeline_revision: { ...internal, timeline: {
          ...internal.timeline,
          tracks: internal.timeline.tracks.map(track => ({ ...track, status: track.id === 'video' ? 'reference' : 'output' })),
          clips: internal.timeline.clips.map(clip => clip.id === 'alpha-video' ? { ...clip, status: 'output' } : clip),
        } } };
      }),
    };
    const composition = createShotCompositionAdapter({ load: async () => authored }).prepare(authored);
    const shots = summarizeShotPlacements(composition, null)!;
    const alpha = shots.find(shot => shot.id === 'occ-1')!;
    const beta = shots.find(shot => shot.id === 'occ-4')!;
    expect(alpha.clips.find(clip => clip.id === 'occ-1:alpha-video')).toMatchObject({ status: 'output', renders: true });
    expect(alpha.clips.find(clip => clip.id === 'occ-1:alpha-audio')).toMatchObject({ status: 'output', renders: true });
    expect(beta.clips.find(clip => clip.id === 'occ-4:beta-video')).toMatchObject({ status: 'draft', renders: false });
  });
});
