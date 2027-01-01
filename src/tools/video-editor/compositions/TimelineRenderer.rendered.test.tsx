// @vitest-environment jsdom
import type { ReactElement, PropsWithChildren } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor, type RenderResult } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ExtensionContext, ExtensionDiagnostic } from '@astrid/editor-sdk';
import type { ExtensionDiagnosticsService } from '@/sdk/context.ts';
import { runtimeApiBase, runtimeOrigin } from '@/integrations/runtime/connection.ts';
import { ASTRID_EDITOR_EXTENSION_CATALOG } from '@astrid/packs/rendering/editor/catalog';
import { LIVE_SCENE_CLIP_TYPE_ID } from '@astrid/packs/threejs_worlds/ui/threejs-live-editor/extension';
import { TimelineRenderer } from './TimelineRenderer.tsx';
import { ClipCopyClientContext } from './VisualClip.tsx';
import { VideoEditorRuntimeContext, type VideoEditorRuntimeContextValue } from '../contexts/VideoEditorRuntimeContext.tsx';
import type { AstridElementHost } from '../runtime/astrid-element-host.ts';
import { createClipTypeRegistry, type ClipTypeRegistryRecord } from '../clip-types/ClipTypeRegistry.ts';
import { clipCopyPlayback, type ClipCopyClient, type ClipCopyResult } from '../lib/clipCopyClient.ts';
import { boundCanonicalClipToOccurrence } from '../lib/canonicalRenderBounds.ts';
import { getEffectiveClipVolume } from '../lib/clip-volume.ts';
import {
  getSanitizedMediaSrc,
  getSanitizedMediaTrimProps,
  getSanitizedPlaybackRate,
  getSanitizedVolume,
} from '../lib/config-utils.ts';
import type { ResolvedTimelineConfig } from '../types/index.ts';
import { devLocalAddonPacks, devLocalExtensions, HOST_CORE_PACK_ID } from '../dev/localExtensions.ts';
import { INSTALLED_ASTRID_ELEMENT_HOST } from '../runtime/astrid-element-components.tsx';
import {
  admittedComponent,
  admittedElementFailure,
  getAdmittedElementReadiness,
  refreshAdmittedElements,
  setAdmittedElementScope,
  type AdmittedElementSelection,
} from '../runtime/admitted-elements.ts';
import { parseProjectElementList, type ProjectElementComponent, type ProjectElementList } from '../runtime/admittedElementLoader.ts';
import { createClipTypeRegistrationService } from '../runtime/clipTypeRegistrationService.ts';
import { admitByInstalledPacks, missingBundledPack, missingPackHint, setInstalledPackIds } from '../runtime/runtimePackSupport.ts';
import { clipCopyFixtureResult as result, declaredClipCopyFixture } from './fixtures/clipCopy.ts';

/**
 * A promise a test resolves by hand, so an installation can stay genuinely in flight while the test looks.
 * Node 20 (`Promise.withResolvers` arrived in 22) is what CI runs, so this stays on the executor form.
 */
function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(done => { resolve = done; });
  return { promise, resolve };
}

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

// ---------------------------------------------------------------------------
// R1.8 — the four pack combinations, driven through the App's own admission.
//
// The four states a creator can leave this host in are *pack combinations* — neither pack, the bundled
// world, the installed graphic, both — never four preview renderability values. One combination is one
// inventory, and every fact below is read back from the App's own answer to it: the generated catalog's
// admission (`admitByInstalledPacks`, which the page and the Extension Manager both call) says whether the
// world's live editor is active, and the Runtime's project-element list, validated by
// `parseProjectElementList` and installed by `refreshAdmittedElements`, says which owner the graphic's
// saved `elementRef` gets. No descriptor with a chosen `preview` value stands in for a pack.
// ---------------------------------------------------------------------------

/** The App's own generated catalog entry for the bundled world pack: no pack or extension id is invented here. */
const worldCatalogEntry = ASTRID_EDITOR_EXTENSION_CATALOG.find(entry => entry.entryPath === 'ui/threejs-live-editor/extension.tsx');
if (!worldCatalogEntry) throw new Error('the generated editor catalog no longer declares the Three.js Worlds live editor');
const WORLD_PACK_ID = worldCatalogEntry.packId;
const WORLD_EXTENSION_ID = worldCatalogEntry.extension.manifest.id as string;

/**
 * The transparent Python graphic: Plan 128's `hello_renderer` example, the pack
 * `RendererPack.integration.test.ts` installs and reads back with this identity and
 * `renderability.preview === 'rendered'`.
 */
const GRAPHIC_PACK_ID = 'hello_renderer';
const GRAPHIC_REF = { id: 'hello-square', kind: 'effect' as const, packId: GRAPHIC_PACK_ID, revision: 'v1' };
const PROJECT_ID = 'project';
const HEAD_REVISION = 'revision-1';
const WORLD_CLIP = 'world-1';
const GRAPHIC_CLIP = 'graphic-1';
const TITLE_CONTENT = 'Lantern Valley';

type PackCombination = { readonly name: string; readonly world: boolean; readonly graphic: boolean };

const PACK_COMBINATIONS: readonly PackCombination[] = [
  { name: 'neither pack', world: false, graphic: false },
  { name: 'the world pack alone', world: true, graphic: false },
  { name: 'the graphic pack alone', world: false, graphic: true },
  { name: 'both packs', world: true, graphic: true },
];

const installedFor = (combination: PackCombination): ReadonlySet<string> => new Set([
  HOST_CORE_PACK_ID,
  ...(combination.world ? [WORLD_PACK_ID] : []),
  ...(combination.graphic ? [GRAPHIC_PACK_ID] : []),
]);

const WORLD_ONLY = installedFor({ name: 'the world pack alone', world: true, graphic: false });
const GRAPHIC_ONLY = installedFor({ name: 'the graphic pack alone', world: false, graphic: true });
const BOTH_PACKS = installedFor({ name: 'both packs', world: true, graphic: true });

/**
 * The App's own answer for one inventory: which extensions the generated catalog admits, and — for the
 * world's admitted extension — the clip-type record its own activation contributes. `setInstalledPackIds`
 * is the store every reader consults, so one inventory drives the derivation, the row and the stage.
 */
function deriveWorldControls(installed: ReadonlySet<string>) {
  setInstalledPackIds(installed);
  const admitted = admitByInstalledPacks(devLocalExtensions, devLocalAddonPacks, installed);
  const registry = createClipTypeRegistry();
  const reported: ExtensionDiagnostic[] = [];
  const diagnosticsService: ExtensionDiagnosticsService = {
    report(diagnostic) { reported.push(diagnostic); },
    diagnostics: reported,
  };
  const activations = admitted
    .filter(extension => extension.manifest.id === WORLD_EXTENSION_ID)
    .map(extension => extension.activate({
      services: { diagnostics: diagnosticsService, i18n: { t: (key: string) => key } },
      clipTypes: createClipTypeRegistrationService({ extension, clipTypeRegistry: registry, diagnosticsService }),
    } as unknown as ExtensionContext));
  return { admitted, registry, activations, records: registry.getSnapshot().records, reported };
}

type RuntimeAnswer = { readonly revision?: string; readonly bundle?: string };

/**
 * The Runtime's own answer for one inventory, in the shape the App validates before it admits anything.
 * The editor asks for the saved exact pin; the Runtime lists what its installed packs admit. Each answer
 * names the bundle digest it served, so a re-installation is a new import and never a cache hit.
 */
function runtimeElementList(installed: ReadonlySet<string>, answer: RuntimeAnswer = {}): ProjectElementList {
  const digest = answer.bundle ?? 'c'.repeat(64);
  const ref = { ...GRAPHIC_REF, revision: answer.revision ?? GRAPHIC_REF.revision };
  const url = `${runtimeApiBase()}/packs/project-elements/${PROJECT_ID}/${digest}.js`.slice(runtimeOrigin().length);
  return parseProjectElementList({
    version: 1, projectId: PROJECT_ID, realmId: 'realm', selectionDigest: 'b'.repeat(64), projects: [], legacy: [],
    elements: installed.has(GRAPHIC_PACK_ID) ? [{
      ref, digest, url,
      descriptor: {
        ...ref, label: 'Hello Square', description: 'The transparent Python graphic of the demo.',
        componentPath: 'packs/hello_renderer/rendering/elements/effects/hello-square/component.tsx',
        parameters: [], defaults: {},
        renderability: { preview: 'rendered', browserExport: 'blocked', workerExport: 'supported' },
      },
      authoring: {
        packRoot: '/packs/hello_renderer', descriptorPath: '/packs/hello_renderer/element.yaml',
        componentPath: '/packs/hello_renderer/square.tsx', status: 'ready',
      },
    }] : [],
  }, PROJECT_ID);
}

/** Installs one inventory's Runtime answer through the App's real admission path, and returns its selection. */
async function admitInventory(
  installed: ReadonlySet<string>,
  load: () => Promise<ProjectElementComponent>,
  answer: RuntimeAnswer = {},
) {
  setAdmittedElementScope(PROJECT_ID, [GRAPHIC_REF]);
  const list = runtimeElementList(installed, answer);
  let selection: AdmittedElementSelection | undefined;
  await act(async () => { selection = await refreshAdmittedElements(async () => list, load); });
  return selection as AdmittedElementSelection;
}

/**
 * Every Runtime answer below names its own bundle digest, so each installation is a real import of the bytes
 * the Runtime served and never a cache hit from an earlier case.
 */
let runtimeAnswersServed = 0;
const nextBundle = () => (++runtimeAnswersServed).toString(16).padStart(64, '0');

const loadBundle = (label: string) => vi.fn(async (): Promise<ProjectElementComponent> =>
  () => <div data-testid="graphic-element">{label}</div>);

/** Every case starts from a host that has admitted nothing, as an editor that has just opened does. */
const admitNothing = () => admitInventory(new Set([HOST_CORE_PACK_ID]), loadBundle('nothing'), { bundle: nextBundle() });

const sha256 = async (value: string) =>
  `sha256:${[...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)))]
    .map(byte => byte.toString(16).padStart(2, '0')).join('')}`;

/**
 * The saved live scene the world clip carries: the package the pack's own surface validates, with the digests
 * its integrity check recomputes. The authored camera lives inside this package, so a camera edit moves it.
 */
async function savedScene(take = 1) {
  const html = `<!-- take ${take} --><html><body><div id="world">Lantern Valley</div></body></html>`;
  const entry = {
    digest: await sha256(html), media_type: 'text/html',
    size: new TextEncoder().encode(html).byteLength, filename: 'scene.html',
  };
  const packageBody = JSON.stringify({ manifest: { formatVersion: 1, entry: 'scene.html', duration: 4, authoredFps: 30 }, entry, assets: [] });
  const revision = await sha256(packageBody);
  return { revision, source: { objectId: `scene-package-${take}`, revision }, packageBody, html };
}

type SavedScene = Awaited<ReturnType<typeof savedScene>>;
type SavedProjectOptions = { title?: string; worldTrim?: number; audioSrc?: string };

/** The saved project: a live world, the transparent graphic, a title and one audio clip. */
function savedProject(scene: SavedScene, options: SavedProjectOptions = {}): ResolvedTimelineConfig {
  return {
    output: { resolution: '320x180', fps: 30, file: 'film.mp4' }, registry: {},
    tracks: [{ id: 'V1', kind: 'visual', label: 'V1' }, { id: 'A1', kind: 'audio', label: 'A1' }],
    clips: [
      {
        id: WORLD_CLIP, track: 'V1', clipType: LIVE_SCENE_CLIP_TYPE_ID, at: 0, hold: 3,
        from: options.worldTrim ?? 2, speed: 1, app: { liveScene: { ...scene } }, params: { overlay: 'alpha' },
      },
      { id: GRAPHIC_CLIP, track: 'V1', clipType: GRAPHIC_REF.id, at: 0, hold: 3, elementRef: { ...GRAPHIC_REF }, params: { color: '#ffcc00' } },
      { id: 'title-1', track: 'V1', clipType: 'text', at: 0, hold: 3, text: { content: options.title ?? TITLE_CONTENT } },
      {
        id: 'music-1', track: 'A1', clipType: 'media', at: 0, hold: 3, asset: 'theme',
        assetEntry: { src: options.audioSrc ?? '/media/theme.wav', type: 'audio/wav' }, from: 1, speed: 1, volume: 0.5,
      },
    ],
    app: { canonicalComposition: { projectId: PROJECT_ID, parentDocumentId: 'timeline', headRevisionId: HEAD_REVISION } },
  } as unknown as ResolvedTimelineConfig;
}

/** What the App rendered for the world clip: the pack's own surface, or the loud placeholder that names it. */
function worldObservation(container: HTMLElement): string {
  const surface = container.querySelector('[data-testid="astrid-live-scene-entry"]');
  if (surface) {
    const window = surface.closest('[data-sequence-from]');
    return ['live-scene', surface.getAttribute('data-desired-revision'), surface.getAttribute('data-desired-time'),
      window?.getAttribute('data-sequence-from'), window?.getAttribute('data-sequence-duration')].join('|');
  }
  const placeholder = container.querySelector(`[data-testid="unknown-clip-placeholder"][data-clip-id="${WORLD_CLIP}"]`);
  return placeholder
    ? ['no-owner', placeholder.getAttribute('data-placeholder-reason'), placeholder.getAttribute('data-clip-type')].join('|')
    : 'absent';
}

/** What the App rendered for the title clip, read from the node that carries its text. */
function titleObservation(container: HTMLElement, content: string): string {
  const node = [...container.querySelectorAll('*')]
    .find(element => element.childElementCount === 0 && element.textContent === content);
  return node ? `${node.tagName}|${node.textContent}` : 'absent';
}

/**
 * The audio graph the App hands to Remotion, resolved with the functions `AudioTrack` itself calls:
 * sanitized source, trim, playback rate and the effective volume of the saved clip.
 */
function audioObservation(config: ResolvedTimelineConfig, fps: number): string {
  const track = config.tracks.find(candidate => candidate.kind === 'audio');
  return config.clips.filter(clip => clip.track === track?.id).map(clip => {
    const bounded = boundCanonicalClipToOccurrence(clip);
    if (!bounded) return 'dropped';
    const trim = getSanitizedMediaTrimProps(bounded, fps);
    const volume = track?.muted ? 0 : getSanitizedVolume(track?.volume) * getEffectiveClipVolume(bounded);
    return [getSanitizedMediaSrc(bounded.assetEntry?.src), trim.trimBefore, trim.trimAfter ?? 'none',
      getSanitizedPlaybackRate(bounded.speed), volume].join('|');
  }).join('; ');
}

const COMPARED_FRAMES = [0, 30, 60] as const;

type FrameObservation = { readonly world: string; readonly title: string; readonly audio: string };

/** The world's frames, the title and the audio graph, compared separately at each compared frame. */
async function observeFrames(
  view: RenderResult,
  render: () => ReactElement,
  config: ResolvedTimelineConfig,
  content: string,
): Promise<readonly FrameObservation[]> {
  const observations: FrameObservation[] = [];
  for (const frame of COMPARED_FRAMES) {
    state.frame = frame;
    view.rerender(render());
    await waitFor(() => expect(view.container.querySelector(
      `[data-testid="astrid-live-scene-entry"], [data-testid="unknown-clip-placeholder"][data-clip-id="${WORLD_CLIP}"]`,
    )).not.toBeNull());
    observations.push({
      world: worldObservation(view.container),
      title: titleObservation(view.container, content),
      audio: audioObservation(config, 30),
    });
  }
  return observations;
}

const worldAttribute = (view: RenderResult, name: string) =>
  view.container.querySelector('[data-testid="astrid-live-scene-entry"]')?.getAttribute(name);

describe('R1.8 pack combinations, removal, interruption and restart', () => {
  beforeEach(async () => { await admitNothing(); });
  afterEach(() => { setInstalledPackIds(null); });

  describe('the four pack combinations', () => {
    it.each(PACK_COMBINATIONS)('derives the owner, the controls and the jobs of $name through the App\'s own admission', async combination => {
      const installed = installedFor(combination);
      const world = deriveWorldControls(installed);
      const load = loadBundle('admitted');
      await admitInventory(installed, load, { bundle: nextBundle() });

      // The generated catalog's admission: the world pack's extension follows the inventory, the host's own
      // pack never does, and a pack the Runtime has not installed is named by the helper the row renders.
      const admittedIds = world.admitted.map(extension => extension.manifest.id as string);
      expect(admittedIds.includes(WORLD_EXTENSION_ID)).toBe(combination.world);
      expect(admittedIds).toContain('haus.astrid.transcript-lane');
      if (!combination.world) {
        expect(missingBundledPack(worldCatalogEntry.extension, devLocalAddonPacks, installed)).toBe(WORLD_PACK_ID);
        expect(missingPackHint(WORLD_PACK_ID)).toContain('Three.js Worlds');
      }

      // The world's own activation: an active live-scene clip type whose preview route is live, or no record at all.
      const liveScene = world.registry.resolve(LIVE_SCENE_CLIP_TYPE_ID);
      if (combination.world) {
        expect(liveScene).toMatchObject({ ownerExtensionId: WORLD_EXTENSION_ID, status: 'active' });
        expect(liveScene?.renderability.capabilities).toContainEqual(expect.objectContaining({ route: 'preview', status: 'supported' }));
      } else {
        expect(liveScene).toBeUndefined();
      }

      state.records = [...world.records];
      const fake = client();
      const scene = await savedScene();
      const config = savedProject(scene);
      const view = render(tree(fake, config, INSTALLED_ASTRID_ELEMENT_HOST));

      if (combination.world) {
        // The pack's own surface is mounted for the saved scene, at the revision the App was given for it.
        await waitFor(() => expect(worldAttribute(view, 'data-desired-revision')).toBe(scene.revision));
        expect(view.container.querySelector(`[data-testid="unknown-clip-placeholder"][data-clip-id="${WORLD_CLIP}"]`)).toBeNull();
      } else {
        const placeholder = screen.getByTestId('unknown-clip-placeholder');
        expect(placeholder).toHaveAttribute('data-clip-id', WORLD_CLIP);
        expect(placeholder).toHaveAttribute('data-clip-type', LIVE_SCENE_CLIP_TYPE_ID);
        expect(placeholder).toHaveAttribute('data-placeholder-reason', 'unsupported');
        expect(view.container.querySelector('[data-testid="astrid-live-scene-entry"]')).toBeNull();
      }

      if (combination.graphic) {
        // The admitted element owns the clip, and that owner admits exactly one preview copy of the saved selector.
        expect(await screen.findByTestId('rendered-clip')).toHaveAttribute('data-clip-id', GRAPHIC_CLIP);
        expect(load).toHaveBeenCalledTimes(1);
        expect(fake.lookup.mock.calls.map(([request]) => request)).toEqual([
          { project: PROJECT_ID, revision: HEAD_REVISION, clip: GRAPHIC_CLIP, quality: 'preview' },
        ]);
      } else {
        const placeholder = screen.getByTestId('generated-module-placeholder');
        expect(placeholder).toHaveAttribute('data-clip-id', GRAPHIC_CLIP);
        expect(placeholder).toHaveAttribute('data-artifact-id', GRAPHIC_REF.id);
        expect(placeholder).toHaveTextContent(`Element ${GRAPHIC_REF.id}@${GRAPHIC_REF.revision} requires its exact admitted pack revision`);
        expect(load).not.toHaveBeenCalled();
        expect(fake.lookup).not.toHaveBeenCalled();
      }

      // Whatever the combination, the saved title renders, no combination admits a film job, and a saved clip
      // with a current owner offers no action of its own.
      expect(screen.getByText(TITLE_CONTENT)).toBeInTheDocument();
      expect(fake.render).not.toHaveBeenCalled();
      expect(screen.queryByTestId('live-element')).not.toBeInTheDocument();
      expect(screen.queryByRole('button')).not.toBeInTheDocument();
    });
  });

  describe('removal, interruption and restart of one owner', () => {
    it('keeps the world frames, the audio and the saved fields when the graphic pack is removed and restored', async () => {
      const world = deriveWorldControls(BOTH_PACKS);
      state.records = [...world.records];
      const scene = await savedScene();
      const config = savedProject(scene);
      const fake = client();
      await admitInventory(BOTH_PACKS, loadBundle('installed'), { bundle: nextBundle() });
      const view = render(tree(fake, config, INSTALLED_ASTRID_ELEMENT_HOST));
      const renderAgain = () => tree(fake, config, INSTALLED_ASTRID_ELEMENT_HOST);

      const before = await observeFrames(view, renderAgain, config, TITLE_CONTENT);
      expect(before.every(frame => frame.title !== 'absent' && frame.world.startsWith('live-scene'))).toBe(true);
      expect(screen.getByTestId('rendered-clip')).toHaveAttribute('data-clip-id', GRAPHIC_CLIP);
      expect(fake.lookup).toHaveBeenCalledTimes(1);

      // Remove the graphic pack: its element leaves the Runtime's list while the saved clip stays exactly as saved.
      const afterRemoval = loadBundle('removed');
      await admitInventory(WORLD_ONLY, afterRemoval, { bundle: nextBundle() });
      view.rerender(renderAgain());
      expect(await screen.findByTestId('generated-module-placeholder')).toHaveAttribute('data-artifact-id', GRAPHIC_REF.id);
      expect(fake.lookup).toHaveBeenCalledTimes(1);
      expect(afterRemoval).not.toHaveBeenCalled();
      expect(await observeFrames(view, renderAgain, config, TITLE_CONTENT)).toEqual(before);

      // Restore it: the owner comes back and re-verifies the saved selector exactly once, never the old copy.
      const afterRestore = loadBundle('restored');
      await admitInventory(BOTH_PACKS, afterRestore, { bundle: nextBundle() });
      view.rerender(renderAgain());
      expect(await screen.findByTestId('rendered-clip')).toHaveAttribute('data-copy-state', 'current');
      expect(afterRestore).toHaveBeenCalledTimes(1);
      expect(fake.lookup).toHaveBeenCalledTimes(2);
      expect(fake.lookup.mock.calls[1][0]).toEqual({ project: PROJECT_ID, revision: HEAD_REVISION, clip: GRAPHIC_CLIP, quality: 'preview' });
      expect(await observeFrames(view, renderAgain, config, TITLE_CONTENT)).toEqual(before);

      // Removal and restoration never rewrite the saved project: the pins and params are the ones it was saved with.
      expect(config.clips.find(clip => clip.id === GRAPHIC_CLIP)?.elementRef).toEqual(GRAPHIC_REF);
      expect(config.clips.find(clip => clip.id === WORLD_CLIP)?.from).toBe(2);
      expect(config.clips.find(clip => clip.id === WORLD_CLIP)?.app).toMatchObject({ liveScene: { revision: scene.revision } });
    });

    it('refuses an installation the Runtime declined and imports none of its bytes', async () => {
      const world = deriveWorldControls(BOTH_PACKS);
      state.records = [...world.records];
      const config = savedProject(await savedScene());
      const fake = client();

      // The installation is in flight: the Runtime has not answered the editor's request for the saved pin yet.
      setAdmittedElementScope(PROJECT_ID, [GRAPHIC_REF]);
      const pending = deferred<ProjectElementList>();
      const interruptedLoad = loadBundle('interrupted');
      let installing!: Promise<AdmittedElementSelection>;
      await act(async () => { installing = refreshAdmittedElements(() => pending.promise, interruptedLoad); });
      expect(getAdmittedElementReadiness()).toMatchObject({ projectId: PROJECT_ID, phase: 'loading' });

      const view = render(tree(fake, config, INSTALLED_ASTRID_ELEMENT_HOST));
      expect(await screen.findByTestId('generated-module-placeholder')).toHaveTextContent('Project elements are still loading.');
      expect(fake.lookup).not.toHaveBeenCalled();
      // The world's own pack is installed, so the world clip is untouched by the graphic's installation.
      await waitFor(() => expect(view.container.querySelector('[data-testid="astrid-live-scene-entry"]')).not.toBeNull());

      // The Runtime refuses the pack: its own refusal field is the answer to that exact pin.
      const listed = runtimeElementList(BOTH_PACKS, { bundle: nextBundle() });
      await act(async () => {
        pending.resolve(parseProjectElementList({
          ...listed,
          elements: listed.elements.map(entry => ({ ...entry, refusal: 'Pack hello_renderer is not installed' })),
        }, PROJECT_ID));
        await installing;
      });
      expect(interruptedLoad).not.toHaveBeenCalled();
      expect(admittedComponent(GRAPHIC_REF)).toBeUndefined();
      expect(admittedElementFailure(GRAPHIC_REF)).toBe('Pack hello_renderer is not installed');
      view.rerender(tree(fake, config, INSTALLED_ASTRID_ELEMENT_HOST));
      expect(await screen.findByTestId('generated-module-placeholder'))
        .toHaveTextContent('Project elements did not load (Pack hello_renderer is not installed)');
      expect(fake.lookup).not.toHaveBeenCalled();
      expect(fake.render).not.toHaveBeenCalled();

      // Recovery: the pack is installed properly, the owner returns and re-verifies the saved selector once.
      const recovered = loadBundle('recovered');
      await admitInventory(BOTH_PACKS, recovered, { bundle: nextBundle() });
      view.rerender(tree(fake, config, INSTALLED_ASTRID_ELEMENT_HOST));
      expect(await screen.findByTestId('rendered-clip')).toHaveAttribute('data-copy-state', 'current');
      expect(recovered).toHaveBeenCalledTimes(1);
      expect(fake.lookup).toHaveBeenCalledTimes(1);
      expect(fake.lookup.mock.calls[0][0]).toEqual({ project: PROJECT_ID, revision: HEAD_REVISION, clip: GRAPHIC_CLIP, quality: 'preview' });
    });

    it('retires an installation that was already in flight when the pack came back', async () => {
      const world = deriveWorldControls(BOTH_PACKS);
      state.records = [...world.records];
      const config = savedProject(await savedScene());
      const fake = client();
      const view = render(tree(fake, config, INSTALLED_ASTRID_ELEMENT_HOST));

      // An installation starts and stays in flight.
      setAdmittedElementScope(PROJECT_ID, [GRAPHIC_REF]);
      const stale = deferred<ProjectElementList>();
      const staleLoad = loadBundle('stale');
      let staleInstall!: Promise<AdmittedElementSelection>;
      await act(async () => { staleInstall = refreshAdmittedElements(() => stale.promise, staleLoad); });

      // The pack comes back and its bundle is admitted while that installation is still outstanding.
      const recovered = loadBundle('recovered');
      await admitInventory(BOTH_PACKS, recovered, { bundle: nextBundle() });
      view.rerender(tree(fake, config, INSTALLED_ASTRID_ELEMENT_HOST));
      expect(await screen.findByTestId('rendered-clip')).toHaveAttribute('data-copy-state', 'current');
      const published = admittedComponent(GRAPHIC_REF);
      expect(published).toBeDefined();
      expect(fake.lookup).toHaveBeenCalledTimes(1);

      // The outstanding installation answers late: the App retires it and never imports its bytes.
      await act(async () => { stale.resolve(runtimeElementList(BOTH_PACKS, { bundle: nextBundle() })); await staleInstall; });
      expect(staleLoad).not.toHaveBeenCalled();
      expect(admittedComponent(GRAPHIC_REF)).toBe(published);
      view.rerender(tree(fake, config, INSTALLED_ASTRID_ELEMENT_HOST));
      expect(screen.getByTestId('rendered-clip')).toHaveAttribute('data-copy-state', 'current');
      expect(fake.lookup).toHaveBeenCalledTimes(1);
      expect(fake.render).not.toHaveBeenCalled();
    });

    it('keeps asking for the saved pin when an upgrade admits only a newer revision, and returns on rollback', async () => {
      const world = deriveWorldControls(BOTH_PACKS);
      state.records = [...world.records];
      const config = savedProject(await savedScene());
      const fake = client();

      // Upgrade: the pack's element is re-admitted at v2 while the saved clip still names v1.
      const upgraded = loadBundle('upgraded');
      await admitInventory(BOTH_PACKS, upgraded, { revision: 'v2', bundle: nextBundle() });
      expect(admittedComponent(GRAPHIC_REF)).toBeUndefined();
      const view = render(tree(fake, config, INSTALLED_ASTRID_ELEMENT_HOST));
      expect(await screen.findByTestId('generated-module-placeholder'))
        .toHaveTextContent(`Element ${GRAPHIC_REF.id}@${GRAPHIC_REF.revision} requires its exact admitted pack revision`);
      expect(fake.lookup).not.toHaveBeenCalled();
      expect(upgraded).not.toHaveBeenCalled();

      // Rollback: the Runtime lists the saved pin again, and its owner returns.
      const rolledBack = loadBundle('rolled-back');
      await admitInventory(BOTH_PACKS, rolledBack, { bundle: nextBundle() });
      view.rerender(tree(fake, config, INSTALLED_ASTRID_ELEMENT_HOST));
      expect(await screen.findByTestId('rendered-clip')).toHaveAttribute('data-copy-state', 'current');
      expect(rolledBack).toHaveBeenCalledTimes(1);
      expect(fake.lookup).toHaveBeenCalledTimes(1);
      expect(fake.lookup.mock.calls[0][0]).toEqual({ project: PROJECT_ID, revision: HEAD_REVISION, clip: GRAPHIC_CLIP, quality: 'preview' });
    });

    it('restarts from persisted state as a fresh mount, and lets the inventory rather than React decide the owner', async () => {
      const scene = await savedScene();
      const first = deriveWorldControls(BOTH_PACKS);
      state.records = [...first.records];
      const firstLoad = loadBundle('first');
      await admitInventory(BOTH_PACKS, firstLoad, { bundle: nextBundle() });
      const firstClient = client();
      const firstMount = render(tree(firstClient, savedProject(scene), INSTALLED_ASTRID_ELEMENT_HOST));
      const before = await observeFrames(firstMount, () => tree(firstClient, savedProject(scene), INSTALLED_ASTRID_ELEMENT_HOST), savedProject(scene), TITLE_CONTENT);
      expect(firstLoad).toHaveBeenCalledTimes(1);
      firstMount.unmount();

      // Reopen what the save wrote: the persisted project, a fresh registry re-derived from the inventory, a fresh mount.
      const persisted = JSON.parse(JSON.stringify(savedProject(scene))) as ResolvedTimelineConfig;
      const reopenedControls = deriveWorldControls(BOTH_PACKS);
      state.records = [...reopenedControls.records];
      const reopenedLoad = loadBundle('reopened');
      await admitInventory(BOTH_PACKS, reopenedLoad, { bundle: nextBundle() });
      const reopenedClient = client();
      const reopenedMount = render(tree(reopenedClient, persisted, INSTALLED_ASTRID_ELEMENT_HOST));
      expect(await screen.findByTestId('rendered-clip')).toHaveAttribute('data-copy-state', 'current');
      // A restart re-checks the persisted selector on its own mount instead of carrying the previous copy.
      expect(reopenedClient.lookup).toHaveBeenCalledTimes(1);
      expect(reopenedClient.lookup.mock.calls[0][0]).toEqual({ project: PROJECT_ID, revision: HEAD_REVISION, clip: GRAPHIC_CLIP, quality: 'preview' });
      expect(reopenedClient.render).not.toHaveBeenCalled();
      expect(await observeFrames(reopenedMount, () => tree(reopenedClient, persisted, INSTALLED_ASTRID_ELEMENT_HOST), persisted, TITLE_CONTENT))
        .toEqual(before);

      // The inventory, not React, owns the world: withholding the pack keeps the reopened editor's placeholder up.
      const withheld = deriveWorldControls(GRAPHIC_ONLY);
      state.records = [...withheld.records];
      reopenedMount.rerender(tree(reopenedClient, persisted, INSTALLED_ASTRID_ELEMENT_HOST));
      expect(await screen.findByTestId('unknown-clip-placeholder')).toHaveAttribute('data-clip-id', WORLD_CLIP);
      expect(screen.queryByTestId('astrid-live-scene-entry')).not.toBeInTheDocument();

      // Restoring it in the same session brings the persisted project's world back, at its own saved revision.
      const restored = deriveWorldControls(BOTH_PACKS);
      state.records = [...restored.records];
      reopenedMount.rerender(tree(reopenedClient, persisted, INSTALLED_ASTRID_ELEMENT_HOST));
      await waitFor(() => expect(worldAttribute(reopenedMount, 'data-desired-revision')).toBe(scene.revision));
      expect(await observeFrames(reopenedMount, () => tree(reopenedClient, persisted, INSTALLED_ASTRID_ELEMENT_HOST), persisted, TITLE_CONTENT))
        .toEqual(before);
    });
  });

  describe('frames and audio compared apart from the title', () => {
    it('holds the world frames and the audio still for a title edit, and moves each only for its own edit', async () => {
      const world = deriveWorldControls(BOTH_PACKS);
      state.records = [...world.records];
      const scene = await savedScene();
      const config = savedProject(scene);
      const fake = client();
      await admitInventory(BOTH_PACKS, loadBundle('admitted'), { bundle: nextBundle() });
      const view = render(tree(fake, config, INSTALLED_ASTRID_ELEMENT_HOST));
      const observe = async (value: ResolvedTimelineConfig, content: string) =>
        observeFrames(view, () => tree(fake, value, INSTALLED_ASTRID_ELEMENT_HOST), value, content);

      const saved = await observe(config, TITLE_CONTENT);
      expect(saved.every(frame => frame.title !== 'absent' && frame.world.startsWith('live-scene'))).toBe(true);

      // An unrelated title edit is visible in the title's own render, and nowhere else.
      const retitled = savedProject(scene, { title: 'Lantern Valley — take 2' });
      const afterTitleEdit = await observe(retitled, 'Lantern Valley — take 2');
      expect(afterTitleEdit.map(frame => frame.world)).toEqual(saved.map(frame => frame.world));
      expect(afterTitleEdit.map(frame => frame.audio)).toEqual(saved.map(frame => frame.audio));
      expect(afterTitleEdit.map(frame => frame.title)).not.toEqual(saved.map(frame => frame.title));

      // A world trim edit and a camera edit both move the world frames: the world comparison is not blind.
      const trimmed = await observe(savedProject(scene, { worldTrim: 4 }), TITLE_CONTENT);
      expect(trimmed.map(frame => frame.world)).not.toEqual(saved.map(frame => frame.world));
      expect(trimmed.map(frame => frame.title)).toEqual(saved.map(frame => frame.title));
      const recut = await observe(savedProject(await savedScene(2)), TITLE_CONTENT);
      expect(recut.map(frame => frame.world)).not.toEqual(saved.map(frame => frame.world));

      // And an audio edit moves only the audio graph, leaving the world frames where they were.
      const remixed = await observe(savedProject(scene, { audioSrc: '/media/theme-take2.wav' }), TITLE_CONTENT);
      expect(remixed.map(frame => frame.audio)).not.toEqual(saved.map(frame => frame.audio));
      expect(remixed.map(frame => frame.world)).toEqual(saved.map(frame => frame.world));
      expect(fake.render).not.toHaveBeenCalled();
    });
  });
});
