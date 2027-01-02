// @vitest-environment jsdom
import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  GENERATION_MULTI_DRAG_TYPE,
  setGenerationDragData,
  setMultiGenerationDragData,
  setShotDragData,
  type GenerationDropData,
  type ShotDropData,
} from '@/shared/lib/dnd/dragDrop';
import { useExternalDrop } from './useExternalDrop';
import { PANEL_CLIP_DRAG_TYPE, createPanelClipDragSource } from '@/tools/video-editor/lib/panel-clip-drag';
import type { DataProvider } from '@/tools/video-editor/data/DataProvider';

const mockUseShots = vi.fn(() => ({
  shots: undefined,
  isLoading: false,
  error: null,
  refetchShots: vi.fn(),
}));
const mockUseFinalVideoAvailable = vi.fn(() => ({
  finalVideoMap: new Map(),
  dismissFinalVideo: vi.fn(),
}));
const mockExtractVideoMetadataFromUrl = vi.fn();
const mockToastError = vi.fn();
const mockRuntime = {
  provider: { persistenceEnabled: true },
  timelineEditability: undefined as {
    checkTimeline?: () => { allowed: boolean; reason?: 'timeline_read_only' };
  } | undefined,
  toast: {
    error: mockToastError,
    success: vi.fn(),
    warning: vi.fn(),
    info: vi.fn(),
  },
};

vi.mock('@/shared/contexts/ShotsContext', () => ({
  useShots: () => mockUseShots(),
}));

vi.mock('@/tools/video-editor/hooks/useFinalVideoAvailable', () => ({
  useFinalVideoAvailable: () => mockUseFinalVideoAvailable(),
}));

vi.mock('@/shared/lib/media/videoMetadata', () => ({
  extractVideoMetadataFromUrl: (...args: unknown[]) => mockExtractVideoMetadataFromUrl(...args),
}));

vi.mock('@/tools/video-editor/contexts/VideoEditorRuntimeContext.tsx', () => ({
  useVideoEditorRuntime: () => mockRuntime,
}));

function createStoredDragPayload(items: GenerationDropData[]) {
  const storedData: Record<string, string> = {};
  const dragStartEvent = {
    dataTransfer: {
      effectAllowed: 'none',
      setData: (type: string, value: string) => {
        storedData[type] = value;
      },
    },
  } as unknown as React.DragEvent;

  setMultiGenerationDragData(dragStartEvent, items);
  return storedData;
}

function createStoredGenerationPayload(item: GenerationDropData) {
  const storedData: Record<string, string> = {};
  const dragStartEvent = {
    dataTransfer: {
      effectAllowed: 'none',
      setData: (type: string, value: string) => {
        storedData[type] = value;
      },
    },
  } as unknown as React.DragEvent;

  setGenerationDragData(dragStartEvent, item);
  return storedData;
}

function createStoredShotPayload(item: ShotDropData) {
  const storedData: Record<string, string> = {};
  const dragStartEvent = {
    dataTransfer: {
      effectAllowed: 'none',
      setData: (type: string, value: string) => {
        storedData[type] = value;
      },
    },
  } as unknown as React.DragEvent;

  setShotDragData(dragStartEvent, item);
  return storedData;
}

function createDropEvent(data: Record<string, string>, types: string[] = [GENERATION_MULTI_DRAG_TYPE, 'text/plain']) {
  return {
    preventDefault: vi.fn(),
    stopPropagation: vi.fn(),
    clientX: 120,
    clientY: 48,
    currentTarget: { dataset: {} as Record<string, string> },
    dataTransfer: {
      types,
      files: [],
      items: [],
      getData: (type: string) => data[type] ?? '',
      setData: vi.fn(),
    },
  } as unknown as React.DragEvent<HTMLDivElement>;
}

function createFileDropEvent(files: File[], items: unknown[] = []) {
  // FileList is a browser-owned array-like object, not a JavaScript array.
  const fileList = Object.assign({
    length: files.length,
    item: (index: number) => files[index] ?? null,
  }, Object.fromEntries(files.map((file, index) => [index, file]))) as unknown as FileList;
  return {
    preventDefault: vi.fn(),
    stopPropagation: vi.fn(),
    clientX: 120,
    clientY: 48,
    currentTarget: { dataset: {} as Record<string, string> },
    dataTransfer: {
      types: ['Files'],
      files: fileList,
      items,
      getData: vi.fn(() => ''),
      setData: vi.fn(),
    },
  } as unknown as React.DragEvent<HTMLDivElement>;
}

function folderFileEntry(fullPath: string, file: File): FileSystemEntry {
  return {
    name: file.name,
    fullPath,
    isFile: true,
    isDirectory: false,
    file: (onSuccess: (file: File) => void) => onSuccess(file),
  } as unknown as FileSystemEntry;
}

function folderEntry(name: string, children: FileSystemEntry[]): FileSystemDirectoryEntry {
  return {
    name,
    fullPath: `/${name}`,
    isFile: false,
    isDirectory: true,
    createReader: () => {
      let read = false;
      return {
        readEntries: (onSuccess: (entries: FileSystemEntry[]) => void) => {
          onSuccess(read ? [] : children);
          read = true;
        },
      };
    },
  } as unknown as FileSystemDirectoryEntry;
}

function createFolderDropEvent(entries: FileSystemEntry[]) {
  return {
    preventDefault: vi.fn(),
    stopPropagation: vi.fn(),
    clientX: 120,
    clientY: 48,
    currentTarget: { dataset: {} as Record<string, string> },
    dataTransfer: {
      types: ['Files'],
      files: Object.assign({ length: 0, item: () => null }) as unknown as FileList,
      items: entries.map((entry) => ({ webkitGetAsEntry: () => entry })),
      getData: vi.fn(() => ''),
      setData: vi.fn(),
    },
  } as unknown as React.DragEvent<HTMLDivElement>;
}

/** A real Chromium plain-file drop populates `items` with file entries and `files` alike. */
function createChromiumFileDropEvent(files: File[]) {
  return createFileDropEvent(files, files.map((file) => ({
    webkitGetAsEntry: () => folderFileEntry(`/${file.name}`, file),
  })));
}

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((nextResolve, nextReject) => {
    resolve = nextResolve;
    reject = nextReject;
  });

  return { promise, resolve, reject };
}

type DropTestData = {
  config: {
    output: { resolution: string; fps: number; file: string };
    clips: [];
    pinnedShotGroups?: Array<{
      shotId: string;
      trackId: string;
      clipIds: string[];
      mode: 'images' | 'video';
    }>;
  };
  tracks: Array<{ id: string; kind: 'visual' | 'audio'; label: string }>;
  rows: Array<{ id: string; actions: Array<{ id: string; start: number; end: number; effectId: string }> }>;
  meta: Record<string, { track: string; asset?: string; clipType?: string; hold?: number }>;
  clipOrder: Record<string, string[]>;
  registry: { assets: Record<string, { file: string; type?: string; duration?: number }> };
};

function makeDropTestData(overrides: Partial<DropTestData> = {}): DropTestData {
  return {
    config: {
      output: { resolution: '1920x1080', fps: 30, file: 'out.mp4' },
      clips: [],
      ...overrides.config,
    },
    tracks: overrides.tracks ?? [{ id: 'V1', kind: 'visual', label: 'V1' }],
    rows: overrides.rows ?? [{ id: 'V1', actions: [] }],
    meta: overrides.meta ?? {},
    clipOrder: overrides.clipOrder ?? { V1: [] },
    registry: overrides.registry ?? { assets: {} },
  };
}

afterEach(() => {
  vi.restoreAllMocks();
  mockUseShots.mockReset();
  mockUseShots.mockReturnValue({
    shots: undefined,
    isLoading: false,
    error: null,
    refetchShots: vi.fn(),
  });
  mockUseFinalVideoAvailable.mockReset();
  mockUseFinalVideoAvailable.mockReturnValue({
    finalVideoMap: new Map(),
    dismissFinalVideo: vi.fn(),
  });
  mockExtractVideoMetadataFromUrl.mockReset();
  mockToastError.mockReset();
  mockRuntime.provider = { persistenceEnabled: true };
  mockRuntime.timelineEditability = undefined;
});

describe('useExternalDrop', () => {
  it('accepts generation-multi drags during drag over', () => {
    const dataRef = { current: null } as React.MutableRefObject<DropTestData | null>;
    const pendingOpsRef = { current: 0 } as React.MutableRefObject<number>;
    const event = createDropEvent({
      [GENERATION_MULTI_DRAG_TYPE]: JSON.stringify([{
        generationId: 'gen-1',
        imageUrl: 'https://example.com/image.png',
      }]),
      'text/plain': '__astrid_generation_multi__:[{"generationId":"gen-1","imageUrl":"https://example.com/image.png"}]',
    });

    const coordinator = {
      update: vi.fn(() => ({
        time: 0,
        rowIndex: 0,
        trackId: 'V1',
        trackKind: 'visual',
        trackName: 'V1',
        isNewTrack: false,
        isReject: false,
        isNewTrackTop: false,
        newTrackKind: null,
        screenCoords: {
          rowTop: 0,
          rowLeft: 0,
          rowWidth: 0,
          rowHeight: 0,
          clipLeft: 0,
          clipWidth: 0,
          ghostCenter: 0,
        },
      })),
      showSecondaryGhosts: vi.fn(),
      end: vi.fn(),
      lastPosition: null,
      editAreaRef: { current: null },
    };

    const { result } = renderHook(() => useExternalDrop({
      dataRef,
      timelineId: 'timeline-1',
      pendingOpsRef,
      scale: 1,
      scaleWidth: 1,
      selectedTrackId: null,
      applyEdit: vi.fn(),
      patchRegistry: vi.fn(),
      registerAsset: vi.fn(),
      uploadAsset: vi.fn(),
      invalidateAssetRegistry: vi.fn(),
      assetResolver: { resolveAssetUrl: vi.fn() },
      coordinator,
      registerGenerationAsset: vi.fn(),
      uploadImageGeneration: vi.fn(),
      uploadVideoGeneration: vi.fn(),
      handleAssetDrop: vi.fn(),
      shots: mockUseShots().shots,
      finalVideoMap: mockUseFinalVideoAvailable().finalVideoMap,
    }));

    result.current.onTimelineDragOver(event);

    expect(event.preventDefault).toHaveBeenCalled();
    expect(event.currentTarget.dataset.dragOver).toBe('true');
  });

  it('does not clear drop state when dragleave bubbles from a child element still inside the wrapper', () => {
    const dataRef = { current: null } as React.MutableRefObject<DropTestData | null>;
    const pendingOpsRef = { current: 0 } as React.MutableRefObject<number>;
    const wrapper = document.createElement('div');
    wrapper.className = 'timeline-wrapper';
    const child = document.createElement('div');
    wrapper.appendChild(child);

    const coordinator = {
      update: vi.fn(),
      showSecondaryGhosts: vi.fn(),
      end: vi.fn(),
      lastPosition: null,
      lastPlan: null,
      editAreaRef: { current: null },
    };

    const { result } = renderHook(() => useExternalDrop({
      dataRef,
      timelineId: 'timeline-1',
      pendingOpsRef,
      scale: 1,
      scaleWidth: 1,
      selectedTrackId: null,
      applyEdit: vi.fn(),
      patchRegistry: vi.fn(),
      registerAsset: vi.fn(),
      uploadAsset: vi.fn(),
      invalidateAssetRegistry: vi.fn(),
      assetResolver: { resolveAssetUrl: vi.fn() },
      coordinator,
      registerGenerationAsset: vi.fn(),
      uploadImageGeneration: vi.fn(),
      uploadVideoGeneration: vi.fn(),
      handleAssetDrop: vi.fn(),
      shots: mockUseShots().shots,
      finalVideoMap: mockUseFinalVideoAvailable().finalVideoMap,
    }));

    const dragLeaveEvent = {
      currentTarget: wrapper,
      relatedTarget: child,
    } as unknown as React.DragEvent<HTMLDivElement>;

    result.current.onTimelineDragLeave(dragLeaveEvent);

    expect(coordinator.end).not.toHaveBeenCalled();
  });

  it('accepts one single-generation gallery drag and drops one asset onto the existing track', async () => {
    const dataRef = {
      current: makeDropTestData({
        tracks: [{ id: 'V1', kind: 'visual', label: 'V1' }],
        rows: [{ id: 'V1', actions: [] }],
        clipOrder: { V1: [] },
        registry: { assets: {} as Record<string, { file: string; type?: string; duration?: number }> },
      }),
    } as React.MutableRefObject<DropTestData>;
    const pendingOpsRef = { current: 0 } as React.MutableRefObject<number>;
    const registerGenerationAsset = vi.fn((generation: GenerationDropData & { assetId?: string }) => {
      const assetId = generation.assetId ?? `asset-${generation.generationId}`;
      dataRef.current.registry.assets[assetId] = { file: generation.imageUrl, type: 'image/png' };
      return assetId;
    });
    const handleAssetDrop = vi.fn();
    const coordinator = {
      update: vi.fn(),
      showSecondaryGhosts: vi.fn(),
      end: vi.fn(),
      lastPosition: {
        time: 12,
        rowIndex: 0,
        trackId: 'V1',
        trackKind: 'visual',
        trackName: 'V1',
        isNewTrack: false,
        isNewTrackTop: false,
        isReject: false,
        newTrackKind: null,
        screenCoords: {
          rowTop: 0,
          rowLeft: 0,
          rowWidth: 0,
          rowHeight: 0,
          clipLeft: 0,
          clipWidth: 0,
          ghostCenter: 0,
        },
      },
      editAreaRef: { current: null },
    };

    const { result } = renderHook(() => useExternalDrop({
      dataRef,
      timelineId: 'timeline-1',
      pendingOpsRef,
      scale: 1,
      scaleWidth: 1,
      selectedTrackId: null,
      applyEdit: vi.fn(),
      patchRegistry: vi.fn(),
      registerAsset: vi.fn(),
      uploadAsset: vi.fn(),
      invalidateAssetRegistry: vi.fn(),
      assetResolver: { resolveAssetUrl: vi.fn() },
      coordinator,
      registerGenerationAsset,
      uploadImageGeneration: vi.fn(),
      uploadVideoGeneration: vi.fn(),
      handleAssetDrop,
      shots: mockUseShots().shots,
      finalVideoMap: mockUseFinalVideoAvailable().finalVideoMap,
    }));

    const storedData = createStoredGenerationPayload({
      generationId: 'gallery-generation',
      variantId: 'gallery-variant',
      variantType: 'image',
      mediaId: 'gallery-media',
      imageUrl: 'https://example.com/gallery.png',
    });

    await result.current.onTimelineDrop(createDropEvent(storedData, ['application/x-generation', 'text/plain']));

    expect(registerGenerationAsset).toHaveBeenCalledTimes(1);
    expect(registerGenerationAsset).toHaveBeenCalledWith(expect.objectContaining({ generationId: 'gallery-generation', variantId: 'gallery-variant' }));
    expect(handleAssetDrop).toHaveBeenCalledTimes(1);
    const registeredAssetId = handleAssetDrop.mock.calls[0]?.[0];
    expect(registeredAssetId).toEqual(expect.any(String));
    expect(handleAssetDrop).toHaveBeenCalledWith(
      registeredAssetId,
      'V1',
      12,
      false,
      false,
      expect.objectContaining({
        assetKey: registeredAssetId,
        mediaType: 'image',
      }),
    );
  });

  it('clears drop state when dragleave leaves the wrapper entirely', () => {
    const dataRef = { current: null } as React.MutableRefObject<DropTestData | null>;
    const pendingOpsRef = { current: 0 } as React.MutableRefObject<number>;
    const wrapper = document.createElement('div');
    wrapper.className = 'timeline-wrapper';
    wrapper.dataset.dragOver = 'true';
    const outside = document.createElement('div');

    const coordinator = {
      update: vi.fn(),
      showSecondaryGhosts: vi.fn(),
      end: vi.fn(),
      lastPosition: null,
      lastPlan: null,
      editAreaRef: { current: null },
    };

    const { result } = renderHook(() => useExternalDrop({
      dataRef,
      timelineId: 'timeline-1',
      pendingOpsRef,
      scale: 1,
      scaleWidth: 1,
      selectedTrackId: null,
      applyEdit: vi.fn(),
      patchRegistry: vi.fn(),
      registerAsset: vi.fn(),
      uploadAsset: vi.fn(),
      invalidateAssetRegistry: vi.fn(),
      assetResolver: { resolveAssetUrl: vi.fn() },
      coordinator,
      registerGenerationAsset: vi.fn(),
      uploadImageGeneration: vi.fn(),
      uploadVideoGeneration: vi.fn(),
      handleAssetDrop: vi.fn(),
      shots: mockUseShots().shots,
      finalVideoMap: mockUseFinalVideoAvailable().finalVideoMap,
    }));

    const dragLeaveEvent = {
      currentTarget: wrapper,
      relatedTarget: outside,
    } as unknown as React.DragEvent<HTMLDivElement>;

    result.current.onTimelineDragLeave(dragLeaveEvent);

    expect(coordinator.end).toHaveBeenCalled();
    expect(wrapper.dataset.dragOver).toBeUndefined();
  });

  it('drops multi-generation payloads sequentially and checks the multi payload before the single payload', async () => {
    const dataRef = {
      current: makeDropTestData({
        tracks: [{ id: 'V1', kind: 'visual', label: 'V1' }],
        rows: [],
        clipOrder: { V1: [] },
        registry: { assets: {} as Record<string, { file: string; type?: string; duration?: number }> },
      }),
    } as React.MutableRefObject<DropTestData>;
    const pendingOpsRef = { current: 0 } as React.MutableRefObject<number>;

    const patchRegistry = vi.fn((assetId: string, entry: { file: string; type?: string; duration?: number }) => {
      dataRef.current.registry.assets[assetId] = entry;
    });
    const registerGenerationAsset = vi.fn((generation: GenerationDropData & { durationSeconds?: number; assetId?: string }) => {
      const assetId = generation.assetId ?? `asset-${generation.generationId}`;
      const type = generation.variantType === 'video' ? 'video/mp4' : 'image/png';
      dataRef.current.registry.assets[assetId] = {
        file: generation.imageUrl,
        type,
        ...(typeof generation.durationSeconds === 'number' ? { duration: generation.durationSeconds } : {}),
      };
      return assetId;
    });
    const handleAssetDrop = vi.fn((
      _assetKey: string,
      trackId: string | undefined,
      _time: number,
      forceNewTrack?: boolean,
      insertAtTop?: boolean,
    ) => {
      if (!forceNewTrack) {
        return;
      }

      const newTrack = { id: 'V2', kind: 'visual', label: 'V2' };
      dataRef.current = {
        ...dataRef.current,
        tracks: insertAtTop
          ? [newTrack, ...dataRef.current.tracks]
          : [...dataRef.current.tracks, newTrack],
        rows: insertAtTop
          ? [{ id: 'V2', actions: [] }, ...dataRef.current.rows]
          : [...dataRef.current.rows, { id: 'V2', actions: [] }],
        clipOrder: {
          ...dataRef.current.clipOrder,
          V2: [],
        },
      };

      if (trackId) {
        throw new Error('expected first multi-drop to create a new track');
      }
    });

    const coordinator = {
      update: vi.fn(),
      showSecondaryGhosts: vi.fn(),
      end: vi.fn(),
      lastPosition: {
        time: 12,
        rowIndex: 0,
        trackId: undefined,
        trackKind: 'visual',
        trackName: '',
        isNewTrack: true,
        isNewTrackTop: false,
        isReject: false,
        newTrackKind: 'visual',
        screenCoords: {
          rowTop: 0,
          rowLeft: 0,
          rowWidth: 0,
          rowHeight: 0,
          clipLeft: 0,
          clipWidth: 0,
          ghostCenter: 0,
        },
      },
      editAreaRef: { current: null },
    };

    const { result } = renderHook(() => useExternalDrop({
      dataRef,
      timelineId: 'timeline-1',
      pendingOpsRef,
      scale: 1,
      scaleWidth: 1,
      selectedTrackId: null,
      applyEdit: vi.fn(),
      patchRegistry,
      registerAsset: vi.fn(),
      uploadAsset: vi.fn(),
      invalidateAssetRegistry: vi.fn(),
      assetResolver: { resolveAssetUrl: vi.fn() },
      coordinator,
      registerGenerationAsset,
      uploadImageGeneration: vi.fn(),
      uploadVideoGeneration: vi.fn(),
      handleAssetDrop,
      shots: mockUseShots().shots,
      finalVideoMap: mockUseFinalVideoAvailable().finalVideoMap,
    }));

    const multiItems: GenerationDropData[] = [
      {
        generationId: 'gen-video',
        variantType: 'video',
        imageUrl: 'https://example.com/video.mp4',
        metadata: {
          content_type: 'video/mp4',
          duration_seconds: 8,
        },
      },
      {
        generationId: 'gen-image',
        variantType: 'image',
        imageUrl: 'https://example.com/image.png',
        metadata: {
          content_type: 'image/png',
        },
      },
    ];
    const storedData = createStoredDragPayload(multiItems);
    const event = createDropEvent(storedData);

    await result.current.onTimelineDrop(event);

    expect(registerGenerationAsset).toHaveBeenCalledTimes(2);
    expect(registerGenerationAsset).toHaveBeenNthCalledWith(1, expect.objectContaining({
      generationId: 'gen-video',
      durationSeconds: 8,
    }));
    const firstRegisteredAssetId = registerGenerationAsset.mock.calls[0]?.[0]?.assetId as string;
    const secondRegisteredAssetId = registerGenerationAsset.mock.calls[1]?.[0]?.assetId as string;
    expect(handleAssetDrop).toHaveBeenNthCalledWith(
      1,
      firstRegisteredAssetId,
      undefined,
      12,
      true,
      false,
      expect.objectContaining({
        assetKey: firstRegisteredAssetId,
        mediaType: 'video',
      }),
    );
    expect(handleAssetDrop).toHaveBeenNthCalledWith(
      2,
      secondRegisteredAssetId,
      'V2',
      20,
      false,
      false,
      expect.objectContaining({
        assetKey: secondRegisteredAssetId,
        mediaType: 'image',
      }),
    );
    expect(dataRef.current.registry.assets[firstRegisteredAssetId]).toEqual({
      file: 'https://example.com/video.mp4',
      type: 'video/mp4',
      duration: 8,
    });
  });

  it('keeps an imported video at the length its stored params carry', async () => {
    const dataRef = {
      current: makeDropTestData({
        tracks: [{ id: 'V1', kind: 'visual', label: 'V1' }],
        rows: [{ id: 'V1', actions: [] }],
        clipOrder: { V1: [] },
        registry: { assets: {} as Record<string, { file: string; type?: string; duration?: number }> },
      }),
    } as React.MutableRefObject<DropTestData>;
    const pendingOpsRef = { current: 0 } as React.MutableRefObject<number>;
    const registerGenerationAsset = vi.fn((generation: GenerationDropData & { durationSeconds?: number; assetId?: string }) => {
      const assetId = generation.assetId ?? `asset-${generation.generationId}`;
      dataRef.current.registry.assets[assetId] = {
        file: generation.imageUrl,
        type: String(generation.metadata?.content_type ?? 'image/png'),
        ...(typeof generation.durationSeconds === 'number' ? { duration: generation.durationSeconds } : {}),
      };
      return assetId;
    });
    const handleAssetDrop = vi.fn();
    const { result } = renderHook(() => useExternalDrop({
      dataRef,
      timelineId: 'timeline-1',
      pendingOpsRef,
      scale: 1,
      scaleWidth: 1,
      selectedTrackId: null,
      applyEdit: vi.fn(),
      patchRegistry: vi.fn(),
      registerAsset: vi.fn(),
      uploadAsset: vi.fn(),
      invalidateAssetRegistry: vi.fn(),
      assetResolver: { resolveAssetUrl: vi.fn() },
      coordinator: {
        update: vi.fn(),
        showSecondaryGhosts: vi.fn(),
        end: vi.fn(),
        lastPosition: {
          time: 12,
          rowIndex: 0,
          trackId: 'V1',
          trackKind: 'visual',
          trackName: 'V1',
          isNewTrack: false,
          isNewTrackTop: false,
          isReject: false,
          newTrackKind: null,
          screenCoords: { rowTop: 0, rowLeft: 0, rowWidth: 0, rowHeight: 0, clipLeft: 0, clipWidth: 0, ghostCenter: 0 },
        },
        editAreaRef: { current: null },
      },
      registerGenerationAsset,
      uploadImageGeneration: vi.fn(),
      uploadVideoGeneration: vi.fn(),
      handleAssetDrop,
      shots: mockUseShots().shots,
      finalVideoMap: mockUseFinalVideoAvailable().finalVideoMap,
    }));

    // The gallery item keeps the generation's own metadata, whose stored `params`
    // is where the length the import measured lives.
    const storedData = createStoredGenerationPayload({
      generationId: 'gen-take',
      variantId: 'variant-take',
      variantType: 'video',
      imageUrl: 'https://example.com/take.webm',
      metadata: { content_type: 'video/webm', params: { duration_seconds: 12.5 } },
    });

    await result.current.onTimelineDrop(createDropEvent(storedData, ['application/x-generation', 'text/plain']));

    expect(registerGenerationAsset).toHaveBeenCalledWith(expect.objectContaining({
      generationId: 'gen-take',
      durationSeconds: 12.5,
    }));
    const registeredAssetId = registerGenerationAsset.mock.calls[0]?.[0]?.assetId ?? 'asset-gen-take';
    expect(dataRef.current.registry.assets[registeredAssetId]).toMatchObject({ type: 'video/webm', duration: 12.5 });
    expect(handleAssetDrop).toHaveBeenCalledWith(
      registeredAssetId,
      'V1',
      12,
      false,
      false,
      expect.objectContaining({ mediaType: 'video', durationSeconds: 12.5 }),
    );
  });

  it('keeps an imported WAV at its length, and places the item after it at the length it ended', async () => {
    const dataRef = {
      current: makeDropTestData({
        tracks: [{ id: 'V1', kind: 'visual', label: 'V1' }, { id: 'A1', kind: 'audio', label: 'A1' }],
        rows: [{ id: 'V1', actions: [] }, { id: 'A1', actions: [] }],
        clipOrder: { V1: [], A1: [] },
        registry: { assets: {} as Record<string, { file: string; type?: string; duration?: number }> },
      }),
    } as React.MutableRefObject<DropTestData>;
    const pendingOpsRef = { current: 0 } as React.MutableRefObject<number>;
    const registerGenerationAsset = vi.fn((generation: GenerationDropData & { durationSeconds?: number; assetId?: string }) => {
      const assetId = generation.assetId ?? `asset-${generation.generationId}`;
      dataRef.current.registry.assets[assetId] = {
        file: generation.imageUrl,
        type: String(generation.metadata?.content_type ?? 'image/png'),
        ...(typeof generation.durationSeconds === 'number' ? { duration: generation.durationSeconds } : {}),
      };
      return assetId;
    });
    const handleAssetDrop = vi.fn();
    const { result } = renderHook(() => useExternalDrop({
      dataRef,
      timelineId: 'timeline-1',
      pendingOpsRef,
      scale: 1,
      scaleWidth: 1,
      selectedTrackId: null,
      applyEdit: vi.fn(),
      patchRegistry: vi.fn(),
      registerAsset: vi.fn(),
      uploadAsset: vi.fn(),
      invalidateAssetRegistry: vi.fn(),
      assetResolver: { resolveAssetUrl: vi.fn() },
      coordinator: {
        update: vi.fn(),
        showSecondaryGhosts: vi.fn(),
        end: vi.fn(),
        lastPosition: {
          time: 12,
          rowIndex: 0,
          trackId: 'A1',
          trackKind: 'audio',
          trackName: 'A1',
          isNewTrack: false,
          isNewTrackTop: false,
          isReject: false,
          newTrackKind: null,
          screenCoords: { rowTop: 0, rowLeft: 0, rowWidth: 0, rowHeight: 0, clipLeft: 0, clipWidth: 0, ghostCenter: 0 },
        },
        editAreaRef: { current: null },
      },
      registerGenerationAsset,
      uploadImageGeneration: vi.fn(),
      uploadVideoGeneration: vi.fn(),
      handleAssetDrop,
      shots: mockUseShots().shots,
      finalVideoMap: mockUseFinalVideoAvailable().finalVideoMap,
    }));

    const voiceOnly = {
      generationId: 'gen-wav',
      variantId: 'variant-wav',
      variantType: 'audio',
      imageUrl: 'https://example.com/take.wav',
      metadata: { content_type: 'audio/wav', params: { duration_seconds: 4.2 } },
    };
    const storedData = createStoredGenerationPayload(voiceOnly);

    await result.current.onTimelineDrop(createDropEvent(storedData, ['application/x-generation', 'text/plain']));

    expect(registerGenerationAsset).toHaveBeenCalledWith(expect.objectContaining({ generationId: 'gen-wav', durationSeconds: 4.2 }));
    const wavAssetId = registerGenerationAsset.mock.calls[0]?.[0]?.assetId ?? 'asset-gen-wav';
    expect(dataRef.current.registry.assets[wavAssetId]).toMatchObject({ type: 'audio/wav', duration: 4.2 });
    expect(handleAssetDrop).toHaveBeenCalledWith(
      wavAssetId,
      'A1',
      12,
      false,
      false,
      expect.objectContaining({ mediaType: 'audio', durationSeconds: 4.2 }),
    );

    // Several at once: the second item follows the first one's real length, not five seconds.
    handleAssetDrop.mockClear();
    registerGenerationAsset.mockClear();
    const several = createStoredDragPayload([
      { generationId: 'gen-take', variantId: 'variant-take', variantType: 'video', imageUrl: 'https://example.com/take.webm',
        metadata: { content_type: 'video/webm', params: { duration_seconds: 12.5 } } },
      voiceOnly,
    ]);

    await result.current.onTimelineDrop(createDropEvent(several));

    expect(registerGenerationAsset).toHaveBeenNthCalledWith(1, expect.objectContaining({ generationId: 'gen-take', durationSeconds: 12.5 }));
    expect(registerGenerationAsset).toHaveBeenNthCalledWith(2, expect.objectContaining({ generationId: 'gen-wav', durationSeconds: 4.2 }));
    expect(handleAssetDrop.mock.calls[0]?.[2]).toBe(12);
    expect(handleAssetDrop.mock.calls[1]?.[2]).toBe(24.5);
  });

  it('tracks pending uploads per file until each async upload settles', async () => {
    const dataRef = {
      current: makeDropTestData({
        tracks: [{ id: 'V1', kind: 'visual', label: 'V1' }],
        rows: [{ id: 'V1', actions: [] }],
        clipOrder: { V1: [] },
        registry: { assets: {} as Record<string, { file: string; type?: string; duration?: number }> },
      }),
    } as React.MutableRefObject<DropTestData>;
    const pendingOpsRef = { current: 0 } as React.MutableRefObject<number>;
    const firstUpload = deferred<{
      generationId: string;
      variantType: 'video';
      imageUrl: string;
      thumbUrl: string;
      durationSeconds?: number;
      metadata: {
        content_type: string;
        original_filename: string;
      };
    }>();
    const secondUpload = deferred<{
      generationId: string;
      variantType: 'video';
      imageUrl: string;
      thumbUrl: string;
      durationSeconds?: number;
      metadata: {
        content_type: string;
        original_filename: string;
      };
    }>();
    const uploadQueue = [firstUpload, secondUpload];

    const applyEdit = vi.fn();
    const uploadVideoGeneration = vi
      .fn<(file: File) => Promise<{
        generationId: string;
        variantType: 'video';
        imageUrl: string;
        thumbUrl: string;
        durationSeconds?: number;
        metadata: {
          content_type: string;
          original_filename: string;
        };
      }>>()
      .mockImplementation(() => {
        const nextUpload = uploadQueue.shift();
        if (!nextUpload) {
          throw new Error('unexpected upload');
        }

        return nextUpload.promise;
      });
    const consoleError = vi.spyOn(console, 'error').mockImplementation(() => {});

    const coordinator = {
      update: vi.fn(),
      showSecondaryGhosts: vi.fn(),
      end: vi.fn(),
      lastPosition: {
        time: 12,
        rowIndex: 0,
        trackId: 'V1',
        trackKind: 'visual',
        trackName: 'V1',
        isNewTrack: false,
        isNewTrackTop: false,
        isReject: false,
        newTrackKind: null,
        screenCoords: {
          rowTop: 0,
          rowLeft: 0,
          rowWidth: 0,
          rowHeight: 0,
          clipLeft: 0,
          clipWidth: 0,
          ghostCenter: 0,
        },
      },
      editAreaRef: { current: null },
    };

    const { result } = renderHook(() => useExternalDrop({
      dataRef,
      timelineId: 'timeline-1',
      pendingOpsRef,
      scale: 1,
      scaleWidth: 1,
      selectedTrackId: null,
      applyEdit,
      patchRegistry: vi.fn(),
      registerAsset: vi.fn(),
      uploadAsset: vi.fn(),
      invalidateAssetRegistry: vi.fn(),
      assetResolver: { resolveAssetUrl: vi.fn(async (file: string) => `https://cdn.example/${file}`) },
      coordinator,
      registerGenerationAsset: vi.fn(),
      uploadImageGeneration: vi.fn(),
      uploadVideoGeneration,
      handleAssetDrop: vi.fn(),
      shots: mockUseShots().shots,
      finalVideoMap: mockUseFinalVideoAvailable().finalVideoMap,
    }));

    const event = createFileDropEvent([
      new File(['one'], 'one.mp4', { type: 'video/mp4' }),
      new File(['two'], 'two.mp4', { type: 'video/mp4' }),
    ]);

    await act(async () => {
      await result.current.onTimelineDrop(event);
    });

    expect(uploadVideoGeneration).toHaveBeenCalledTimes(2);
    expect(pendingOpsRef.current).toBe(2);

    firstUpload.resolve({
      generationId: 'gen-1',
      variantType: 'video',
      imageUrl: 'https://cdn.example/one.mp4',
      thumbUrl: 'https://cdn.example/one.jpg',
      durationSeconds: 4,
      metadata: {
        content_type: 'video/mp4',
        original_filename: 'one.mp4',
      },
    });
    await waitFor(() => {
      expect(pendingOpsRef.current).toBe(1);
    });

    secondUpload.reject(new Error('upload failed'));
    await waitFor(() => {
      expect(pendingOpsRef.current).toBe(0);
    });

    expect(consoleError).toHaveBeenCalledWith('[drop] Upload failed:', expect.any(Error));
    expect(applyEdit).toHaveBeenCalled();
  });

  it('uses the local bridge direct asset flow for non-generation audio without mutating the timeline before bytes and registry succeed', async () => {
    mockRuntime.provider = { persistenceEnabled: true, supportsDirectAssetUpload: true } as unknown as DataProvider;

    const dataRef = {
      current: makeDropTestData({
        tracks: [{ id: 'V1', kind: 'visual', label: 'V1' }],
        rows: [{ id: 'V1', actions: [] }],
        clipOrder: { V1: [] },
        registry: { assets: {} as Record<string, { file: string; type?: string; duration?: number }> },
      }),
    } as React.MutableRefObject<DropTestData>;
    const pendingOpsRef = { current: 0 } as React.MutableRefObject<number>;
    const upload = deferred<{
      assetId: string;
      entry: {
        file: string;
        type: string;
        duration: number;
      };
    }>();
    const prepareAssetUpload = vi.fn(async () => upload.promise);
    const uploadAsset = vi.fn();
    const patchRegistry = vi.fn((assetId: string, entry: { file: string; type?: string; duration?: number }) => {
      dataRef.current.registry.assets[assetId] = entry;
    });
    const handleAssetDrop = vi.fn();
    const resolveAssetUrl = vi.fn(async (file: string) => `http://127.0.0.1:17333/${file}`);

    const coordinator = {
      update: vi.fn(),
      showSecondaryGhosts: vi.fn(),
      end: vi.fn(),
      lastPosition: {
        time: 12,
        rowIndex: 0,
        trackId: 'V1',
        trackKind: 'visual',
        trackName: 'V1',
        isNewTrack: false,
        isNewTrackTop: false,
        isReject: false,
        newTrackKind: null,
        screenCoords: {
          rowTop: 0,
          rowLeft: 0,
          rowWidth: 0,
          rowHeight: 0,
          clipLeft: 0,
          clipWidth: 0,
          ghostCenter: 0,
        },
      },
      editAreaRef: { current: null },
    };

    const { result } = renderHook(() => useExternalDrop({
      dataRef,
      pendingOpsRef,
      scale: 1,
      scaleWidth: 1,
      selectedTrackId: null,
      applyEdit: vi.fn(),
      patchRegistry,
      prepareAssetUpload,
      uploadAsset,
      invalidateAssetRegistry: vi.fn(),
      resolveAssetUrl,
      coordinator,
      registerGenerationAsset: vi.fn(),
      uploadImageGeneration: vi.fn(),
      uploadVideoGeneration: vi.fn(),
      handleAssetDrop,
      shots: mockUseShots().shots,
      finalVideoMap: mockUseFinalVideoAvailable().finalVideoMap,
    }));

    const event = createFileDropEvent([
      new File(['audio'], 'clip.mp3', { type: 'audio/mpeg' }),
    ]);

    const dropPromise = act(async () => {
      await result.current.onTimelineDrop(event);
    });

    expect(prepareAssetUpload).toHaveBeenCalledTimes(1);
    expect(uploadAsset).not.toHaveBeenCalled();
    expect(patchRegistry).not.toHaveBeenCalled();
    expect(handleAssetDrop).not.toHaveBeenCalled();

    upload.resolve({
      assetId: 'asset-local',
      entry: {
        file: 'local-drops/clip.mp3',
        type: 'audio/mpeg',
        duration: 8,
      },
    });
    await dropPromise;

    expect(prepareAssetUpload).toHaveBeenCalledTimes(1);
    expect(uploadAsset).not.toHaveBeenCalled();
    expect(patchRegistry).not.toHaveBeenCalled();
    expect(handleAssetDrop).toHaveBeenCalledWith(
      'asset-local',
      'V1',
      12,
      false,
      false,
      expect.objectContaining({
        assetKey: 'asset-local',
        mediaType: 'audio',
        entry: {
          file: 'local-drops/clip.mp3',
          type: 'audio/mpeg',
          duration: 8,
        },
      }),
    );
    expect(pendingOpsRef.current).toBe(0);
  });

  it('shows a toast and leaves timeline state unchanged when local asset drop is unsupported', async () => {
    mockRuntime.provider = { persistenceEnabled: true, supportsDirectAssetUpload: true } as unknown as DataProvider;

    const initialData = makeDropTestData({
      tracks: [{ id: 'V1', kind: 'visual', label: 'V1' }],
      rows: [{ id: 'V1', actions: [] }],
      clipOrder: { V1: [] },
      registry: { assets: {} as Record<string, { file: string; type?: string; duration?: number }> },
    });
    const dataRef = {
      current: initialData,
    } as React.MutableRefObject<DropTestData>;
    const uploadAsset = vi.fn(async () => {
      throw new Error('Local asset drop requires a browser with File System Access support');
    });
    const patchRegistry = vi.fn();
    const handleAssetDrop = vi.fn();

    const coordinator = {
      update: vi.fn(),
      showSecondaryGhosts: vi.fn(),
      end: vi.fn(),
      lastPosition: {
        time: 12,
        rowIndex: 0,
        trackId: 'V1',
        trackKind: 'visual',
        trackName: 'V1',
        isNewTrack: false,
        isNewTrackTop: false,
        isReject: false,
        newTrackKind: null,
        screenCoords: {
          rowTop: 0,
          rowLeft: 0,
          rowWidth: 0,
          rowHeight: 0,
          clipLeft: 0,
          clipWidth: 0,
          ghostCenter: 0,
        },
      },
      editAreaRef: { current: null },
    };

    const { result } = renderHook(() => useExternalDrop({
      dataRef,
      pendingOpsRef: { current: 0 },
      scale: 1,
      scaleWidth: 1,
      selectedTrackId: null,
      applyEdit: vi.fn(),
      patchRegistry,
      uploadAsset,
      invalidateAssetRegistry: vi.fn(),
      resolveAssetUrl: vi.fn(),
      coordinator,
      registerGenerationAsset: vi.fn(),
      uploadImageGeneration: vi.fn(),
      uploadVideoGeneration: vi.fn(),
      handleAssetDrop,
      shots: mockUseShots().shots,
      finalVideoMap: mockUseFinalVideoAvailable().finalVideoMap,
    }));

    await act(async () => {
      await result.current.onTimelineDrop(createFileDropEvent([
        new File(['video'], 'clip.mp4', { type: 'video/mp4' }),
      ]));
    });

    expect(patchRegistry).not.toHaveBeenCalled();
    expect(handleAssetDrop).not.toHaveBeenCalled();
    expect(dataRef.current).toBe(initialData);
    expect(mockToastError).toHaveBeenCalledWith('Failed to save asset', {
      description: 'This editor backend does not support Runtime image/video imports',
    });
  });

  it('drops a shot as one rows edit with group start plus ordered children from loop state and never calls handleAssetDrop', async () => {
    mockUseShots.mockReturnValue({
      shots: [{
        id: 'shot-1',
        name: 'Shot 1',
        images: [
          { generation_id: 'gen-1', primary_variant_id: 'variant-1', imageUrl: 'https://example.com/1.png', thumbUrl: 'https://example.com/1-thumb.png', contentType: 'image/png', type: 'image' },
          { generation_id: 'gen-2', imageUrl: 'https://example.com/2.png', thumbUrl: 'https://example.com/2-thumb.png', contentType: 'image/png', type: 'image' },
        ],
      }],
      isLoading: false,
      error: null,
      refetchShots: vi.fn(),
    });

    const dataRef = {
      current: makeDropTestData(),
    } as React.MutableRefObject<DropTestData>;
    const pendingOpsRef = { current: 0 } as React.MutableRefObject<number>;
    const applyEdit = vi.fn();
    const handleAssetDrop = vi.fn();
    const registerGenerationAsset = vi.fn((generation: GenerationDropData) => {
      const assetId = `asset-${generation.generationId}`;
      dataRef.current.registry.assets[assetId] = {
        file: generation.imageUrl,
        type: 'image/png',
      };
      return assetId;
    });

    const coordinator = {
      update: vi.fn(),
      showSecondaryGhosts: vi.fn(),
      end: vi.fn(),
      lastPosition: {
        time: 12,
        rowIndex: 0,
        trackId: 'V1',
        trackKind: 'visual',
        trackName: 'V1',
        isNewTrack: false,
        isNewTrackTop: false,
        isReject: false,
        newTrackKind: null,
        screenCoords: {
          rowTop: 0,
          rowLeft: 0,
          rowWidth: 0,
          rowHeight: 0,
          clipLeft: 0,
          clipWidth: 0,
          ghostCenter: 0,
        },
      },
      editAreaRef: { current: null },
    };

    const { result } = renderHook(() => useExternalDrop({
      dataRef,
      timelineId: 'timeline-1',
      pendingOpsRef,
      scale: 1,
      scaleWidth: 1,
      selectedTrackId: null,
      applyEdit,
      patchRegistry: vi.fn(),
      registerAsset: vi.fn(),
      uploadAsset: vi.fn(),
      invalidateAssetRegistry: vi.fn(),
      assetResolver: { resolveAssetUrl: vi.fn() },
      coordinator,
      registerGenerationAsset,
      uploadImageGeneration: vi.fn(),
      uploadVideoGeneration: vi.fn(),
      handleAssetDrop,
      shots: mockUseShots().shots,
      finalVideoMap: mockUseFinalVideoAvailable().finalVideoMap,
    }));

    const event = createDropEvent(
      createStoredShotPayload({
        shotId: 'shot-1',
        shotName: 'Shot 1',
        imageGenerationIds: ['gen-1', 'gen-2'],
      }),
      ['application/x-shot', 'text/plain'],
    );

    await result.current.onTimelineDrop(event);

    expect(registerGenerationAsset).toHaveBeenCalledTimes(2);
    // Each shot image registers with the variant it shows; a shot image without one carries no variant.
    expect(registerGenerationAsset).toHaveBeenNthCalledWith(1, expect.objectContaining({ generationId: 'gen-1', variantId: 'variant-1' }));
    expect(registerGenerationAsset.mock.calls[1][0]).toMatchObject({ generationId: 'gen-2' });
    expect(registerGenerationAsset.mock.calls[1][0]).not.toHaveProperty('variantId');
    expect(handleAssetDrop).not.toHaveBeenCalled();
    expect(applyEdit).toHaveBeenCalledTimes(1);

    const [mutation, options] = applyEdit.mock.calls[0];
    const createdClipIds = mutation.rows[0].actions.map((action: { id: string }) => action.id);
    expect(mutation.type).toBe('rows');
    expect(mutation.pinnedShotGroupsOverride).toEqual([{
      shotId: 'shot-1',
      trackId: 'V1',
      clipIds: createdClipIds,
      mode: 'images',
    }]);
    expect(mutation.rows).toEqual([{
      id: 'V1',
      actions: [
        { id: createdClipIds[0], start: 12, end: 17, effectId: `effect-${createdClipIds[0]}` },
        { id: createdClipIds[1], start: 17, end: 22, effectId: `effect-${createdClipIds[1]}` },
      ],
    }]);
    expect(mutation.clipOrderOverride).toEqual({ V1: createdClipIds });
    expect(Object.keys(mutation.metaUpdates)).toEqual(createdClipIds);
    expect(options).toEqual({ selectedClipId: createdClipIds[0], selectedTrackId: 'V1' });
  });

  it('drops a shot to its final video by default when one exists', async () => {
    mockUseShots.mockReturnValue({
      shots: [{
        id: 'shot-1',
        name: 'Shot 1',
        images: [
          { generation_id: 'gen-1', imageUrl: 'https://example.com/1.png', thumbUrl: 'https://example.com/1-thumb.png', contentType: 'image/png', type: 'image' },
        ],
      }],
      isLoading: false,
      error: null,
      refetchShots: vi.fn(),
    });
    mockUseFinalVideoAvailable.mockReturnValue({
      finalVideoMap: new Map([[
        'shot-1',
        {
          id: 'final-1',
          location: 'https://example.com/final.mp4',
          thumbnailUrl: 'https://example.com/final-thumb.jpg',
        },
      ]]),
      dismissFinalVideo: vi.fn(),
    });
    mockExtractVideoMetadataFromUrl.mockResolvedValue({
      duration_seconds: 3.5,
      frame_rate: 30,
      total_frames: 105,
      width: 1920,
      height: 1080,
      file_size: 0,
    });

    const dataRef = {
      current: makeDropTestData(),
    } as React.MutableRefObject<DropTestData>;
    const pendingOpsRef = { current: 0 } as React.MutableRefObject<number>;
    const applyEdit = vi.fn();
    const handleAssetDrop = vi.fn();
    const registerGenerationAsset = vi.fn((generation: GenerationDropData & { durationSeconds?: number }) => {
      const assetId = `asset-${generation.generationId}`;
      dataRef.current.registry.assets[assetId] = {
        file: generation.imageUrl,
        type: generation.variantType === 'video' ? 'video/mp4' : 'image/png',
        ...(typeof generation.durationSeconds === 'number' ? { duration: generation.durationSeconds } : {}),
      };
      return assetId;
    });

    const coordinator = {
      update: vi.fn(),
      showSecondaryGhosts: vi.fn(),
      end: vi.fn(),
      lastPosition: {
        time: 12,
        rowIndex: 0,
        trackId: 'V1',
        trackKind: 'visual',
        trackName: 'V1',
        isNewTrack: false,
        isNewTrackTop: false,
        isReject: false,
        newTrackKind: null,
        screenCoords: {
          rowTop: 0,
          rowLeft: 0,
          rowWidth: 0,
          rowHeight: 0,
          clipLeft: 0,
          clipWidth: 0,
          ghostCenter: 0,
        },
      },
      editAreaRef: { current: null },
    };

    const { result } = renderHook(() => useExternalDrop({
      dataRef,
      timelineId: 'timeline-1',
      pendingOpsRef,
      scale: 1,
      scaleWidth: 1,
      selectedTrackId: null,
      applyEdit,
      patchRegistry: vi.fn(),
      registerAsset: vi.fn(),
      uploadAsset: vi.fn(),
      invalidateAssetRegistry: vi.fn(),
      assetResolver: { resolveAssetUrl: vi.fn() },
      coordinator,
      registerGenerationAsset,
      uploadImageGeneration: vi.fn(),
      uploadVideoGeneration: vi.fn(),
      handleAssetDrop,
      shots: mockUseShots().shots,
      finalVideoMap: mockUseFinalVideoAvailable().finalVideoMap,
    }));

    const event = createDropEvent(
      createStoredShotPayload({
        shotId: 'shot-1',
        shotName: 'Shot 1',
        imageGenerationIds: ['gen-1'],
      }),
      ['application/x-shot', 'text/plain'],
    );

    await result.current.onTimelineDrop(event);

    expect(registerGenerationAsset).toHaveBeenCalledTimes(1);
    expect(registerGenerationAsset).toHaveBeenCalledWith(expect.objectContaining({
      generationId: 'final-1',
      variantType: 'video',
      imageUrl: 'https://example.com/final.mp4',
      thumbUrl: 'https://example.com/final-thumb.jpg',
      durationSeconds: 3.5,
    }));
    expect(handleAssetDrop).not.toHaveBeenCalled();

    const [mutation, options] = applyEdit.mock.calls[0];
    const createdClipId = mutation.rows[0].actions[0].id;
    expect(mutation.pinnedShotGroupsOverride).toEqual([{
      shotId: 'shot-1',
      trackId: 'V1',
      clipIds: [createdClipId],
      mode: 'video',
      videoAssetKey: 'asset-final-1',
    }]);
    expect(mutation.rows).toEqual([{
      id: 'V1',
      actions: [
        { id: createdClipId, start: 12, end: 15.5, effectId: `effect-${createdClipId}` },
      ],
    }]);
    expect(options).toEqual({ selectedClipId: createdClipId, selectedTrackId: 'V1' });
  });

  it('retries final video duration resolution once before falling back to five seconds', async () => {
    mockUseShots.mockReturnValue({
      shots: [{
        id: 'shot-1',
        name: 'Shot 1',
        images: [
          { generation_id: 'gen-1', imageUrl: 'https://example.com/1.png', thumbUrl: 'https://example.com/1-thumb.png', contentType: 'image/png', type: 'image' },
        ],
      }],
      isLoading: false,
      error: null,
      refetchShots: vi.fn(),
    });
    mockUseFinalVideoAvailable.mockReturnValue({
      finalVideoMap: new Map([[
        'shot-1',
        {
          id: 'final-1',
          location: 'https://example.com/final.mp4',
          thumbnailUrl: 'https://example.com/final-thumb.jpg',
        },
      ]]),
      dismissFinalVideo: vi.fn(),
    });
    mockExtractVideoMetadataFromUrl
      .mockResolvedValueOnce({
        duration_seconds: undefined,
      })
      .mockResolvedValueOnce({
        duration_seconds: 3.5,
        frame_rate: 30,
        total_frames: 105,
        width: 1920,
        height: 1080,
        file_size: 0,
      });

    const dataRef = {
      current: makeDropTestData(),
    } as React.MutableRefObject<DropTestData>;
    const pendingOpsRef = { current: 0 } as React.MutableRefObject<number>;
    const applyEdit = vi.fn();
    const registerGenerationAsset = vi.fn((generation: GenerationDropData & { durationSeconds?: number }) => {
      const assetId = `asset-${generation.generationId}`;
      dataRef.current.registry.assets[assetId] = {
        file: generation.imageUrl,
        type: generation.variantType === 'video' ? 'video/mp4' : 'image/png',
        ...(typeof generation.durationSeconds === 'number' ? { duration: generation.durationSeconds } : {}),
      };
      return assetId;
    });

    const coordinator = {
      update: vi.fn(),
      showSecondaryGhosts: vi.fn(),
      end: vi.fn(),
      lastPosition: {
        time: 12,
        rowIndex: 0,
        trackId: 'V1',
        trackKind: 'visual',
        trackName: 'V1',
        isNewTrack: false,
        isNewTrackTop: false,
        isReject: false,
        newTrackKind: null,
        screenCoords: {
          rowTop: 0,
          rowLeft: 0,
          rowWidth: 0,
          rowHeight: 0,
          clipLeft: 0,
          clipWidth: 0,
          ghostCenter: 0,
        },
      },
      editAreaRef: { current: null },
    };

    const { result } = renderHook(() => useExternalDrop({
      dataRef,
      timelineId: 'timeline-1',
      pendingOpsRef,
      scale: 1,
      scaleWidth: 1,
      selectedTrackId: null,
      applyEdit,
      patchRegistry: vi.fn(),
      registerAsset: vi.fn(),
      uploadAsset: vi.fn(),
      invalidateAssetRegistry: vi.fn(),
      assetResolver: { resolveAssetUrl: vi.fn() },
      coordinator,
      registerGenerationAsset,
      uploadImageGeneration: vi.fn(),
      uploadVideoGeneration: vi.fn(),
      handleAssetDrop: vi.fn(),
      shots: mockUseShots().shots,
      finalVideoMap: mockUseFinalVideoAvailable().finalVideoMap,
    }));

    const event = createDropEvent(
      createStoredShotPayload({
        shotId: 'shot-1',
        shotName: 'Shot 1',
        imageGenerationIds: ['gen-1'],
      }),
      ['application/x-shot', 'text/plain'],
    );

    await result.current.onTimelineDrop(event);

    expect(mockExtractVideoMetadataFromUrl).toHaveBeenCalledTimes(2);
    expect(registerGenerationAsset).toHaveBeenCalledWith(expect.objectContaining({
      durationSeconds: 3.5,
    }));
    expect(applyEdit.mock.calls[0][0].rows[0].actions[0]).toEqual(expect.objectContaining({
      start: 12,
      end: 15.5,
    }));
  });

  it('keeps the registry duration unset but inserts a five-second clip when final video duration stays unresolved', async () => {
    mockUseShots.mockReturnValue({
      shots: [{
        id: 'shot-1',
        name: 'Shot 1',
        images: [
          { generation_id: 'gen-1', imageUrl: 'https://example.com/1.png', thumbUrl: 'https://example.com/1-thumb.png', contentType: 'image/png', type: 'image' },
        ],
      }],
      isLoading: false,
      error: null,
      refetchShots: vi.fn(),
    });
    mockUseFinalVideoAvailable.mockReturnValue({
      finalVideoMap: new Map([[
        'shot-1',
        {
          id: 'final-1',
          location: 'https://example.com/final.mp4',
          thumbnailUrl: 'https://example.com/final-thumb.jpg',
        },
      ]]),
      dismissFinalVideo: vi.fn(),
    });
    mockExtractVideoMetadataFromUrl
      .mockResolvedValueOnce({ duration_seconds: undefined })
      .mockResolvedValueOnce({ duration_seconds: undefined });

    const dataRef = {
      current: makeDropTestData(),
    } as React.MutableRefObject<DropTestData>;
    const pendingOpsRef = { current: 0 } as React.MutableRefObject<number>;
    const applyEdit = vi.fn();
    const registerGenerationAsset = vi.fn((generation: GenerationDropData & { durationSeconds?: number; assetId?: string }) => {
      const assetId = generation.assetId ?? `asset-${generation.generationId}`;
      dataRef.current.registry.assets[assetId] = {
        file: generation.imageUrl,
        type: 'video/mp4',
        ...(typeof generation.durationSeconds === 'number' ? { duration: generation.durationSeconds } : {}),
      };
      return assetId;
    });

    const coordinator = {
      update: vi.fn(),
      showSecondaryGhosts: vi.fn(),
      end: vi.fn(),
      lastPosition: {
        time: 12,
        rowIndex: 0,
        trackId: 'V1',
        trackKind: 'visual',
        trackName: 'V1',
        isNewTrack: false,
        isNewTrackTop: false,
        isReject: false,
        newTrackKind: null,
        screenCoords: {
          rowTop: 0,
          rowLeft: 0,
          rowWidth: 0,
          rowHeight: 0,
          clipLeft: 0,
          clipWidth: 0,
          ghostCenter: 0,
        },
      },
      editAreaRef: { current: null },
    };

    const { result } = renderHook(() => useExternalDrop({
      dataRef,
      pendingOpsRef,
      scale: 1,
      scaleWidth: 1,
      selectedTrackId: null,
      applyEdit,
      patchRegistry: vi.fn(),
      registerAsset: vi.fn(),
      uploadAsset: vi.fn(),
      invalidateAssetRegistry: vi.fn(),
      resolveAssetUrl: vi.fn(),
      coordinator,
      registerGenerationAsset,
      uploadImageGeneration: vi.fn(),
      uploadVideoGeneration: vi.fn(),
      handleAssetDrop: vi.fn(),
      finalVideoMap: mockUseFinalVideoAvailable().finalVideoMap,
    }));

    const event = createDropEvent(
      createStoredShotPayload({
        shotId: 'shot-1',
        shotName: 'Shot 1',
        imageGenerationIds: ['gen-1'],
      }),
      ['application/x-shot', 'text/plain'],
    );

    await result.current.onTimelineDrop(event);

    expect(mockExtractVideoMetadataFromUrl).toHaveBeenCalledTimes(2);
    expect(registerGenerationAsset).toHaveBeenCalledWith(expect.not.objectContaining({
      durationSeconds: expect.any(Number),
    }));
    expect(applyEdit.mock.calls[0][0].rows[0].actions[0]).toEqual(expect.objectContaining({
      start: 12,
      end: 17,
    }));
  });

  it('routes file drops through the generation-upload skeleton path when the provider does not support direct asset upload', async () => {
    // Provider does not declare supportsDirectAssetUpload — directAssetUploadAllFiles should be false
    mockRuntime.provider = { persistenceEnabled: true };

    const dataRef = {
      current: makeDropTestData({
        tracks: [{ id: 'V1', kind: 'visual', label: 'V1' }],
        rows: [{ id: 'V1', actions: [] }],
        clipOrder: { V1: [] },
        registry: { assets: {} },
      }),
    } as React.MutableRefObject<DropTestData>;
    const pendingOpsRef = { current: 0 } as React.MutableRefObject<number>;
    const applyEdit = vi.fn();
    const uploadVideoGeneration = vi.fn(async () => ({
      generationId: 'gen-vid',
      variantType: 'video' as const,
      imageUrl: 'https://cdn.example/uploaded.mp4',
      thumbUrl: 'https://cdn.example/thumb.jpg',
      metadata: { content_type: 'video/mp4', original_filename: 'clip.mp4' },
    }));
    const registerGenerationAsset = vi.fn((gen: { generationId: string }) => `asset-${gen.generationId}`);
    const handleAssetDrop = vi.fn();

    const coordinator = {
      update: vi.fn(),
      showSecondaryGhosts: vi.fn(),
      end: vi.fn(),
      lastPosition: {
        time: 12,
        rowIndex: 0,
        trackId: 'V1',
        trackKind: 'visual',
        trackName: 'V1',
        isNewTrack: false,
        isNewTrackTop: false,
        isReject: false,
        newTrackKind: null,
        screenCoords: { rowTop: 0, rowLeft: 0, rowWidth: 0, rowHeight: 0, clipLeft: 0, clipWidth: 0, ghostCenter: 0 },
      },
      editAreaRef: { current: null },
    };

    const { result } = renderHook(() => useExternalDrop({
      dataRef,
      pendingOpsRef,
      scale: 1,
      scaleWidth: 1,
      selectedTrackId: null,
      applyEdit,
      patchRegistry: vi.fn(),
      uploadAsset: vi.fn(),
      invalidateAssetRegistry: vi.fn(),
      resolveAssetUrl: vi.fn(),
      coordinator,
      registerGenerationAsset,
      uploadImageGeneration: vi.fn(),
      uploadVideoGeneration,
      handleAssetDrop,
      shots: mockUseShots().shots,
      finalVideoMap: mockUseFinalVideoAvailable().finalVideoMap,
    }));

    const event = createFileDropEvent([
      new File(['video'], 'clip.mp4', { type: 'video/mp4' }),
    ]);

    await act(async () => {
      await result.current.onTimelineDrop(event);
    });

    // Non-Astrid path: skeleton clip is placed synchronously first (applyEdit with save:false)
    const skeletonCalls = applyEdit.mock.calls.filter(
      ([_mutation, opts]: [unknown, unknown]) =>
        opts && typeof opts === 'object' && (opts as Record<string, unknown>).save === false,
    );
    expect(skeletonCalls.length).toBeGreaterThanOrEqual(1);
    const skeletonMutation = skeletonCalls[0]![0] as { type: string; metaUpdates: Record<string, { asset: string }> };
    expect(skeletonMutation.type).toBe('rows');
    const skeletonKey = Object.keys(skeletonMutation.metaUpdates)[0];
    expect(skeletonKey).toBeDefined();
    expect(skeletonMutation.metaUpdates[skeletonKey].asset).toContain('uploading:');

    // Then the async generation upload fires
    expect(uploadVideoGeneration).toHaveBeenCalledTimes(1);
    expect(uploadVideoGeneration).toHaveBeenCalledWith(expect.objectContaining({ name: 'clip.mp4' }));
  });

  it('places the media files of a dropped folder in name order and skips non-media files', async () => {
    mockRuntime.provider = { persistenceEnabled: true };

    const dataRef = {
      current: makeDropTestData({
        tracks: [{ id: 'V1', kind: 'visual', label: 'V1' }],
        rows: [{ id: 'V1', actions: [] }],
        clipOrder: { V1: [] },
        registry: { assets: {} },
      }),
    } as React.MutableRefObject<DropTestData>;
    const pendingOpsRef = { current: 0 } as React.MutableRefObject<number>;
    const applyEdit = vi.fn();
    const uploadVideoGeneration = vi.fn(async (file: File) => ({
      generationId: `gen-${file.name}`,
      variantType: 'video' as const,
      imageUrl: `https://cdn.example/${file.name}`,
      thumbUrl: `https://cdn.example/${file.name}.jpg`,
      metadata: { content_type: 'video/mp4', original_filename: file.name },
    }));

    const coordinator = {
      update: vi.fn(),
      showSecondaryGhosts: vi.fn(),
      end: vi.fn(),
      lastPosition: {
        time: 12,
        rowIndex: 0,
        trackId: 'V1',
        trackKind: 'visual',
        trackName: 'V1',
        isNewTrack: false,
        isNewTrackTop: false,
        isReject: false,
        newTrackKind: null,
        screenCoords: { rowTop: 0, rowLeft: 0, rowWidth: 0, rowHeight: 0, clipLeft: 0, clipWidth: 0, ghostCenter: 0 },
      },
      editAreaRef: { current: null },
    };

    const { result } = renderHook(() => useExternalDrop({
      dataRef,
      pendingOpsRef,
      scale: 1,
      scaleWidth: 1,
      selectedTrackId: null,
      applyEdit,
      patchRegistry: vi.fn(),
      uploadAsset: vi.fn(),
      invalidateAssetRegistry: vi.fn(),
      resolveAssetUrl: vi.fn(),
      coordinator,
      registerGenerationAsset: vi.fn((gen: { generationId: string }) => `asset-${gen.generationId}`),
      uploadImageGeneration: vi.fn(),
      uploadVideoGeneration,
      handleAssetDrop: vi.fn(),
      shots: mockUseShots().shots,
      finalVideoMap: mockUseFinalVideoAvailable().finalVideoMap,
    }));

    const zulu = new File(['z'], 'zulu.mp4', { type: 'video/mp4' });
    const alpha = new File(['a'], 'alpha.mp4', { type: 'video/mp4' });
    const mike = new File(['m'], 'mike.mp4', { type: 'video/mp4' });
    const notes = new File(['n'], 'notes.txt', { type: 'text/plain' });
    const folder = folderEntry('clips', [
      folderFileEntry('/clips/zulu.mp4', zulu),
      folderFileEntry('/clips/notes.txt', notes),
      folderFileEntry('/clips/alpha.mp4', alpha),
      folderFileEntry('/clips/mike.mp4', mike),
    ]);

    await act(async () => {
      await result.current.onTimelineDrop(createFolderDropEvent([folder]));
    });

    expect(uploadVideoGeneration.mock.calls.map(([file]) => file.name)).toEqual([
      'alpha.mp4',
      'mike.mp4',
      'zulu.mp4',
    ]);
    expect(uploadVideoGeneration).not.toHaveBeenCalledWith(notes);
  });

  it('places a plain single-file audio drop when Chromium lists it in dataTransfer.items too', async () => {
    // Chromium populates `items` for a plain file drop; only a real directory entry may
    // route the drop through the folder walker, so this mp3 must reach the audio path.
    mockRuntime.provider = { persistenceEnabled: true, supportsDirectAssetUpload: true } as unknown as DataProvider;

    const dataRef = {
      current: makeDropTestData({
        tracks: [{ id: 'V1', kind: 'visual', label: 'V1' }],
        rows: [{ id: 'V1', actions: [] }],
        clipOrder: { V1: [] },
        registry: { assets: {} as Record<string, { file: string; type?: string; duration?: number }> },
      }),
    } as React.MutableRefObject<DropTestData>;
    const pendingOpsRef = { current: 0 } as React.MutableRefObject<number>;
    const prepareAssetUpload = vi.fn(async () => ({
      assetId: 'asset-local',
      entry: { file: 'local-drops/clip.mp3', type: 'audio/mpeg', duration: 8 },
    }));
    const handleAssetDrop = vi.fn();

    const coordinator = {
      update: vi.fn(),
      showSecondaryGhosts: vi.fn(),
      end: vi.fn(),
      lastPosition: {
        time: 12,
        rowIndex: 0,
        trackId: 'V1',
        trackKind: 'visual',
        trackName: 'V1',
        isNewTrack: false,
        isNewTrackTop: false,
        isReject: false,
        newTrackKind: null,
        screenCoords: { rowTop: 0, rowLeft: 0, rowWidth: 0, rowHeight: 0, clipLeft: 0, clipWidth: 0, ghostCenter: 0 },
      },
      editAreaRef: { current: null },
    };

    const { result } = renderHook(() => useExternalDrop({
      dataRef,
      pendingOpsRef,
      scale: 1,
      scaleWidth: 1,
      selectedTrackId: null,
      applyEdit: vi.fn(),
      patchRegistry: vi.fn(),
      prepareAssetUpload,
      uploadAsset: vi.fn(),
      invalidateAssetRegistry: vi.fn(),
      resolveAssetUrl: vi.fn(async (file: string) => `http://127.0.0.1:17333/${file}`),
      coordinator,
      registerGenerationAsset: vi.fn(),
      uploadImageGeneration: vi.fn(),
      uploadVideoGeneration: vi.fn(),
      handleAssetDrop,
      shots: mockUseShots().shots,
      finalVideoMap: mockUseFinalVideoAvailable().finalVideoMap,
    }));

    const clip = new File(['audio'], 'clip.mp3', { type: 'audio/mpeg' });
    await act(async () => {
      await result.current.onTimelineDrop(createChromiumFileDropEvent([clip]));
    });

    expect(prepareAssetUpload).toHaveBeenCalledWith(clip);
    expect(handleAssetDrop).toHaveBeenCalledWith(
      'asset-local',
      'V1',
      12,
      false,
      false,
      expect.objectContaining({ assetKey: 'asset-local', mediaType: 'audio' }),
    );
  });

  it('does not create a new track or patch assets when final video registration planning fails', async () => {
    mockUseShots.mockReturnValue({
      shots: [{
        id: 'shot-1',
        name: 'Shot 1',
        images: [
          { generation_id: 'gen-1', imageUrl: 'https://example.com/1.png', thumbUrl: 'https://example.com/1-thumb.png', contentType: 'image/png', type: 'image' },
        ],
      }],
      isLoading: false,
      error: null,
      refetchShots: vi.fn(),
    });
    mockUseFinalVideoAvailable.mockReturnValue({
      finalVideoMap: new Map([[
        'shot-1',
        {
          id: 'final-1',
          location: '',
          thumbnailUrl: null,
        },
      ]]),
      dismissFinalVideo: vi.fn(),
    });
    mockExtractVideoMetadataFromUrl.mockResolvedValue({ duration_seconds: 4 });

    const dataRef = {
      current: makeDropTestData(),
    } as React.MutableRefObject<DropTestData>;
    const pendingOpsRef = { current: 0 } as React.MutableRefObject<number>;
    const applyEdit = vi.fn();
    const registerGenerationAsset = vi.fn();
    const coordinator = {
      update: vi.fn(),
      showSecondaryGhosts: vi.fn(),
      end: vi.fn(),
      lastPosition: {
        time: 12,
        rowIndex: 0,
        trackId: 'V1',
        trackKind: 'visual',
        trackName: 'V1',
        isNewTrack: true,
        isNewTrackTop: false,
        isReject: false,
        newTrackKind: 'visual',
        screenCoords: {
          rowTop: 0,
          rowLeft: 0,
          rowWidth: 0,
          rowHeight: 0,
          clipLeft: 0,
          clipWidth: 0,
          ghostCenter: 0,
        },
      },
      editAreaRef: { current: null },
    };

    const { result } = renderHook(() => useExternalDrop({
      dataRef,
      pendingOpsRef,
      scale: 1,
      scaleWidth: 1,
      selectedTrackId: null,
      applyEdit,
      patchRegistry: vi.fn(),
      registerAsset: vi.fn(),
      uploadAsset: vi.fn(),
      invalidateAssetRegistry: vi.fn(),
      resolveAssetUrl: vi.fn(),
      coordinator,
      registerGenerationAsset,
      uploadImageGeneration: vi.fn(),
      uploadVideoGeneration: vi.fn(),
      handleAssetDrop: vi.fn(),
      finalVideoMap: mockUseFinalVideoAvailable().finalVideoMap,
    }));

    const event = createDropEvent(
      createStoredShotPayload({
        shotId: 'shot-1',
        shotName: 'Shot 1',
        imageGenerationIds: ['gen-1'],
      }),
      ['application/x-shot', 'text/plain'],
    );

    await result.current.onTimelineDrop(event);

    expect(registerGenerationAsset).not.toHaveBeenCalled();
    expect(applyEdit).not.toHaveBeenCalled();
    expect(dataRef.current.tracks).toEqual([{ id: 'V1', kind: 'visual', label: 'V1' }]);
    expect(dataRef.current.rows).toEqual([{ id: 'V1', actions: [] }]);
  });

  it.each([
    ['file', () => createFileDropEvent([new File(['blocked'], 'blocked.mp4', { type: 'video/mp4' })])],
    ['effect layer', () => createDropEvent({}, ['effect-layer'])],
    ['generation', () => createDropEvent(createStoredDragPayload([{
      generationId: 'blocked-generation',
      variantType: 'image',
      imageUrl: 'https://example.com/blocked.png',
    }]))],
  ])('blocks public read-only %s drops before preparation, upload, registration, or mutation', async (_label, eventFactory) => {
    mockRuntime.timelineEditability = {
      checkTimeline: () => ({ allowed: false, reason: 'timeline_read_only' }),
    };
    const dataRef = { current: makeDropTestData() } as React.MutableRefObject<DropTestData>;
    const before = structuredClone(dataRef.current);
    const pendingOpsRef = { current: 0 } as React.MutableRefObject<number>;
    const calls = {
      applyEdit: vi.fn(),
      prepareAssetUpload: vi.fn(),
      invalidateAssetRegistry: vi.fn(),
      resolveAssetUrl: vi.fn(),
      registerGenerationAsset: vi.fn(),
      prepareGenerationAsset: vi.fn(),
      uploadImageGeneration: vi.fn(),
      uploadVideoGeneration: vi.fn(),
      handleAssetDrop: vi.fn(),
      onSeekToTime: vi.fn(),
    };
    const coordinator = {
      update: vi.fn(),
      showSecondaryGhosts: vi.fn(),
      end: vi.fn(),
      lastPosition: {
        time: 12,
        rowIndex: 0,
        trackId: 'V1',
        trackKind: 'visual',
        trackName: 'V1',
        isNewTrack: false,
        isNewTrackTop: false,
        isReject: false,
        newTrackKind: null,
        screenCoords: { rowTop: 0, rowLeft: 0, rowWidth: 0, rowHeight: 0, clipLeft: 0, clipWidth: 0, ghostCenter: 0 },
      },
      editAreaRef: { current: null },
    };
    const { result } = renderHook(() => useExternalDrop({
      dataRef,
      pendingOpsRef,
      scale: 1,
      scaleWidth: 1,
      selectedTrackId: null,
      coordinator,
      finalVideoMap: new Map(),
      ...calls,
    }));

    const event = eventFactory();
    await act(async () => {
      await result.current.onTimelineDrop(event);
    });

    expect(event.preventDefault).toHaveBeenCalled();
    expect(event.stopPropagation).toHaveBeenCalled();
    expect(Object.values(calls).every((spy) => spy.mock.calls.length === 0)).toBe(true);
    expect(pendingOpsRef.current).toBe(0);
    expect(dataRef.current).toEqual(before);
  });

  describe('panel clip drops', () => {
    const OWNER = 'acme.worlds';
    function harness() {
      const dataRef = { current: makeDropTestData() } as React.MutableRefObject<DropTestData>;
      const coordinator = {
        update: vi.fn(),
        showSecondaryGhosts: vi.fn(),
        end: vi.fn(),
        lastPosition: {
          time: 9, rowIndex: 0, trackId: 'V1', trackKind: 'visual', trackName: 'V1', isNewTrack: false,
          isNewTrackTop: false, isReject: false, newTrackKind: null,
          screenCoords: { rowTop: 0, rowLeft: 0, rowWidth: 0, rowHeight: 0, clipLeft: 0, clipWidth: 0, ghostCenter: 0 },
        },
        editAreaRef: { current: null },
      };
      const timelineOps = {
        validate: vi.fn(() => ({ valid: true, diagnostics: [] })),
        apply: vi.fn(() => ({})),
        flush: vi.fn(async () => ({ version: 5 })),
      };
      const selectClips = vi.fn();
      const setSelectedTrackId = vi.fn();
      const store = {
        getState: () => ({
          timelineOps,
          timelineReader: { snapshot: () => ({ baseVersion: 4, clips: [{ id: 'clip-1' }] }) },
          ops: { selectClips, setSelectedTrackId },
          data: { dataRef: null, pendingOpsRef: null, selectedTrackId: null },
        }),
      };
      const hook = renderHook(() => useExternalDrop({
        store: store as never,
        dataRef,
        pendingOpsRef: { current: 0 },
        scale: 1,
        scaleWidth: 1,
        selectedTrackId: null,
        applyEdit: vi.fn(),
        invalidateAssetRegistry: vi.fn(),
        resolveAssetUrl: vi.fn(),
        coordinator,
        registerGenerationAsset: vi.fn(),
        uploadImageGeneration: vi.fn(),
        uploadVideoGeneration: vi.fn(),
        handleAssetDrop: vi.fn(),
        finalVideoMap: new Map(),
      }));
      return { hook, timelineOps, selectClips, setSelectedTrackId };
    }
    function startDrag(extensionId = OWNER) {
      const data: Record<string, string> = {};
      createPanelClipDragSource(extensionId, { ownerOf: () => extensionId })({ clipType: 'acme.scene', from: 1, to: 4 })!
        .onDragStart({ dataTransfer: { effectAllowed: 'none', setData: (t: string, v: string) => { data[t] = v; } } as unknown as DataTransfer });
      return data;
    }

    it('accepts the drag during drag over so the shared drop indicator shows', () => {
      const { hook } = harness();
      const data = startDrag();
      const event = createDropEvent(data, [PANEL_CLIP_DRAG_TYPE, 'asset-kind:visual']);
      hook.result.current.onTimelineDragOver(event);
      expect(event.preventDefault).toHaveBeenCalled();
      expect(event.currentTarget.dataset.dragOver).toBe('true');
    });

    it('inserts the clip at the drop time and track, selects it and seeks there', async () => {
      const { hook, timelineOps, selectClips, setSelectedTrackId } = harness();
      const data = startDrag();
      await act(async () => {
        await hook.result.current.onTimelineDrop(createDropEvent(data, [PANEL_CLIP_DRAG_TYPE]));
      });
      expect(timelineOps.apply).toHaveBeenCalledTimes(1);
      const patch = (timelineOps.apply.mock.calls[0] as unknown[])[0] as { source: string; operations: Array<{ op: string; payload: Record<string, unknown> }> };
      expect(patch.source).toBe(OWNER);
      expect(patch.operations[0]).toMatchObject({ op: 'clip.add', payload: { track: 'V1', at: 9, clipType: 'acme.scene' } });
      expect(timelineOps.flush).toHaveBeenCalled();
      expect(selectClips).toHaveBeenCalledWith(['clip-2']);
      expect(setSelectedTrackId).toHaveBeenCalledWith('V1');
    });

    it('ignores a forged token and a read-only timeline', async () => {
      const { hook, timelineOps } = harness();
      await act(async () => {
        await hook.result.current.onTimelineDrop(createDropEvent({ [PANEL_CLIP_DRAG_TYPE]: 'panel-clip-424242' }, [PANEL_CLIP_DRAG_TYPE]));
      });
      expect(timelineOps.apply).not.toHaveBeenCalled();
      mockRuntime.timelineEditability = { checkTimeline: () => ({ allowed: false, reason: 'timeline_read_only' }) };
      await act(async () => {
        await hook.result.current.onTimelineDrop(createDropEvent(startDrag(), [PANEL_CLIP_DRAG_TYPE]));
      });
      expect(timelineOps.apply).not.toHaveBeenCalled();
    });
  });
});
