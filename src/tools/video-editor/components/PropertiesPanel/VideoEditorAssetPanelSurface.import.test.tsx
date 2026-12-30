import { act, cleanup, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type * as ReactQueryModule from '@tanstack/react-query';
import type {
  PanelMediaImportRequest,
  PanelMediaImportResult,
  PanelRenderProps,
  PanelVideoAdapter,
} from '@astrid/editor-sdk';
import { VideoEditorAssetPanelSurface } from './VideoEditorAssetPanelSurface';

const PROJECT = 'project-recorder';
const MEDIA_ID = `sha256:${'a'.repeat(64)}`;
const prepared = {
  provider: 'runtime',
  project: PROJECT,
  importOperationId: 'take-3',
  generationId: 'generation-take-3',
  variantId: 'variant-take-3',
  assetId: MEDIA_ID,
};

const state = vi.hoisted(() => ({
  store: null as unknown,
  runtime: null as unknown,
  captured: [] as Array<PanelRenderProps['video']>,
}));
const invalidateQueries = vi.fn();
const prepareMediaImport = vi.fn();
const selectClips = vi.fn();
const onClickTimeArea = vi.fn();

vi.mock('./AssetPanel.tsx', () => ({ default: () => null }));
vi.mock('@tanstack/react-query', async (importOriginal) => ({
  ...(await importOriginal<typeof ReactQueryModule>()),
  useQueryClient: () => ({ invalidateQueries }),
}));
vi.mock('@/tools/video-editor/contexts/VideoEditorRuntimeContext.tsx', () => ({
  useOptionalVideoEditorRuntime: () => state.runtime,
}));
vi.mock('@/tools/video-editor/hooks/timelineStore.ts', () => ({
  useTimelineEditorData: () => ({ data: null, preferences: {} }),
  useTimelineStoreApiSafe: () => state.store,
  useTimelineEditorOps: () => ({}),
}));
vi.mock('@/tools/video-editor/runtime/useVideoEditorRenderContext.ts', () => {
  const panel = {
    id: 'probe',
    extensionId: 'com.test.panel',
    placement: 'asset-panel',
    render: (props: PanelRenderProps) => {
      state.captured.push(props.video);
      return null;
    },
  };
  return { useVideoEditorPanelRegistry: () => ({ panels: [panel] }), useVideoEditorAssetPanels: () => [panel] };
});

/** The host the panel sees: a live provider, and the project it is opened for. */
function runtimeFor(projectId: string) {
  return { timelineViewStore: {}, provider: { prepareMediaImport }, project: { projectId } };
}

beforeEach(() => {
  state.captured = [];
  invalidateQueries.mockClear();
  prepareMediaImport.mockReset();
  prepareMediaImport.mockResolvedValue(prepared);
  selectClips.mockClear();
  onClickTimeArea.mockClear();
  state.store = {
    getState: () => ({
      ops: { selectClips, onClickTimeArea },
      data: { data: null, dataRef: { current: null } },
    }),
    subscribe: () => () => undefined,
  };
  state.runtime = runtimeFor(PROJECT);
});
afterEach(cleanup);

function lastVideo() {
  const video = state.captured[state.captured.length - 1];
  expect(video).toBeDefined();
  return video as PanelVideoAdapter;
}

function renderSurface() {
  return render(<VideoEditorAssetPanelSurface includeBuiltIn={false} activePanelKey="com.test.panel:probe" />);
}

async function importTake(video: PanelVideoAdapter, request: PanelMediaImportRequest): Promise<PanelMediaImportResult> {
  let imported: PanelMediaImportResult | undefined;
  await act(async () => {
    imported = await video.importMedia!(request);
  });
  return imported!;
}

async function expectImportRefusal(
  video: PanelVideoAdapter,
  request: PanelMediaImportRequest,
  message: string,
): Promise<void> {
  await act(async () => {
    await expect(video.importMedia!(request)).rejects.toThrow(message);
  });
}

describe('VideoEditorAssetPanelSurface video.importMedia', () => {
  it('stores a recorded video in the project gallery and returns its identity', async () => {
    renderSurface();
    const video = lastVideo();
    expect(typeof video.importMedia).toBe('function');
    // Nothing is imported by mounting a panel.
    expect(prepareMediaImport).not.toHaveBeenCalled();

    const blob = new Blob([new Uint8Array([1, 2, 3, 4])], { type: 'video/webm' });
    const progress: string[] = [];
    const imported = await importTake(video, {
      id: 'take-3',
      name: 'take-3.webm',
      blob,
      durationSeconds: 4.2,
      width: 1920,
      height: 1080,
      onProgress: (reported) => progress.push(reported),
    });

    expect(prepareMediaImport).toHaveBeenCalledWith(blob, {
      importOperationId: 'take-3',
      filename: 'take-3.webm',
      mediaType: 'video/webm',
      durationSeconds: 4.2,
      width: 1920,
      height: 1080,
    });
    expect(imported).toEqual({
      mediaId: MEDIA_ID,
      generationId: 'generation-take-3',
      variantId: 'variant-take-3',
    });
    expect(progress).toEqual(['pending', 'done']);
    // The gallery reads the project's generations; the timeline is untouched.
    expect(invalidateQueries).toHaveBeenCalledTimes(1);
    expect(invalidateQueries).toHaveBeenCalledWith({
      queryKey: ['runtime', 'unified-generations', 'project', PROJECT],
    });
    expect(selectClips).not.toHaveBeenCalled();
    expect(onClickTimeArea).not.toHaveBeenCalled();
  });

  it('imports a voice-only WAV without visual dimensions', async () => {
    renderSurface();
    const blob = new Blob([new Uint8Array([1, 2])], { type: 'audio/wav' });

    await importTake(lastVideo(), {
      id: 'take-4',
      name: 'take-4.wav',
      blob,
      durationSeconds: 12,
      width: 1920,
      height: 1080,
    });

    const [file, options] = prepareMediaImport.mock.calls[0] as [Blob, Record<string, unknown>];
    expect(file).toBe(blob);
    expect(options).toEqual({
      importOperationId: 'take-4',
      filename: 'take-4.wav',
      mediaType: 'audio/wav',
      durationSeconds: 12,
    });
    expect(options).not.toHaveProperty('width');
  });

  it('refuses an adapter whose editor has moved to another project', async () => {
    const view = renderSurface();
    const forFirstProject = lastVideo();

    // A project switch replaces the host's runtime, so the surface renders
    // again; the adapter the panel already held keeps the project it was opened
    // for. Another prop stands in for that render here.
    state.runtime = runtimeFor('project-other');
    view.rerender(
      <VideoEditorAssetPanelSurface includeBuiltIn={false} activePanelKey="com.test.panel:probe" settingsByPanelKey={{}} />,
    );

    await expectImportRefusal(forFirstProject, {
      id: 'take-3',
      name: 'take-3.webm',
      blob: new Blob([new Uint8Array([1])], { type: 'video/webm' }),
      durationSeconds: 4.2,
    }, 'no longer on this project');
    expect(prepareMediaImport).not.toHaveBeenCalled();
    expect(invalidateQueries).not.toHaveBeenCalled();
  });

  it('refuses bytes that are neither a video nor a WAV recording', async () => {
    renderSurface();
    const video = lastVideo();

    await expectImportRefusal(video, {
      id: 'take-3',
      name: 'still.png',
      blob: new Blob([new Uint8Array([1])], { type: 'image/png' }),
      durationSeconds: 1,
    }, 'A panel imports a video or WAV recording, not image/png');
    await expectImportRefusal(video, {
      id: 'take-3',
      name: 'take-3.webm',
      blob: new Blob([new Uint8Array([1])]),
      durationSeconds: 1,
    }, 'not bytes with no media type');
    expect(prepareMediaImport).not.toHaveBeenCalled();
  });

  it('refuses a recording whose length was never measured', async () => {
    renderSurface();

    await expectImportRefusal(lastVideo(), {
      id: 'take-3',
      name: 'take-3.webm',
      blob: new Blob([new Uint8Array([1])], { type: 'video/webm' }),
      durationSeconds: 0,
    }, "A panel import needs the recording's own length in seconds");
    expect(prepareMediaImport).not.toHaveBeenCalled();
  });
});
