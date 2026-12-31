// @vitest-environment jsdom
import { createElement, type PropsWithChildren } from 'react';
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { previewRevisionLabel, previewUnavailableLabel } from './previewRevision';
import { TimelineRenderer } from '../../compositions/TimelineRenderer.tsx';
import { ClipCopyClientContext } from '../../compositions/VisualClip.tsx';
import { VideoEditorRuntimeContext, type VideoEditorRuntimeContextValue } from '../../contexts/VideoEditorRuntimeContext.tsx';
import type { AstridElementHost } from '../../runtime/astrid-element-host.ts';
import type { ClipTypeRegistryRecord } from '../../clip-types/ClipTypeRegistry.ts';
import type { ClipCopyClient, ClipCopyResult } from '../../lib/clipCopyClient.ts';
import type { ResolvedTimelineConfig } from '../../types/index.ts';
import { clipCopyFixtureResult as result } from '../../compositions/fixtures/clipCopy.ts';

const state = vi.hoisted(() => ({ records: [] as ClipTypeRegistryRecord[] }));
vi.mock('remotion', async importOriginal => ({
  ...await importOriginal<typeof import('remotion')>(),
  AbsoluteFill: ({ children, ...props }: PropsWithChildren<Record<string, unknown>>) => createElement('div', props, children),
  Sequence: ({ children }: PropsWithChildren) => createElement('div', null, children),
  Video: ({ src, ...props }: Record<string, unknown>) => createElement('video', { src, ...props }),
  useCurrentFrame: () => 0,
  useVideoConfig: () => ({ fps: 30, width: 320, height: 180, durationInFrames: 150 }),
  useRemotionEnvironment: () => ({ isRendering: false, isClientSideRendering: false }),
}));
vi.mock('../../compositions/AudioAnalysisProvider.tsx', () => ({ AudioAnalysisProvider: ({ children }: PropsWithChildren) => children }));
vi.mock('../../clip-types/ClipTypeRegistryContext.tsx', () => ({
  useClipTypeRegistrySnapshot: () => ({ records: state.records, get: (id: string) => state.records.find(r => r.clipTypeId === id) }),
}));

beforeEach(() => { state.records = []; });
afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('preview captions', () => {
  const revisionId = `authoring-parent-revision-${'a'.repeat(64)}`;
  const target = { targetRevisionId: revisionId, reason: 'Preview could not be loaded' };

  it('leaves saved previews unlabelled and keeps revision ids out of status captions', () => {
    expect(previewRevisionLabel({ kind: 'committed', revisionId })).toBe('');
    expect(previewRevisionLabel({ kind: 'unknown' })).toBe('');
    expect(previewRevisionLabel({ kind: 'local', baseRevisionId: revisionId })).toBe('Unsaved local');
    expect(previewRevisionLabel({ kind: 'unavailable', unavailableTarget: target })).toBe('Preview unavailable');
    expect(previewUnavailableLabel(target)).toBe('Preview unavailable');
  });
});

// TH-4b: a preview check is still outstanding when its producer leaves the inventory and returns on the
// same saved revision. The returned producer owns a fresh check; the old completion is retired, not published.
describe('in-flight removal of a preview producer on one unchanged revision', () => {
  const ref = { id: 'python-card', kind: 'effect' as const, packId: 'test-pack', revision: 'v1' };
  const producer: AstridElementHost = {
    descriptors: [{ ...ref, componentPath: 'component.py', renderability: { preview: 'rendered' } }], sequenceRegistry: {},
    describeClipCapability: () => undefined, resolveSequenceClipEntry: () => undefined, resolveComponent: () => undefined,
  };
  const removed: AstridElementHost = { ...producer, descriptors: [] };
  const timeline: ResolvedTimelineConfig = {
    output: { resolution: '320x180', fps: 30, file: 'film.mp4' }, registry: {},
    tracks: [{ id: 'V1', kind: 'visual', label: 'V1' }],
    clips: [{ id: 'clip', track: 'V1', clipType: 'python-card', at: 0, hold: 5, from: 3, speed: 2, elementRef: ref, params: {} }],
    app: { canonicalComposition: { projectId: 'project', parentDocumentId: 'timeline', headRevisionId: 'revision-1' } },
  };
  const tree = (fake: ClipCopyClient, elementHost: AstridElementHost) => {
    const runtime = { project: { projectId: 'project' }, shots: {}, provider: { persistenceEnabled: true }, timelineId: 'timeline',
      astridElementHost: elementHost } as VideoEditorRuntimeContextValue;
    return createElement(VideoEditorRuntimeContext.Provider, { value: runtime },
      createElement(ClipCopyClientContext.Provider, { value: fake },
        createElement(TimelineRenderer, { config: timeline, astridElementHost: elementHost })));
  };

  it('publishes nothing from the retired check, registers one fresh check and shows the fresh copy', async () => {
    let release!: (value: ClipCopyResult) => void;
    const fake = {
      lookup: vi.fn<ClipCopyClient['lookup']>().mockResolvedValue(result()),
      render: vi.fn<ClipCopyClient['render']>().mockResolvedValue(result()),
      objectUrl: (id: string) => `/objects/${id}`,
    };
    // The first check never settles until the test releases it.
    fake.lookup.mockImplementationOnce(() => new Promise(resolve => { release = resolve; }));
    const view = render(tree(fake, producer));
    await act(async () => {});
    expect(screen.getByTestId('rendered-clip')).toHaveAttribute('data-copy-state', 'checking');
    expect(fake.lookup).toHaveBeenCalledTimes(1);

    // Remove the producer, then restore the same one on the same saved revision.
    view.rerender(tree(fake, removed));
    expect(screen.getByTestId('generated-module-placeholder')).toHaveAttribute('data-clip-id', 'clip');
    view.rerender(tree(fake, producer));
    await act(async () => {});
    expect(await screen.findByTestId('clip-copy-video')).toHaveAttribute('src', '/objects/copy.webm');
    expect(screen.getByTestId('rendered-clip')).toHaveAttribute('data-copy-state', 'current');
    expect(fake.lookup).toHaveBeenCalledTimes(2);
    expect(fake.lookup.mock.calls[1][0]).toEqual({ project: 'project', revision: 'revision-1', clip: 'clip', quality: 'preview' });
    expect(fake.lookup.mock.calls[0][2].aborted).toBe(true);
    expect(fake.lookup.mock.calls[1][2].aborted).toBe(false);

    // The old completion arrives late, and says something else; it must not replace the fresh preview.
    await act(async () => { release(result({ current: false })); });
    expect(screen.getByTestId('rendered-clip')).toHaveAttribute('data-copy-state', 'current');
    expect(screen.queryByText('Out of date')).not.toBeInTheDocument();
    expect(screen.getByTestId('clip-copy-video')).toHaveAttribute('src', '/objects/copy.webm');
    expect(fake.lookup).toHaveBeenCalledTimes(2);
    expect(fake.render).not.toHaveBeenCalled();
  });
});
