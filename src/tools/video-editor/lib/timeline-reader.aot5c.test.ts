/**
 * AOT-5c — App reads and inspection (read-only projection).
 *
 * Proves the App's read surface (TimelineReader) is read-only and stable for
 * inspection: a repeated use of one source resolves to distinct placements with
 * the same source identity and source-time mapping, each placement links to its
 * source span through the documented mapping, and unsupported (opaque) clip
 * metadata survives a reopen. No writer change; optimistic edits stay TE-4.
 *
 * @publicContract
 */

import { describe, expect, it } from 'vitest';
import { createTimelineReader } from '@/tools/video-editor/lib/timeline-reader';
import { buildTimelineData } from '@/tools/video-editor/lib/timeline-data';
import type {
  TimelineConfig,
  AssetRegistry,
} from '@/tools/video-editor/types/index';

const emptyRegistry: AssetRegistry = { assets: {} };

/**
 * One source (`asset-1`) placed twice, the second placement carrying opaque
 * extension metadata the App does not interpret.
 */
function repeatedUseConfig(): TimelineConfig {
  return {
    output: { resolution: '1920x1080', fps: 30, file: 'out.mp4' },
    tracks: [{ id: 'V1', kind: 'visual', label: 'Visual 1' }],
    clips: [
      {
        id: 'use-a',
        at: 0,
        track: 'V1',
        clipType: 'media',
        asset: 'asset-1',
        from: 1,
        to: 3,
        speed: 2,
      },
      {
        id: 'use-b',
        at: 10,
        track: 'V1',
        clipType: 'media',
        asset: 'asset-1',
        from: 1,
        to: 3,
        speed: 2,
        app: { 'com.example.ext': { opaque: { nested: [1, 2, 3] } } },
      },
    ],
  };
}

describe('AOT-5c — App read projection over a repeated use of one source', () => {
  it('resolves a repeated use to distinct placements with identical source identity', async () => {
    const data = await buildTimelineData(repeatedUseConfig(), emptyRegistry);
    const snap = createTimelineReader({ data }).snapshot();

    const a = snap.clips.find((c) => c.id === 'use-a');
    const b = snap.clips.find((c) => c.id === 'use-b');
    expect(a).toBeDefined();
    expect(b).toBeDefined();

    // Distinct placements, same source identity and mapping.
    expect(a?.id).not.toBe(b?.id);
    expect(a?.assetKey).toBe('asset-1');
    expect(b?.assetKey).toBe('asset-1');
    expect(a?.sourceOffset).toBe(1);
    expect(b?.sourceOffset).toBe(1);
    expect(a?.rate).toBe(2);
    expect(b?.rate).toBe(2);
    expect(a?.sourceEnd).toBe(3);
    expect(b?.sourceEnd).toBe(3);
  });

  it('links each placement to its source span through the source-time mapping', async () => {
    const data = await buildTimelineData(repeatedUseConfig(), emptyRegistry);
    const snap = createTimelineReader({ data }).snapshot();

    const a = snap.clips.find((c) => c.id === 'use-a');
    expect(a).toBeDefined();
    if (!a) return;
    const sourceOffset = a.sourceOffset ?? 0;
    const rate = a.rate ?? 1;

    // source time = sourceOffset + max(0, compositionTime - at) * rate
    // At the placement start the source time is the source offset.
    expect(sourceOffset + Math.max(0, a.at - a.at) * rate).toBe(1);
    // Half a composition second in, the source advances by the rate.
    expect(sourceOffset + Math.max(0, a.at + 0.5 - a.at) * rate).toBe(2);
    // At the exclusive source end, the mapping reaches `sourceEnd`.
    expect(sourceOffset + Math.max(0, a.at + a.duration - a.at) * rate).toBe(a.sourceEnd);
  });

  it('preserves unsupported/opaque clip metadata across a reopen', async () => {
    const first = createTimelineReader({
      data: await buildTimelineData(repeatedUseConfig(), emptyRegistry),
    }).snapshot();
    const reopened = createTimelineReader({
      data: await buildTimelineData(repeatedUseConfig(), emptyRegistry),
    }).snapshot();

    const b1 = first.clips.find((c) => c.id === 'use-b');
    const b2 = reopened.clips.find((c) => c.id === 'use-b');
    expect(b1?.app).toEqual({ 'com.example.ext': { opaque: { nested: [1, 2, 3] } } });
    expect(b2?.app).toEqual(b1?.app);
    // The projection is a defensive frozen copy; the App never mutates it.
    expect(Object.isFrozen(b1?.app)).toBe(true);
  });

  it('is read-only and stable: two reads of one revision are identical', async () => {
    const data = await buildTimelineData(repeatedUseConfig(), emptyRegistry);
    const reader = createTimelineReader({ data });
    expect(reader.snapshot()).toEqual(reader.snapshot());
  });
});
