// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { useClipResize, type ClipEdgeResizeSession, type OccurrenceWindowResizeContext } from './useClipResize';
import { computeResizePreview, resolveClipEdgeResizeContext } from './useClipResizeGesture.helpers';
import type { ClipRetimeMode } from '../lib/source-clip-resize';
import { applyClipEdgeMove, type ClipEdgeResizeContext, type ResizeDir } from '../lib/resize-math';
import { configToRows, type TimelineData } from '../lib/timeline-data';
import { getConfigSignature, getStableConfigSignature } from '../lib/config-utils';
import type { TimelineApplyEdit } from './timeline-state-types';
import type { AssetRegistryEntry, TimelineConfig } from '../types';
import type { TimelineAction, TimelineRow } from '../types/timeline-canvas';

type FreeClipInput = {
  id: string;
  at: number;
  hold?: number;
  clipType?: 'hold' | 'media' | 'text' | 'effect-layer';
  trackId?: string;
  asset?: string;
  from?: number;
  to?: number;
  speed?: number;
};

function makeData(opts: {
  groupClipIds: string[];
  groupMode?: 'images' | 'video';
  freeClips?: FreeClipInput[];
  tracks?: NonNullable<TimelineConfig['tracks']>;
  registryAssets?: Record<string, AssetRegistryEntry>;
}): TimelineData {
  const {
    groupClipIds,
    groupMode = 'images',
    freeClips = [],
    tracks = [
      { id: 'V1', kind: 'visual', label: 'V1' },
      { id: 'V2', kind: 'visual', label: 'V2' },
    ],
    registryAssets = {},
  } = opts;

  const config: TimelineConfig = {
    output: { resolution: '1920x1080', fps: 30, file: 'out.mp4' },
    tracks,
    clips: [
      ...groupClipIds.map((id, index) => ({
        id,
        at: index,
        track: 'V1' as const,
        clipType: 'hold' as const,
        hold: 1,
      })),
      ...freeClips.map((clip) => {
        const clipType = clip.clipType ?? 'hold';
        return {
          id: clip.id,
          at: clip.at,
          track: clip.trackId ?? 'V2',
          clipType,
          ...(clipType === 'hold' ? { hold: clip.hold ?? 1 } : {}),
          ...(clipType === 'media'
            ? {
                asset: clip.asset ?? 'asset-video',
                from: clip.from ?? 0,
                to: clip.to ?? 1,
                speed: clip.speed ?? 1,
                ...(clip.hold === undefined ? {} : { hold: clip.hold }),
              }
            : {}),
          ...(clipType === 'text'
            ? {
                hold: clip.hold ?? 1,
                text: { content: 'Text clip' },
              }
            : {}),
          ...(clipType === 'effect-layer' ? { hold: clip.hold ?? 1 } : {}),
        };
      }),
    ],
    pinnedShotGroups: groupClipIds.length > 0
      ? [
          {
            shotId: 'shot-1',
            trackId: 'V1',
            clipIds: [...groupClipIds],
            mode: groupMode,
          },
        ]
      : undefined,
  };

  const rowData = configToRows(config);
  const resolvedConfig = {
    output: { ...config.output },
    tracks: (config.tracks ?? []).map((track) => ({ ...track })),
    clips: config.clips.map((clip) => ({
      ...clip,
      assetEntry: clip.asset
        ? {
            ...registryAssets[clip.asset],
            src: registryAssets[clip.asset]?.file ?? '',
          }
        : undefined,
    })),
    registry: Object.fromEntries(
      Object.entries(registryAssets).map(([assetId, entry]) => [
        assetId,
        { ...entry, src: entry.file },
      ]),
    ),
  };
  return {
    config,
    configVersion: 1,
    registry: { assets: registryAssets },
    resolvedConfig,
    rows: rowData.rows,
    meta: rowData.meta,
    effects: rowData.effects,
    assetMap: Object.fromEntries(Object.entries(registryAssets).map(([assetId, entry]) => [assetId, entry.file])),
    output: { ...config.output },
    tracks: (config.tracks ?? []).map((track) => ({ ...track })),
    clipOrder: rowData.clipOrder,
    signature: getConfigSignature(resolvedConfig),
    stableSignature: getStableConfigSignature(config, { assets: {} }),
  };
}

function buildResolvedFreeSession(
  data: TimelineData,
  rowId: string,
  clipId: string,
  edge: ResizeDir,
  retimeMode?: ClipRetimeMode,
): ClipEdgeResizeSession {
  const resolved = resolveClipEdgeResizeContext(
    data.rows,
    [],
    {},
    rowId,
    clipId,
    edge,
    { current: data },
    undefined,
    retimeMode,
  );
  if (!resolved) {
    throw new Error(`expected resize context for ${clipId}`);
  }

  return {
    pointerId: 1,
    rowId,
    clipId,
    edge,
    cursorOffsetPx: 0,
    initialBoundaryTime: resolved.initialBoundaryTime,
    context: resolved.context,
    siblingTimes: resolved.siblingTimes,
    retimeMode,
  };
}

function getRow(rows: TimelineRow[], rowId: string): TimelineRow {
  const row = rows.find((candidate) => candidate.id === rowId);
  if (!row) {
    throw new Error(`expected row ${rowId}`);
  }
  return row;
}

function getAction(rows: TimelineRow[], rowId: string, actionId: string): TimelineAction {
  const action = getRow(rows, rowId).actions.find((candidate) => candidate.id === actionId);
  if (!action) {
    throw new Error(`expected action ${actionId}`);
  }
  return action;
}

function buildSession(args: {
  rowId: string;
  clipId: string;
  edge: ResizeDir;
  context: ClipEdgeResizeContext;
}): ClipEdgeResizeSession {
  return {
    pointerId: 1,
    rowId: args.rowId,
    clipId: args.clipId,
    edge: args.edge,
    cursorOffsetPx: 0,
    initialBoundaryTime: 0,
    context: args.context,
    siblingTimes: [],
  };
}

function buildGroupContext(
  rows: TimelineRow[],
  rowId: string,
  clipIds: string[],
  draggedClipId: string,
): ClipEdgeResizeContext {
  const groupActions = clipIds.map((clipId) => getAction(rows, rowId, clipId));
  const snapshot = groupActions.map((action) => ({
    clipId: action.id,
    start: action.start,
    end: action.end,
  }));
  const draggedIndex = snapshot.findIndex((child) => child.clipId === draggedClipId);
  return {
    kind: 'group',
    shotId: 'shot-1',
    trackId: rowId,
    draggedClipId,
    draggedIndex,
    groupClipIds: [...clipIds],
    groupChildrenSnapshot: snapshot,
  };
}

function buildFreeContext(
  rows: TimelineRow[],
  rowId: string,
  clipId: string,
): ClipEdgeResizeContext {
  const action = getAction(rows, rowId, clipId);
  return {
    kind: 'free',
    clipId,
    initialStart: action.start,
    initialEnd: action.end,
  };
}

function expectRowBounds(
  rows: TimelineRow[],
  rowId: string,
  clipId: string,
  bounds: { start: number; end: number },
) {
  const action = getAction(rows, rowId, clipId);
  expect(action.start).toBeCloseTo(bounds.start, 5);
  expect(action.end).toBeCloseTo(bounds.end, 5);
}

describe('useClipResize — unified clip-edge commit path', () => {
  it('adds the shot hard stop as a right-edge snap target', () => {
    const data = makeData({
      groupClipIds: [],
      freeClips: [{ id: 'free', at: 1, hold: 1, trackId: 'V2' }],
    });

    const resolved = resolveClipEdgeResizeContext(
      data.rows,
      [],
      {},
      'V2',
      'free',
      'right',
      { current: data },
      4,
    );

    expect(resolved?.siblingTimes).toContain(4);
  });

  it('commits free clip resize from unified updates', () => {
    const data = makeData({
      groupClipIds: ['a', 'b', 'c'],
      freeClips: [{ id: 'free-1', at: 5, hold: 2 }],
    });
    const dataRef = { current: data };
    const applyEdit = vi.fn<Parameters<TimelineApplyEdit>>();

    const { result } = renderHook(() => useClipResize({ dataRef, applyEdit }));

    const row = getRow(data.rows, 'V2');
    const action = getAction(data.rows, 'V2', 'free-1');
    const session = buildSession({
      rowId: 'V2',
      clipId: 'free-1',
      edge: 'right',
      context: buildFreeContext(data.rows, 'V2', 'free-1'),
    });

    act(() => {
      result.current.onActionResizeStart({ action, row, dir: 'right' });
    });
    act(() => {
      result.current.onClipEdgeResizeEnd({
        session,
        updates: applyClipEdgeMove(session.context, session.edge, 7.5).updates,
        cancelled: false,
      });
    });

    expect(applyEdit).toHaveBeenCalledOnce();
    const [mutation] = applyEdit.mock.calls[0];
    if (mutation.type !== 'rows') {
      throw new Error('expected rows mutation');
    }

    expect(mutation.metaUpdates?.['free-1']).toMatchObject({ hold: expect.closeTo(2.5, 5) });
    expectRowBounds(mutation.rows, 'V2', 'free-1', { start: 5, end: 7.5 });
  });

  it('clamps visual-track video resize to the asset duration', () => {
    const data = makeData({
      groupClipIds: [],
      freeClips: [{
        id: 'video-1',
        at: 5,
        clipType: 'media',
        asset: 'asset-video',
        from: 1,
        to: 2,
        speed: 1,
      }],
      registryAssets: {
        'asset-video': { file: 'video.mp4', type: 'video/mp4', duration: 4 },
      },
    });
    const dataRef = { current: data };
    const applyEdit = vi.fn<Parameters<TimelineApplyEdit>>();

    const { result } = renderHook(() => useClipResize({ dataRef, applyEdit }));
    const row = getRow(data.rows, 'V2');
    const action = getAction(data.rows, 'V2', 'video-1');
    const session = buildResolvedFreeSession(data, 'V2', 'video-1', 'right');

    act(() => {
      result.current.onActionResizeStart({ action, row, dir: 'right' });
    });
    act(() => {
      result.current.onClipEdgeResizeEnd({
        session,
        updates: applyClipEdgeMove(session.context, session.edge, 20).updates,
        cancelled: false,
      });
    });

    expect(applyEdit).toHaveBeenCalledOnce();
    const [mutation] = applyEdit.mock.calls[0];
    if (mutation.type !== 'rows') {
      throw new Error('expected rows mutation');
    }

    expectRowBounds(mutation.rows, 'V2', 'video-1', { start: 5, end: 8 });
  });

  it('does not clamp visual-track video resize when asset duration is unknown', () => {
    const data = makeData({
      groupClipIds: [],
      freeClips: [{
        id: 'video-1',
        at: 5,
        clipType: 'media',
        asset: 'asset-video',
        from: 0,
        to: 1,
        speed: 1,
      }],
      registryAssets: {
        'asset-video': { file: 'video.mp4', type: 'video/mp4' },
      },
    });
    const dataRef = { current: data };
    const applyEdit = vi.fn<Parameters<TimelineApplyEdit>>();

    const { result } = renderHook(() => useClipResize({ dataRef, applyEdit }));
    const row = getRow(data.rows, 'V2');
    const action = getAction(data.rows, 'V2', 'video-1');
    const session = buildResolvedFreeSession(data, 'V2', 'video-1', 'right');

    act(() => {
      result.current.onActionResizeStart({ action, row, dir: 'right' });
    });
    act(() => {
      result.current.onClipEdgeResizeEnd({
        session,
        updates: applyClipEdgeMove(session.context, session.edge, 20).updates,
        cancelled: false,
      });
    });

    expect(applyEdit).toHaveBeenCalledOnce();
    const [mutation] = applyEdit.mock.calls[0];
    if (mutation.type !== 'rows') {
      throw new Error('expected rows mutation');
    }

    expectRowBounds(mutation.rows, 'V2', 'video-1', { start: 5, end: 20 });
  });

  it('does not clamp text clips on visual tracks', () => {
    const data = makeData({
      groupClipIds: [],
      freeClips: [{ id: 'text-1', at: 5, clipType: 'text', hold: 1 }],
    });
    const dataRef = { current: data };
    const applyEdit = vi.fn<Parameters<TimelineApplyEdit>>();

    const { result } = renderHook(() => useClipResize({ dataRef, applyEdit }));
    const row = getRow(data.rows, 'V2');
    const action = getAction(data.rows, 'V2', 'text-1');
    const session = buildResolvedFreeSession(data, 'V2', 'text-1', 'right');

    act(() => {
      result.current.onActionResizeStart({ action, row, dir: 'right' });
    });
    act(() => {
      result.current.onClipEdgeResizeEnd({
        session,
        updates: applyClipEdgeMove(session.context, session.edge, 20).updates,
        cancelled: false,
      });
    });

    expect(applyEdit).toHaveBeenCalledOnce();
    const [mutation] = applyEdit.mock.calls[0];
    if (mutation.type !== 'rows') {
      throw new Error('expected rows mutation');
    }

    expectRowBounds(mutation.rows, 'V2', 'text-1', { start: 5, end: 20 });
  });

  it('does not clamp effect-layer clips on visual tracks', () => {
    const data = makeData({
      groupClipIds: [],
      freeClips: [{ id: 'effect-1', at: 5, clipType: 'effect-layer', hold: 1 }],
    });
    const dataRef = { current: data };
    const applyEdit = vi.fn<Parameters<TimelineApplyEdit>>();

    const { result } = renderHook(() => useClipResize({ dataRef, applyEdit }));
    const row = getRow(data.rows, 'V2');
    const action = getAction(data.rows, 'V2', 'effect-1');
    const session = buildResolvedFreeSession(data, 'V2', 'effect-1', 'right');

    act(() => {
      result.current.onActionResizeStart({ action, row, dir: 'right' });
    });
    act(() => {
      result.current.onClipEdgeResizeEnd({
        session,
        updates: applyClipEdgeMove(session.context, session.edge, 20).updates,
        cancelled: false,
      });
    });

    expect(applyEdit).toHaveBeenCalledOnce();
    const [mutation] = applyEdit.mock.calls[0];
    if (mutation.type !== 'rows') {
      throw new Error('expected rows mutation');
    }

    expectRowBounds(mutation.rows, 'V2', 'effect-1', { start: 5, end: 20 });
  });

  it('commits group left-edge resize on first clip, shifting nothing before it', () => {
    const data = makeData({ groupClipIds: ['a', 'b', 'c'] });
    const dataRef = { current: data };
    const applyEdit = vi.fn<Parameters<TimelineApplyEdit>>();

    const { result } = renderHook(() => useClipResize({ dataRef, applyEdit }));

    const row = getRow(data.rows, 'V1');
    const action = getAction(data.rows, 'V1', 'a');
    const session = buildSession({
      rowId: 'V1',
      clipId: 'a',
      edge: 'left',
      context: buildGroupContext(data.rows, 'V1', ['a', 'b', 'c'], 'a'),
    });

    act(() => {
      result.current.onActionResizeStart({ action, row, dir: 'left' });
    });
    act(() => {
      result.current.onClipEdgeResizeEnd({
        session,
        updates: applyClipEdgeMove(session.context, session.edge, -0.5).updates,
        cancelled: false,
      });
    });

    expect(applyEdit).toHaveBeenCalledOnce();
    const [mutation] = applyEdit.mock.calls[0];
    if (mutation.type !== 'rows') {
      throw new Error('expected rows mutation');
    }

    // First clip grows by 0.5 on the left; others unchanged
    expect(mutation.metaUpdates?.a).toMatchObject({ hold: expect.closeTo(1.5, 5) });
    expectRowBounds(mutation.rows, 'V1', 'a', { start: -0.5, end: 1 });
    expectRowBounds(mutation.rows, 'V1', 'b', { start: 1, end: 2 });
    expectRowBounds(mutation.rows, 'V1', 'c', { start: 2, end: 3 });
  });

  it('commits group right-edge resize on last clip, shifting nothing after it', () => {
    const data = makeData({ groupClipIds: ['a', 'b', 'c'] });
    const dataRef = { current: data };
    const applyEdit = vi.fn<Parameters<TimelineApplyEdit>>();

    const { result } = renderHook(() => useClipResize({ dataRef, applyEdit }));

    const row = getRow(data.rows, 'V1');
    const action = getAction(data.rows, 'V1', 'c');
    const session = buildSession({
      rowId: 'V1',
      clipId: 'c',
      edge: 'right',
      context: buildGroupContext(data.rows, 'V1', ['a', 'b', 'c'], 'c'),
    });

    act(() => {
      result.current.onActionResizeStart({ action, row, dir: 'right' });
    });
    act(() => {
      result.current.onClipEdgeResizeEnd({
        session,
        updates: applyClipEdgeMove(session.context, session.edge, 3.5).updates,
        cancelled: false,
      });
    });

    expect(applyEdit).toHaveBeenCalledOnce();
    const [mutation] = applyEdit.mock.calls[0];
    if (mutation.type !== 'rows') {
      throw new Error('expected rows mutation');
    }

    // Last clip grows by 0.5 on the right; others unchanged
    expect(mutation.metaUpdates?.c).toMatchObject({ hold: expect.closeTo(1.5, 5) });
    expectRowBounds(mutation.rows, 'V1', 'a', { start: 0, end: 1 });
    expectRowBounds(mutation.rows, 'V1', 'b', { start: 1, end: 2 });
    expectRowBounds(mutation.rows, 'V1', 'c', { start: 2, end: 3.5 });
  });

  it('commits group right-edge resize for middle clip, pushing subsequent clips', () => {
    const data = makeData({ groupClipIds: ['a', 'b', 'c'] });
    const dataRef = { current: data };
    const applyEdit = vi.fn<Parameters<TimelineApplyEdit>>();

    const { result } = renderHook(() => useClipResize({ dataRef, applyEdit }));

    const row = getRow(data.rows, 'V1');
    const action = getAction(data.rows, 'V1', 'b');
    const session = buildSession({
      rowId: 'V1',
      clipId: 'b',
      edge: 'right',
      context: buildGroupContext(data.rows, 'V1', ['a', 'b', 'c'], 'b'),
    });

    act(() => {
      result.current.onActionResizeStart({ action, row, dir: 'right' });
    });
    act(() => {
      result.current.onClipEdgeResizeEnd({
        session,
        updates: applyClipEdgeMove(session.context, session.edge, 2.3).updates,
        cancelled: false,
      });
    });

    expect(applyEdit).toHaveBeenCalledOnce();
    const [mutation] = applyEdit.mock.calls[0];
    if (mutation.type !== 'rows') {
      throw new Error('expected rows mutation');
    }

    expect(mutation.metaUpdates?.b).toMatchObject({ hold: expect.closeTo(1.3, 5) });
    expect(mutation.metaUpdates?.c).toMatchObject({ hold: expect.closeTo(1, 5) });
    expectRowBounds(mutation.rows, 'V1', 'a', { start: 0, end: 1 });
    expectRowBounds(mutation.rows, 'V1', 'b', { start: 1, end: 2.3 });
    expectRowBounds(mutation.rows, 'V1', 'c', { start: 2.3, end: 3.3 });
  });

  it('commits group left-edge resize for middle clip, pushing preceding clips', () => {
    const data = makeData({ groupClipIds: ['a', 'b', 'c'] });
    const dataRef = { current: data };
    const applyEdit = vi.fn<Parameters<TimelineApplyEdit>>();

    const { result } = renderHook(() => useClipResize({ dataRef, applyEdit }));

    const row = getRow(data.rows, 'V1');
    const action = getAction(data.rows, 'V1', 'b');
    const session = buildSession({
      rowId: 'V1',
      clipId: 'b',
      edge: 'left',
      context: buildGroupContext(data.rows, 'V1', ['a', 'b', 'c'], 'b'),
    });

    act(() => {
      result.current.onActionResizeStart({ action, row, dir: 'left' });
    });
    act(() => {
      result.current.onClipEdgeResizeEnd({
        session,
        updates: applyClipEdgeMove(session.context, session.edge, 0.7).updates,
        cancelled: false,
      });
    });

    expect(applyEdit).toHaveBeenCalledOnce();
    const [mutation] = applyEdit.mock.calls[0];
    if (mutation.type !== 'rows') {
      throw new Error('expected rows mutation');
    }

    expect(mutation.metaUpdates?.a).toMatchObject({ hold: expect.closeTo(1, 5) });
    expect(mutation.metaUpdates?.b).toMatchObject({ hold: expect.closeTo(1.3, 5) });
    expectRowBounds(mutation.rows, 'V1', 'a', { start: -0.3, end: 0.7 });
    expectRowBounds(mutation.rows, 'V1', 'b', { start: 0.7, end: 2 });
    expectRowBounds(mutation.rows, 'V1', 'c', { start: 2, end: 3 });
  });
});

describe('useClipResize — naming a single-clip trim for the local save', () => {
  function resizeFree(data: TimelineData, clipId: string, edge: ResizeDir, boundary: number, retimeMode?: ClipRetimeMode) {
    const dataRef = { current: data };
    const applyEdit = vi.fn<Parameters<TimelineApplyEdit>>();
    const { result } = renderHook(() => useClipResize({ dataRef, applyEdit }));
    const row = getRow(data.rows, 'V2');
    const action = getAction(data.rows, 'V2', clipId);
    const session = buildResolvedFreeSession(data, 'V2', clipId, edge, retimeMode);
    act(() => { result.current.onActionResizeStart({ action, row, dir: edge }); });
    act(() => {
      result.current.onClipEdgeResizeEnd({
        session,
        updates: applyClipEdgeMove(session.context, session.edge, boundary).updates,
        cancelled: false,
      });
    });
    return applyEdit;
  }

  it('names a hold clip resize as a trim of that clip with only its timing patch', () => {
    const data = makeData({ groupClipIds: [], freeClips: [{ id: 'free-1', at: 5, hold: 2 }] });
    const applyEdit = resizeFree(data, 'free-1', 'right', 7.5);
    expect(applyEdit).toHaveBeenCalledOnce();
    const options = applyEdit.mock.calls[0][1];
    expect(options?.gestureBasis).toEqual({
      kind: 'trim', clipId: 'free-1', patch: { hold: expect.closeTo(2.5, 5) },
      config: data.config, registry: data.registry,
    });
  });

  it('trims the source start without changing the speed or source end', () => {
    const data = makeData({
      groupClipIds: [],
      freeClips: [{ id: 'video-1', at: 5, clipType: 'media', asset: 'asset-video', from: 0, to: 4, speed: 1 }],
      registryAssets: { 'asset-video': { file: 'video.mp4', type: 'video/mp4' } },
    });
    const applyEdit = resizeFree(data, 'video-1', 'left', 6);
    const basis = applyEdit.mock.calls[0][1]?.gestureBasis;
    expect(basis).toMatchObject({ kind: 'trim', clipId: 'video-1' });
    const patch = (basis as { patch: Record<string, unknown> }).patch;
    expect(patch).toEqual({ from: 1, to: 4 });
  });

  it('keeps a legacy video hold in source seconds while trimming at half speed', () => {
    const data = makeData({
      groupClipIds: [],
      freeClips: [{ id: 'video-1', at: 5, clipType: 'media', from: 0, to: 2, hold: 2, speed: 0.5 }],
      registryAssets: { 'asset-video': { type: 'video/mp4', duration: 2 } },
    });
    const applyEdit = resizeFree(data, 'video-1', 'left', 6);
    expect(applyEdit.mock.calls[0][1]?.gestureBasis).toMatchObject({
      patch: { from: 0.5, to: 2, hold: 1.5 },
    });
    const session = buildResolvedFreeSession(data, 'V2', 'video-1', 'left');
    const preview = computeResizePreview(session, 400, x => x / 100, 100, 0.05);
    expect(preview.updates[0]).toMatchObject({ start: 5, end: 9 });
    expect(preview.sourceLimitExceeded).toBe(true);
    expect(resizeFree(data, 'video-1', 'left', 4)).not.toHaveBeenCalled();
  });

  it('extends the right source edge at the same rate and stops at the next clip', () => {
    const data = makeData({
      groupClipIds: [],
      freeClips: [
        { id: 'video-1', at: 5, clipType: 'media', from: 0, to: 2, hold: 2, speed: 0.5 },
        { id: 'neighbor', at: 10, hold: 1 },
      ],
      registryAssets: { 'asset-video': { type: 'video/mp4', duration: 4 } },
    });
    const applyEdit = resizeFree(data, 'video-1', 'right', 12);
    const [mutation, options] = applyEdit.mock.calls[0];
    if (mutation.type !== 'rows') throw new Error('expected rows mutation');
    expectRowBounds(mutation.rows, 'V2', 'video-1', { start: 5, end: 10 });
    expectRowBounds(mutation.rows, 'V2', 'neighbor', { start: 10, end: 11 });
    expect(options?.gestureBasis).toMatchObject({ patch: { from: 0, to: 2.5, hold: 2.5 } });
  });

  it('moves the in-point by only the dragged amount when a legacy hold plays part of the authored source range', () => {
    const data = makeData({
      groupClipIds: [],
      freeClips: [{ id: 'video-1', at: 5, clipType: 'media', from: 0, to: 4, hold: 2 }],
      registryAssets: { 'asset-video': { type: 'video/mp4', duration: 4 } },
    });
    const trim = resizeFree(data, 'video-1', 'left', 6);
    expect(trim.mock.calls[0][1]?.gestureBasis).toMatchObject({ patch: { from: 1, to: 4, hold: 1 } });
    const retime = resizeFree(data, 'video-1', 'left', 4, { clipId: 'video-1', minimumDuration: 2, maximumSpeed: 1 });
    expect(retime.mock.calls[0][1]?.gestureBasis).toMatchObject({ patch: { from: 0, to: 4, hold: 2, speed: 2 / 3 } });
  });

  it.each([undefined, 7])('keeps resize within the readable source of a legacy clip with hold %s', (hold) => {
    const clip = { id: 'video-1', at: 5, clipType: 'media' as const, from: 1, to: 8, hold };
    const data = makeData({
      groupClipIds: [],
      freeClips: [clip],
      registryAssets: { 'asset-video': { type: 'video/mp4', duration: 5 } },
    });

    const trim = resizeFree(data, clip.id, 'left', 8);
    expect(trim.mock.calls[0][1]?.gestureBasis).toMatchObject({
      patch: { from: 1, to: 5, ...(hold === undefined ? {} : { hold: 4 }) },
    });

    const retime = resizeFree(data, clip.id, 'right', 14, { clipId: clip.id, minimumDuration: 7, maximumSpeed: 1 });
    expect(retime.mock.calls[0][1]?.gestureBasis).toMatchObject({
      patch: { from: 1, to: 5, speed: 4 / 9, ...(hold === undefined ? {} : { hold: 4 }) },
    });
  });

  it('retimes a fixed source range and restores the entry rate across separate drags', () => {
    const assets = { 'asset-video': { type: 'video/mp4', duration: 2 } };
    const original = { id: 'video-1', at: 5, clipType: 'media' as const, from: 0, to: 2, hold: 2, speed: 0.5 };
    const retimeMode = { clipId: original.id, minimumDuration: 4, maximumSpeed: 0.5 };
    const data = makeData({ groupClipIds: [], freeClips: [original], registryAssets: assets });
    const extend = resizeFree(data, original.id, 'left', 4, retimeMode);
    expect(extend.mock.calls[0][1]?.gestureBasis).toMatchObject({ patch: { from: 0, to: 2, hold: 2, speed: 0.4 } });

    const extended = makeData({
      groupClipIds: [],
      freeClips: [{ ...original, at: 4, speed: 0.4 }],
      registryAssets: assets,
    });
    const restore = resizeFree(extended, original.id, 'left', 7, retimeMode);
    const [mutation, options] = restore.mock.calls[0];
    if (mutation.type !== 'rows') throw new Error('expected rows mutation');
    expectRowBounds(mutation.rows, 'V2', original.id, { start: 5, end: 9 });
    expect(options?.gestureBasis).toMatchObject({ patch: { from: 0, to: 2, hold: 2, speed: 0.5 } });
  });

  it('does not name a trim for a group (shot) resize', () => {
    const data = makeData({ groupClipIds: ['a', 'b', 'c'] });
    const dataRef = { current: data };
    const applyEdit = vi.fn<Parameters<TimelineApplyEdit>>();
    const { result } = renderHook(() => useClipResize({ dataRef, applyEdit }));
    const session = buildSession({ rowId: 'V1', clipId: 'c', edge: 'right', context: buildGroupContext(data.rows, 'V1', ['a', 'b', 'c'], 'c') });
    act(() => { result.current.onActionResizeStart({ action: getAction(data.rows, 'V1', 'c'), row: getRow(data.rows, 'V1'), dir: 'right' }); });
    act(() => {
      result.current.onClipEdgeResizeEnd({
        session, updates: applyClipEdgeMove(session.context, session.edge, 3.5).updates, cancelled: false,
      });
    });
    expect(applyEdit).toHaveBeenCalledOnce();
    expect(applyEdit.mock.calls[0][1]?.gestureBasis).toBeUndefined();
  });
});

describe('useClipResize — occurrence end edge (SWN-4 occurrence-window basis)', () => {
  const FPS = 24;
  function occurrenceData(): TimelineData {
    const config: TimelineConfig = {
      output: { resolution: '1920x1080', fps: FPS, file: 'out.mp4' },
      tracks: [{ id: 'v1', kind: 'visual', label: 'Video' }, { id: 'v2', kind: 'visual', label: 'Spare' }],
      clips: [
        ...['u1', 'u2'].map((id, index) => ({
          id: `${id}:alpha-video`, track: 'v1', clipType: 'hold' as const, at: index * 3, hold: 3,
          app: { canonical: { occurrenceId: id, rawClipId: 'alpha-video', clipRef: `occurrence:${id}/clip:alpha-video` } },
        })),
        { id: 'parent-clip', track: 'v2', clipType: 'hold' as const, at: 0, hold: 2 },
      ],
    };
    const rowData = configToRows(config);
    return {
      config, configVersion: 1, registry: { assets: {} }, resolvedConfig: { ...config, registry: {} },
      rows: rowData.rows, meta: rowData.meta, effects: rowData.effects, assetMap: {}, output: config.output,
      tracks: config.tracks ?? [], clipOrder: rowData.clipOrder, signature: '', stableSignature: '',
    } as unknown as TimelineData;
  }
  const occurrenceSession = (occurrenceId: string, clipId: string, index: number): ClipEdgeResizeSession => {
    const context: OccurrenceWindowResizeContext = {
      kind: 'occurrence', occurrenceId, trackId: 'v1', clipId,
      initialStart: index * 3, initialEnd: index * 3 + 3, initialDurationMs: 3000, fps: FPS,
    };
    return { pointerId: 1, rowId: 'v1', clipId, edge: 'right', cursorOffsetPx: 0,
      initialBoundaryTime: context.initialEnd, context, siblingTimes: [] };
  };
  function endOccurrenceResize(session: ClipEdgeResizeSession, end: number, cancelled = false) {
    const data = occurrenceData();
    const applyEdit = vi.fn<Parameters<TimelineApplyEdit>>();
    const { result } = renderHook(() => useClipResize({ dataRef: { current: data }, applyEdit }));
    const start = (session.context as OccurrenceWindowResizeContext).initialStart;
    act(() => {
      result.current.onClipEdgeResizeEnd({ session, updates: [{ clipId: session.clipId, start, end }], cancelled });
    });
    return { applyEdit, data };
  }

  it("u2's end 12 frames left calls applyEdit once with { kind: 'occurrence-window', occurrenceId: 'u2', durationMs: 2500 } and the clip id", () => {
    const { applyEdit, data } = endOccurrenceResize(occurrenceSession('u2', 'u2:alpha-video', 1), 6 - 12 / FPS);
    expect(applyEdit).toHaveBeenCalledOnce();
    const [mutation, options] = applyEdit.mock.calls[0];
    expect(options?.gestureBasis).toEqual({
      kind: 'occurrence-window', occurrenceId: 'u2', durationMs: 2500, clipId: 'u2:alpha-video',
      config: data.config, registry: data.registry,
    });
    expect(options?.transactionId).toEqual(expect.any(String));
    // No clip moves: the edit carries the timeline's own groups and nothing else.
    expect(mutation).toEqual({ type: 'pinnedShotGroups', pinnedShotGroups: [] });
  });

  it('snaps the end to a whole frame before naming whole milliseconds', () => {
    const { applyEdit } = endOccurrenceResize(occurrenceSession('u2', 'u2:alpha-video', 1), 5.5 + 0.3 / FPS);
    expect(applyEdit.mock.calls[0][1]?.gestureBasis).toMatchObject({ durationMs: 2500 });
    const oneFrame = endOccurrenceResize(occurrenceSession('u2', 'u2:alpha-video', 1), 3 + 1 / FPS);
    expect(oneFrame.applyEdit.mock.calls[0][1]?.gestureBasis).toMatchObject({ durationMs: 42 });
  });

  it.each([
    ['a cancelled drag', 5.5, true],
    ['a drag right past the window', 6.5, false],
    ['an unchanged end', 6, false],
    ['an end within half a frame of the current end', 6 - 0.4 / FPS, false],
    ['an end at the start (zero length)', 3, false],
    ['an end before the start', 2, false],
  ])('%s calls nothing', (_name, end, cancelled) => {
    const { applyEdit } = endOccurrenceResize(occurrenceSession('u2', 'u2:alpha-video', 1), end, cancelled);
    expect(applyEdit).not.toHaveBeenCalled();
  });

  it("never sends u2's window for u1's member clip, nor for a clip that belongs to no occurrence", () => {
    expect(endOccurrenceResize(occurrenceSession('u2', 'u1:alpha-video', 1), 5.5).applyEdit).not.toHaveBeenCalled();
    expect(endOccurrenceResize(occurrenceSession('u2', 'parent-clip', 1), 5.5).applyEdit).not.toHaveBeenCalled();
    const u1 = endOccurrenceResize(occurrenceSession('u1', 'u1:alpha-video', 0), 2.5).applyEdit;
    expect(u1).toHaveBeenCalledOnce();
    expect(u1.mock.calls[0][1]?.gestureBasis).toMatchObject({ kind: 'occurrence-window', occurrenceId: 'u1', durationMs: 2500, clipId: 'u1:alpha-video' });
  });

  it('the preview clamps an occurrence end to the current window and one frame', () => {
    const session = occurrenceSession('u2', 'u2:alpha-video', 1);
    const at = (seconds: number) => computeResizePreview(session, seconds * 100, (pixel) => pixel / 100, 100, 1 / FPS);
    expect(at(5.5).updates).toEqual([{ clipId: 'u2:alpha-video', start: 3, end: 5.5 }]);
    expect(at(7).updates[0].end).toBe(6);
    expect(at(0).updates[0].end).toBeCloseTo(3 + 1 / FPS, 9);
    // Only the occurrence frame previews; no member clip geometry changes.
    expect(at(5.5).overrides).toEqual({ 'u2:v1': { start: 3, end: 5.5 } });
  });
});
