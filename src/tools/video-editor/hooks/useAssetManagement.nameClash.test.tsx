// @vitest-environment jsdom
import React from 'react';
import { renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import {
  VideoEditorRuntimeProvider,
  type VideoEditorRuntimeContextValue,
} from '@/tools/video-editor/contexts/VideoEditorRuntimeContext.tsx';
import type { AssetRegistryEntry } from '@/tools/video-editor/types/index.ts';
import type { TimelineProvisionedAsset } from '@/tools/video-editor/commands/provisioning.ts';
import type { TimelineData } from '@/tools/video-editor/lib/timeline-data.ts';
import type { MutableRefObject } from 'react';
import { useAssetManagement } from './useAssetManagement.ts';

/** The object identity the checked media carries; its first twelve hex digits name a clashing key. */
const OBJECT_ID = `sha256:${'a'.repeat(64)}`;
const OBJECT_SUFFIX = 'a'.repeat(12);
const CATALOG_DIGEST = `sha256:${'b'.repeat(64)}`;
const ASSET_KEY = 'import-video';
const DERIVED_KEY = `${ASSET_KEY}-${OBJECT_SUFFIX}`;
const PLACEHOLDER_ID = 'uploading-1';
const PROJECT_ID = 'project-1';

/** A verified non-image drop, in the shape `prepareVerifiedNonImageDrop` returns. */
function verifiedDrop(): TimelineProvisionedAsset {
  return {
    assetKey: ASSET_KEY,
    mediaType: 'video',
    durationSeconds: 2.5,
    entry: {
      media_id: OBJECT_ID,
      type: 'video/webm',
      duration: 2.5,
      generationId: 'generation-video',
      variantId: 'variant-video',
    },
    source: 'registered',
    mediaSelection: {
      asset: ASSET_KEY,
      generation_id: 'generation-video',
      variant_id: 'variant-video',
      object_id: OBJECT_ID,
      catalog_digest: CATALOG_DIGEST,
    },
  };
}

/** The mounted editor's timeline, holding this drop's own uploading placeholder on V1. */
function placeholderTimeline(assets: Record<string, AssetRegistryEntry>): TimelineData {
  const output = { width: 1280, height: 720, fps: 30 };
  const tracks = [{ id: 'V1', kind: 'visual' as const, label: 'V1' }];
  return {
    config: { output, tracks, clips: [] },
    configVersion: 1,
    head: { projectId: PROJECT_ID, timelineId: 'timeline-1', headRevisionId: 'r0' },
    registry: { assets },
    resolvedConfig: { output, tracks, clips: [], registry: {} },
    rows: [{ id: 'V1', actions: [{ id: PLACEHOLDER_ID, start: 0, end: 5, effectId: `effect-${PLACEHOLDER_ID}` }] }],
    meta: { [PLACEHOLDER_ID]: { asset: 'uploading:clip.webm', track: 'V1', clipType: 'hold' } },
    effects: {},
    assetMap: {},
    output,
    tracks,
    clipOrder: { V1: [] },
    signature: 'sig',
    stableSignature: 'stable',
    dataLanes: [],
  };
}

function placeVerifiedDrop(assets: Record<string, AssetRegistryEntry>) {
  const dataRef: MutableRefObject<TimelineData | null> = { current: placeholderTimeline(assets) };
  // Model what the editor's commit does with a rows edit — the timeline its caller reads next
  // holds the new rows and meta — because a placement is reported as placed only once it is
  // really there. The commit itself, and that report, are proved in preparedMediaPlacement.test.tsx.
  const applyEdit = vi.fn((mutation: { rows: TimelineData['rows']; metaUpdates: TimelineData['meta'] }) => {
    const data = dataRef.current;
    if (!data) return;
    dataRef.current = { ...data, rows: mutation.rows, meta: { ...data.meta, ...mutation.metaUpdates } };
  });
  const toastError = vi.fn();
  const runtime = {
    provider: {},
    assetResolver: { resolveAssetUrl: vi.fn() },
    auth: {},
    project: {},
    shots: {},
    mediaLightbox: {},
    agentChat: {},
    toast: { error: toastError, success: vi.fn(), warning: vi.fn(), info: vi.fn() },
    telemetry: { warn: vi.fn() },
    timelineId: 'timeline-1',
    userId: null,
    extensions: {},
  } as unknown as VideoEditorRuntimeContextValue;
  const { result } = renderHook(() => useAssetManagement({
    dataRef,
    selectedTrackId: 'V1',
    selectedProjectId: PROJECT_ID,
    selectClip: vi.fn(),
    setSelectedTrackId: vi.fn(),
    applyEdit: applyEdit as never,
    patchRegistry: vi.fn(),
    invalidateAssetRegistry: vi.fn(),
    resolveAssetUrl: vi.fn(async (file: string) => file),
  }), {
    wrapper: ({ children }) => (
      <VideoEditorRuntimeProvider value={runtime}>{children}</VideoEditorRuntimeProvider>
    ),
  });

  const placed = result.current.handleAssetDrop(ASSET_KEY, 'V1', 0, false, false, verifiedDrop(), PLACEHOLDER_ID);
  return { placed, applyEdit, toastError };
}

describe('checked media placement keeps a clashing registry name out of the way', () => {
  it('takes a derived key and leaves the entry already bound to that name untouched', () => {
    const other: AssetRegistryEntry = { file: 'other.png', type: 'image/png' };
    const { placed, applyEdit, toastError } = placeVerifiedDrop({ [ASSET_KEY]: other });

    expect(placed).toBe(true);
    expect(toastError).not.toHaveBeenCalled();
    expect(applyEdit).toHaveBeenCalledTimes(1);
    const [edit, options] = applyEdit.mock.calls[0];
    expect(edit.type).toBe('rows');
    expect(edit.registryOverride.assets[ASSET_KEY]).toBe(other);
    expect(edit.registryOverride.assets[DERIVED_KEY]).toMatchObject({
      media_id: OBJECT_ID,
      type: 'video/webm',
      duration: 2.5,
    });
    const [clipId] = Object.keys(edit.metaUpdates);
    expect(edit.metaUpdates[clipId]).toMatchObject({ asset: DERIVED_KEY, from: 0, to: 2.5, speed: 1 });
    expect(edit.metaDeletes).toEqual([PLACEHOLDER_ID]);
    expect(options.gestureBasis.command.payload.asset.assetKey).toBe(DERIVED_KEY);
  });

  it('keeps looking while the derived name is also bound to other media', () => {
    const other: AssetRegistryEntry = { file: 'other.png', type: 'image/png' };
    const alsoOther: AssetRegistryEntry = { file: 'third.png', type: 'image/png' };
    const { placed, applyEdit } = placeVerifiedDrop({ [ASSET_KEY]: other, [DERIVED_KEY]: alsoOther });

    expect(placed).toBe(true);
    const [edit] = applyEdit.mock.calls[0];
    expect(edit.registryOverride.assets[ASSET_KEY]).toBe(other);
    expect(edit.registryOverride.assets[DERIVED_KEY]).toBe(alsoOther);
    expect(edit.registryOverride.assets[`${DERIVED_KEY}-2`]).toMatchObject({ media_id: OBJECT_ID });
    const [clipId] = Object.keys(edit.metaUpdates);
    expect(edit.metaUpdates[clipId]).toMatchObject({ asset: `${DERIVED_KEY}-2` });
  });
});
