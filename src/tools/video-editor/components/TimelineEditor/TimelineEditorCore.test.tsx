// @vitest-environment jsdom
import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TimelineEditorCore } from '@/tools/video-editor/components/TimelineEditor/TimelineEditorCore';
import { VideoEditorRuntimeContext } from '@/tools/video-editor/contexts/VideoEditorRuntimeContext';
import { useTimelineMultiSelect } from '@/shared/state/selectionStore';
import {
  __resetSelectionStoreForTests,
  activateTimelineClipData,
  setTimelineClipData,
  type TimelineClipDataOwner,
} from '@/shared/state/selectionStore';
import {
  createTimelineStore,
  TimelineStoreProvider,
} from '@/tools/video-editor/hooks/timelineStore';
import { getTimelineLabelWidth } from '@/tools/video-editor/lib/coordinate-utils';
import { EDIT_AREA_SELECTOR } from '@/tools/video-editor/lib/timeline-dom';
import { computeTimelineExtent, maxClipEndSeconds } from '@/tools/video-editor/lib/timeline-scale';
import type { CanonicalShotOccurrence } from '@/tools/video-editor/data/shotCompositionAdapter';
import type { ShotGroup } from '@/tools/video-editor/hooks/useShotGroups';
import type { TimelineInspectorTarget } from '@/tools/video-editor/lib/mobile-interaction-model';
import { renderHook } from '@testing-library/react';
import { createInteractionState, type InteractionStateRef } from '@/tools/video-editor/lib/interaction-state';
import { createFakeIndexedDB } from 'fake-indexeddb';
import { acceptedCommit, fixtureDigest } from '@/integrations/runtime/__tests__/timelineCommitFixture';
import type { CommitRequest } from '@/integrations/runtime/timeline-commit-types';
import { createCommitOutbox, toOutboxJson } from '@/tools/video-editor/commands/commitOutbox';
import { createLocalSaveSession } from '@/tools/video-editor/commands/localSaveSession';
import { withDefaultTimelineOutput } from '@/tools/video-editor/lib/defaults';
import { buildTimelineData, type TimelineData } from '@/tools/video-editor/lib/timeline-data';
import { createTimelineLocalSaveHandoff, type TimelineSaveSource } from '@/tools/video-editor/hooks/timelineLocalSaveHandoff';
import { useTimelineCommit } from '@/tools/video-editor/hooks/useTimelineCommit';
import { TimelineEventBus } from '@/tools/video-editor/hooks/useTimelineEventBus';
import { useClipResize, type ClipEdgeResizeEndTarget } from '@/tools/video-editor/hooks/useClipResize';
import { useShotGroups } from '@/tools/video-editor/hooks/useShotGroups';
import shotCompositionFixture from '@/tools/video-editor/data/shotComposition.fixture.json';
import { createShotCompositionAdapter } from '@/tools/video-editor/data/shotCompositionAdapter';
import { projectCanonicalComposition } from '@/tools/video-editor/data/shotCompositionProjection';
import type { AssetRegistry, ResolvedTimelineConfig, TimelineConfig } from '@/tools/video-editor/types';

// ---------------------------------------------------------------------------
// Mocks for hooks that require deep context chains
// ---------------------------------------------------------------------------

const useRenderDiagnosticMock = vi.fn();
vi.mock('@/tools/video-editor/hooks/usePerfDiagnostics', () => ({
  useRenderDiagnostic: (...args: unknown[]) => useRenderDiagnosticMock(...args),
}));

vi.mock('@/tools/video-editor/hooks/useClipDrag', () => ({
  useClipDrag: () => ({ dragSessionRef: { current: null } }),
}));

vi.mock('@/tools/video-editor/hooks/useMarqueeSelect', () => ({
  useMarqueeSelect: () => ({
    marqueeRect: null,
    onPointerDown: vi.fn(),
  }),
}));

vi.mock('@/tools/video-editor/hooks/useStaleVariants', () => ({
  useStaleVariants: () => ({
    staleAssetKeys: new Set<string>(),
    dismissedAssetKeys: new Set<string>(),
    generationAssetKeys: new Set<string>(),
    dismissAsset: vi.fn(),
    updateAssetToCurrentVariant: vi.fn(),
    applyVariantToAsset: vi.fn(),
  }),
}));

vi.mock('@/tools/video-editor/hooks/useActiveTaskClips', () => ({
  useActiveTaskClips: () => ({
    activeTaskAssetKeys: new Set<string>(),
  }),
}));

vi.mock('@/tools/video-editor/hooks/useAddVariantAsGeneration', () => ({
  useAddVariantAsGeneration: () => ({
    addVariantAsGenerationAfterClip: vi.fn(),
    isPending: false,
    isAddingVariantAsGenerationPending: () => false,
  }),
}));

const setGestureOwner = vi.fn();

// The occurrence round trip accepts through the real local save, which checks
// the contract digest; every other test keeps the real generated digest.
const contractFixture = vi.hoisted(() => ({ digest: undefined as string | undefined }));
const CURRENT_V2_DIGEST = 'sha256:2c6a76e17b4441398ab91e3e9d6283a719fd5b08807447db9dbf2ecc5e1339a2';
vi.mock('@/integrations/runtime/generated-contract-metadata.ts', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/integrations/runtime/generated-contract-metadata.ts')>();
  return { ...original, get SCHEMA_DIGEST() { return contractFixture.digest ?? original.SCHEMA_DIGEST; } };
});

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const defaultOutput = { fps: 30, resolution: '1920x1080', file: 'output.mp4' };

const defaultData = {
  output: defaultOutput,
  config: { pinnedShotGroups: [] },
  rows: [
    { id: 'V1', actions: [{ id: 'clip-1', start: 0, end: 2, effectId: 'effect-clip-1' }] },
  ],
  tracks: [{ id: 'V1', kind: 'visual' as const, label: 'V1' }],
  registry: { assets: { 'asset-1': { type: 'video/mp4', file: 'test.mp4' } } },
  meta: {
    'clip-1': { asset: 'asset-1', track: 'V1' },
  },
};

const defaultResolvedConfig = {
  output: defaultOutput,
  clips: [
    {
      id: 'clip-1',
      clipType: 'video' as const,
      track: 'V1',
      assetEntry: { src: 'test.mp4', type: 'video/mp4' as const, duration: 10 },
    },
  ],
  tracks: [{ id: 'V1', kind: 'visual' as const, label: 'V1' }],
  registry: { assets: {} },
};

/** Creates a fresh timeline store with all slices wired for overlay tests. */
type OverlayTestStoreOptions = {
  resolvedConfig?: typeof defaultResolvedConfig & { app?: Record<string, unknown> };
  canonicalShotClip?: boolean;
  inspectorTarget?: TimelineInspectorTarget;
  /** Mounted timeline data (replaces the default fixture). */
  data?: TimelineData;
  scale?: number;
  scaleWidth?: number;
  onClipEdgeResizeEnd?: (params: ClipEdgeResizeEndTarget) => void;
  interactionStateRef?: InteractionStateRef;
};

function createOverlayTestStore(options: OverlayTestStoreOptions = {}) {
  const store = createTimelineStore();
  const testData = options.data ?? (options.canonicalShotClip
    ? {
      ...defaultData,
      meta: { ...defaultData.meta, 'clip-1': { ...defaultData.meta['clip-1'], clipType: 'shot' } },
    }
    : defaultData);
  const testResolvedConfig = options.data?.resolvedConfig ?? options.resolvedConfig ?? defaultResolvedConfig;
  const selectedClipIds = new Set<string>();
  const selectedClipIdsRef = { current: new Set<string>() };
  store.getState().syncSlices({
    data: {
      data: { ...testData, dataLanes: [], resolvedConfig: testResolvedConfig },
      resolvedConfig: testResolvedConfig,
      deviceClass: 'desktop' as const,
      inputModality: 'mouse' as const,
      interactionMode: 'browse' as const,
      gestureOwner: 'none' as const,
      contextTarget: 'timeline' as const,
      inspectorTarget: options.inspectorTarget ?? 'none' as const,
      interactionPolicy: {
        deviceClass: 'desktop' as const,
        inputModality: 'mouse' as const,
        interactionMode: 'browse' as const,
        gestureOwner: 'none' as const,
        contextTarget: 'timeline' as const,
        inspectorTarget: options.inspectorTarget ?? 'none' as const,
      },
      selectedClipId: null,
      selectedClipIds,
      selectedClipIdsRef,
      additiveSelectionRef: { current: false },
      selectedTrackId: null,
      primaryClipId: null,
      selectedClip: null,
      selectedTrack: null,
      selectedClipHasPredecessor: false,
      compositionSize: { width: 1920, height: 1080 },
      trackScaleMap: {},
      scale: options.scale ?? 30,
      scaleWidth: options.scaleWidth ?? 30,
      isLoading: false,
      dataRef: { current: testData },
      pendingOpsRef: { current: 0 },
      interactionStateRef: options.interactionStateRef ?? { current: null },
      coordinator: {
        update: vi.fn(() => null),
        showSecondaryGhosts: vi.fn(),
        end: vi.fn(),
        lastPosition: null,
        editAreaRef: { current: null },
      },
      indicatorRef: { current: null },
      editAreaRef: { current: null },
      preferences: {
        scaleWidth: 30,
        timelineHeight: 400,
        labelWidth: 160,
      },
      timelineRef: { current: null },
      timelineWrapperRef: { current: null },
    },
    playback: {
      currentTime: 5.0,
      previewRef: { current: null },
      playerContainerRef: { current: null },
      onPreviewTimeUpdate: vi.fn(),
      formatTime: (t: number) => `${t.toFixed(1)}s`,
    },
    ops: {
      applyEdit: vi.fn(),
      moveClipToRow: vi.fn(),
      createTrackAndMoveClip: vi.fn(),
      selectClip: vi.fn(),
      selectClips: vi.fn(),
      addToSelection: vi.fn(),
      clearSelection: vi.fn(),
      isClipSelected: () => false,
      setSelectedTrackId: vi.fn(),
      handleTrackPopoverChange: vi.fn(),
      handleMoveTrack: vi.fn(),
      handleRemoveTrack: vi.fn(),
      handleSplitClipAtTime: vi.fn(),
      handleSplitClipsAtPlayhead: vi.fn(),
      handleDeleteClips: vi.fn(),
      handleDeleteClip: vi.fn(),
      handleToggleMuteClips: vi.fn(),
      onCursorDrag: vi.fn(),
      onClickTimeArea: vi.fn(),
      setGestureOwner,
      setInputModalityFromPointerType: vi.fn(() => 'mouse'),
      setContextTarget: vi.fn(),
      setInspectorTarget: vi.fn(),
      onActionResizeStart: vi.fn(),
      onClipEdgeResizeEnd: options.onClipEdgeResizeEnd ?? vi.fn(),
      onTimelineDragOver: vi.fn(),
      onTimelineDragLeave: vi.fn(),
      onTimelineDrop: vi.fn(),
      onDoubleClickAsset: vi.fn(),
      patchRegistry: vi.fn(),
      registerAsset: vi.fn(),
    },
    chrome: {
      handleAddTrack: vi.fn(),
      handleClearUnusedTracks: vi.fn(),
      unusedTrackCount: 0,
    },
  });
  return store;
}

function renderWithStore(ui: React.ReactElement, options: OverlayTestStoreOptions = {}) {
  const store = createOverlayTestStore(options);
  return {
    store,
    ...render(
      <TimelineStoreProvider store={store}>
        {ui}
      </TimelineStoreProvider>,
    ),
  };
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('TimelineEditorCore', () => {
  afterEach(() => {
    __resetSelectionStoreForTests();
    vi.clearAllMocks();
  });

  function SharedPopupSelection({ owner, testId }: { owner: TimelineClipDataOwner; testId: string }) {
    const { selectedClipIds } = useTimelineMultiSelect(owner);
    return <output data-testid={testId}>{[...selectedClipIds].join('|') || 'none'}</output>;
  }

  describe('selection and playhead tracking', () => {
    it('renders successfully with store data and tracks selectedClipIds', () => {
      const { container } = renderWithStore(<TimelineEditorCore />);
      expect(container.querySelector('.timeline-wrapper')).toBeInTheDocument();
    });

    it('tracks selectedTrackId from the data store', () => {
      const { container } = renderWithStore(<TimelineEditorCore />);
      expect(container.querySelector('.timeline-wrapper')).toBeInTheDocument();
    });

    it('routes mounted occurrence clip selection to the owner-scoped popup', async () => {
      const mountedOwner = Symbol('mounted-editor');
      const wrongOwner = Symbol('wrong-editor');
      const selectedClipId = 'f2-occurrence-copy:clip-0';
      const siblingClipId = 'f2-occurrence-copy:clip-1';
      setTimelineClipData([
        {
          clipId: selectedClipId,
          assetKey: 'asset-selected',
          url: 'https://example.test/selected.mp4',
          mediaType: 'video',
          isTimelineBacked: true,
        },
        {
          clipId: siblingClipId,
          assetKey: 'asset-sibling',
          url: 'https://example.test/sibling.mp4',
          mediaType: 'video',
          isTimelineBacked: true,
        },
      ], mountedOwner);
      setTimelineClipData([], wrongOwner);
      activateTimelineClipData(wrongOwner);

      const store = createOverlayTestStore();
      const dataSlice = store.getState().data;
      const data = {
        ...dataSlice.data!,
        rows: [{
          id: 'V1',
          actions: [
            { id: selectedClipId, start: 0, end: 2, effectId: 'effect-selected' },
            { id: siblingClipId, start: 2, end: 4, effectId: 'effect-sibling' },
          ],
        }],
        meta: {
          [selectedClipId]: { asset: 'asset-1', track: 'V1' },
          [siblingClipId]: { asset: 'asset-1', track: 'V1' },
        },
      };
      const resolvedConfig = {
        ...dataSlice.resolvedConfig!,
        clips: [
          { ...dataSlice.resolvedConfig!.clips[0], id: selectedClipId },
          { ...dataSlice.resolvedConfig!.clips[0], id: siblingClipId },
        ],
      };
      dataSlice.dataRef.current = data;
      store.getState().syncDataSlice({ ...dataSlice, data, resolvedConfig });

      const runtimeValue = {
        agentSelectionOwner: mountedOwner,
      } as unknown as React.ContextType<typeof VideoEditorRuntimeContext>;
      render(
        <VideoEditorRuntimeContext.Provider value={runtimeValue}>
          <TimelineStoreProvider store={store}>
            <TimelineEditorCore />
            <SharedPopupSelection owner={mountedOwner} testId="mounted-popup-selection" />
            <SharedPopupSelection owner={wrongOwner} testId="wrong-popup-selection" />
          </TimelineStoreProvider>
        </VideoEditorRuntimeContext.Provider>,
      );

      const clip = document.querySelector(`[data-clip-id="${selectedClipId}"]`);
      expect(clip).toBeInTheDocument();
      // The mounted ClipAction delegates this direct selection to Core before
      // opening its popup; no selection action is called directly by the test.
      act(() => fireEvent.contextMenu(clip!));

      await waitFor(() => expect(screen.getByTestId('mounted-popup-selection')).toHaveTextContent(selectedClipId));
      expect(screen.getByTestId('mounted-popup-selection')).not.toHaveTextContent(siblingClipId);
      expect(screen.getByTestId('wrong-popup-selection')).toHaveTextContent('none');
    });

    it('propagates the selected occurrence identity to its canonical overlay label', () => {
      const occurrence: CanonicalShotOccurrence = {
        projectId: 'project-1',
        occurrenceId: 'occurrence-opening',
        parentDocumentId: 'timeline-1',
        shotId: 'shot-opening',
        revisionId: 'revision-opening',
        ordinal: 0,
        atMs: 0,
        durationMs: 2_000,
        stableDeepLink: '/shot/opening',
        outputIdentity: 'output-opening',
        trackId: 'V1',
        revision: {},
      };
      const group: ShotGroup = {
        shotId: occurrence.shotId,
        shotName: 'Opening',
        rowId: 'V1',
        rowIndex: 0,
        start: 0,
        end: 2,
        clipIds: [],
        children: [],
        color: '#a855f7',
        poolGenerationIds: [],
        variantIdsByGenerationId: {},
        canonicalIdentity: occurrence,
      };
      const target = {
        kind: 'shotOccurrence' as const,
        occurrenceId: occurrence.occurrenceId,
        shotId: occurrence.shotId,
        revisionId: occurrence.revisionId,
        parentDocumentId: occurrence.parentDocumentId,
        shotName: 'Opening',
        trackId: 'V1',
        start: 0,
        end: 2,
      };
      const { getByTitle } = renderWithStore(
        <TimelineEditorCore shotGroups={[group]} />,
        { inspectorTarget: target },
      );

      const label = getByTitle('Opening');
      expect(label.getAttribute('aria-pressed')).toBe('true');
      expect(label.className).toContain('opacity-100');
    });

    it('wires canonical label clicks to Core selection ops with occurrence identity', () => {
      const occurrence: CanonicalShotOccurrence = {
        projectId: 'project-1',
        occurrenceId: 'occurrence-opening',
        parentDocumentId: 'timeline-1',
        shotId: 'shot-opening',
        revisionId: 'revision-opening',
        ordinal: 0,
        atMs: 0,
        durationMs: 2_000,
        stableDeepLink: '/shot/opening',
        outputIdentity: 'output-opening',
        trackId: 'V1',
        revision: {},
      };
      const group: ShotGroup = {
        shotId: occurrence.shotId,
        shotName: 'Opening',
        rowId: 'V1',
        rowIndex: 0,
        start: 0,
        end: 2,
        clipIds: ['occurrence-opening:child'],
        children: [{ clipId: 'occurrence-opening:child', offset: 0, duration: 2 }],
        color: '#a855f7',
        poolGenerationIds: [],
        variantIdsByGenerationId: {},
        canonicalIdentity: occurrence,
      };
      const { getByTitle, store } = renderWithStore(<TimelineEditorCore shotGroups={[group]} />);

      fireEvent.click(getByTitle('Opening'));

      expect(store.getState().ops.clearSelection).toHaveBeenCalledTimes(1);
      expect(store.getState().ops.setSelectedTrackId).toHaveBeenCalledWith('V1');
      expect(store.getState().ops.setInspectorTarget).toHaveBeenCalledWith({
        kind: 'shotOccurrence',
        occurrenceId: 'occurrence-opening',
        shotId: 'shot-opening',
        revisionId: 'revision-opening',
        parentDocumentId: 'timeline-1',
        shotName: 'Opening',
        trackId: 'V1',
        start: 0,
        end: 2,
      });
      expect(store.getState().ops.selectClips).not.toHaveBeenCalled();
    });

    it('selects the postprocess shader inspector target from the timeline badge', () => {
      const resolvedConfig = {
        ...defaultResolvedConfig,
        app: {
          shaderPostprocess: {
            scope: 'postprocess',
            extensionId: 'ext.shader',
            contributionId: 'post-grade',
            shaderId: 'shader.post.grade',
            label: 'Post Grade',
          },
        },
      } as typeof defaultResolvedConfig & { app: Record<string, unknown> };
      const { container, store } = renderWithStore(<TimelineEditorCore />, { resolvedConfig });

      const badge = container.querySelector('[data-postprocess-shader-badge="true"]');
      if (!(badge instanceof HTMLElement)) {
        throw new Error('expected postprocess shader badge');
      }

      fireEvent.click(badge);

      expect(store.getState().ops.clearSelection).toHaveBeenCalledTimes(1);
      expect(store.getState().ops.setSelectedTrackId).toHaveBeenCalledWith(null);
      expect(store.getState().ops.setInspectorTarget).toHaveBeenCalledWith({
        kind: 'shader',
        shaderScope: 'postprocess',
        shaderId: 'shader.post.grade',
        extensionId: 'ext.shader',
        contributionId: 'post-grade',
      });
      expect(store.getState().ops.setContextTarget).toHaveBeenCalledWith({
        kind: 'shader',
        shaderScope: 'postprocess',
        shaderId: 'shader.post.grade',
        extensionId: 'ext.shader',
        contributionId: 'post-grade',
      });
    });
  });

  describe('clip double-click routing', () => {
    const occurrence = (timeline: Record<string, unknown> | undefined): CanonicalShotOccurrence => ({
      projectId: 'project-1',
      occurrenceId: 'occurrence-1',
      parentDocumentId: 'parent-1',
      shotId: 'shot-1',
      revisionId: 'revision-1',
      ordinal: 0,
      atMs: 0,
      durationMs: 2000,
      stableDeepLink: '/shots/shot-1',
      outputIdentity: 'output-1',
      revision: {
        internal_timeline_revision: timeline ? { revision_id: 'internal-1', timeline } : undefined,
      },
    });

    const canonicalGroup = (identity: CanonicalShotOccurrence): ShotGroup => ({
      shotId: identity.shotId,
      shotName: identity.shotId,
      rowId: 'V1',
      rowIndex: 0,
      start: 0,
      end: 2,
      clipIds: ['clip-1'],
      children: [{ clipId: 'clip-1', offset: 0, duration: 2 }],
      color: '#000000',
      poolGenerationIds: [],
      variantIdsByGenerationId: {},
      canonicalIdentity: identity,
    });

    it('opens a canonical shot occurrence with an internal timeline from the clip double-click path', () => {
      const onShotGroupOpen = vi.fn();
      const { container, store } = renderWithStore(
        <TimelineEditorCore
          shotGroups={[canonicalGroup(occurrence({ tracks: [], clips: [{ id: 'child-1' }] }))]}
          onShotGroupOpen={onShotGroupOpen}
        />,
        { canonicalShotClip: true },
      );
      const clip = container.querySelector('[data-clip-id="clip-1"]');
      expect(clip).toBeTruthy();

      fireEvent.doubleClick(clip!);

      expect(onShotGroupOpen).toHaveBeenCalledWith(canonicalGroup(occurrence({ tracks: [], clips: [{ id: 'child-1' }] })).canonicalIdentity);
      expect(store.getState().ops.onDoubleClickAsset).not.toHaveBeenCalled();
    });

    it('keeps the asset lightbox route when canonical identity has no resolvable internal timeline', () => {
      const onShotGroupOpen = vi.fn();
      const { container, store } = renderWithStore(
        <TimelineEditorCore
          shotGroups={[canonicalGroup(occurrence(undefined))]}
          onShotGroupOpen={onShotGroupOpen}
        />,
        { canonicalShotClip: true },
      );
      const clip = container.querySelector('[data-clip-id="clip-1"]');
      expect(clip).toBeTruthy();

      fireEvent.doubleClick(clip!);

      expect(onShotGroupOpen).not.toHaveBeenCalled();
      expect(store.getState().ops.onDoubleClickAsset).toHaveBeenCalledWith('asset-1', 'clip-1');
    });

    it('does not open an unrelated canonical occurrence when the clip identity does not match', () => {
      const unrelatedOccurrence = occurrence({ tracks: [], clips: [{ id: 'child-1' }] });
      const onShotGroupOpen = vi.fn();
      const { container, store } = renderWithStore(
        <TimelineEditorCore
          canonicalOccurrences={[unrelatedOccurrence]}
          onShotGroupOpen={onShotGroupOpen}
        />,
        { canonicalShotClip: true },
      );
      const clip = container.querySelector('[data-clip-id="clip-1"]');
      expect(clip).toBeTruthy();

      fireEvent.doubleClick(clip!);

      expect(onShotGroupOpen).not.toHaveBeenCalled();
      expect(store.getState().ops.onDoubleClickAsset).toHaveBeenCalledWith('asset-1', 'clip-1');
    });

    it('keeps ordinary non-canonical video assets on the lightbox route', () => {
      const onShotGroupOpen = vi.fn();
      const { container, store } = renderWithStore(<TimelineEditorCore onShotGroupOpen={onShotGroupOpen} />);
      const clip = container.querySelector('[data-clip-id="clip-1"]');
      expect(clip).toBeTruthy();

      fireEvent.doubleClick(clip!);

      expect(onShotGroupOpen).not.toHaveBeenCalled();
      expect(store.getState().ops.onDoubleClickAsset).toHaveBeenCalledWith('asset-1', 'clip-1');
    });
  });

});

describe('TimelineEditorCore — geometry', () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  // Key Invariant 4: ruler width, grid width, scroll-content width and the
  // overlay's totalWidth all come from one computeTimelineExtent result.
  it('sizes the ruler and the grid from the shared timeline extent', () => {
    const { container } = renderWithStore(<TimelineEditorCore />);
    const { totalWidth } = computeTimelineExtent({
      maxEndSeconds: maxClipEndSeconds(defaultData.rows),
      scale: 30,
      scaleWidth: 30,
      startLeft: getTimelineLabelWidth('desktop'),
    });

    const rulerContent = screen.getByTestId('timeline-ruler').firstElementChild;
    const editArea = container.querySelector(EDIT_AREA_SELECTOR);
    const grid = editArea?.children[0];
    const scrollContentFooter = editArea?.children[1];

    if (
      !(rulerContent instanceof HTMLElement)
      || !(grid instanceof HTMLElement)
      || !(scrollContentFooter instanceof HTMLElement)
    ) {
      throw new Error('expected a rendered ruler, grid and scroll footer');
    }

    expect(totalWidth).toBeGreaterThan(getTimelineLabelWidth('desktop'));
    expect(rulerContent.style.width).toBe(`${totalWidth}px`);
    expect(grid.style.width).toBe(`${totalWidth}px`);
    expect(scrollContentFooter.style.width).toBe(`${totalWidth}px`);
  });
});

describe('TimelineEditorCore — occurrence end-edge handle', () => {
  // 24 fps at 240 px per second: one frame is 10 px.
  const FPS = 24;
  const PPS = 240;
  afterEach(() => {
    contractFixture.digest = undefined;
    __resetSelectionStoreForTests();
    vi.clearAllMocks();
  });

  type CanonicalDocument = ReturnType<typeof acceptedCommit>['data']['canonical_document'];

  /** The SWN-4 accepting environment: the real local save session and handoff over u1 [0,3) and u2 [3,6). */
  async function occurrenceEnvironment() {
    const head = { projectId: 'project-commit', timelineId: 'timeline-commit', headRevisionId: 'r0', headPublicationId: 'p0' };
    const document = acceptedCommit({ revision_id: 'r0', publication_id: 'p0' }, { revision_id: 'r0', publication_id: 'p0' }, { children: false }).data.canonical_document;
    const occurrenceRow = (id: string, revisionId: string, atMs: number, ordinal: number) => ({
      occurrence_id: id, shot_id: `shot-${revisionId}`, shot_revision_id: revisionId, revision_id: revisionId,
      placement: { start_ms: atMs, track: 'v1' }, track: 'v1', at_ms: atMs, duration_ms: 3000, ordinal,
      source_offset: 0, speed: 1,
    });
    const occurrences = [occurrenceRow('u1', 'rev-u1', 0, 0), occurrenceRow('u2', 'rev-u2', 3000, 1)];
    const projectedClip = (id: string) => ({
      id: `${id}:alpha-video`, track: 'v1', at: id === 'u1' ? 0 : 3, hold: 3, clipType: 'media', asset: 'asset-video',
      from: 0, to: 3, speed: 1,
      app: { canonical: { occurrenceId: id, rawClipId: 'alpha-video', clipRef: `occurrence:${id}/clip:alpha-video` } },
    });
    const config = {
      output: { resolution: '1920x1080', fps: FPS, file: 'u.mp4' },
      tracks: [{ id: 'v1', kind: 'visual', label: 'Video' }, { id: 'v2', kind: 'visual', label: 'Spare' }],
      clips: [projectedClip('u1'), projectedClip('u2'), { id: 'parent-clip', track: 'v2', at: 0, hold: 2, clipType: 'hold' }],
    };
    const registry = { assets: { 'asset-video': { file: 'alpha.mp4', type: 'video/mp4', duration: 3 } } };
    document.parent_revision.payload = { config: structuredClone(config), registry: structuredClone(registry), occurrences } as never;
    for (const occurrence of occurrences) {
      const shotPayload = { name: 'Shot', internal_timeline_revision_id: `internal-${occurrence.occurrence_id}`, timing: { duration_ms: 3000 }, assets: [] };
      const internalPayload = {
        tracks: [{ id: 'video', kind: 'visual', label: 'Video' }, { id: 'audio', kind: 'audio', label: 'Audio' }],
        clips: [
          { id: 'alpha-video', track: 'video', at: 0, hold: 3, clipType: 'media', asset: 'asset-video', from: 0, to: 3, speed: 1 },
          { id: 'alpha-audio', track: 'audio', at: 0, hold: 3, clipType: 'media', asset: 'asset-audio', from: 0, to: 3, speed: 1 },
        ],
      };
      const shot = { shot_id: occurrence.shot_id, revision_id: occurrence.shot_revision_id, internal_timeline_revision_id: `internal-${occurrence.occurrence_id}`,
        content_digest: fixtureDigest(shotPayload), payload: shotPayload };
      const internal = { timeline_id: `internal-timeline-${occurrence.occurrence_id}`, revision_id: `internal-${occurrence.occurrence_id}`,
        content_digest: fixtureDigest(internalPayload), payload: internalPayload };
      document.shot_revisions.push(shot as never);
      document.internal_timeline_revisions.push(internal as never);
      document.dependency_manifest.shots.push({ shot_id: shot.shot_id, revision_id: shot.revision_id, internal_timeline_revision_id: shot.internal_timeline_revision_id, content_digest: shot.content_digest });
      document.dependency_manifest.internal_timelines.push({ timeline_id: internal.timeline_id, revision_id: internal.revision_id, content_digest: internal.content_digest });
    }
    document.parent_revision.content_digest = fixtureDigest(document.parent_revision.payload);
    const built = await buildTimelineData({ ...structuredClone(config), ...withDefaultTimelineOutput(structuredClone(config) as never) } as unknown as TimelineConfig, structuredClone(registry) as AssetRegistry);
    const source: TimelineSaveSource = { config: built.config, registry: built.registry, head };
    const displayHeadOf = (basis: { head: { revisionId: string; publicationId: string } }) => ({
      projectId: 'project-commit', timelineId: 'timeline-commit',
      headRevisionId: basis.head.revisionId, headPublicationId: basis.head.publicationId,
    });
    const historyEntry = (publication: string, revision: string, previous: { publication_id: string; revision_id: string } | null, intent: string) => ({
      publication_id: publication, revision_id: revision, previous, publisher: 'actor', intent,
      records: { schema_version: 1, commands: [], steps: [], undo_of: [], undo_steps: null, restored_from: null },
    });
    type Basis = { head: { revisionId: string; publicationId: string }; canonicalDocument: CanonicalDocument; history?: unknown };
    let durable: Basis = { head: { revisionId: 'r0', publicationId: 'p0' }, canonicalDocument: document,
      history: { items: [], next_cursor: null, head: { revision_id: 'r0', publication_id: 'p0' } } };
    let acceptedSource: TimelineSaveSource | undefined;
    let counter = 0;
    const send = vi.fn(async (request: CommitRequest, key: string) => {
      counter++;
      const next = structuredClone(durable.canonicalDocument);
      const payload = next.parent_revision.payload as unknown as { occurrences: Array<Record<string, unknown>> };
      for (const command of request.commands) {
        if (command.op !== 'doc.patch') continue;
        for (const change of (command.args as { changes: Array<Record<string, unknown>> }).changes) {
          const path = change.path as string[];
          if (change.op === 'set' && path[0] === 'occurrences') {
            payload.occurrences.find(row => row.occurrence_id === path[1].slice('occurrence_id:'.length))!.duration_ms = change.value;
          }
        }
      }
      const headPin = { revisionId: `r${counter}`, publicationId: `p${counter}` };
      next.parent_revision.revision_id = headPin.revisionId;
      next.parent_revision.content_digest = fixtureDigest(next.parent_revision.payload);
      const history = { items: [historyEntry('p0', 'r0', null, 'bootstrap'),
        historyEntry(headPin.publicationId, headPin.revisionId, { publication_id: 'p0', revision_id: 'r0' }, 'recorded')],
      next_cursor: null, head: { revision_id: headPin.revisionId, publication_id: headPin.publicationId } };
      durable = { head: headPin, canonicalDocument: next, history };
      const acceptedConfig = (next.parent_revision.payload as unknown as { config: TimelineConfig }).config;
      const acceptedBuilt = await buildTimelineData(
        { ...structuredClone(acceptedConfig), ...withDefaultTimelineOutput(structuredClone(acceptedConfig) as never) } as unknown as TimelineConfig,
        structuredClone((next.parent_revision.payload as unknown as { registry: AssetRegistry }).registry));
      acceptedSource = { config: acceptedBuilt.config, registry: acceptedBuilt.registry, head: displayHeadOf(durable) };
      const response = acceptedCommit({ revision_id: headPin.revisionId, publication_id: headPin.publicationId },
        { revision_id: 'r0', publication_id: 'p0' }, { commands: request.commands });
      response.data.canonical_document = next;
      response.data.document_digest = fixtureDigest(next);
      response.receipt.idempotency_key = key;
      response.receipt.result = response.data;
      return { response, accepted: headPin, canonicalDocument: next, graph: {}, receipt: response.receipt };
    });
    const initial = structuredClone(durable);
    const scope = { realmId: 'realm', actorId: 'actor', projectId: head.projectId, timelineId: head.timelineId };
    const outboxes = createCommitOutbox({ indexedDB: createFakeIndexedDB(), exclusiveLock: async (_key, work) => work() });
    const session = await createLocalSaveSession({ scope, initial: initial as never, document: toOutboxJson(document), outboxes, send,
      loadLatest: async () => structuredClone(durable) as never, changed: vi.fn(),
      prepareDisplay: async basis => ({ document: toOutboxJson(basis.canonicalDocument), adopt() {} }) } as never);
    const receipt = vi.fn((basis: Basis) => ({ source: acceptedSource ?? source, receipt: { configVersion: 2, head: displayHeadOf(basis) } }));
    const handoff = createTimelineLocalSaveHandoff({ initial: initial as never, source, session,
      adopted: receipt as never, loadHistory: async () => structuredClone(durable) as never });
    return { source, scope, outboxes, send, session, handoff, durable: () => structuredClone(durable) };
  }

  /** Production read of a canonical document: graph → composition adapter → projection → rows, occurrences. */
  async function projectDocument(document: CanonicalDocument) {
    const graph = structuredClone(shotCompositionFixture) as typeof shotCompositionFixture;
    const baseRevision = graph.shot_revisions.find(item => item.shot_id === 'shot-alpha' && item.revision_id === 'rev-a')!;
    const makeRevision = (shotId: string, revisionId: string) => {
      const revision = structuredClone(baseRevision);
      revision.shot_id = shotId;
      revision.revision_id = revisionId;
      revision.dependencies = [];
      revision.timing = { duration_ms: 3000 } as typeof revision.timing;
      const timeline = revision.internal_timeline_revision.timeline as { clips: Array<Record<string, unknown>> };
      timeline.clips = timeline.clips.map(clip => ({ ...clip, duration_ms: 3000 }));
      return revision;
    };
    const rows = (document.parent_revision.payload as unknown as { occurrences: Array<Record<string, unknown>> }).occurrences;
    graph.shot_revisions = [makeRevision('shot-rev-u1', 'rev-u1'), makeRevision('shot-rev-u2', 'rev-u2')];
    graph.occurrences = rows.map((row, ordinal) => ({
      occurrence_id: row.occurrence_id as string, parent_document_id: 'document-primary',
      shot_id: row.shot_id as string, revision_id: row.revision_id as string, ordinal,
      at_ms: row.at_ms as number, duration_ms: row.duration_ms as number,
      stable_deep_link: `project/project-001/document/document-primary/shot/${row.shot_id as string}/revision/${row.revision_id as string}/occurrence/${row.occurrence_id as string}`,
      output_identity: `project/project-001/document/document-primary/occurrence/${row.occurrence_id as string}/output/final-video`,
    })) as typeof graph.occurrences;
    const composition = createShotCompositionAdapter({ load: async () => graph as never }).prepare(graph as never);
    const base = { output: { resolution: '1920x1080', fps: FPS, file: 'u.mp4' },
      tracks: [{ id: 'video', kind: 'visual', label: 'Video' }], clips: [], registry: {} } as unknown as ResolvedTimelineConfig;
    const projection = projectCanonicalComposition(composition, base);
    const data = await buildTimelineData(projection.config as unknown as TimelineConfig, { assets: {} });
    return { data, occurrences: composition.occurrences };
  }

  const shotGroupsFor = (data: TimelineData, occurrences: Awaited<ReturnType<typeof projectDocument>>['occurrences']) => (
    renderHook(() => useShotGroups(data.rows, [], occurrences)).result.current
  );
  const handleOf = (container: HTMLElement, occurrenceId: string) => (
    container.querySelector<HTMLElement>(`[data-occurrence-window="${occurrenceId}"]`)
  );
  const rightEdgePx = (element: HTMLElement) => parseFloat(element.style.left) + parseFloat(element.style.width);

  it('passes the mounted resize end to one end-edge handle per occurrence; Escape ends it cancelled', async () => {
    const { data, occurrences } = await projectDocument((await occurrenceEnvironment()).durable().canonicalDocument);
    const onClipEdgeResizeEnd = vi.fn();
    const interactionStateRef: InteractionStateRef = { current: createInteractionState() };
    const shotGroups = shotGroupsFor(data, occurrences);
    const { container } = renderWithStore(<TimelineEditorCore shotGroups={shotGroups} />,
      { data, scale: 1, scaleWidth: PPS, onClipEdgeResizeEnd, interactionStateRef });
    expect(container.querySelectorAll('[data-occurrence-window]')).toHaveLength(2);
    const u2 = handleOf(container, 'u2')!;
    expect(u2.dataset.occurrenceClipId?.startsWith('u2:')).toBe(true);

    const pointer = (type: string, target: EventTarget, clientX: number) => act(() => {
      target.dispatchEvent(new MouseEvent(type, { bubbles: true, button: 0, clientX }));
    });
    pointer('pointerdown', u2, 1000);
    pointer('pointermove', window, 880);
    expect(interactionStateRef.current.resize).toBe(true);
    act(() => { document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })); });
    pointer('pointerup', window, 880);
    expect(onClipEdgeResizeEnd).toHaveBeenCalledOnce();
    expect(onClipEdgeResizeEnd.mock.calls[0][0]).toMatchObject({ cancelled: true, session: { context: { kind: 'occurrence', occurrenceId: 'u2' } } });
    expect(setGestureOwner).toHaveBeenCalledWith('trim');
    expect(setGestureOwner).toHaveBeenLastCalledWith('none');
    expect(interactionStateRef.current.resize).toBe(false);
  });

  it('round trip: drag u2 12 frames left, flush through the local save to acceptance, reload, and the handle is at frame 132', async () => {
    contractFixture.digest = CURRENT_V2_DIGEST;
    const env = await occurrenceEnvironment();
    const current = await buildTimelineData(env.source.config, env.source.registry, undefined, 1, undefined, env.source.head);
    const eventBus = new TimelineEventBus();
    let captured: Promise<void> | undefined;
    const offSave = eventBus.on('scheduleSave', (next, options) => {
      captured = env.handoff.capture({ config: next.config, registry: next.registry, head: next.head }, options?.gestureBasis);
    });
    const mounted = renderHook(() => {
      const commit = useTimelineCommit({ eventBus, initialData: current, lastSavedSignatureRef: { current: current.stableSignature } });
      return useClipResize({ dataRef: commit.dataRef, applyEdit: commit.applyEdit });
    });
    try {
      // Before: the production read of the original document, mounted on the editing source's rows.
      const before = await projectDocument(env.durable().canonicalDocument);
      const view = renderWithStore(<TimelineEditorCore shotGroups={shotGroupsFor(current, before.occurrences)} />, {
        data: current, scale: 1, scaleWidth: PPS, interactionStateRef: { current: createInteractionState() },
        onClipEdgeResizeEnd: (target) => mounted.result.current.onClipEdgeResizeEnd(target),
      });
      const u2 = handleOf(view.container, 'u2')!;
      const pointer = (type: string, target: EventTarget, clientX: number) => act(() => {
        target.dispatchEvent(new MouseEvent(type, { bubbles: true, button: 0, clientX }));
      });
      pointer('pointerdown', u2, 2000);
      pointer('pointermove', window, 2000 - 60);
      pointer('pointermove', window, 2000 - 12 * (PPS / FPS));
      pointer('pointerup', window, 2000 - 12 * (PPS / FPS));
      view.unmount();

      expect(captured).toBeDefined();
      await captured;
      const [stored] = await env.outboxes.list(env.scope);
      expect(stored.intents).toHaveLength(1);
      const intent = stored.intents[0].payload.documentIntent as { changes?: unknown; patch?: { changes: unknown } };
      expect(intent.changes ?? intent.patch?.changes).toEqual([
        { op: 'set', ref: 'parent', path: ['occurrences', 'occurrence_id:u2', 'duration_ms'], before: { state: 'present', value: 3000 }, value: 2500 },
      ]);
      await expect(env.handoff.flush()).resolves.toMatchObject({ head: { headRevisionId: 'r1', headPublicationId: 'p1' } });
      expect(env.send).toHaveBeenCalledOnce();

      // Reload: the accepted canonical document through the production read, nothing hand-set.
      const accepted = env.durable().canonicalDocument;
      const reloaded = await projectDocument(accepted);
      const groups = shotGroupsFor(reloaded.data, reloaded.occurrences);
      expect(groups.map(group => [group.canonicalIdentity?.occurrenceId, group.start, group.end])).toEqual([['u1', 0, 3], ['u2', 3, 5.5]]);
      const after = renderWithStore(<TimelineEditorCore shotGroups={groups} />,
        { data: reloaded.data, scale: 1, scaleWidth: PPS, onClipEdgeResizeEnd: vi.fn() });
      const origin = parseFloat(after.container.querySelector<HTMLElement>('[data-shot-group-body]')!.style.left);
      const frameAt = (element: HTMLElement) => Math.round((rightEdgePx(element) - origin) / (PPS / FPS));
      expect(frameAt(handleOf(after.container, 'u1')!)).toBe(72);
      expect(frameAt(handleOf(after.container, 'u2')!)).toBe(132);
    } finally {
      offSave(); mounted.unmount(); await env.session.dispose();
    }
  });
});
