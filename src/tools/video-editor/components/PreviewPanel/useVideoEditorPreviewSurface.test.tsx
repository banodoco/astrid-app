// @vitest-environment jsdom
import React from 'react';
import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import fixture from '@/tools/video-editor/data/shotComposition.fixture.json';
import { createShotCompositionAdapter } from '@/tools/video-editor/data/shotCompositionAdapter.ts';
import { projectCanonicalComposition } from '@/tools/video-editor/data/shotCompositionProjection.ts';
import { useVideoEditorPreviewSurface } from './useVideoEditorPreviewSurface.tsx';
import { createPanelSlotRegistry } from '@/tools/video-editor/runtime/panelSlotRegistry.ts';

// The surface now takes its mount point and player handles from a panel
// registry (Plan 24 LW-2 §1). One registry per render keeps it stable across
// rerenders, so a config update or a slot move re-parents rather than remounts.
function renderSurface() {
  const registry = createPanelSlotRegistry();
  return renderHook(() => useVideoEditorPreviewSurface({ registry }));
}


const mocks = vi.hoisted(() => ({
  runtime: null as unknown,
  timeline: null as unknown,
  playback: null as unknown,
  chrome: { saveStatus: 'saved' } as unknown,
}));

vi.mock('@/tools/video-editor/hooks/timelineStore.ts', () => ({
  useTimelineDataSelector: (selector: (timeline: unknown) => unknown) => selector(mocks.timeline),
  useTimelineChromeSelector: (selector: (chrome: unknown) => unknown) => selector(mocks.chrome),
  useTimelinePlaybackSelector: (selector: (playback: unknown) => unknown) => selector(mocks.playback),
}));

vi.mock('@/tools/video-editor/contexts/VideoEditorRuntimeContext.tsx', () => ({
  useOptionalVideoEditorRuntime: () => mocks.runtime,
}));

vi.mock('@/tools/video-editor/components/PreviewPanel/RemotionPreview.tsx', () => ({
  RemotionPreview: (props: Record<string, unknown>) => React.createElement('div', props),
}));

function graphWithClipStart(atMs: number, head: string) {
  const graph = JSON.parse(JSON.stringify(fixture)) as typeof fixture;
  graph.primary_timeline.head.revision_id = head;
  graph.shot_revisions.find((revision) => revision.shot_id === 'shot-alpha' && revision.revision_id === 'rev-a')!
    .internal_timeline_revision.timeline.clips[0]!.at_ms = atMs;
  return graph;
}

describe('useVideoEditorPreviewSurface', () => {
  it('passes the authoritative canonical head to the mounted preview after reload', () => {
    const adapter = createShotCompositionAdapter({ load: vi.fn() });
    const canonical = adapter.prepare(fixture);
    mocks.timeline = { resolvedConfig: projectCanonicalComposition(canonical).config };
    mocks.playback = {
      currentTime: 0,
      previewRef: { current: null },
      playerContainerRef: { current: null },
      onPreviewTimeUpdate: vi.fn(),
    };
    mocks.runtime = {
      userId: null,
      project: { projectId: canonical.projectId },
      timelineId: canonical.parentDocumentId,
      shots: {
        shotComposition: adapter,
        canonicalComposition: canonical,
        canonicalDraft: null,
        canonicalCompositionError: null,
      },
    };

    const { result } = renderSurface();
    act(() => result.current.slotRef(document.createElement('div')));
    const previewElement = (result.current.portal as unknown as { children: React.ReactElement }).children;

    expect(previewElement.props.previewRevision).toEqual({
      kind: 'committed',
      revisionId: canonical.headRevisionId,
    });
  });

  it('names no revision for an in-memory timeline, even when a save is pending or the canonical host reports an error', () => {
    mocks.timeline = {
      data: { head: null },
      resolvedConfig: { output: { resolution: '1280x720', fps: 30, file: 'preview.mp4' }, tracks: [], clips: [], registry: {} },
    };
    mocks.chrome = { saveStatus: 'dirty' };
    mocks.playback = {
      currentTime: 0,
      previewRef: { current: null },
      playerContainerRef: { current: null },
      onPreviewTimeUpdate: vi.fn(),
    };
    mocks.runtime = {
      userId: null,
      provider: { persistenceEnabled: false },
      shots: { canonicalCompositionError: Object.assign(new Error('provider unavailable'), { targetRevisionId: 'x' }) },
    };

    const { result } = renderSurface();
    act(() => result.current.slotRef(document.createElement('div')));
    const previewElement = (result.current.portal as unknown as { children: React.ReactElement }).children;
    expect(previewElement.props.previewRevision).toEqual({ kind: 'unknown' });

    // A persisted timeline still reports its unavailable revision.
    mocks.runtime = { ...(mocks.runtime as object), provider: { persistenceEnabled: true } };
    mocks.chrome = { saveStatus: 'saved' };
    const persisted = renderSurface();
    act(() => persisted.result.current.slotRef(document.createElement('div')));
    const persistedElement = (persisted.result.current.portal as unknown as { children: React.ReactElement }).children;
    expect(persistedElement.props.previewRevision).toMatchObject({ kind: 'unavailable' });
  });

  it('marks a pending ordinary save local instead of claiming it is committed', () => {
    mocks.timeline = {
      data: { head: { headRevisionId: 'accepted-before', projectId: 'project', timelineId: 'timeline' } },
      resolvedConfig: {
        output: {resolution: '1280x720', fps: 30, file: 'preview.mp4'},
        tracks: [],
        clips: [],
        registry: {},
      },
    };
    mocks.chrome = { saveStatus: 'saving' };
    mocks.playback = {
      currentTime: 0,
      previewRef: { current: null },
      playerContainerRef: { current: null },
      onPreviewTimeUpdate: vi.fn(),
    };
    mocks.runtime = null;

    const { result } = renderSurface();
    act(() => result.current.slotRef(document.createElement('div')));
    const previewElement = (result.current.portal as unknown as { children: React.ReactElement }).children;

    expect(previewElement.props.previewRevision).toEqual({
      kind: 'local',
      baseRevisionId: 'accepted-before',
    });
  });

  it('previews the active shot draft before canonical publication is acknowledged', () => {
    const adapter = createShotCompositionAdapter({ load: vi.fn(), publish: vi.fn() });
    const canonical = adapter.prepare(fixture);
    const draft = adapter.prepare(graphWithClipStart(700, 'draft-head'));
    const parentConfig = projectCanonicalComposition(canonical).config!;
    const expectedDraftConfig = projectCanonicalComposition(draft, parentConfig).config!;
    mocks.timeline = { resolvedConfig: parentConfig };
    mocks.chrome = { saveStatus: 'saved' };
    mocks.playback = {
      currentTime: 0,
      previewRef: { current: null },
      playerContainerRef: { current: null },
      onPreviewTimeUpdate: vi.fn(),
    };
    mocks.runtime = {
      userId: null,
      shots: {
        shotComposition: adapter,
        canonicalComposition: canonical,
        canonicalDraft: { composition: draft },
        canonicalCompositionError: null,
      },
    };

    const { result } = renderSurface();
    const slot = document.createElement('div');
    act(() => result.current.slotRef(slot));
    const previewElement = (result.current.portal as unknown as { children: React.ReactElement }).children;

    expect(previewElement.props.config).toEqual(expectedDraftConfig);
    expect(previewElement.props.currentTime).toBeUndefined();
  });

  it('retains the preview key across config updates and physical slot moves', () => {
    mocks.chrome = { saveStatus: 'saved' };
    mocks.timeline = {
      resolvedConfig: {
        output: {resolution: '1280x720', fps: 30, file: 'preview.mp4'},
        tracks: [],
        clips: [],
        registry: {},
      },
    };
    mocks.playback = {
      currentTime: 4,
      previewRef: {current: null},
      playerContainerRef: {current: null},
      onPreviewTimeUpdate: vi.fn(),
    };
    mocks.runtime = null;

    const {result, rerender} = renderSurface();
    const firstSlot = document.createElement('div');
    act(() => result.current.slotRef(firstSlot));
    const firstPortal = result.current.portal as unknown as {children: React.ReactElement};
    const firstKey = firstPortal.children.key;

    mocks.timeline = {
      resolvedConfig: {
        output: {resolution: '1280x720', fps: 30, file: 'preview-edited.mp4'},
        tracks: [],
        clips: [],
        registry: {},
      },
    };
    rerender();
    const configPortal = result.current.portal as unknown as {children: React.ReactElement};
    expect(configPortal.children.key).toBe(firstKey);

    const secondSlot = document.createElement('div');
    act(() => result.current.slotRef(null));
    expect(result.current.portal).not.toBeNull();
    act(() => result.current.slotRef(secondSlot));
    const movedPortal = result.current.portal as unknown as {children: React.ReactElement};
    expect(movedPortal.children.key).toBe(firstKey);
    expect(firstSlot).toBeEmptyDOMElement();
    expect(secondSlot.childElementCount).toBe(1);
  });

  it('remounts the preview across project or timeline scopes so deferred footage cannot leak', () => {
    mocks.chrome = { saveStatus: 'saved' };
    mocks.timeline={resolvedConfig:{output:{resolution:'1280x720',fps:30,file:'preview.mp4'},tracks:[],clips:[],registry:{}}};
    mocks.playback={currentTime:0,previewRef:{current:null},playerContainerRef:{current:null},onPreviewTimeUpdate:vi.fn()};
    mocks.runtime={project:{projectId:'one'},timelineId:'timeline-one'};
    const {result,rerender}=renderSurface();
    act(()=>result.current.slotRef(document.createElement('div')));
    const key=()=> (result.current.portal as unknown as {children:React.ReactElement}).children.key;
    const first=key();
    mocks.runtime={project:{projectId:'two'},timelineId:'timeline-one'};
    rerender();
    expect(key()).not.toBe(first);
    const second=key();
    mocks.runtime={project:{projectId:'two'},timelineId:'timeline-two'};
    rerender();
    expect(key()).not.toBe(second);
  });
});
