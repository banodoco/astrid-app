// @vitest-environment jsdom
// Runs in the standard lane against the vendored Astrid sources (`@astrid` resolves to vendor/astrid-browser when no
// ASTRID_CHECKOUT is selected), so it needs no sibling checkout.
// The real WorldExplorerPanel over the real SceneSurface and SceneFrameHost. Only the iframe's postMessage
// transport is faked: every `render` message gets at most one `frame` acknowledgement, sent by the test.
import { createElement } from 'react';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { WorldExplorerPanel } from '@astrid/packs/rendering/ui/threejs-live-editor/explorer/WorldExplorerPanel';
import type { CreativeProjectDocument, ProjectDocumentSurface } from '@astrid/editor-sdk';
import { LIBRARY_KIND, libraryDocumentId } from '@astrid/packs/rendering/ui/threejs-live-editor/explorer/library';
import { ingestPreparedPackage, loadLiveSceneSource, parsePreparedScenePackage } from '@astrid/packs/rendering/ui/threejs-live-editor/authoring';
import { SAMPLE_WORLD } from '@astrid/packs/rendering/ui/threejs-live-editor/explorer/worlds/sample';
import { LIVE_SCENE_CLIP_TYPE_ID } from '@astrid/packs/rendering/ui/threejs-live-editor/identity';

// In-memory stand-in for the Runtime project document surface (creative.documents): get throws {status: 404} when the
// document is missing, create starts at version 1, and update throws {status: 409} when expectedVersion is stale.
type FakeDocuments = ProjectDocumentSurface & {
  readonly docs: Map<string, CreativeProjectDocument>;
  /** Another viewer saving the document: bumps the version, so a stale update gets a 409. */
  externalWrite(id: string, content: unknown): void;
};

function fakeDocuments(options: { projectId?: string; library?: unknown[] } = {}): FakeDocuments {
  const projectId = options.projectId ?? 'p1';
  const docs = new Map<string, CreativeProjectDocument>();
  const listeners = new Set<() => void>();
  const notify = () => { for (const listener of listeners) listener(); };
  const httpError = (status: number, message: string) => Object.assign(new Error(message), { status });
  const put = (id: string, kind: string, content: unknown, version: number): CreativeProjectDocument => {
    const doc = {
      document_id: id, project_id: projectId, kind, content, version,
      created_at: '2026-10-21T00:00:00Z', updated_at: '2026-10-21T00:00:00Z',
    } as CreativeProjectDocument;
    docs.set(id, doc);
    return doc;
  };
  if (options.library) put(libraryDocumentId(projectId), LIBRARY_KIND, { version: 1, worlds: options.library }, 1);
  return {
    docs,
    async list(kind) {
      const items = [...docs.values()].filter((d) => d.kind === kind);
      return { items, next_cursor: null };
    },
    async get(id) {
      const doc = docs.get(id);
      if (!doc) throw httpError(404, `document ${id} not found`);
      return doc;
    },
    async create(kind, content, documentId) {
      const id = documentId ?? `doc-${docs.size + 1}`;
      if (docs.has(id)) throw httpError(409, `document ${id} exists`);
      const doc = put(id, kind, content, 1);
      notify();
      return doc;
    },
    async update(id, content, expectedVersion) {
      const doc = docs.get(id);
      if (!doc) throw httpError(404, `document ${id} not found`);
      if (doc.version !== expectedVersion) throw httpError(409, `version ${expectedVersion} is stale (now ${doc.version})`);
      const next = put(id, doc.kind, content, doc.version + 1);
      notify();
      return next;
    },
    onChange(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    externalWrite(id, content) {
      const doc = docs.get(id);
      put(id, doc?.kind ?? LIBRARY_KIND, content, (doc?.version ?? 0) + 1);
    },
  };
}


// The hidden still renderer draws through its own SceneSurface and iframes; keep it out of the viewer's transport.
vi.mock('@astrid/packs/rendering/ui/threejs-live-editor/shotStillRenderer', () => ({ ShotStillRenderer: () => null }));

// Deterministic animation frames: requestAnimationFrame queues, performance.now is a fake clock.
let pending = new Map<number, FrameRequestCallback>();
let nextFrame = 1;
let nowMs = 1000;

/** Runs `count` animation frames, each 16ms after the last, flushing React updates after each. */
function advance(count: number) {
  for (let i = 0; i < count; i += 1) {
    nowMs += 16;
    const due = [...pending.values()];
    pending.clear();
    act(() => {
      for (const callback of due) callback(nowMs);
    });
  }
}

beforeEach(() => {
  pending = new Map();
  nextFrame = 1;
  nowMs = 1000;
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    const id = nextFrame++;
    pending.set(id, callback);
    return id;
  });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => { pending.delete(id); });
  vi.spyOn(performance, 'now').mockImplementation(() => nowMs);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function sha256(bytes: Uint8Array): Promise<string> {
  const hash = await globalThis.crypto.subtle.digest('SHA-256', bytes as unknown as BufferSource);
  return `sha256:${Array.from(new Uint8Array(hash), (byte) => byte.toString(16).padStart(2, '0')).join('')}`;
}

/** The project object storage the panel reads stored world packages through: digests in, bytes out. */
type WorldStorage = {
  ingest(input: Uint8Array, mediaType: string, filename?: string): Promise<{
    object_id: string; digest: string; media_type: string; size: number; filename?: string;
  }>;
  read(objectId: string): Promise<Uint8Array>;
};

function makeStorage(): WorldStorage {
  const objects = new Map<string, Uint8Array>();
  return {
    async ingest(input: Uint8Array, mediaType: string, filename?: string) {
      const bytes = new Uint8Array(input);
      const digest = await sha256(bytes);
      objects.set(digest, bytes);
      return { object_id: digest, digest, media_type: mediaType, size: bytes.byteLength, filename };
    },
    async read(objectId: string) {
      const value = objects.get(objectId);
      if (!value) throw new Error(`unknown object ${objectId}`);
      return new Uint8Array(value);
    },
  };
}

function makeSettings() {
  const store = new Map<string, unknown>();
  return {
    get: (key: string) => store.get(key),
    set: (key: string, value: unknown) => { store.set(key, value); },
    delete: (key: string) => store.delete(key),
    keys: () => [...store.keys()],
    subscribe: () => ({ dispose() {} }),
  };
}

/** The sample package as a real live scene envelope: the same self-contained source a timeline clip carries. */
const parsed = await parsePreparedScenePackage(new TextEncoder().encode(SAMPLE_WORLD.packageJson));
const SAMPLE = await ingestPreparedPackage(makeStorage(), parsed);
const DURATION = parsed.manifest.duration;

function makeContext(options: {
  timelineId?: string;
  clips?: unknown[];
  library?: unknown[];
  storage?: WorldStorage;
} = {}) {
  const snapshot = {
    projectId: 'p1',
    timelineId: options.timelineId ?? 't1',
    baseVersion: 1,
    tracks: [{ id: 'V1', kind: 'visual', label: 'V1', muted: false }],
    clips: options.clips ?? [{
      id: 'c1', track: 'V1', at: 2, duration: 3, clipType: LIVE_SCENE_CLIP_TYPE_ID,
      sourceOffset: 1, sourceEnd: 4, rate: 1, managed: false, app: { liveScene: SAMPLE.liveScene },
    }],
    outputMetadata: { resolution: '1280x720' },
  };
  const ctx = {
    creative: {
      documents: fakeDocuments({ projectId: 'p1', ...(options.library ? { library: options.library } : {}) }),
      reader: { snapshot: () => snapshot, subscribe: () => () => {} },
      timeline: { validate: vi.fn(() => ({ valid: true, diagnostics: [] })), apply: vi.fn(), flush: vi.fn() },
      projectObjects: options.storage ?? makeStorage(),
    },
    services: { settings: makeSettings(), diagnostics: { report: vi.fn() } },
    chrome: { toast: vi.fn() },
  };
  const video = {
    view: {
      getSnapshot: () => ({ playhead: { time: 4 }, selection: { selectedClipIds: new Set<string>() } }),
      subscribe: () => ({ dispose() {} }),
    },
    seek: vi.fn(),
  };
  return { ctx: ctx as never, video, report: ctx.services.diagnostics.report };
}

type Sent = Record<string, unknown> & { kind: string; requestId?: number; sourceTime?: number; worldTime?: number; view?: unknown };

/** The fake child window of each iframe, and the scene's side of the protocol. */
function transport() {
  const children = new Map<HTMLIFrameElement, { postMessage: ReturnType<typeof vi.fn> }>();
  vi.spyOn(HTMLIFrameElement.prototype, 'contentWindow', 'get').mockImplementation(function (this: HTMLIFrameElement) {
    if (!children.has(this)) children.set(this, { postMessage: vi.fn() });
    return children.get(this)! as unknown as Window;
  });
  // Keyed by scene instance: a reopened world starts a new host whose request ids restart at one.
  const acked = new Set<string>();
  const messages = (iframe: HTMLIFrameElement): Sent[] => children.get(iframe)?.postMessage.mock.calls.map(([message]) => message as Sent) ?? [];
  const post = (iframe: HTMLIFrameElement, data: Record<string, unknown>) => act(() => {
    const identity = messages(iframe)[0];
    window.dispatchEvent(new MessageEvent('message', {
      source: children.get(iframe)! as unknown as Window,
      data: { protocol: identity.protocol, instance: identity.instance, revision: identity.revision, ...data },
    }));
  });
  return {
    messages,
    renders: (iframe: HTMLIFrameElement) => messages(iframe).filter((message) => message.kind === 'render'),
    /** The one iframe the scene runs in, once the host has sent its initialize hello. */
    async iframe(container: HTMLElement) {
      let found!: HTMLIFrameElement;
      await waitFor(() => {
        found = container.querySelector<HTMLIFrameElement>('iframe[data-scene-instance]')!;
        expect(found).not.toBeNull();
        expect(messages(found).some((message) => message.kind === 'initialize')).toBe(true);
      });
      return found;
    },
    initialize: (iframe: HTMLIFrameElement, explore?: unknown) => post(iframe, { kind: 'initialized', ...(explore ? { explore } : {}) }),
    /** The scene gives up: its host is terminal, so nothing more is sent and the viewer offers to reopen the world. */
    error: (iframe: HTMLIFrameElement, message: string) => post(iframe, { kind: 'error', error: message }),
    /** Acknowledges the newest render the scene was sent, once. Returns false when none is unacknowledged. */
    ack(iframe: HTMLIFrameElement) {
      const last = messages(iframe).filter((message) => message.kind === 'render').at(-1);
      if (!last) return false;
      const key = `${messages(iframe)[0].instance}:${last.requestId}`;
      if (acked.has(key)) return false;
      acked.add(key);
      post(iframe, { kind: 'frame', requestId: last.requestId, sourceTime: last.sourceTime });
      return true;
    },
    /** Waits for a scene host that is not `previous`, one that has already sent its initialize hello. */
    async freshIframe(container: HTMLElement, previous: HTMLIFrameElement) {
      let found!: HTMLIFrameElement;
      await waitFor(() => {
        found = container.querySelector<HTMLIFrameElement>('iframe[data-scene-instance]')!;
        expect(found).not.toBeNull();
        expect(found).not.toBe(previous);
        expect(messages(found).some((message) => message.kind === 'initialize')).toBe(true);
      });
      return found;
    },
  };
}

const EXPLORE = { start: { position: [1, 1.5, 2], target: [1, 1.5, -8] }, speed: 2 };

function mount(context: ReturnType<typeof makeContext>) {
  return render(createElement(WorldExplorerPanel, {
    context: context.ctx, instanceId: 'explorer:worlds', visible: true, video: context.video,
  } as never));
}

const viewerOf = (view: ReturnType<typeof mount>) => view.getByRole('application', { name: 'World viewer' });
const surfaceOf = (view: ReturnType<typeof mount>) => view.container.querySelector('[data-testid="astrid-live-scene-entry"]')!;

/** Seeks the Shots travel slider with keys: Shift+→ moves five seconds, → one. */
function travel(view: ReturnType<typeof mount>, presses: Array<'ArrowRight' | 'Shift+ArrowRight'>) {
  const slider = view.getByRole('slider', { name: 'Travel position' });
  for (const press of presses) {
    fireEvent.keyDown(slider, { key: 'ArrowRight', shiftKey: press.startsWith('Shift') });
  }
}

describe('World Explorer mode transitions over the real SceneSurface', () => {
  it('opens a journey-only world by default and keeps answering seeks after its single acknowledgement', async () => {
    const t = transport();
    const view = mount(makeContext());
    const iframe = await t.iframe(view.container);
    t.initialize(iframe);

    // The panel opens in Explore, but there is nothing to explore: exactly the first journey frame is sent.
    await waitFor(() => expect(t.renders(iframe)).toHaveLength(1));
    expect(t.renders(iframe)[0]).toMatchObject({ sourceTime: 0 });
    expect(t.renders(iframe)[0]).not.toHaveProperty('view');
    expect(t.renders(iframe)[0]).not.toHaveProperty('worldTime');

    // The scene acknowledges that frame once. It already holds the Shots frame at 0, so nothing is re-sent.
    expect(t.ack(iframe)).toBe(true);
    advance(6);
    expect(viewerOf(view)).toHaveAttribute('data-mode', 'shots');
    expect(surfaceOf(view)).toHaveAttribute('data-source-time', '0.000');
    expect(t.renders(iframe)).toHaveLength(1);

    // Seek to 25s: the first seek is sent at once, later ones wait for the acknowledgement, then the newest goes.
    travel(view, Array(5).fill('Shift+ArrowRight'));
    advance(2);
    expect(t.renders(iframe).map((message) => message.sourceTime)).toEqual([0, 5]);
    expect(t.ack(iframe)).toBe(true);
    advance(2);
    expect(t.renders(iframe).map((message) => message.sourceTime)).toEqual([0, 5, 25]);
    expect(t.ack(iframe)).toBe(true);
    advance(2);
    expect(surfaceOf(view)).toHaveAttribute('data-source-time', '25.000');

    // And on to 67s: 30s goes out first, the scene answers it, and the newest seek goes next.
    travel(view, [...Array(8).fill('Shift+ArrowRight'), 'ArrowRight', 'ArrowRight']);
    advance(2);
    expect(t.renders(iframe).at(-1)).toMatchObject({ sourceTime: 30 });
    expect(t.ack(iframe)).toBe(true);
    advance(2);
    expect(t.renders(iframe).at(-1)).toMatchObject({ sourceTime: 67 });
    expect(t.ack(iframe)).toBe(true);
    advance(2);
    expect(surfaceOf(view)).toHaveAttribute('data-source-time', '67.000');
    expect(t.ack(iframe)).toBe(false);
    expect(DURATION).toBeGreaterThan(67);
  });

  it('switches Explore, Shots and Explore again, with the switch landing on an unacknowledged frame, without wedging', async () => {
    const t = transport();
    const view = mount(makeContext());
    const iframe = await t.iframe(view.container);
    t.initialize(iframe, EXPLORE);
    await waitFor(() => expect(t.renders(iframe)).toHaveLength(1));
    expect(t.ack(iframe)).toBe(true);

    // Declared exploring: the next frame carries the free view and world time.
    advance(2);
    let last = t.renders(iframe).at(-1)!;
    expect(last.view).toBeDefined();
    expect(last.worldTime).toBe(last.sourceTime);
    const explored = t.renders(iframe).length;

    // Switch to Shots while that view frame is still unacknowledged: no extra frame is queued ahead of the scene.
    fireEvent.click(view.getByRole('button', { name: 'Shots' }));
    advance(4);
    expect(t.renders(iframe)).toHaveLength(explored);
    expect(t.ack(iframe)).toBe(true);
    advance(2);
    last = t.renders(iframe).at(-1)!;
    expect(t.renders(iframe)).toHaveLength(explored + 1);
    expect(last).toMatchObject({ sourceTime: 0 });
    expect(last).not.toHaveProperty('view');
    expect(last).not.toHaveProperty('worldTime');
    expect(t.ack(iframe)).toBe(true);
    advance(2);
    expect(surfaceOf(view)).toHaveAttribute('data-source-time', '0.000');

    // Seeking in Shots still gets through.
    travel(view, ['Shift+ArrowRight']);
    advance(2);
    expect(t.renders(iframe).at(-1)).toMatchObject({ sourceTime: 5 });
    expect(t.ack(iframe)).toBe(true);
    advance(2);

    // Back to Explore: the free view returns and is answered.
    fireEvent.click(view.getByRole('button', { name: 'Explore' }));
    advance(2);
    last = t.renders(iframe).at(-1)!;
    expect(last.view).toBeDefined();
    expect(last.worldTime).toBe(last.sourceTime);
    expect(t.ack(iframe)).toBe(true);
    advance(2);
    expect(surfaceOf(view)).toHaveAttribute('data-source-time', last.sourceTime!.toFixed(3));
    advance(4);
    expect(t.renders(iframe).length).toBeGreaterThan(explored + 2);
  });
});

describe('World Explorer scene host lifetime over the real SceneSurface', () => {
  it('reuses the scene host across mode switches and mounts a fresh one on Try again', async () => {
    const t = transport();
    const view = mount(makeContext());
    const iframe = await t.iframe(view.container);
    t.initialize(iframe, EXPLORE);
    await waitFor(() => expect(t.renders(iframe)).toHaveLength(1));
    expect(t.ack(iframe)).toBe(true);
    advance(2);

    // The mode is presentation only: switching it must not tear the scene host down and build another.
    fireEvent.click(view.getByRole('button', { name: 'Shots' }));
    advance(2);
    fireEvent.click(view.getByRole('button', { name: 'Explore' }));
    advance(2);
    expect(view.container.querySelectorAll('iframe[data-scene-instance]')).toHaveLength(1);
    expect(view.container.querySelector('iframe[data-scene-instance]')).toBe(iframe);

    // A failed scene host is terminal: it never sends again, and the viewer offers to reopen the world.
    const sent = t.messages(iframe).length;
    t.error(iframe, 'The scene could not start');
    advance(4);
    expect(t.messages(iframe)).toHaveLength(sent);
    expect(surfaceOf(view)).toHaveAttribute('data-phase', 'error');

    fireEvent.click(await view.findByRole('button', { name: 'Try again' }));

    // Reopening reuses the same row and the same source object, so only the open generation can rebuild the host.
    const next = await t.freshIframe(view.container, iframe);
    t.initialize(next, EXPLORE);
    await waitFor(() => expect(t.renders(next)).toHaveLength(1));
    expect(t.renders(next)[0]).toMatchObject({ sourceTime: 0 });
    expect(t.ack(next)).toBe(true);
    advance(2);
    // The reopened world is running: the failure notice is gone and the surface is no longer in its error phase.
    expect(surfaceOf(view)).not.toHaveAttribute('data-phase', 'error');
    expect(view.queryByRole('button', { name: 'Try again' })).toBeNull();
  });
});

describe('World Explorer persisted reader over the vendored authoring module', () => {
  const HTML = SAMPLE.liveScene.html;
  const NAME = parsed.manifest.entry;

  /** Loads a stored world package whose entry metadata is Runtime's to shape, not the prepared-package reader's. */
  async function load(
    entryOverrides: Partial<Record<'object_id' | 'digest' | 'media_type' | 'size' | 'filename', unknown>> = {},
    manifestOverrides: Record<string, unknown> = {},
  ) {
    const storage = makeStorage();
    const html = await storage.ingest(new TextEncoder().encode(HTML), 'text/html', NAME);
    const entry = { object_id: html.object_id, digest: html.digest, media_type: html.media_type, size: html.size, ...entryOverrides };
    const body = JSON.stringify({ manifest: { ...parsed.manifest, ...manifestOverrides }, entry, assets: [] });
    const stored = await storage.ingest(new TextEncoder().encode(body), 'application/json', 'world.json');
    return loadLiveSceneSource(storage, stored.object_id, stored.digest);
  }

  it('accepts an entry filename Runtime left absent or null, or recorded away from the manifest entry', async () => {
    // The entry object is identified by its digest, so Runtime never has to name the file.
    const absent = await load({ filename: undefined });
    expect(absent.liveScene.html).toBe(HTML);
    expect(absent.manifest.entry).toBe(NAME);

    const nulled = await load({ filename: null });
    expect(nulled.liveScene.html).toBe(HTML);

    // Runtime admits a package whose entry sits at `src/lantern-valley.html` but records the file as `lantern-valley.html`.
    const nested = await load({ filename: NAME }, { entry: `src/${NAME}` });
    expect(nested.manifest.entry).toBe(`src/${NAME}`);
    expect(nested.liveScene.html).toBe(HTML);

    // Runtime does not restrict manifest fields, so a manifest it admitted may carry fields this reader never copies.
    const extra = await load({}, { generator: 'runtime' });
    expect(extra.manifest).toEqual(parsed.manifest);
  });

  it('still rejects entry metadata Runtime could not have admitted, and tampered entry bytes', async () => {
    await expect(load({ filename: '' })).rejects.toThrow('Invalid entry persisted metadata');
    await expect(load({ media_type: 'text/plain' })).rejects.toThrow('Invalid entry persisted metadata');
    await expect(load({ digest: `sha256:${'0'.repeat(64)}` })).rejects.toThrow('Invalid entry persisted metadata');
    await expect(load({ size: 1 })).rejects.toThrow('failed integrity verification');
    await expect(load({}, { formatVersion: 2 })).rejects.toThrow('Invalid prepared scene manifest or timing');
  });
});

describe('World Explorer opens every persisted package Runtime admits, on a timeline that holds no world', () => {
  const HTML = String(SAMPLE.liveScene.html);
  const ASCII = new TextEncoder().encode(HTML);
  const BOM_HTML = new Uint8Array([0xef, 0xbb, 0xbf, ...ASCII]);

  type Variant = { entry: string; entryFields?: Record<string, unknown>; html?: Uint8Array };

  /** The managed pair as Runtime holds it: the HTML entry object, and the package JSON that names it. */
  async function storePair(variant: Variant) {
    const storage = makeStorage();
    const html = variant.html ?? ASCII;
    const entryObject = await storage.ingest(html, 'text/html', 'entry.html');
    const entry: Record<string, unknown> = {
      object_id: entryObject.object_id, digest: entryObject.digest, media_type: 'text/html', size: entryObject.size,
      ...variant.entryFields,
    };
    // Runtime stores what it was handed: an absent filename is simply not a key.
    for (const key of Object.keys(entry)) if (entry[key] === undefined) delete entry[key];
    const packageObject = await storage.ingest(new TextEncoder().encode(JSON.stringify({
      manifest: { formatVersion: 1, entry: variant.entry, duration: DURATION, authoredFps: parsed.manifest.authoredFps },
      entry,
      assets: [],
    })), 'application/json', 'scene.package.json');
    return {
      storage,
      // The world the project keeps for every timeline: the managed package object and its revision.
      library: [{
        objectId: packageObject.object_id, revision: packageObject.digest, name: 'Persisted world',
        duration: DURATION, authoredFps: parsed.manifest.authoredFps, events: [], shots: [],
      }],
      packageDigest: packageObject.digest,
    };
  }

  const BOM_VARIANT: Variant = { entry: 'scene.html', entryFields: { filename: 'scene.html' }, html: BOM_HTML };
  const VARIANTS: Array<[string, Variant]> = [
    ['a null filename', { entry: 'scene.html', entryFields: { filename: null } }],
    ['an absent filename', { entry: 'scene.html', entryFields: { filename: undefined } }],
    ['a filename recorded away from the manifest entry path', { entry: 'src/index.html', entryFields: { filename: 'index.html' } }],
    ['a Unicode entry name', { entry: 'szene-é.html', entryFields: { filename: 'szene-é.html' } }],
    ['HTML that starts with a UTF-8 byte order mark', BOM_VARIANT],
  ];

  it.each(VARIANTS)('displays and acknowledges a frame of a managed pair with %s', async (_label, variant) => {
    const { storage, library, packageDigest } = await storePair(variant);
    const t = transport();
    const context = makeContext({ timelineId: 't2', clips: [], library, storage });
    const view = mount(context);

    // The world cannot come from the timeline: it is empty, so this is the project library's managed pair.
    const iframe = await t.iframe(view.container);
    expect(t.messages(iframe)[0].revision).toBe(packageDigest);
    t.initialize(iframe);
    await waitFor(() => expect(t.renders(iframe).length).toBeGreaterThan(0));

    const render = t.renders(iframe).at(-1)!;
    expect(render).toMatchObject({ sourceTime: 0 });
    expect(t.ack(iframe)).toBe(true);
    // Inside one async act, so the frame the panel sends next has settled before the test ends.
    await act(async () => { advance(6); });

    // The acknowledged frame is what the surface displays, and the host is not waiting on another one.
    expect(surfaceOf(view)).toHaveAttribute('data-source-time', render.sourceTime!.toFixed(3));
    expect(surfaceOf(view)).toHaveAttribute('data-phase', 'ready');
    expect(t.ack(iframe)).toBe(false);
    expect(context.report).not.toHaveBeenCalled();
  });

  it('keeps the exact bytes of a leading byte order mark, so the surface can verify what Runtime stored', async () => {
    const { storage, packageDigest } = await storePair(BOM_VARIANT);

    const { liveScene } = await loadLiveSceneSource(storage, packageDigest, packageDigest);

    expect(String(liveScene.html).charCodeAt(0)).toBe(0xfeff);
    expect(await sha256(new TextEncoder().encode(String(liveScene.html)))).toBe(await sha256(BOM_HTML));
  });
});
