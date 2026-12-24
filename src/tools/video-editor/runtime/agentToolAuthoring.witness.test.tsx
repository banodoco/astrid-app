// @vitest-environment jsdom
/**
 * Plan 41 · card 41-5 — the agent-authored tool witness on the single trusted-local Plan 78 pack witness.
 *
 * One agent-authored React tool is created, admitted by the Runtime, loaded through the one content-addressed
 * admission/loading path (`admittedElementLoader`), mounted by the real `TimelineRenderer` host seam and then live
 * modified, contained and reverted. The Runtime answers over `fetch` exactly as the local witness does, the loader
 * verifies the served bytes against the digest the Runtime admitted, and only the browser's own `import()` of the blob
 * is stood in for (jsdom cannot evaluate blob modules) — every other step is the product code the editor runs.
 *
 * It proves, at the seams the editor actually uses:
 *  1. a whole tool is created and mounted with no App bundle coupling and no App restart;
 *  2. the previous working build stays live until the new one is admitted cleanly, and a build that fails verification
 *     or evaluation never displaces it;
 *  3. a build that throws while rendering is contained by the host error boundary and restored in one click
 *     (safe-mode revert) with no App restart and no lost project state;
 *  4. a denied capability, an incompatible revision and an element the Runtime lists by name only all refuse
 *     truthfully and mount nothing.
 *
 * What this is not: it is not a real browser. The real-browser witness (one real esbuild compile, a real import map
 * and a real blob `import()` in Chromium) is `admittedElement.realModule.test.ts`; this module composes the same
 * loader with the plain jsdom environment so the whole loop can be driven deterministically.
 */
import { createHash } from 'node:crypto';
import { type FC, type ReactNode, useEffect, useMemo, useState, useSyncExternalStore } from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AstridElementHost } from './astrid-element-host';
import type { ProjectElementComponent, ProjectElementEntry } from './admittedElementLoader';
import type { ResolvedTimelineConfig } from '@/tools/video-editor/types';

const PROJECT = 'project';
const PACK = 'project_pack';
const TOOL = 'lighting-rig';

type ToolRef = { packId: string; kind: 'effect'; id: string; revision: string };
const toolRef = (revision: string): ToolRef => ({ packId: PACK, kind: 'effect', id: TOOL, revision });
const R1 = toolRef('r1');
const R2 = toolRef('r2');
const R3 = toolRef('r3');

const sha = (value: string) => createHash('sha256').update(value).digest('hex');
/** The exact-ref selector digest the loader appends to a local asset URL (loader `scopedElementAssetUrl`). */
const refDigest = (value: ToolRef) => createHash('sha256').update(JSON.stringify([value.packId, value.kind, value.id, value.revision]), 'utf8').digest('hex');
/** The admitted component source for one revision; its sha256 is the digest the Runtime serves it under. */
const source = (revision: string) => `export default function LightingRig() { return null; } // ${revision}\n`;

/** What the Runtime is holding: served bytes per digest, the build each digest default-exports, and per-digest gates. */
const runtime = vi.hoisted(() => ({
  bytes: new Map<string, string>(),
  builds: new Map<string, unknown>(),
  hold: new Map<string, Promise<void>>(),
  broken: new Set<string>(),
  incompatible: new Set<string>(),
}));

// The module boundary under test: the loader is re-imported per case, so its module graph is built at run time.
vi.mock('./admittedElementLoader', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./admittedElementLoader')>();
  return {
    ...actual,
    importProjectElement: (entry: ProjectElementEntry, signal: AbortSignal) => actual.importProjectElement(entry, signal, async () => {
      if (runtime.broken.has(entry.digest)) throw new Error('agent-authored module threw while evaluating');
      return { default: runtime.builds.get(entry.digest) };
    }),
  };
});

let origin = '';
vi.mock('@/integrations/runtime/connection.ts', () => ({
  runtimeOrigin: () => origin,
  runtimeApiBase: () => `${origin}/api/runtime`,
}));

vi.mock('remotion', async () => ({
  delayRender: () => 0,
  continueRender: () => {},
  AbsoluteFill: ({ children, ...props }: { children?: ReactNode } & Record<string, unknown>) => <div data-testid="absolute-fill" {...props}>{children}</div>,
  Sequence: ({ children }: { children?: ReactNode }) => <div data-testid="sequence">{children}</div>,
  useCurrentFrame: () => 0,
  useVideoConfig: () => ({ width: 1920, height: 1080, fps: 30 }),
  useRemotionEnvironment: () => ({ isRendering: false, isClientSideRendering: false }),
}));

vi.mock('@/tools/video-editor/compositions/AudioAnalysisProvider', () => ({
  AudioAnalysisProvider: ({ children }: { children?: ReactNode }) => <>{children}</>,
}));

/** Counts App-root mounts so "no App restart" is asserted, not assumed. */
const mounts = vi.hoisted(() => ({ app: 0 }));

const SiblingState: FC = () => {
  const [kept] = useState('kept');
  return <div data-testid="witness-sibling">{kept}</div>;
};

const WitnessApp: FC<{ children: ReactNode }> = ({ children }) => {
  useEffect(() => { mounts.app += 1; }, []);
  return (
    <div data-testid="witness-app">
      <SiblingState />
      {children}
    </div>
  );
};

type AdmittedElementsModule = typeof import('./admitted-elements');
type TimelineRendererComponent = typeof import('../compositions/TimelineRenderer').TimelineRenderer;

/** The mount site the editor uses: the admitted selection projected into the one Astrid element host seam. */
const AdmittedToolSurface: FC<{ host: AdmittedElementsModule; Renderer: TimelineRendererComponent; config: ResolvedTimelineConfig }> = ({ host, Renderer, config }) => {
  const selection = useSyncExternalStore(host.subscribeAdmittedElements, host.getAdmittedElementSelection);
  const elementHost = useMemo<AstridElementHost>(() => ({
    get descriptors() { return selection.elements.map(entry => entry.descriptor); },
    sequenceRegistry: {},
    resolveComponent: (id, kind, packId, revision) => host.admittedComponent({ id, kind, packId, revision }),
    resolveSequenceClipEntry: () => undefined,
    describeClipCapability: () => undefined,
  }), [host, selection]);
  return <Renderer config={config} astridElementHost={elementHost} />;
};

const configFor = (elementRef: ToolRef): ResolvedTimelineConfig => ({
  output: { resolution: '1920x1080', fps: 30, file: 'witness.mp4' },
  tracks: [{ id: 'V1', kind: 'visual', label: 'V1' }],
  clips: [{ id: 'clip-tool', clipType: TOOL, track: 'V1', at: 0, hold: 1, params: {}, elementRef }],
  registry: {},
} as ResolvedTimelineConfig);

/** The build a revision admits: a marker the test can see, so "which build is mounted" is observable. */
const build = (testId: string): ProjectElementComponent => () => <div data-testid={testId} />;

/** A build that throws while rendering — the crash the loader's own checks cannot see. */
const crashing = (): ProjectElementComponent => () => { throw new Error('authored tool crashed while rendering'); };

const entryFor = (value: ToolRef, digest: string, overrides: Record<string, unknown> = {}) => ({
  ref: value,
  digest,
  url: `/api/runtime/packs/project-elements/${PROJECT}/${digest}.js`,
  descriptor: {
    packId: PACK, kind: 'effect', id: TOOL, revision: value.revision, label: 'Lighting rig', description: '',
    componentPath: 'elements/lighting-rig/component.tsx', parameters: [], defaults: {},
    renderability: { preview: 'supported', browserExport: 'supported', workerExport: 'unknown' },
  },
  authoring: { packRoot: '/canonical', descriptorPath: '/canonical/element.yaml', componentPath: '/canonical/component.tsx', status: 'ready' },
  ...overrides,
});

let served: readonly Record<string, unknown>[] = [];
let legacy: readonly Record<string, unknown>[] = [];
const fetchMock = vi.fn();

/** Answers the Runtime's list and content-addressed asset routes exactly as the local witness does. */
const runtimeFetch = async (url: string) => {
  if (url === `${origin}/api/runtime/packs/project-elements?project=${PROJECT}`) {
    return {
      ok: true, redirected: false,
      json: async () => ({ version: 1, projectId: PROJECT, realmId: 'realm', selectionDigest: sha('selection'), projects: [], legacy, elements: served }),
    };
  }
  const asset = /\/packs\/project-elements\/project\/([a-f0-9]{64})\.js\?ref=[a-f0-9]{64}$/.exec(url);
  if (asset) {
    const gate = runtime.hold.get(asset[1]);
    if (gate) await gate;
    if (runtime.incompatible.has(asset[1])) {
      return { ok: false, redirected: false, status: 409, json: async () => ({ details: { reason: 'project_element_binding_missing' } }) };
    }
    const bytes = runtime.bytes.get(asset[1]);
    if (bytes === undefined) return { ok: false, redirected: false, status: 404 };
    return { ok: true, redirected: false, arrayBuffer: async () => new TextEncoder().encode(bytes).buffer };
  }
  throw new Error(`unexpected request ${url}`);
};

/** Publishes one admitted revision: its source bytes, the build it exports, and the Runtime's list entry. */
const admit = (value: ToolRef, component: ProjectElementComponent) => {
  const digest = sha(source(value.revision));
  runtime.bytes.set(digest, source(value.revision));
  runtime.builds.set(digest, component);
  return entryFor(value, digest);
};

/** A promise the test resolves by hand, so a build can be observed while its bytes are still in flight. */
const deferred = () => {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => { resolve = done; });
  return { promise, resolve };
};

function installImportMap() {
  const bindings = Object.fromEntries((['react', 'react/jsx-runtime', 'remotion'] as const).map((specifier, index) => [
    specifier, { url: `/assets/shared-${index}.js`, sha256: String(index + 1).repeat(64), version: '1.0.0' },
  ]));
  for (const [id, type, body] of [
    ['astrid-extension-importmap', 'importmap', { imports: Object.fromEntries(Object.entries(bindings).map(([name, binding]) => [name, binding.url])) }],
    ['astrid-extension-shared-modules', 'application/json', { version: 1, shared_modules: bindings }],
  ] as const) {
    document.getElementById(id)?.remove();
    const script = document.createElement('script');
    script.type = type;
    script.id = id;
    script.textContent = JSON.stringify(body);
    document.head.appendChild(script);
  }
}

let host: AdmittedElementsModule;
let Renderer: TimelineRendererComponent;
let containment: typeof import('./agentToolContainment');
/** Re-pins the artist's clip, the way an owner-qualified `timeline.update_element` moves the pin. */
let repin: (value: ToolRef) => void = () => {};

/** Renders the App root and the real TimelineRenderer, then runs the loader refresh the editor runs on project load. */
async function mountApp(elementRef: ToolRef) {
  const view = render(
    <WitnessApp>
      <AdmittedToolSurface host={host} Renderer={Renderer} config={configFor(elementRef)} />
    </WitnessApp>,
  );
  repin = (value) => view.rerender(
    <WitnessApp>
      <AdmittedToolSurface host={host} Renderer={Renderer} config={configFor(value)} />
    </WitnessApp>,
  );
  await act(async () => { await host.refreshAdmittedElements(); });
}

/** Admits a revision without moving the clip's pin (the loader admits it; the pin is a separate timeline write). */
async function admitRef(value: ToolRef) {
  await act(async () => { await host.refreshAdmittedElementRef(value); });
}

/** Applies an admitted revision: the clip is re-pinned and the loader re-scoped, as an agent update does. */
async function applyRef(value: ToolRef) {
  await act(async () => {
    repin(value);
    host.setAdmittedElementScope(PROJECT, [value]);
    await host.refreshAdmittedElements();
  });
}

const toolError = () => document.querySelector('[data-agent-tool-error="true"]');
const revertButton = () => document.querySelector('[data-agent-tool-revert="true"]');
const restoredNotice = () => document.querySelector('[data-agent-tool-restored="true"]');

beforeEach(async () => {
  origin = '';
  served = [];
  legacy = [];
  mounts.app = 0;
  runtime.bytes.clear();
  runtime.builds.clear();
  runtime.hold.clear();
  runtime.broken.clear();
  runtime.incompatible.clear();
  fetchMock.mockReset();
  fetchMock.mockImplementation(runtimeFetch);
  vi.stubGlobal('fetch', fetchMock);
  installImportMap();
  // Each case gets fresh module state (the loader caches admitted builds and containment remembers the working build).
  vi.resetModules();
  host = await import('./admitted-elements');
  Renderer = (await import('../compositions/TimelineRenderer')).TimelineRenderer;
  containment = await import('./agentToolContainment');
  containment.clearAgentToolContainment();
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  for (const id of ['astrid-extension-importmap', 'astrid-extension-shared-modules']) document.getElementById(id)?.remove();
});

describe('Plan 41 · 41-5 — agent-authored tool witness on the trusted-local Plan 78 pack witness', () => {
  it('creates and mounts a whole agent-authored tool through the one digest-verified loader', async () => {
    const ToolR1 = build('tool-r1');
    served = [admit(R1, ToolR1)];
    host.setAdmittedElementScope(PROJECT, [R1]);

    await mountApp(R1);

    // The tool rendered from the Runtime's content-addressed bytes, fetched and digest-checked by the one loader.
    expect(await screen.findByTestId('tool-r1')).toBeInTheDocument();
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      `${origin}/api/runtime/packs/project-elements?project=${PROJECT}`,
      `${origin}/api/runtime/packs/project-elements/${PROJECT}/${sha(source('r1'))}.js?ref=${refDigest(R1)}`,
    ]);
    // The mounted build is exactly the one the verified bundle default-exported — not an App-bundle module.
    expect(host.admittedComponent(R1)).toBe(ToolR1);
    // Mounting it did not restart the App.
    expect(mounts.app).toBe(1);
  });

  it('keeps the previous build live until a live modification is admitted, then swaps to it', async () => {
    const ToolR1 = build('tool-r1');
    const ToolR2 = build('tool-r2');
    served = [admit(R1, ToolR1)];
    host.setAdmittedElementScope(PROJECT, [R1]);
    await mountApp(R1);
    expect(await screen.findByTestId('tool-r1')).toBeInTheDocument();

    // The agent edits the same tool and admits it; the new revision's bytes are still in flight.
    const gate = deferred();
    runtime.hold.set(sha(source('r2')), gate.promise);
    served = [admit(R2, ToolR2)];
    let pending!: Promise<unknown>;
    act(() => { pending = host.refreshAdmittedElementRef(R2); });

    // Atomic swap: the previous working build stays live while the new one is fetched and verified.
    expect(screen.getByTestId('tool-r1')).toBeInTheDocument();
    expect(screen.queryByTestId('tool-r2')).toBeNull();

    runtime.hold.delete(sha(source('r2')));
    gate.resolve();
    await act(async () => { await pending; });
    // The admitted revision becomes mountable, and the pin moves to it without an App restart.
    expect(host.admittedComponent(R2)).toBe(ToolR2);
    await act(async () => { repin(R2); });

    expect(await screen.findByTestId('tool-r2')).toBeInTheDocument();
    expect(screen.queryByTestId('tool-r1')).toBeNull();
    expect(screen.getByTestId('witness-sibling')).toHaveTextContent('kept');
    expect(mounts.app).toBe(1);
  });

  it('never mounts a build whose bytes are not the ones the Runtime admitted', async () => {
    served = [admit(R1, build('tool-r1'))];
    host.setAdmittedElementScope(PROJECT, [R1]);
    await mountApp(R1);
    expect(await screen.findByTestId('tool-r1')).toBeInTheDocument();

    // The Runtime lists a new revision but serves someone else's bytes for its digest.
    const digest = sha(source('r2'));
    runtime.builds.set(digest, build('tool-r2'));
    runtime.bytes.set(digest, 'export default function Tampered() { return null; }');
    served = [entryFor(R2, digest)];

    await admitRef(R2);

    // The build never becomes mountable; the last working one is still live and the refusal names the reason.
    expect(host.admittedComponent(R2)).toBeUndefined();
    expect(host.admittedElementFailure(R2)).toContain('does not match the digest the Runtime admitted');
    expect(screen.getByTestId('tool-r1')).toBeInTheDocument();
    expect(screen.queryByTestId('tool-r2')).toBeNull();
    expect(mounts.app).toBe(1);
  });

  it('never mounts a build that fails to evaluate, and keeps the last working one live', async () => {
    served = [admit(R1, build('tool-r1'))];
    host.setAdmittedElementScope(PROJECT, [R1]);
    await mountApp(R1);
    expect(await screen.findByTestId('tool-r1')).toBeInTheDocument();

    const updated = admit(R2, build('tool-r2'));
    runtime.broken.add(updated.digest);
    served = [updated];

    await admitRef(R2);

    expect(host.admittedComponent(R2)).toBeUndefined();
    expect(host.admittedElementFailure(R2)).toContain('failed to load');
    expect(screen.getByTestId('tool-r1')).toBeInTheDocument();
    expect(mounts.app).toBe(1);
  });

  it('contains a throwing build in the host error boundary and restores the last working version in one click', async () => {
    served = [admit(R1, build('tool-r1'))];
    host.setAdmittedElementScope(PROJECT, [R1]);
    await mountApp(R1);
    expect(await screen.findByTestId('tool-r1')).toBeInTheDocument();

    // The agent modifies the tool; the new build verifies and mounts, then throws while rendering.
    served = [admit(R2, crashing())];
    await applyRef(R2);

    // The host boundary contains the crash: the fallback names the tool and everything else keeps rendering.
    await waitFor(() => expect(toolError()).not.toBeNull());
    expect(toolError()?.textContent).toContain('lighting-rig stopped responding');
    expect(screen.getByTestId('witness-sibling')).toHaveTextContent('kept');
    expect(mounts.app).toBe(1);

    // One click restores the last working version; no App restart, no lost project state.
    expect(revertButton()).not.toBeNull();
    await act(async () => { fireEvent.click(revertButton()!); });

    expect(await screen.findByTestId('tool-r1')).toBeInTheDocument();
    expect(restoredNotice()?.textContent).toContain('Restored the last working version');
    expect(screen.getByTestId('witness-sibling')).toHaveTextContent('kept');
    expect(mounts.app).toBe(1);
  });

  it('mounts a newer admitted revision after a one-click restore, clearing the restored latch with no App restart', async () => {
    served = [admit(R1, build('tool-r1'))];
    host.setAdmittedElementScope(PROJECT, [R1]);
    await mountApp(R1);
    expect(await screen.findByTestId('tool-r1')).toBeInTheDocument();

    // A later revision throws while rendering; the host contains it and one click restores r1.
    const threw = admit(R2, crashing());
    served = [threw];
    await applyRef(R2);
    await waitFor(() => expect(toolError()).not.toBeNull());
    await act(async () => { fireEvent.click(revertButton()!); });
    expect(await screen.findByTestId('tool-r1')).toBeInTheDocument();
    expect(restoredNotice()).not.toBeNull();

    // The agent then admits a newer revision of the same tool. The host admits it into the same scope the restored
    // revision is pinned under — both revisions' descriptors stay resolved across the swap — so the containing
    // boundary is *updated*, not unmounted and remounted: only `componentDidUpdate` clearing the restored latch can
    // mount the new build. The tool is not frozen on the restored revision for the life of the editor mount
    // (owner amendment 1).
    const newer = admit(R3, build('tool-r3'));
    await act(async () => {
      served = [threw, newer];
      host.setAdmittedElementScope(PROJECT, [R2, R3]);
      await host.refreshAdmittedElements();
    });
    await act(async () => { repin(R3); });

    expect(await screen.findByTestId('tool-r3')).toBeInTheDocument();
    expect(screen.queryByTestId('tool-r1')).toBeNull();
    expect(restoredNotice()).toBeNull();
    expect(toolError()).toBeNull();
    expect(screen.getByTestId('witness-sibling')).toHaveTextContent('kept');
    expect(mounts.app).toBe(1);
  });

  it('offers no revert when the very first build is the one that throws', async () => {
    served = [admit(R1, crashing())];
    host.setAdmittedElementScope(PROJECT, [R1]);

    await mountApp(R1);

    await waitFor(() => expect(toolError()).not.toBeNull());
    expect(revertButton()).toBeNull();
    expect(document.querySelector('[data-agent-tool-no-revert="true"]')?.textContent).toContain('No earlier build is available');
    expect(mounts.app).toBe(1);
  });

  it('fences a hanging build at admission and keeps the last working tool live', async () => {
    vi.useFakeTimers();
    try {
      served = [admit(R1, build('tool-r1'))];
      host.setAdmittedElementScope(PROJECT, [R1]);
      await mountApp(R1);
      expect(screen.getByTestId('tool-r1')).toBeInTheDocument();

      // The new build's bytes never arrive.
      runtime.hold.set(sha(source('r2')), new Promise<void>(() => {}));
      served = [admit(R2, build('tool-r2'))];
      let pending!: Promise<unknown>;
      act(() => { pending = host.refreshAdmittedElementRef(R2); });
      await act(async () => { await vi.advanceTimersByTimeAsync(host.ADMITTED_ELEMENT_LOAD_TIMEOUT_MS); await pending; });

      expect(host.getAdmittedElementReadiness().error).toContain('timed out');
      expect(screen.getByTestId('tool-r1')).toBeInTheDocument();
      expect(screen.queryByTestId('tool-r2')).toBeNull();
      expect(mounts.app).toBe(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('refuses a denied capability and keeps the working tool live', async () => {
    const accepted = admit(R1, build('tool-r1'));
    served = [accepted];
    host.setAdmittedElementScope(PROJECT, [R1]);
    await mountApp(R1);
    expect(await screen.findByTestId('tool-r1')).toBeInTheDocument();

    // The Runtime keeps listing the working revision and adds one whose owner does not match its descriptor.
    const denied = admit(R2, build('tool-r2'));
    served = [accepted, { ...denied, descriptor: { ...denied.descriptor, packId: 'other_pack' } }];
    await act(async () => {
      host.setAdmittedElementScope(PROJECT, [R1, R2]);
      await host.refreshAdmittedElements();
    });

    expect(host.admittedComponent(R2)).toBeUndefined();
    expect(host.admittedElementFailure(R2)).toContain('mismatched pack owner');
    expect(screen.getByTestId('tool-r1')).toBeInTheDocument();
    expect(screen.queryByTestId('tool-r2')).toBeNull();
    expect(mounts.app).toBe(1);
  });

  it('refuses an incompatible revision and an element listed by name only, mounting nothing', async () => {
    const accepted = admit(R1, build('tool-r1'));
    served = [accepted];
    host.setAdmittedElementScope(PROJECT, [R1]);
    await mountApp(R1);
    expect(await screen.findByTestId('tool-r1')).toBeInTheDocument();

    // (a) Bytes admitted by a pre-release build are refused with the exact remedy.
    const stale = admit(R3, build('tool-r3'));
    runtime.incompatible.add(stale.digest);
    served = [accepted, stale];
    await act(async () => {
      host.setAdmittedElementScope(PROJECT, [R1, R3]);
      await host.refreshAdmittedElements();
    });
    expect(host.admittedComponent(R3)).toBeUndefined();
    expect(host.admittedElementFailure(R3)).toContain('admitted by a pre-release build');

    // (b) An element the Runtime lists by name only is reported as needing re-admitting, never substituted.
    legacy = [{ packId: PACK, kind: 'effect', id: TOOL }];
    served = [];
    await act(async () => {
      host.setAdmittedElementScope(PROJECT, [R1]);
      await host.refreshAdmittedElements();
    });
    expect(host.isLegacyElementRef(R1)).toBe(true);
    expect(host.LEGACY_ELEMENT_REASON).toContain('re-admitting');
    expect(screen.getByTestId('generated-module-placeholder').textContent).toContain('re-admitting');
    expect(mounts.app).toBe(1);
  });

  it('names one resource identity across the render host view and the agent catalog view', async () => {
    const ToolR1 = build('tool-r1');
    served = [admit(R1, ToolR1)];
    host.setAdmittedElementScope(PROJECT, [R1]);
    await mountApp(R1);
    expect(await screen.findByTestId('tool-r1')).toBeInTheDocument();

    const { AstridElementOperationAdapter } = await import('./element-adapter');
    const adapter = new AstridElementOperationAdapter(
      { catalog: [], legacySequenceResources: [], selectedClips: [], transitionCandidates: [], operations: [] },
      {} as never,
      PROJECT,
    );
    const listed = await adapter.execute({ name: 'elements.list' });
    const described = await adapter.execute({ name: 'elements.describe', element_id: TOOL, element: R1 });

    // The agent's read view names the same tool identity the render host mounts, at the same revision.
    expect(listed.elements).toContainEqual(expect.objectContaining({ id: TOOL, kind: 'effect', packId: PACK, revision: 'r1', admitted: true }));
    expect(described.element).toMatchObject({ id: TOOL, kind: 'effect', packId: PACK, revision: 'r1' });
    expect(host.getAdmittedElementSelection().elements).toContainEqual(expect.objectContaining({
      descriptor: expect.objectContaining({ id: TOOL, kind: 'effect', packId: PACK, revision: 'r1' }),
    }));
    // Both views resolve the identical admitted build, and reading them published no new selection.
    const before = host.getAdmittedElementSelection();
    expect(host.admittedComponent(R1)).toBe(ToolR1);
    expect(host.getAdmittedElementSelection()).toBe(before);
  });
});
