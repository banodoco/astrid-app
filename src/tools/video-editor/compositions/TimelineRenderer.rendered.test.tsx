// @vitest-environment jsdom
import type { PropsWithChildren } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TimelineRenderer } from './TimelineRenderer.tsx';
import { ClipCopyClientContext, usesClipCopyStill } from './VisualClip.tsx';
import { VideoEditorRuntimeContext, type VideoEditorRuntimeContextValue } from '../contexts/VideoEditorRuntimeContext.tsx';
import type { AstridElementHost } from '../runtime/astrid-element-host.ts';
import type { ClipTypeRegistryRecord } from '../clip-types/ClipTypeRegistry.ts';
import type { ClipCopyClient, ClipCopyResult } from '../lib/clipCopyClient.ts';
import type { ResolvedTimelineConfig } from '../types/index.ts';
import { clipCopyFixtureResult as result } from './fixtures/clipCopy.ts';

const state = vi.hoisted(() => ({ frame: 0, exporting: false, records: [] as ClipTypeRegistryRecord[] }));
vi.mock('remotion', async importOriginal => ({
  ...await importOriginal<typeof import('remotion')>(),
  AbsoluteFill: ({ children, ...props }: PropsWithChildren<Record<string, unknown>>) => <div {...props}>{children}</div>,
  Sequence: ({ children, from, durationInFrames }: PropsWithChildren<{ from: number; durationInFrames: number }>) => (
    state.frame >= from && state.frame < from + durationInFrames
      ? <div data-sequence-from={from} data-sequence-duration={durationInFrames}>{children}</div> : null
  ),
  Video: ({ src, ...props }: Record<string, unknown>) => <video src={src as string} {...props} />,
  useCurrentFrame: () => state.frame,
  useVideoConfig: () => ({ fps: 30, width: 320, height: 180, durationInFrames: 150 }),
  useRemotionEnvironment: () => ({ isRendering: state.exporting, isClientSideRendering: false }),
}));
vi.mock('./AudioAnalysisProvider.tsx', () => ({ AudioAnalysisProvider: ({ children }: PropsWithChildren) => <>{children}</> }));
vi.mock('../clip-types/ClipTypeRegistryContext.tsx', () => ({
  useClipTypeRegistrySnapshot: () => ({ records: state.records, get: (id: string) => state.records.find(r => r.clipTypeId === id) }),
}));

const ref = { id: 'python-card', kind: 'effect' as const, packId: 'test-pack', revision: 'v1' };
function host(preview: 'supported' | 'rendered' | 'blocked' | 'unknown' = 'rendered'): AstridElementHost {
  const descriptor = { ...ref, componentPath: 'component.py', renderability: { preview } };
  return {
    descriptors: [descriptor], sequenceRegistry: {}, describeClipCapability: () => undefined, resolveSequenceClipEntry: () => undefined,
    resolveComponent: () => preview === 'supported' ? () => <div data-testid="live-element">Live world</div> : undefined,
  };
}
function config(revision = 'revision-1'): ResolvedTimelineConfig {
  return {
    output: { resolution: '320x180', fps: 30, file: 'film.mp4' }, registry: {},
    tracks: [{ id: 'V1', kind: 'visual', label: 'V1' }],
    clips: [{ id: 'clip', track: 'V1', clipType: 'python-card', at: 0, hold: 5, from: 3, speed: 2, elementRef: ref, params: {} }],
    app: { canonicalComposition: { projectId: 'project', parentDocumentId: 'timeline', headRevisionId: revision } },
  };
}
function client(initial = result()) {
  return {
    lookup: vi.fn<ClipCopyClient['lookup']>().mockResolvedValue(initial),
    render: vi.fn<ClipCopyClient['render']>().mockResolvedValue(result()),
    objectUrl: (id: string) => `/objects/${id}`,
  };
}
function tree(fake: ClipCopyClient, timeline = config(), elementHost = host(), runtimeOverrides = {}) {
  const runtime = { project: { projectId: 'project' }, shots: {}, provider: { persistenceEnabled: true }, timelineId: 'timeline',
    astridElementHost: elementHost, ...runtimeOverrides } as VideoEditorRuntimeContextValue;
  return <VideoEditorRuntimeContext.Provider value={runtime}><ClipCopyClientContext.Provider value={fake}>
    <TimelineRenderer config={timeline} astridElementHost={elementHost} />
  </ClipCopyClientContext.Provider></VideoEditorRuntimeContext.Provider>;
}
beforeEach(() => { state.frame = 0; state.exporting = false; state.records = []; });
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); });

describe('CR-5 per-clip preview dispatch and states', () => {
  it('keeps a live element live without asking for a rendered copy', () => {
    const fake = client(); render(tree(fake, config(), host('supported')));
    expect(screen.getByTestId('live-element')).toBeInTheDocument();
    expect(fake.lookup).not.toHaveBeenCalled(); expect(fake.render).not.toHaveBeenCalled();
  });

  it('plays the current managed copy without reapplying trim, speed, or an opaque background', async () => {
    const fake = client(); render(tree(fake));
    const video = await screen.findByTestId('clip-copy-video');
    expect(video).toHaveAttribute('src', '/objects/copy.webm');
    expect(video).not.toHaveAttribute('trimbefore'); expect(video).not.toHaveAttribute('playbackrate');
    expect(screen.getByTestId('rendered-clip')).toHaveAttribute('data-copy-state', 'current');
    expect(screen.getByTestId('rendered-clip').style.backgroundColor).toBe('');
    expect(screen.queryByTestId('clip-copy-notice')).not.toBeInTheDocument();
    expect(fake.lookup.mock.calls[0][0]).toEqual({ project: 'project', revision: 'revision-1', clip: 'clip' });
    expect(fake.render).not.toHaveBeenCalled();
  });

  it('keeps the latest usable copy visible and marks it Out of date', async () => {
    render(tree(client(result({ current: false }))));
    expect(await screen.findByText('Out of date')).toBeInTheDocument();
    expect(screen.getByTestId('clip-copy-video')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Render again' })).toBeEnabled();
  });

  it('offers the never-rendered action and admits exactly the saved selector', async () => {
    const fake = client(result({ copy: false })); render(tree(fake));
    expect(await screen.findByText('Render to see this clip')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Render clip' }));
    await screen.findByTestId('clip-copy-video');
    expect(fake.render).toHaveBeenCalledTimes(1);
    expect(fake.render.mock.calls[0][0]).toEqual({ project: 'project', revision: 'revision-1', clip: 'clip' });
  });

  it('polls check and copy with one key, even while the playhead is outside the clip', async () => {
    vi.useFakeTimers(); const fake = client(result({ copy: false }));
    fake.render.mockResolvedValueOnce(result({ copy: false, phase: 'check', state: 'queued' }))
      .mockResolvedValueOnce(result({ copy: false, phase: 'copy', state: 'running' })).mockResolvedValue(result());
    const view = render(tree(fake)); await act(async () => {});
    fireEvent.click(screen.getByRole('button', { name: 'Render clip' })); await act(async () => {});
    expect(screen.getByText('Preparing clip render…')).toBeInTheDocument();
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    expect(screen.getByText('Rendering clip…')).toBeInTheDocument();
    state.frame = 200; view.rerender(tree(fake));
    expect(screen.queryByTestId('rendered-clip')).not.toBeInTheDocument();
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    state.frame = 0; view.rerender(tree(fake));
    expect(screen.getByTestId('rendered-clip')).toHaveAttribute('data-copy-state', 'current');
    expect(fake.render).toHaveBeenCalledTimes(3);
    expect(new Set(fake.render.mock.calls.map(call => call[1])).size).toBe(1);
  });

  it('shows a failed task and preserves a previously usable copy', async () => {
    const fake = client(result({ current: false }));
    fake.render.mockResolvedValue(result({ copy: false, phase: 'copy', state: 'failed', error: 'Renderer could not start' }));
    render(tree(fake)); fireEvent.click(await screen.findByRole('button', { name: 'Render again' }));
    expect(await screen.findByText('Renderer could not start')).toBeInTheDocument();
    expect(screen.getByTestId('rendered-clip')).toHaveAttribute('data-copy-state', 'failed');
    expect(screen.getByTestId('clip-copy-video')).toBeInTheDocument();
  });

  it('reuses the exact request after an uncertain acknowledgement', async () => {
    const fake = client(result({ copy: false })); fake.render.mockRejectedValueOnce(new Error('Connection interrupted'));
    render(tree(fake)); fireEvent.click(await screen.findByRole('button', { name: 'Render clip' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Check again' }));
    await screen.findByTestId('clip-copy-video');
    expect(fake.render.mock.calls[0][1]).toBe(fake.render.mock.calls[1][1]);
  });

  it.each(['blocked', 'unknown'] as const)('keeps the %s element placeholder and submits nothing', preview => {
    const fake = client(); render(tree(fake, config(), host(preview)));
    expect(screen.getByTestId('generated-module-placeholder')).toBeInTheDocument();
    expect(fake.lookup).not.toHaveBeenCalled(); expect(fake.render).not.toHaveBeenCalled();
  });

  it('keeps disabled extension clips and unknown types in their existing placeholders', () => {
    const fake = client(); const timeline = config(); delete timeline.clips[0].elementRef;
    state.records = [{ clipTypeId: 'python-card', status: 'inactive', renderer: {}, contributionId: 'disabled',
      renderability: { determinism: 'deterministic', capabilities: [{ route: 'preview', status: 'rendered', determinism: 'deterministic' }] } }];
    const view = render(tree(fake, timeline)); expect(screen.getByTestId('unknown-clip-placeholder')).toBeInTheDocument();
    state.records = []; timeline.clips[0].clipType = 'not-installed'; view.rerender(tree(fake, { ...timeline }));
    expect(screen.getByTestId('unknown-clip-placeholder')).toBeInTheDocument();
    expect(fake.lookup).not.toHaveBeenCalled(); expect(fake.render).not.toHaveBeenCalled();
  });

  it('handles active rendered extension records without requiring a live renderer', async () => {
    const fake = client(); const timeline = config(); delete timeline.clips[0].elementRef;
    state.records = [{ clipTypeId: 'python-card', status: 'active', renderer: {}, contributionId: 'rendered',
      renderability: { determinism: 'deterministic', capabilities: [{ route: 'preview', status: 'rendered', determinism: 'deterministic' }] } }];
    render(tree(fake, timeline)); expect(await screen.findByTestId('clip-copy-video')).toBeInTheDocument();
  });

  it('does not render a copy for a different pinned element revision', () => {
    const fake = client(); const timeline = config(); timeline.clips[0].elementRef = { ...ref, revision: 'missing' };
    render(tree(fake, timeline)); expect(screen.getByTestId('generated-module-placeholder')).toBeInTheDocument();
    expect(fake.lookup).not.toHaveBeenCalled();
  });

  it('retires old revision requests and fences their late responses', async () => {
    let finish!: (value: ClipCopyResult) => void; const fake = client();
    fake.lookup.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }))
      .mockResolvedValueOnce(result({ revision: 'revision-2', current: false }));
    const view = render(tree(fake)); const originalSignal = fake.lookup.mock.calls[0][2];
    view.rerender(tree(fake, config('revision-2'))); await screen.findByText('Out of date');
    await act(async () => { finish(result()); });
    expect(originalSignal.aborted).toBe(true);
    expect(screen.getByTestId('rendered-clip')).toHaveAttribute('data-copy-state', 'out-of-date');
  });

  it('uses the middle contact-sheet still in Safari with the supported-browser message', async () => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue('Mozilla/5.0 AppleWebKit/605.1.15 Version/18.0 Safari/605.1.15');
    render(tree(client())); expect(await screen.findByText('Preview in Chrome or Firefox')).toBeInTheDocument();
    const still = screen.getByAltText('Rendered clip, middle frame');
    expect(still).toHaveAttribute('src', '/objects/sheet.png');
    expect(still).toHaveStyle({ width: '300%', left: '-100%' });
    expect(screen.queryByTestId('clip-copy-video')).not.toBeInTheDocument();
    expect(usesClipCopyStill('Mozilla AppleWebKit/537.36 Chrome/130.0 Safari/537.36')).toBe(false);
    expect(usesClipCopyStill('Mozilla Firefox/133.0')).toBe(false);
  });

  it.each(['unsaved', 'read-only', 'export'] as const)('does not admit tasks for %s playback', async mode => {
    const fake = client(); const timeline = config();
    if (mode === 'unsaved') timeline.app = {};
    if (mode === 'export') state.exporting = true;
    render(tree(fake, timeline, host(), mode === 'read-only' ? { renderExportEnabled: false } : {}));
    expect(screen.getByRole('button', { name: 'Render clip' })).toBeDisabled();
    expect(fake.lookup).not.toHaveBeenCalled(); expect(fake.render).not.toHaveBeenCalled();
  });
});
