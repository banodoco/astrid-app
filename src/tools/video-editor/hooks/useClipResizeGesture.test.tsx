// @vitest-environment jsdom
import { useRef, type MutableRefObject } from 'react';
import { act, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { configToRows, type TimelineData } from '@/tools/video-editor/lib/timeline-data.ts';
import type { TimelineConfig } from '@/tools/video-editor/types/index.ts';
import type { ClipEdgeResizeSession } from '@/tools/video-editor/hooks/useClipResize.ts';
import { useClipResizeGesture } from './useClipResizeGesture.ts';
import { computeResizePreview } from './useClipResizeGesture.helpers.ts';
import { useClipResize, type ClipEdgeResizeEndTarget } from './useClipResize.ts';
import type { TimelineApplyEdit } from './timeline-state-types.ts';
import type { ShotGroup } from './useShotGroups.ts';
import type { TimelineGestureOwner } from '@/tools/video-editor/lib/mobile-interaction-model.ts';
import { createInteractionState, type InteractionStateRef } from '@/tools/video-editor/lib/interaction-state.ts';
import { ShotGroupBorders, type PositionedShotGroup } from '@/tools/video-editor/components/TimelineEditor/ShotGroupOverlay.tsx';

const config: TimelineConfig = {
  output: { resolution: '1920x1080', fps: 30, file: 'out.mp4' },
  tracks: [{ id: 'V2', kind: 'visual', label: 'V2' }],
  clips: [{ id: 'clip', track: 'V2', clipType: 'media', at: 1, from: 0, to: 1, asset: 'asset' }],
};
const rowData = configToRows(config);
const modalitySpy = vi.fn(() => 'mouse' as const);
const data = {
  config,
  configVersion: 1,
  registry: { assets: { asset: { file: 'clip.mp4', type: 'video/mp4', duration: 20 } } },
  resolvedConfig: { ...config, registry: { asset: { duration: 20 } } },
  rows: rowData.rows,
  meta: rowData.meta,
  effects: rowData.effects,
  assetMap: { asset: 'clip.mp4' },
  output: config.output,
  tracks: config.tracks ?? [],
  clipOrder: rowData.clipOrder,
  signature: '',
  stableSignature: '',
} as unknown as TimelineData;

function ResizeSurface({
  hardDurationSeconds,
  onSessionRef,
}: {
  hardDurationSeconds: number;
  onSessionRef: (ref: MutableRefObject<ClipEdgeResizeSession | null>) => void;
}) {
  const wrapperRef = useRef<HTMLDivElement>(null);
  const dataRef = useRef<TimelineData | null>(data);
  dataRef.current = data;
  const gesture = useClipResizeGesture({
    timelineWrapperRef: wrapperRef,
    dataRef,
    rows: data.rows,
    shotGroups: [],
    gestureOwner: 'none',
    setGestureOwner: vi.fn(),
    setInputModalityFromPointerType: modalitySpy,
    timeToPixel: (time) => time * 100,
    pixelToTime: (pixel) => pixel / 100,
    pixelsPerSecond: 100,
    minDuration: 1 / 30,
    hardDurationSeconds,
  });
  onSessionRef(gesture.resizeSessionRef);
  return (
    <div ref={wrapperRef}>
      <button
        type="button"
        data-resize-edge="right"
        data-clip-id="clip"
        data-row-id="V2"
        onPointerDown={() => undefined}
      >Resize</button>
    </div>
  );
}

describe('useClipResizeGesture live hard boundary', () => {
  it('uses a tighter and then expanded boundary when each gesture starts without remounting', () => {
    let sessionRef: MutableRefObject<ClipEdgeResizeSession | null> | undefined;
    const onSessionRef = (ref: MutableRefObject<ClipEdgeResizeSession | null>) => { sessionRef = ref; };
    const { rerender } = render(<ResizeSurface hardDurationSeconds={8} onSessionRef={onSessionRef} />);
    const startResize = () => act(() => {
      screen.getByRole('button', { name: 'Resize' }).dispatchEvent(new MouseEvent('pointerdown', {
        bubbles: true, button: 0, clientX: 200,
      }));
    });

    rerender(<ResizeSurface hardDurationSeconds={4} onSessionRef={onSessionRef} />);
    startResize();
    expect(modalitySpy).toHaveBeenCalled();
    expect(sessionRef?.current).toMatchObject({
      context: expect.objectContaining({ maxEnd: 4 }),
      siblingTimes: expect.arrayContaining([4]),
    });
    expect(computeResizePreview(sessionRef!.current!, 1000, (pixel) => pixel / 100, 100, 1 / 30)
      .updates[0]?.end).toBe(4);
    act(() => { window.dispatchEvent(new MouseEvent('pointercancel', { bubbles: true })); });

    rerender(<ResizeSurface hardDurationSeconds={9} onSessionRef={onSessionRef} />);
    startResize();
    expect(sessionRef?.current).toMatchObject({
      context: expect.objectContaining({ maxEnd: 9 }),
      siblingTimes: expect.arrayContaining([9]),
    });
    expect(computeResizePreview(sessionRef!.current!, 1500, (pixel) => pixel / 100, 100, 1 / 30)
      .updates[0]?.end).toBe(9);
  });
});

describe('useClipResizeGesture occurrence end edge', () => {
  // 24 fps, 240 px per second: one frame is 10 px. u1 is [0, 3) s, u2 is [3, 6) s on v1.
  const FPS = 24;
  const PPS = 240;
  const occurrenceConfig: TimelineConfig = {
    output: { resolution: '1920x1080', fps: FPS, file: 'out.mp4' },
    tracks: [{ id: 'v1', kind: 'visual', label: 'Video' }],
    clips: ['u1', 'u2'].map((id, index) => ({
      id: `${id}:alpha-video`, track: 'v1', clipType: 'hold' as const, at: index * 3, hold: 3,
      app: { canonical: { occurrenceId: id, rawClipId: 'alpha-video', clipRef: `occurrence:${id}/clip:alpha-video` } },
    })),
  };
  const occurrenceRows = configToRows(occurrenceConfig);
  const occurrenceData = {
    config: occurrenceConfig, configVersion: 1, registry: { assets: {} },
    resolvedConfig: { ...occurrenceConfig, registry: {} },
    rows: occurrenceRows.rows, meta: occurrenceRows.meta, effects: occurrenceRows.effects, assetMap: {},
    output: occurrenceConfig.output, tracks: occurrenceConfig.tracks ?? [], clipOrder: occurrenceRows.clipOrder,
    signature: '', stableSignature: '',
  } as unknown as TimelineData;
  const shotGroupOf = (id: string, index: number): ShotGroup => ({
    shotId: `shot-${id}`, shotName: `Shot ${id}`, rowId: 'v1', rowIndex: 0, start: index * 3, end: index * 3 + 3,
    clipIds: [`${id}:alpha-video`], children: [{ clipId: `${id}:alpha-video`, offset: 0, duration: 3 }],
    color: '#a855f7', poolGenerationIds: [], variantIdsByGenerationId: {},
    canonicalIdentity: {
      projectId: 'p', occurrenceId: id, parentDocumentId: 't', shotId: `shot-${id}`, revisionId: `rev-${id}`,
      ordinal: index, atMs: index * 3000, durationMs: 3000, stableDeepLink: 'x', outputIdentity: 'y', trackId: 'v1', revision: {},
    },
  });
  const shotGroups = [shotGroupOf('u1', 0), shotGroupOf('u2', 1)];
  const positioned: PositionedShotGroup[] = shotGroups.map((group) => ({
    key: group.canonicalIdentity!.occurrenceId, shotId: group.shotId, shotName: group.shotName, clipIds: group.clipIds,
    start: group.start, end: group.end!, rowId: group.rowId, color: group.color, hasFinalVideo: false, hasStaleVideo: false,
    hasActiveTask: false, left: group.start * PPS, top: 0, width: (group.end! - group.start) * PPS, height: 30,
    canonicalIdentity: group.canonicalIdentity,
  }));

  function OccurrenceSurface({ gestureOwner, setGestureOwner, applyEdit, onEnd, onSelectClips, interactionStateRef }: {
    gestureOwner: TimelineGestureOwner;
    setGestureOwner: (owner: TimelineGestureOwner) => void;
    applyEdit: TimelineApplyEdit;
    onEnd: (target: ClipEdgeResizeEndTarget) => void;
    onSelectClips: (clipIds: string[]) => void;
    interactionStateRef: InteractionStateRef;
  }) {
    const wrapperRef = useRef<HTMLDivElement>(null);
    const dataRef = useRef<TimelineData | null>(occurrenceData);
    const resize = useClipResize({ dataRef, applyEdit });
    const onClipEdgeResizeEnd = (target: ClipEdgeResizeEndTarget) => { onEnd(target); resize.onClipEdgeResizeEnd(target); };
    useClipResizeGesture({
      timelineWrapperRef: wrapperRef, dataRef, rows: occurrenceData.rows, shotGroups,
      gestureOwner, setGestureOwner, onActionResizeStart: resize.onActionResizeStart, onClipEdgeResizeEnd, onSelectClips,
      interactionStateRef, setInputModalityFromPointerType: modalitySpy,
      timeToPixel: (time) => time * PPS, pixelToTime: (pixel) => pixel / PPS, pixelsPerSecond: PPS, minDuration: 1 / FPS,
    });
    return <div ref={wrapperRef}><ShotGroupBorders positionedShotGroups={positioned} hidden={false} onClipEdgeResizeEnd={onClipEdgeResizeEnd} /></div>;
  }

  function mount(gestureOwner: TimelineGestureOwner = 'none') {
    const applyEdit = vi.fn<Parameters<TimelineApplyEdit>>();
    const onEnd = vi.fn<[ClipEdgeResizeEndTarget]>();
    const onSelectClips = vi.fn();
    const setGestureOwner = vi.fn();
    const interactionStateRef: InteractionStateRef = { current: createInteractionState() };
    const view = render(<OccurrenceSurface gestureOwner={gestureOwner} setGestureOwner={setGestureOwner} applyEdit={applyEdit}
      onEnd={onEnd} onSelectClips={onSelectClips} interactionStateRef={interactionStateRef} />);
    const handle = (id: string) => view.container.querySelector<HTMLElement>(`[data-occurrence-window="${id}"]`)!;
    const pointer = (type: string, target: EventTarget, clientX: number) => act(() => {
      target.dispatchEvent(new MouseEvent(type, { bubbles: true, button: 0, clientX }));
    });
    return { applyEdit, onEnd, onSelectClips, setGestureOwner, interactionStateRef, handle, pointer };
  }

  it("dragging u2's end edge 12 frames left calls applyEdit once with the occurrence window", () => {
    const view = mount();
    view.pointer('pointerdown', view.handle('u2'), 6 * PPS);
    view.pointer('pointermove', window, 6 * PPS - 60);
    expect(view.interactionStateRef.current.resize).toBe(true);
    expect(view.setGestureOwner).toHaveBeenLastCalledWith('trim');
    view.pointer('pointermove', window, 6 * PPS - 120);
    view.pointer('pointerup', window, 6 * PPS - 120);

    expect(view.onEnd).toHaveBeenCalledOnce();
    expect(view.onEnd.mock.calls[0][0]).toMatchObject({
      cancelled: false,
      session: { clipId: 'u2:alpha-video', rowId: 'v1', edge: 'right',
        context: { kind: 'occurrence', occurrenceId: 'u2', clipId: 'u2:alpha-video', initialStart: 3, initialEnd: 6, initialDurationMs: 3000, fps: FPS } },
      updates: [{ clipId: 'u2:alpha-video', start: 3, end: 5.5 }],
    });
    expect(view.applyEdit).toHaveBeenCalledOnce();
    const [mutation, options] = view.applyEdit.mock.calls[0];
    expect(mutation.type).toBe('pinnedShotGroups');
    expect(options?.gestureBasis).toMatchObject({ kind: 'occurrence-window', occurrenceId: 'u2', durationMs: 2500, clipId: 'u2:alpha-video' });
    expect(view.interactionStateRef.current.resize).toBe(false);
    expect(view.setGestureOwner).toHaveBeenLastCalledWith('none');
    expect(view.onSelectClips).not.toHaveBeenCalled();
  });

  it.each([
    ['Escape', () => act(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); })],
    ['pointercancel', () => act(() => { window.dispatchEvent(new MouseEvent('pointercancel', { bubbles: true })); })],
  ])('%s mid-drag ends the session cancelled and calls nothing', (_name, cancel) => {
    const view = mount();
    view.pointer('pointerdown', view.handle('u2'), 6 * PPS);
    view.pointer('pointermove', window, 6 * PPS - 120);
    cancel();
    view.pointer('pointerup', window, 6 * PPS - 120);
    expect(view.onEnd).toHaveBeenCalledOnce();
    expect(view.onEnd.mock.calls[0][0].cancelled).toBe(true);
    expect(view.applyEdit).not.toHaveBeenCalled();
    expect(view.interactionStateRef.current.resize).toBe(false);
    expect(view.setGestureOwner).toHaveBeenLastCalledWith('none');
  });

  it('dragging right past the window, or not moving at all, calls nothing; dragging to the start keeps one frame', () => {
    const view = mount();
    view.pointer('pointerdown', view.handle('u2'), 6 * PPS);
    view.pointer('pointermove', window, 8 * PPS);
    view.pointer('pointerup', window, 8 * PPS);
    expect(view.onEnd.mock.calls[0][0].updates).toEqual([{ clipId: 'u2:alpha-video', start: 3, end: 6 }]);
    expect(view.applyEdit).not.toHaveBeenCalled();

    // A press and release with no drag is neither a resize nor a selection.
    view.pointer('pointerdown', view.handle('u2'), 6 * PPS);
    view.pointer('pointerup', window, 6 * PPS);
    expect(view.onEnd).toHaveBeenCalledOnce();
    expect(view.onSelectClips).not.toHaveBeenCalled();

    view.pointer('pointerdown', view.handle('u2'), 6 * PPS);
    view.pointer('pointermove', window, 0);
    view.pointer('pointerup', window, 0);
    expect(view.onEnd.mock.calls[1][0].updates[0].end).toBeCloseTo(3 + 1 / FPS, 9);
    expect(view.applyEdit).toHaveBeenCalledOnce();
    expect(view.applyEdit.mock.calls[0][1]?.gestureBasis).toMatchObject({ occurrenceId: 'u2', durationMs: 42 });
  });

  it("u1's handle never addresses u2", () => {
    const view = mount();
    view.pointer('pointerdown', view.handle('u1'), 3 * PPS);
    view.pointer('pointermove', window, 3 * PPS - 120);
    view.pointer('pointerup', window, 3 * PPS - 120);
    expect(view.onEnd.mock.calls[0][0].session.context).toMatchObject({ kind: 'occurrence', occurrenceId: 'u1', clipId: 'u1:alpha-video' });
    expect(view.applyEdit).toHaveBeenCalledOnce();
    const basis = view.applyEdit.mock.calls[0][1]?.gestureBasis;
    expect(basis).toMatchObject({ kind: 'occurrence-window', occurrenceId: 'u1', durationMs: 2500, clipId: 'u1:alpha-video' });
    expect(JSON.stringify({ ...basis, config: undefined, registry: undefined })).not.toContain('u2');
  });

  it('yields to a concurrent group drag that already owns the pointer gesture', () => {
    const view = mount('clip');
    view.pointer('pointerdown', view.handle('u2'), 6 * PPS);
    view.pointer('pointermove', window, 6 * PPS - 120);
    view.pointer('pointerup', window, 6 * PPS - 120);
    expect(view.setGestureOwner).not.toHaveBeenCalled();
    expect(view.interactionStateRef.current.resize).toBe(false);
    expect(view.onEnd).not.toHaveBeenCalled();
    expect(view.applyEdit).not.toHaveBeenCalled();
  });
});
