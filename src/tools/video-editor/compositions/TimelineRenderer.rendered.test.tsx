// @vitest-environment jsdom
import type { PropsWithChildren } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TimelineRenderer } from './TimelineRenderer.tsx';
import { ClipCopyClientContext } from './VisualClip.tsx';
import { VideoEditorRuntimeContext, type VideoEditorRuntimeContextValue } from '../contexts/VideoEditorRuntimeContext.tsx';
import type { AstridElementHost } from '../runtime/astrid-element-host.ts';
import type { ClipTypeRegistryRecord } from '../clip-types/ClipTypeRegistry.ts';
import { clipCopyPlayback, type ClipCopyClient, type ClipCopyResult } from '../lib/clipCopyClient.ts';
import type { ResolvedTimelineConfig } from '../types/index.ts';
import { clipCopyFixtureResult as result, declaredClipCopyFixture } from './fixtures/clipCopy.ts';

const SAFARI = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.2 Safari/605.1.15';
/** The declaring media type of the locked HEVC-alpha MOV the EA-3b witness proved in Safari. */
const hevcMovCopy = () => result({ declared: { ...declaredClipCopyFixture(), media_type: 'video/quicktime' } });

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
    expect(screen.queryByTestId('pending-material-placeholder')).not.toBeInTheDocument();
    // The Stage asks for the preview quality EA-2g admits automatically, never full.
    expect(fake.lookup.mock.calls[0][0]).toEqual({ project: 'project', revision: 'revision-1', clip: 'clip', quality: 'preview' });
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
    expect(fake.render.mock.calls[0][0]).toEqual({ project: 'project', revision: 'revision-1', clip: 'clip', quality: 'preview' });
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

  it.each([
    ['no prior copy', false],
    ['an out-of-date prior copy', true],
  ] as const)('follows the automatic check and copy to a current copy with %s and no click', async (_name, prior) => {
    vi.useFakeTimers();
    const running = (phase: 'check' | 'copy') => result({ copy: false, phase, state: 'running', ...(prior ? { current: false } : {}) });
    const stale = (phase: 'check' | 'copy') => (prior ? result({ phase, state: 'running', current: false }) : running(phase));
    const fake = client(stale('check'));
    fake.lookup.mockResolvedValueOnce(stale('check')).mockResolvedValueOnce(stale('copy')).mockResolvedValueOnce(stale('copy'))
      .mockResolvedValue(result());
    render(tree(fake)); await act(async () => {});
    expect(screen.getByText('Checking clip preview…')).toBeInTheDocument();
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    expect(screen.getByText('Rendering clip…')).toBeInTheDocument();
    expect(screen.getByTestId('rendered-clip')).toHaveAttribute('data-copy-state', 'in-progress');
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    if (prior) expect(screen.getByTestId('clip-copy-video')).toBeInTheDocument();
    else expect(screen.queryByTestId('clip-copy-video')).not.toBeInTheDocument();
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    expect(screen.getByText('Rendering clip…')).toBeInTheDocument();
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    expect(screen.getByTestId('rendered-clip')).toHaveAttribute('data-copy-state', 'current');
    expect(screen.getByTestId('clip-copy-video')).toBeInTheDocument();
    expect(screen.queryByTestId('pending-material-placeholder')).not.toBeInTheDocument();
    await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
    expect(fake.lookup).toHaveBeenCalledTimes(4);
    expect(new Set(fake.lookup.mock.calls.map(call => call[1])).size).toBe(1);
    expect(fake.render).not.toHaveBeenCalled();
  });

  it.each([
    ['no copy', false, 'Render clip', 'never-rendered'],
    ['only an out-of-date copy', true, 'Render again', 'out-of-date'],
  ] as const)('settles on complete with %s and stops polling', async (_name, stale, button, copyState) => {
    vi.useFakeTimers();
    const fake = client(result({ copy: false, phase: 'copy', state: 'running' }));
    fake.lookup.mockResolvedValueOnce(result({ copy: false, phase: 'copy', state: 'running' }))
      .mockResolvedValue(stale ? result({ current: false, phase: 'complete' }) : result({ copy: false, phase: 'complete' }));
    render(tree(fake)); await act(async () => {});
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    expect(screen.getByRole('button', { name: button })).toBeEnabled();
    expect(screen.getByTestId('rendered-clip')).toHaveAttribute('data-copy-state', copyState);
    await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
    expect(fake.lookup).toHaveBeenCalledTimes(2); expect(fake.render).not.toHaveBeenCalled();
  });

  it.each([
    ['failed', 'Renderer could not start', 'Renderer could not start'],
    ['cancelled', undefined, 'Clip render cancelled.'],
  ] as const)('shows the automatic attempt %s and retries only on a click', async (taskState, error, text) => {
    vi.useFakeTimers();
    const fake = client(result({ copy: false, phase: 'copy', state: 'running' }));
    fake.lookup.mockResolvedValueOnce(result({ copy: false, phase: 'copy', state: 'running' }))
      .mockResolvedValue(result({ copy: false, phase: 'copy', state: taskState, error }));
    render(tree(fake)); await act(async () => {});
    expect(screen.getByText('Rendering clip…')).toBeInTheDocument();
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    expect(screen.getByText(text)).toBeInTheDocument();
    expect(screen.getByTestId('rendered-clip')).toHaveAttribute('data-copy-state', 'failed');
    await act(async () => { await vi.advanceTimersByTimeAsync(5000); });
    expect(fake.lookup).toHaveBeenCalledTimes(2); expect(fake.render).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Render again' })); await act(async () => {});
    expect(fake.render).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('clip-copy-video')).toBeInTheDocument();
  });

  it('ignores an older automatic reply that lands after the revision changed', async () => {
    let finish!: (value: ClipCopyResult) => void; const fake = client();
    fake.lookup.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }))
      .mockResolvedValueOnce(result({ revision: 'revision-2', copy: false, phase: 'copy', state: 'running' }));
    const view = render(tree(fake)); view.rerender(tree(fake, config('revision-2')));
    expect(await screen.findByText('Rendering clip…')).toBeInTheDocument();
    await act(async () => { finish(result()); });
    expect(screen.getByText('Rendering clip…')).toBeInTheDocument();
    expect(screen.queryByTestId('clip-copy-video')).not.toBeInTheDocument();
  });

  it('shows a failed task and preserves a previously usable copy', async () => {
    const fake = client(result({ current: false }));
    fake.render.mockResolvedValue(result({ copy: false, phase: 'copy', state: 'failed', error: 'Renderer could not start' }));
    render(tree(fake)); fireEvent.click(await screen.findByRole('button', { name: 'Render again' }));
    expect(await screen.findByText('Renderer could not start')).toBeInTheDocument();
    expect(screen.getByTestId('rendered-clip')).toHaveAttribute('data-copy-state', 'failed');
    expect(screen.getByTestId('clip-copy-video')).toBeInTheDocument();
    // The copy stays, named as out of date, beside the failure and its retry.
    expect(screen.getByText('Out of date')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Render again' })).toBeEnabled();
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

  it('keeps the last verified copy, out of date, while a new revision is checked', async () => {
    let finish!: (value: ClipCopyResult) => void; const fake = client();
    fake.lookup.mockResolvedValueOnce(result()).mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const view = render(tree(fake)); await screen.findByTestId('clip-copy-video');
    view.rerender(tree(fake, config('revision-2')));
    expect(screen.getByTestId('clip-copy-video')).toHaveAttribute('src', '/objects/copy.webm');
    expect(screen.getByTestId('rendered-clip')).toHaveAttribute('data-copy-state', 'checking');
    expect(screen.getByText('Out of date')).toBeInTheDocument();
    await act(async () => { finish(result({ revision: 'revision-2' })); });
    expect(screen.getByTestId('rendered-clip')).toHaveAttribute('data-copy-state', 'current');
  });

  it('never promotes the kept copy to current when the new revision check fails', async () => {
    const fake = client();
    fake.lookup.mockResolvedValueOnce(result()).mockRejectedValueOnce(new Error('Connection interrupted'));
    const view = render(tree(fake)); await screen.findByTestId('clip-copy-video');
    view.rerender(tree(fake, config('revision-2')));
    expect(await screen.findByText('Connection interrupted')).toBeInTheDocument();
    expect(screen.getByTestId('clip-copy-video')).toBeInTheDocument();
    expect(screen.getByTestId('rendered-clip')).toHaveAttribute('data-copy-state', 'failed');
    expect(screen.getByRole('button', { name: 'Check again' })).toBeEnabled();
  });

  it('does not lend a copy to another project or timeline', async () => {
    let finish!: (value: ClipCopyResult) => void; const fake = client();
    fake.lookup.mockResolvedValueOnce(result()).mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    const view = render(tree(fake)); await screen.findByTestId('clip-copy-video');
    view.rerender(tree(fake, config(), host(), { timelineId: 'other-timeline' }));
    expect(screen.queryByTestId('clip-copy-video')).not.toBeInTheDocument();
    view.rerender(tree(fake, config(), host(), { project: { projectId: 'other' } }));
    expect(screen.queryByTestId('clip-copy-video')).not.toBeInTheDocument();
    expect(finish).toBeDefined();
  });

  it('uses the middle contact-sheet still in Safari with the supported-browser message', async () => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(SAFARI);
    render(tree(client())); expect(await screen.findByText('Preview in Chrome or Firefox')).toBeInTheDocument();
    const still = screen.getByAltText('Rendered clip, middle frame');
    expect(still).toHaveAttribute('src', '/objects/sheet.png');
    expect(still).toHaveStyle({ width: '300%', left: '-100%' });
    expect(screen.queryByTestId('clip-copy-video')).not.toBeInTheDocument();
    // The copy is current, but this browser cannot show the locked VP9-alpha proxy: the badge names the pair.
    expect(screen.getByTestId('pending-material-placeholder'))
      .toHaveAttribute('data-material-quality', 'route-incompatible');
    expect(clipCopyPlayback('Mozilla AppleWebKit/537.36 Chrome/130.0 Safari/537.36', 'video/webm')).toBe('native-video');
    expect(clipCopyPlayback('Mozilla Firefox/133.0', 'video/webm')).toBe('native-video');
  });

  it('plays the locked HEVC-alpha MOV copy natively in Safari, with no still and no badge', async () => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(SAFARI);
    render(tree(client(hevcMovCopy())));
    const video = await screen.findByTestId('clip-copy-video');
    expect(video).toHaveAttribute('src', '/objects/copy.webm');
    expect(screen.getByTestId('rendered-clip')).toHaveAttribute('data-copy-state', 'current');
    expect(screen.queryByTestId('clip-copy-middle-still')).not.toBeInTheDocument();
    expect(screen.queryByTestId('pending-material-placeholder')).not.toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('keeps the middle still and names Safari for an HEVC-alpha MOV this browser was not proved in', async () => {
    render(tree(client(hevcMovCopy())));
    expect(await screen.findByText('Preview in Safari')).toBeInTheDocument();
    expect(screen.getByTestId('clip-copy-middle-still')).toBeInTheDocument();
    expect(screen.queryByTestId('clip-copy-video')).not.toBeInTheDocument();
    expect(screen.getByTestId('pending-material-placeholder'))
      .toHaveAttribute('data-material-quality', 'route-incompatible');
    expect(clipCopyPlayback('Mozilla AppleWebKit/537.36 Chrome/130.0 Safari/537.36', 'video/quicktime')).toBe('still');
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

// R1.6: the Stage keeps the copy that played, and the size it decoded to, until a replacement
// decodes. A failed task, an interrupted request and a media that never decodes all leave the
// usable copy and its label on screen, with the error and the retry beside its out-of-date status.
describe('R1.6 keeps the last usable copy through failure and retry', () => {
  /** A settled copy whose bytes are a distinct object, as a real replacement's digest would be. */
  const withObject = (value: ClipCopyResult, objectId: string): ClipCopyResult => value.copy === null ? value : {
    ...value,
    copy: { ...value.copy, outputs: { ...value.copy.outputs, clip_copy: { ...value.copy.outputs.clip_copy, object_id: objectId } } },
  };
  const decodesAs = (element: HTMLElement, width: number, height: number) => {
    Object.defineProperties(element, { videoWidth: { value: width, configurable: true }, videoHeight: { value: height, configurable: true } });
    fireEvent.loadedMetadata(element);
  };
  const caption = () => screen.getByTestId('clip-copy-dimensions');

  it('keeps the copy that played, its label and a retry when the next task fails', async () => {
    const played = withObject(result(), 'copy-a.webm');
    const fake = client();
    fake.lookup.mockResolvedValueOnce(played)
      .mockResolvedValue(result({ copy: false, phase: 'copy', state: 'failed', error: 'Renderer could not start' }));
    const view = render(tree(fake));
    decodesAs(await screen.findByTestId('clip-copy-video'), 640, 360);
    expect(caption()).toHaveTextContent('Preview 640×360');

    view.rerender(tree(fake, config('revision-2')));
    expect(await screen.findByText('Renderer could not start')).toBeInTheDocument();
    expect(screen.getByText('Out of date')).toBeInTheDocument();
    expect(screen.getByTestId('rendered-clip')).toHaveAttribute('data-copy-state', 'failed');
    expect(screen.getByTestId('clip-copy-video')).toHaveAttribute('src', '/objects/copy-a.webm');
    expect(caption()).toHaveTextContent('Preview 640×360');
    expect(screen.getByRole('button', { name: 'Render again' })).toBeEnabled();
  });

  it('keeps the copy that played, its label and a retry when the next request is interrupted', async () => {
    const played = withObject(result(), 'copy-a.webm');
    const fake = client();
    fake.lookup.mockResolvedValueOnce(played).mockRejectedValueOnce(new Error('Connection interrupted'));
    const view = render(tree(fake));
    decodesAs(await screen.findByTestId('clip-copy-video'), 640, 360);

    view.rerender(tree(fake, config('revision-2')));
    expect(await screen.findByText('Connection interrupted')).toBeInTheDocument();
    expect(screen.getByText('Out of date')).toBeInTheDocument();
    expect(screen.getByTestId('rendered-clip')).toHaveAttribute('data-copy-state', 'failed');
    expect(screen.getByTestId('clip-copy-video')).toHaveAttribute('src', '/objects/copy-a.webm');
    expect(caption()).toHaveTextContent('Preview 640×360');
    expect(screen.getByRole('button', { name: 'Check again' })).toBeEnabled();
  });

  it('keeps the copy that played when the replacement never decodes', async () => {
    const played = withObject(result(), 'copy-a.webm');
    const replacement = withObject(result({ revision: 'revision-2' }), 'copy-b.webm');
    const fake = client();
    fake.lookup.mockResolvedValueOnce(played).mockResolvedValueOnce(replacement);
    const view = render(tree(fake));
    decodesAs(await screen.findByTestId('clip-copy-video'), 640, 360);

    view.rerender(tree(fake, config('revision-2')));
    await waitFor(() => expect(screen.getByTestId('clip-copy-video')).toHaveAttribute('src', '/objects/copy-b.webm'));
    // The replacement is not the kept copy until it decodes, so it wears no size yet.
    expect(screen.queryByTestId('clip-copy-dimensions')).not.toBeInTheDocument();
    fireEvent.error(screen.getByTestId('clip-copy-video'));

    expect(screen.getByTestId('clip-copy-video')).toHaveAttribute('src', '/objects/copy-a.webm');
    expect(screen.getByText('Out of date')).toBeInTheDocument();
    expect(screen.getByText('Clip preview failed to load')).toBeInTheDocument();
    expect(caption()).toHaveTextContent('Preview 640×360');
    expect(screen.getByRole('button', { name: 'Render again' })).toBeEnabled();
  });

  it('labels a retried replacement with its own decoded size and drops the retired copy', async () => {
    const played = withObject(result(), 'copy-a.webm');
    const replacement = withObject(result({ revision: 'revision-2' }), 'copy-b.webm');
    const fake = client();
    fake.lookup.mockResolvedValueOnce(played)
      .mockResolvedValue(result({ copy: false, phase: 'copy', state: 'failed', error: 'Renderer could not start' }));
    fake.render.mockResolvedValue(replacement);
    const view = render(tree(fake));
    const retired = await screen.findByTestId('clip-copy-video');
    decodesAs(retired, 640, 360);

    view.rerender(tree(fake, config('revision-2')));
    fireEvent.click(await screen.findByRole('button', { name: 'Render again' }));
    await waitFor(() => expect(screen.getByTestId('clip-copy-video')).toHaveAttribute('src', '/objects/copy-b.webm'));
    expect(screen.queryByTestId('clip-copy-dimensions')).not.toBeInTheDocument();
    decodesAs(screen.getByTestId('clip-copy-video'), 320, 180);
    expect(caption()).toHaveTextContent('Preview 320×180');
    expect(screen.getByTestId('rendered-clip')).toHaveAttribute('data-copy-state', 'current');

    // The retired copy left the Stage with its element, so a late report of its own size has
    // nowhere left to land.
    expect(retired).not.toBeInTheDocument();
    expect(screen.getByTestId('clip-copy-video')).not.toBe(retired);
  });

  it('never wears the displaced size when a replacement lands on the same saved revision', async () => {
    const played = withObject(result({ current: false }), 'copy-a.webm');
    const replacement = withObject(result(), 'copy-b.webm');
    const fake = client();
    fake.lookup.mockResolvedValue(played);
    fake.render.mockResolvedValue(replacement);
    render(tree(fake));
    decodesAs(await screen.findByTestId('clip-copy-video'), 640, 360);
    expect(caption()).toHaveTextContent('Preview 640×360');

    // The saved selector is unchanged, so only the object on screen moves on.
    fireEvent.click(screen.getByRole('button', { name: 'Render again' }));
    await waitFor(() => expect(screen.getByTestId('clip-copy-video')).toHaveAttribute('src', '/objects/copy-b.webm'));
    expect(screen.queryByTestId('clip-copy-dimensions')).not.toBeInTheDocument();
    decodesAs(screen.getByTestId('clip-copy-video'), 320, 180);
    expect(caption()).toHaveTextContent('Preview 320×180');
  });

  it('keeps the middle still, its label and a retry when the next task fails in Safari', async () => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(SAFARI);
    const fake = client();
    fake.lookup.mockResolvedValueOnce(result())
      .mockResolvedValue(result({ copy: false, phase: 'copy', state: 'failed', error: 'Renderer could not start' }));
    const view = render(tree(fake));
    const still = await screen.findByAltText('Rendered clip, middle frame');
    // The sheet decodes three frames wide; the copy it shows is one frame.
    Object.defineProperties(still, { naturalWidth: { value: 960, configurable: true }, naturalHeight: { value: 360, configurable: true } });
    fireEvent.load(still);
    expect(caption()).toHaveTextContent('Preview 320×360');

    view.rerender(tree(fake, config('revision-2')));
    expect(await screen.findByText('Renderer could not start')).toBeInTheDocument();
    expect(screen.getByText('Out of date')).toBeInTheDocument();
    expect(screen.getByAltText('Rendered clip, middle frame')).toHaveAttribute('src', '/objects/sheet.png');
    expect(caption()).toHaveTextContent('Preview 320×360');
    expect(screen.getByRole('button', { name: 'Render again' })).toBeEnabled();
  });
});

// TH-4a: the element inventory exposes exactly four preview states. Each state
// selects one owner for the clip and offers only that owner's controls; the
// rendered owner admits the saved fields unchanged. Recovery then walks the same
// saved clip through removal, restart, restoration and an interrupted update.
describe('TH-4a element inventory states and recovery', () => {
  const noProducer = (): AstridElementHost => ({ ...host(), descriptors: [] });

  it.each([
    ['supported', 'live-element', false],
    ['rendered', 'rendered-clip', true],
    ['blocked', 'generated-module-placeholder', false],
    ['unknown', 'generated-module-placeholder', false],
  ] as const)('selects one owner and its controls for the %s inventory state', async (preview, owner, admitsJob) => {
    const fake = client();
    render(tree(fake, config(), host(preview)));
    expect(await screen.findByTestId(owner)).toBeInTheDocument();
    for (const other of ['live-element', 'rendered-clip', 'generated-module-placeholder']) {
      if (other !== owner) expect(screen.queryByTestId(other)).not.toBeInTheDocument();
    }
    // A current copy needs no action, and a state that never runs work offers none.
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    if (admitsJob) {
      expect(fake.lookup.mock.calls[0][0]).toEqual({ project: 'project', revision: 'revision-1', clip: 'clip', quality: 'preview' });
      expect(fake.render).not.toHaveBeenCalled();
    } else {
      expect(fake.lookup).not.toHaveBeenCalled();
      expect(fake.render).not.toHaveBeenCalled();
    }
  });

  it('keeps the saved clip and rebinds its owner through removal, restart, edit and restore', async () => {
    const fake = client();
    let saved = config();
    const view = render(tree(fake, saved));
    expect(await screen.findByTestId('rendered-clip')).toHaveAttribute('data-copy-state', 'current');
    expect(fake.lookup).toHaveBeenCalledTimes(1);

    // Remove the pack: the producer leaves the inventory, the saved clip stays.
    view.rerender(tree(fake, saved, noProducer()));
    let placeholder = screen.getByTestId('generated-module-placeholder');
    expect(placeholder).toHaveAttribute('data-placeholder-reason', 'element_source_missing');
    expect(placeholder).toHaveAttribute('data-clip-id', 'clip');
    expect(placeholder).toHaveAttribute('data-artifact-id', 'python-card');
    expect(placeholder).toHaveTextContent('requires its exact admitted pack revision');
    expect(fake.lookup).toHaveBeenCalledTimes(1);

    // Restart with the pack still absent: the placeholder is the whole owner, and no job is admitted.
    view.unmount();
    const restarted = render(tree(fake, saved, noProducer()));
    expect(screen.getByTestId('generated-module-placeholder')).toHaveAttribute('data-clip-id', 'clip');
    expect(fake.lookup).toHaveBeenCalledTimes(1);

    // An unrelated title edit moves the saved revision on while the pack is absent: still no job.
    saved = config('revision-2');
    restarted.rerender(tree(fake, saved, noProducer()));
    placeholder = screen.getByTestId('generated-module-placeholder');
    expect(placeholder).toHaveAttribute('data-clip-id', 'clip');
    expect(fake.lookup).toHaveBeenCalledTimes(1);

    // Restore the pack at the edited revision: the owner returns and re-verifies the saved fields.
    restarted.rerender(tree(fake, saved));
    expect(await screen.findByTestId('rendered-clip')).toHaveAttribute('data-copy-state', 'current');
    expect(fake.lookup).toHaveBeenCalledTimes(2);
    expect(fake.lookup.mock.calls[1][0]).toEqual({ project: 'project', revision: 'revision-2', clip: 'clip', quality: 'preview' });
    expect(fake.render).not.toHaveBeenCalled();
  });

  it('re-verifies the restored revision after an interrupted update and ignores the late reply', async () => {
    let finish!: (value: ClipCopyResult) => void;
    const fake = client();
    const view = render(tree(fake));
    expect(await screen.findByTestId('clip-copy-video')).toBeInTheDocument();

    // Upgrade: the saved revision moves on and its check never settles.
    fake.lookup.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    view.rerender(tree(fake, config('revision-2')));
    expect(screen.getByTestId('rendered-clip')).toHaveAttribute('data-copy-state', 'checking');
    expect(screen.getByText('Out of date')).toBeInTheDocument();

    // Roll back to the earlier revision while the newer reply is still outstanding.
    view.rerender(tree(fake));
    expect(screen.getByTestId('clip-copy-video')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByTestId('rendered-clip')).toHaveAttribute('data-copy-state', 'current'));
    expect(fake.lookup).toHaveBeenCalledTimes(3);

    // The interrupted update lands late and must not replace the restored copy.
    await act(async () => { finish(result({ revision: 'revision-2' })); });
    expect(screen.getByTestId('rendered-clip')).toHaveAttribute('data-copy-state', 'current');
    expect(fake.lookup.mock.calls[1][2].aborted).toBe(true);
  });
});
