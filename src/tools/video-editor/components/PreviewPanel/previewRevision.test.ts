// @vitest-environment jsdom
import { createElement, type PropsWithChildren } from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { previewRevisionLabel, previewUnavailableLabel } from './previewRevision';
import { TimelineRenderer } from '../../compositions/TimelineRenderer.tsx';
import { ClipCopyClientContext } from '../../compositions/VisualClip.tsx';
import { VideoEditorRuntimeContext, type VideoEditorRuntimeContextValue } from '../../contexts/VideoEditorRuntimeContext.tsx';
import type { AstridRuntimeClient } from '@/integrations/runtime/client.ts';
import type { AstridElementHost } from '../../runtime/astrid-element-host.ts';
import type { ClipTypeRegistryRecord } from '../../clip-types/ClipTypeRegistry.ts';
import { createClipCopyClient, type ClipCopyClient, type ClipCopyResult, type ClipCopySelection } from '../../lib/clipCopyClient.ts';
import type { ResolvedTimelineConfig } from '../../types/index.ts';
import { clipCopyFixtureResult as result } from '../../compositions/fixtures/clipCopy.ts';
import {
  TH5_AUTO,
  TH5_CANDIDATE,
  TH5_DEMO,
  TH5_EXPORT,
  TH5_INVENTORY_STATES,
  TH5_MANUAL_PREVIEW,
} from '../../runtime/installedDemoRecord.ts';

const SAFARI = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.2 Safari/605.1.15';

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
afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); });

/** The same settled copy with a distinct object, as a re-render of one saved selection carries. */
const withObject = (value: ClipCopyResult, objectId: string): ClipCopyResult => value.copy === null ? value : {
  ...value,
  copy: { ...value.copy, outputs: { ...value.copy.outputs, clip_copy: { ...value.copy.outputs.clip_copy, object_id: objectId } } },
};

/** The saved selector every fixture in this file names, and the one the App asks about. */
const PREVIEW_SELECTOR: ClipCopySelection = { project: 'project', revision: 'revision-1', clip: 'clip', quality: 'preview' };

type CopyRequest = { path: string; key: string; selector: ClipCopySelection; signal: AbortSignal };
type CopyJob = { key: string; selector: ClipCopySelection; result: ClipCopyResult };

/**
 * The Runtime's clip-copy routes as the App reaches them, carrying the one behaviour these tests must
 * not invent for themselves: the job registry. `/clip-renders/lookup` is a check — it reports the job
 * the Runtime already holds for a saved selector (or nothing admitted, which is what "auto off" means
 * here) and admits none of its own. `/clip-renders` is the copy, registered once per `Idempotency-Key`,
 * so a repeated operation is answered from the job it already has instead of starting a second. Any
 * other path would be a film task, and the App has no route for one. A reply can be held open, so a
 * copy stays genuinely pending while the test looks at the Stage.
 */
function copyRuntime(admitted: () => ClipCopyResult = () => result({ copy: false, phase: 'copy', state: 'running' })) {
  const requests: CopyRequest[] = [];
  const jobs = new Map<string, CopyJob>();
  // The objects the App asked the transport to play, in order: what reached the screen, not what a
  // mock was handed.
  const served: string[] = [];
  let held: ClipCopyResult | null = null;
  let release: (() => void) | null = null;
  const runtime = {
    baseUrl: '/api/runtime',
    ensureSession: vi.fn(async () => ({})),
    readStatus: vi.fn(async () => ({})),
    objectContentUrl: (id: string) => { served.push(id); return `/objects/${id}`; },
  };
  const reply = (value: ClipCopyResult) => new Response(JSON.stringify({ data: value, receipt: {} }), { status: 200 });
  const registered = (selector: ClipCopySelection) => [...jobs.values()].find(job => (
    job.selector.project === selector.project && job.selector.revision === selector.revision && job.selector.clip === selector.clip
  )) ?? null;
  const fetcher = vi.fn(async (input: unknown, init?: RequestInit) => {
    const request: CopyRequest = {
      path: new URL(String(input), 'http://runtime').pathname,
      key: String(new Headers(init?.headers).get('Idempotency-Key')),
      selector: JSON.parse(String(init?.body)) as ClipCopySelection,
      signal: init?.signal as AbortSignal,
    };
    requests.push(request);
    const job = jobs.get(request.key) ?? null;
    const answer = request.path.endsWith('/lookup')
      // Auto off: a check reports the job the Runtime holds for this selector, and admits none.
      ? (job ?? registered(request.selector))?.result ?? result({ copy: false, phase: 'complete' })
      : (job ?? (() => {
        const created: CopyJob = { key: request.key, selector: request.selector, result: admitted() };
        jobs.set(created.key, created);
        return created;
      })()).result;
    if (held) {
      const payload = reply(held);
      held = null;
      return new Promise<Response>(resolve => { release = () => resolve(payload); });
    }
    return reply(answer);
  });
  return {
    runtime, fetcher, requests, jobs, served,
    client: createClipCopyClient(runtime as unknown as AstridRuntimeClient, fetcher),
    /** The copy an earlier run left in the Runtime's registry for this saved selector. */
    retains(selector: ClipCopySelection, value: ClipCopyResult) {
      const job: CopyJob = { key: 'earlier-run', selector, result: value };
      jobs.set(job.key, job);
    },
    /** Hold the next reply open, answering it with `value` once the test releases it. */
    hold(value: ClipCopyResult) { held = value; },
    releaseHeld() { release?.(); release = null; },
    /** The registered job now reports this result, as its own settlement would. */
    settle(value: ClipCopyResult) { for (const job of jobs.values()) job.result = value; },
    copies: () => requests.filter(request => !request.path.endsWith('/lookup')),
    checks: () => requests.filter(request => request.path.endsWith('/lookup')),
  };
}

/** The decoded size the media element that played the copy reports, driven by hand. */
const decodesAs = (element: HTMLElement, width: number, height: number) => {
  Object.defineProperties(element, { videoWidth: { value: width, configurable: true }, videoHeight: { value: height, configurable: true } });
  fireEvent.loadedMetadata(element);
};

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

// TH-4b: a preview is still in flight when its producer leaves the inventory and returns on the same
// saved revision. The returned producer owns a fresh check; the old completion is retired, not published.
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
  const tree = (client: ClipCopyClient, elementHost: AstridElementHost) => {
    const runtime = { project: { projectId: 'project' }, shots: {}, provider: { persistenceEnabled: true }, timelineId: 'timeline',
      astridElementHost: elementHost } as VideoEditorRuntimeContextValue;
    return createElement(VideoEditorRuntimeContext.Provider, { value: runtime },
      createElement(ClipCopyClientContext.Provider, { value: client },
        createElement(TimelineRenderer, { config: timeline, astridElementHost: elementHost })));
  };

  it('publishes nothing from the retired check, admits no job and shows the fresh copy', async () => {
    const service = copyRuntime();
    // The Runtime already holds a copy for this saved selector, and the first check never settles
    // until the test releases it.
    service.retains(PREVIEW_SELECTOR, result());
    service.hold(withObject(result({ current: false }), 'copy-old.webm'));
    const view = render(tree(service.client, producer));
    await act(async () => {});
    expect(screen.getByTestId('rendered-clip')).toHaveAttribute('data-copy-state', 'checking');
    expect(service.checks()).toHaveLength(1);

    // Remove the producer, then restore the same one on the same saved revision.
    view.rerender(tree(service.client, removed));
    expect(screen.getByTestId('generated-module-placeholder')).toHaveAttribute('data-clip-id', 'clip');
    view.rerender(tree(service.client, producer));
    await act(async () => {});
    expect(screen.getByTestId('clip-copy-video')).toHaveAttribute('src', '/objects/copy.webm');
    expect(screen.getByTestId('rendered-clip')).toHaveAttribute('data-copy-state', 'current');
    expect(service.checks()).toHaveLength(2);
    expect(service.checks()[1].selector).toEqual(PREVIEW_SELECTOR);
    expect(service.checks()[0].signal.aborted).toBe(true);
    expect(service.checks()[1].signal.aborted).toBe(false);
    // A check is not a copy: the whole journey registered no job of its own.
    expect(service.copies()).toHaveLength(0);
    expect(service.jobs.size).toBe(1);
    expect([...service.jobs.values()][0].key).toBe('earlier-run');

    // The old completion arrives late, and says something else; it must not replace the fresh preview.
    service.releaseHeld();
    await act(async () => {});
    expect(screen.getByTestId('rendered-clip')).toHaveAttribute('data-copy-state', 'current');
    expect(screen.queryByText('Out of date')).not.toBeInTheDocument();
    expect(screen.getByTestId('clip-copy-video')).toHaveAttribute('src', '/objects/copy.webm');
    expect(service.served).not.toContain('copy-old.webm');
  });

  it('fences a pending copy across removal and restoration on one unchanged revision', async () => {
    vi.useFakeTimers();
    const service = copyRuntime();
    const view = render(tree(service.client, producer));
    await act(async () => {});
    // Auto off: the automatic check found nothing admitted, so the creator presses the action.
    expect(screen.getByRole('button', { name: 'Render clip' })).toBeEnabled();
    expect(service.jobs.size).toBe(0);

    // Press Render clip. The Runtime registers one copy job and holds its reply, so the copy is
    // genuinely pending — not settled, not failed — while the producer is removed.
    service.hold(withObject(result({ current: false, status: 'stale', phase: 'copy', state: 'running' }), 'copy-old.webm'));
    fireEvent.click(screen.getByRole('button', { name: 'Render clip' }));
    await act(async () => {});
    expect(screen.getByTestId('rendered-clip')).toHaveAttribute('data-copy-state', 'in-progress');
    expect(screen.getByText('Preparing clip render…')).toBeInTheDocument();
    expect(service.copies()).toHaveLength(1);
    expect(service.jobs.size).toBe(1);

    // Remove the producer, then restore the same one on the same saved revision.
    view.rerender(tree(service.client, removed));
    expect(screen.getByTestId('generated-module-placeholder')).toHaveAttribute('data-clip-id', 'clip');
    expect(service.copies()[0].signal.aborted).toBe(true);
    view.rerender(tree(service.client, producer));
    await act(async () => {});
    // The returned producer checks the same saved selector and observes the job already registered:
    // one registration, and no second copy.
    expect(service.jobs.size).toBe(1);
    expect(service.copies()).toHaveLength(1);
    expect(service.copies()[0].key).toBe([...service.jobs.values()][0].key);
    expect(screen.getByTestId('rendered-clip')).toHaveAttribute('data-copy-state', 'in-progress');
    expect(screen.getByText('Rendering clip…')).toBeInTheDocument();

    // The job settles with a distinct fresh result...
    service.settle(withObject(result(), 'copy-fresh.webm'));
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    expect(screen.getByTestId('rendered-clip')).toHaveAttribute('data-copy-state', 'current');
    expect(screen.getByTestId('clip-copy-video')).toHaveAttribute('src', '/objects/copy-fresh.webm');

    // ...and only then does the removed producer's own reply arrive, carrying the copy it displaced.
    service.releaseHeld();
    await act(async () => {});
    expect(screen.getByTestId('rendered-clip')).toHaveAttribute('data-copy-state', 'current');
    expect(screen.getByTestId('clip-copy-video')).toHaveAttribute('src', '/objects/copy-fresh.webm');
    expect(screen.queryByText('Out of date')).not.toBeInTheDocument();
    expect(service.served).not.toContain('copy-old.webm');
  });
});

// TH-5: the installed demo record pins one candidate, and its manual-preview step is driven here
// through the App's own action, over the Runtime transport, on the record's own quality and canvas.
describe('TH-5 installed demo record — manual preview and inventory states', () => {
  const ref = {
    id: 'python-card', kind: 'effect' as const,
    packId: TH5_CANDIDATE.pack.packId, revision: 'v1',
  };
  const host = (preview: (typeof TH5_INVENTORY_STATES)[number]['preview']): AstridElementHost => ({
    descriptors: [{ ...ref, componentPath: 'component.py', renderability: { preview } }],
    sequenceRegistry: {}, describeClipCapability: () => undefined, resolveSequenceClipEntry: () => undefined,
    resolveComponent: () => preview === 'supported'
      ? () => createElement('div', { 'data-testid': 'live-element' }, 'Live world') : undefined,
  });
  const timeline: ResolvedTimelineConfig = {
    output: { resolution: TH5_EXPORT.resolution, fps: TH5_MANUAL_PREVIEW.delivery.fps, file: 'film.mp4' },
    registry: {}, tracks: [{ id: 'V1', kind: 'visual', label: 'V1' }],
    clips: [{ id: 'clip', track: 'V1', clipType: 'python-card', at: 0, hold: 5, from: 3, speed: 2, elementRef: ref, params: {} }],
    app: { canonicalComposition: { projectId: 'project', parentDocumentId: 'timeline', headRevisionId: 'revision-1' } },
  };
  const tree = (client: ClipCopyClient, elementHost: AstridElementHost, config: ResolvedTimelineConfig = timeline) => {
    const runtime = { project: { projectId: 'project' }, shots: {}, provider: { persistenceEnabled: true }, timelineId: 'timeline',
      astridElementHost: elementHost } as VideoEditorRuntimeContextValue;
    return createElement(VideoEditorRuntimeContext.Provider, { value: runtime },
      createElement(ClipCopyClientContext.Provider, { value: client },
        createElement(TimelineRenderer, { config, astridElementHost: elementHost })));
  };

  it('pins one candidate and one preview quality over the delivery canvas', () => {
    // The candidate's identity is the installation's own build IDs, never a branch name.
    expect(TH5_CANDIDATE.installed.manifest.path).toBe('public/install-manifest.json');
    expect(JSON.stringify(TH5_CANDIDATE)).not.toContain('release/');
    expect(TH5_MANUAL_PREVIEW.quality).toBe('preview');
    expect(TH5_MANUAL_PREVIEW.canvas.width * 2).toBe(TH5_MANUAL_PREVIEW.delivery.width);
    expect(TH5_MANUAL_PREVIEW.canvas.height * 2).toBe(TH5_MANUAL_PREVIEW.delivery.height);
    // The demo's manual-preview step is the one this file exercises, and the automatic path is
    // recorded as unverified rather than claimed. No step of the demo ran on an installation.
    expect(TH5_DEMO.steps.map(step => step.step)).toContain('render the Python overlay clip as a manual preview');
    expect(TH5_DEMO.steps.every(step => step.status === 'unverified' && step.observation.length > 0)).toBe(true);
    expect(TH5_AUTO.status).toBe('unverified');
  });

  it.each(TH5_INVENTORY_STATES.map(state => [state.preview, state.owner, state.admitsJob] as const))(
    'selects one owner and its controls for the %s inventory state',
    async (preview, owner, admitsJob) => {
      const service = copyRuntime();
      render(tree(service.client, host(preview)));
      expect(await screen.findByTestId(owner)).toBeInTheDocument();
      for (const other of ['live-element', 'rendered-clip', 'generated-module-placeholder']) {
        if (other !== owner) expect(screen.queryByTestId(other)).not.toBeInTheDocument();
      }
      // Selecting a clip admits nothing by itself; the check is a check.
      expect(service.copies()).toHaveLength(0);
      expect(service.jobs.size).toBe(0);
      expect(service.requests.every(request => request.path.startsWith('/api/runtime/v1/clip-renders'))).toBe(true);
      if (admitsJob) {
        expect(service.checks()).toHaveLength(1);
        expect(service.checks()[0].selector).toEqual({ ...PREVIEW_SELECTOR, quality: TH5_MANUAL_PREVIEW.quality });
        // One press is what registers the job the manual preview is counted by.
        fireEvent.click(screen.getByRole('button', { name: 'Render clip' }));
        await act(async () => {});
        expect(service.copies()).toHaveLength(TH5_MANUAL_PREVIEW.copyJobs);
        expect(service.jobs.size).toBe(1);
      } else {
        expect(service.checks()).toHaveLength(0);
      }
    },
  );

  it('presses Render clip for the saved hello-square and drives one copy job to a decoded preview', async () => {
    vi.useFakeTimers();
    const service = copyRuntime(() => result({ copy: false, phase: 'check', state: 'queued' }));
    render(tree(service.client, host('rendered')));
    await act(async () => {});
    // Auto off: the automatic check admits nothing, so the creator presses the action.
    fireEvent.click(screen.getByRole('button', { name: 'Render clip' }));
    await act(async () => {});
    // Progress, as it happens: one job, then the render is prepared.
    expect(screen.getByText('Preparing clip render…')).toBeInTheDocument();
    expect(screen.getByTestId('rendered-clip')).toHaveAttribute('data-copy-state', 'in-progress');
    expect(service.copies()).toHaveLength(TH5_MANUAL_PREVIEW.copyJobs);
    expect(service.jobs.size).toBe(1);

    service.settle(result({ copy: false, phase: 'copy', state: 'running' }));
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    expect(screen.getByText('Rendering clip…')).toBeInTheDocument();

    service.settle(withObject(result(), 'copy-fresh.webm'));
    await act(async () => { await vi.advanceTimersByTimeAsync(1000); });
    expect(screen.getByTestId('rendered-clip')).toHaveAttribute('data-copy-state', 'current');

    // Every request of the press is one job observed again, naming the saved selector at the
    // preview quality, and never the film render path.
    const keys = new Set(service.copies().map(request => request.key));
    expect(service.jobs.size).toBe(1);
    expect(keys.size).toBe(1);
    for (const request of service.copies()) expect(request.selector).toEqual(PREVIEW_SELECTOR);
    expect(TH5_MANUAL_PREVIEW.filmJobs).toBe(0);
    expect(service.requests.every(request => request.path.startsWith('/api/runtime/v1/clip-renders'))).toBe(true);

    // What plays is the copy's own declared proxy object — never the contact-sheet still and never
    // a film frame. Real alpha pixels are witnessed over a colour underlay in
    // compositions/VisualClip.rendered.browser.test.ts (EA-3b), not here.
    const video = screen.getByTestId('clip-copy-video');
    expect(video).toHaveAttribute('src', '/objects/copy-fresh.webm');
    expect(service.served).toContain('copy-fresh.webm');
    // The copy is the rendered frames: the clip's own trim and speed are not reapplied to it, so the
    // time and scale on screen are the ones the job rendered.
    for (const attribute of ['trimbefore', 'trimafter', 'playbackrate', 'startfrom']) expect(video).not.toHaveAttribute(attribute);

    // The decoded size is read from the element that played the copy, at the record's preview canvas.
    decodesAs(video, TH5_MANUAL_PREVIEW.canvas.width, TH5_MANUAL_PREVIEW.canvas.height);
    expect(screen.getByTestId('clip-copy-dimensions'))
      .toHaveAttribute('data-preview-dimensions', `${TH5_MANUAL_PREVIEW.canvas.width}x${TH5_MANUAL_PREVIEW.canvas.height}`);
    // TH-1 renders at twice that: the preview is never the delivery resolution.
    expect(TH5_MANUAL_PREVIEW.canvas.width * 2).toBe(TH5_MANUAL_PREVIEW.delivery.width);
  });

  it('prompts to save instead of admitting anything for an unsaved timeline', async () => {
    const service = copyRuntime();
    render(tree(service.client, host('rendered'), { ...timeline, app: {} }));
    expect(screen.getByText('Render to see this clip')).toBeInTheDocument();
    expect(screen.getByText('Save the timeline in an editable workspace to render this clip.')).toBeInTheDocument();
    const action = screen.getByRole('button', { name: 'Render clip' });
    expect(action).toBeDisabled();
    fireEvent.click(action);
    await act(async () => {});
    expect(service.requests).toEqual([]);
  });

  it('falls back to the middle contact-sheet still in this browser and names the pair', async () => {
    vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(SAFARI);
    const service = copyRuntime(() => result());
    render(tree(service.client, host('rendered')));
    fireEvent.click(await screen.findByRole('button', { name: 'Render clip' }));
    await act(async () => {});
    const still = screen.getByAltText('Rendered clip, middle frame');
    // The fallback object is the copy's own declared contact sheet, and the copy's proxy never plays.
    expect(still).toHaveAttribute('src', '/objects/sheet.png');
    expect(service.served).toContain('sheet.png');
    expect(service.served).not.toContain('copy.webm');
    expect(screen.queryByTestId('clip-copy-video')).not.toBeInTheDocument();
    expect(screen.getByText('Preview in Chrome or Firefox')).toBeInTheDocument();

    // The sheet is three frames wide; the copy it shows is one frame, at the record's preview canvas.
    Object.defineProperties(still, {
      naturalWidth: { value: TH5_MANUAL_PREVIEW.canvas.width * 3, configurable: true },
      naturalHeight: { value: TH5_MANUAL_PREVIEW.canvas.height, configurable: true },
    });
    fireEvent.load(still);
    expect(screen.getByTestId('clip-copy-dimensions'))
      .toHaveAttribute('data-preview-dimensions', `${TH5_MANUAL_PREVIEW.canvas.width}x${TH5_MANUAL_PREVIEW.canvas.height}`);
  });
});
