import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { createFakeIndexedDB } from 'fake-indexeddb';

const bootstrapMocks = vi.hoisted(() => ({
  initializeVideoEditorExtensionRuntime: vi.fn(),
  initializeWorkspaceRuntimeIdentity: vi.fn(),
  migrateAstridBrowserStorage: vi.fn(),
  renderApp: vi.fn(),
  renderWelcome: vi.fn(),
  renderPublicEntry: vi.fn(),
}));

vi.mock('@/app/onboarding/welcomeBootstrap.tsx', () => ({
  renderWelcome: bootstrapMocks.renderWelcome,
}));

vi.mock('@/app/publicBootstrap.tsx', () => ({
  renderPublicEntry: bootstrapMocks.renderPublicEntry,
}));

// The room and bootstrap imports now run in parallel. Exercise the real
// classifier and loader without initializing either page's rendering graph.
vi.mock('@/pages/Home/PublicAstridShell', () => ({ PublicAstridShell: vi.fn() }));
vi.mock('@/pages/Home/PublicAstridVision', () => ({ PublicAstridVision: vi.fn(), PublicAstridPlanet: vi.fn() }));

const indexHtml = readFileSync(resolve(process.cwd(), 'index.html'), 'utf8');
const indexDocument = new DOMParser().parseFromString(indexHtml, 'text/html');
const bootMarkup = indexDocument.getElementById('boot');
const bootStyles = Array.from(indexDocument.querySelectorAll('style')).find((style) => style.textContent?.includes('#boot {'));

// Mock both supported import paths to the same initializer. This keeps
// the test focused on the real entry's initialization-before-render sequence.
vi.mock('@/tools/video-editor/browser', () => ({
  initializeVideoEditorExtensionRuntime: bootstrapMocks.initializeVideoEditorExtensionRuntime,
}));

vi.mock('@/tools/video-editor/browser/initializeVideoEditorExtensionRuntime', () => ({
  initializeVideoEditorExtensionRuntime: bootstrapMocks.initializeVideoEditorExtensionRuntime,
}));

vi.mock('@/app/bootstrap', () => ({
  renderApp: bootstrapMocks.renderApp,
}));

vi.mock('@/integrations/runtime/client.ts', () => ({
  initializeWorkspaceRuntimeIdentity: bootstrapMocks.initializeWorkspaceRuntimeIdentity,
}));

vi.mock('@/migrations/astridRenameBrowserMigration.ts', () => ({
  migrateAstridBrowserStorage: bootstrapMocks.migrateAstridBrowserStorage,
}));

describe('main entry bootstrap order', () => {
  beforeEach(() => {
    vi.resetModules();
    localStorage.clear();
    // Finished welcome: these tests cover boot order, not the consent route.
    localStorage.setItem('astrid:welcome-v1', 'complete');
    bootstrapMocks.initializeVideoEditorExtensionRuntime.mockReset();
    bootstrapMocks.initializeWorkspaceRuntimeIdentity.mockReset();
    bootstrapMocks.migrateAstridBrowserStorage.mockReset();
    bootstrapMocks.renderApp.mockReset();
    document.body.replaceChildren();
    // The web root is the public landing entry; the app bootstrap only runs on an app route.
    window.history.replaceState({}, '', '/tools/video-editor?localProject=demo');
  });

  it('installs the extension runtime before awaiting identity and rendering the app', async () => {
    bootstrapMocks.migrateAstridBrowserStorage.mockResolvedValue({ success: true });
    const bootstrapEvents: string[] = [];
    let resolveIdentity!: () => void;
    bootstrapMocks.initializeVideoEditorExtensionRuntime.mockImplementation(() => {
      bootstrapEvents.push('extension-runtime-install');
    });
    bootstrapMocks.initializeWorkspaceRuntimeIdentity.mockImplementation(() => {
      bootstrapEvents.push('workspace-runtime-identity');
      return new Promise<void>((resolve) => {
        resolveIdentity = resolve;
      });
    });
    bootstrapMocks.renderApp.mockImplementation(() => {
      bootstrapEvents.push('render-app');
    });

    const root = document.createElement('div');
    root.id = 'root';
    document.body.append(root);

    await import('@/app/main');

    // main() is fire-and-forget: its dynamic imports settle after the module
    // evaluates, so wait for the initialization call instead of racing it.
    await vi.waitFor(() => expect(bootstrapMocks.initializeVideoEditorExtensionRuntime).toHaveBeenCalledOnce());
    await vi.waitFor(() => expect(bootstrapMocks.initializeWorkspaceRuntimeIdentity).toHaveBeenCalledOnce());
    expect(bootstrapEvents).toEqual(['extension-runtime-install', 'workspace-runtime-identity']);
    expect(bootstrapMocks.renderApp).not.toHaveBeenCalled();

    resolveIdentity();
    await vi.waitFor(() => expect(bootstrapMocks.renderApp).toHaveBeenCalledOnce());
    expect(bootstrapMocks.renderApp).toHaveBeenCalledWith(root);
    expect(bootstrapEvents).toEqual(['extension-runtime-install', 'workspace-runtime-identity', 'render-app']);
  });

  it('blocks app initialization on migration failure and renders after a successful retry', async () => {
    bootstrapMocks.migrateAstridBrowserStorage
      .mockResolvedValueOnce({ success: false, store: 'IndexedDB astrid.timeline-drafts', error: new Error('diverged') })
      .mockResolvedValueOnce({ success: true });

    const root = document.createElement('div');
    root.id = 'root';
    expect(bootMarkup).not.toBeNull();
    expect(bootStyles).toBeDefined();
    const boot = document.importNode(bootMarkup!, true);
    document.head.append(document.importNode(bootStyles!, true));
    document.body.append(boot, root);

    await import('@/app/main');
    await vi.waitFor(() => expect(root.textContent).toContain('IndexedDB astrid.timeline-drafts'));

    expect(bootstrapMocks.renderApp).not.toHaveBeenCalled();
    expect(bootstrapMocks.initializeVideoEditorExtensionRuntime).not.toHaveBeenCalled();
    expect(bootstrapMocks.initializeWorkspaceRuntimeIdentity).not.toHaveBeenCalled();
    await vi.waitFor(() => expect(boot.classList.contains('boot-done')).toBe(true));
    expect(getComputedStyle(boot.querySelector('.boot-paper')!).opacity).toBe('0');
    const retry = Array.from(root.querySelectorAll('button')).find((button) => button.textContent === 'Retry migration');
    expect(retry).toBeDefined();
    expect(retry?.isConnected).toBe(true);
    expect(getComputedStyle(retry!).visibility).toBe('visible');
    retry?.click();

    await vi.waitFor(() => expect(bootstrapMocks.renderApp).toHaveBeenCalledOnce());
    expect(bootstrapMocks.migrateAstridBrowserStorage).toHaveBeenCalledTimes(2);
    expect(bootstrapMocks.renderApp).toHaveBeenCalledWith(root);
  });

  const address = () => `${window.location.pathname}${window.location.search}${window.location.hash}`;

  /** One document load of the current address; answers what the entry rendered. */
  async function load(): Promise<string> {
    vi.resetModules();
    for (const render of [bootstrapMocks.renderApp, bootstrapMocks.renderWelcome, bootstrapMocks.renderPublicEntry]) render.mockClear();
    const root = document.createElement('div');
    root.id = 'root';
    document.body.replaceChildren(root);
    await import('@/app/main');
    await vi.waitFor(() => expect(bootstrapMocks.renderApp.mock.calls.length
      + bootstrapMocks.renderWelcome.mock.calls.length + bootstrapMocks.renderPublicEntry.mock.calls.length).toBe(1));
    if (bootstrapMocks.renderPublicEntry.mock.calls.length) return 'public';
    return bootstrapMocks.renderApp.mock.calls.length ? 'editor' : bootstrapMocks.renderWelcome.mock.calls[0][1] as string;
  }

  describe('a launched local workspace', () => {
    function useStorage(mode: 'stored' | 'blocked', phase: string | null) {
      localStorage.clear();
      if (phase) localStorage.setItem('astrid:welcome-v1', phase);
      localStorage.setItem('astrid:welcome-run-mode-v1', 'local');
      if (mode === 'stored') return;
      for (const method of ['getItem', 'setItem', 'removeItem'] as const) {
        vi.spyOn(Storage.prototype, method).mockImplementation(() => { throw new DOMException('Storage blocked', 'SecurityError'); });
      }
    }

    beforeEach(() => {
      document.head.insertAdjacentHTML('beforeend', '<meta name="astrid-local-workspace-entry" content="1">');
      bootstrapMocks.migrateAstridBrowserStorage.mockResolvedValue({ success: true });
    });

    afterEach(() => {
      vi.restoreAllMocks();
      document.head.querySelector('meta[name="astrid-local-workspace-entry"]')?.remove();
    });

    const cases = (['stored', 'blocked'] as const).flatMap(storage => [null, 'tour', 'choose', 'setup', 'local', 'complete']
      .flatMap(phase => [
        ['/', '/tools/video-editor'],
        ['/?connect=1#continue', '/tools/video-editor?connect=1#continue'],
        ['/tools/video-editor', '/tools/video-editor'],
        ['/tools/video-editor?connect=1', '/tools/video-editor?connect=1'],
      ].map(([original, owned]) => ({ storage, phase, original, owned }))));

    it.each(cases)('$original ($storage, phase $phase) connects once, then stays in the editor', async ({ storage, phase, original, owned }) => {
      useStorage(storage, phase);
      window.history.replaceState(null, '', original);

      expect(await load()).toBe('connection');
      expect(address()).toBe(owned);

      // What the connection screen hands to `location.replace()`, with and without a chosen project. Imported here, not
      // statically, to share the module instance of the document just loaded (`resetModules` per load).
      const { completeWelcome } = await import('@/app/onboarding/welcomeProgress.ts');
      const hash = window.location.hash;
      for (const [target, expected] of [
        [completeWelcome({ projectId: 'p', timelineId: 't' }), `/tools/video-editor?project=p&timeline=t${hash}`],
        [completeWelcome(), `/tools/video-editor?entry=editor${hash}`],
      ]) {
        expect(target).toBe(expected);
        window.history.replaceState(null, '', target); // a new document has no history state
        expect(await load()).toBe('editor');
        expect(address()).toBe(expected);
      }
    });

    it.each((['stored', 'blocked'] as const).flatMap(storage => ['tour', 'choose', 'setup', 'local'].flatMap(phase => [
      '/tools/video-editor?project=p&timeline=t',
      '/tools/video-editor?entry=editor',
    ].map(original => ({ storage, phase, original })))))('opens work link $original directly ($storage, phase $phase), also on reload', async ({ storage, phase, original }) => {
      useStorage(storage, phase);
      window.history.replaceState(null, '', original);
      expect(await load()).toBe('editor');
      expect(await load()).toBe('editor');
      expect(address()).toBe(original);
    });

    it.each(['/home', '/vision'])('keeps %s public', async path => {
      window.history.replaceState(null, '', path);
      expect(await load()).toBe('public');
      expect(address()).toBe(path);
    });
  });

  describe('a launched local workspace with the real storage migration', () => {
    const MIGRATION = '@/migrations/astridRenameBrowserMigration.ts';
    const storageProperty = Object.getOwnPropertyDescriptor(window, 'localStorage')!;
    const denied = () => { throw new DOMException('denied', 'SecurityError'); };

    beforeEach(() => {
      vi.doUnmock(MIGRATION);
      vi.stubGlobal('indexedDB', createFakeIndexedDB());
      document.head.insertAdjacentHTML('beforeend', '<meta name="astrid-local-workspace-entry" content="1">');
    });

    afterEach(() => {
      Object.defineProperty(window, 'localStorage', storageProperty);
      vi.restoreAllMocks();
      vi.unstubAllGlobals();
      vi.doMock(MIGRATION, () => ({ migrateAstridBrowserStorage: bootstrapMocks.migrateAstridBrowserStorage }));
      document.head.querySelector('meta[name="astrid-local-workspace-entry"]')?.remove();
    });

    it.each([
      ['access to localStorage', () => { Object.defineProperty(window, 'localStorage', { configurable: true, get: denied }); }],
      ['localStorage operations', () => {
        for (const method of ['getItem', 'setItem'] as const) vi.spyOn(Storage.prototype, method).mockImplementation(denied);
      }],
    ])('connects and then stays in the editor when the browser refuses %s', async (_name, refuse) => {
      refuse();
      window.history.replaceState(null, '', '/');
      expect(await load()).toBe('connection');
      expect(address()).toBe('/tools/video-editor');

      // Imported after the load, to share that document's module instance.
      const { completeWelcome } = await import('@/app/onboarding/welcomeProgress.ts');
      for (const [target, expected] of [
        [completeWelcome({ projectId: 'p', timelineId: 't' }), '/tools/video-editor?project=p&timeline=t'],
        [completeWelcome(), '/tools/video-editor?entry=editor'],
      ]) {
        expect(target).toBe(expected);
        window.history.replaceState(null, '', target); // `location.replace()` opens a document with no history state
        expect(await load()).toBe('editor');
        expect(await load()).toBe('editor');
        expect(address()).toBe(expected);
      }
    });

    it('still shows the recovery card for a genuine divergence, keeping both values', async () => {
      vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      localStorage.setItem('reigh:perf-diagnostics', 'false');
      localStorage.setItem('astrid:perf-diagnostics', 'true');
      bootstrapMocks.renderWelcome.mockClear();
      const root = document.createElement('div');
      root.id = 'root';
      document.body.replaceChildren(root);
      window.history.replaceState(null, '', '/tools/video-editor');

      await import('@/app/main');
      await vi.waitFor(() => expect(root.textContent).toContain('astrid:perf-diagnostics'));
      expect(root.textContent).toContain('Retry migration');
      expect(bootstrapMocks.renderApp).not.toHaveBeenCalled();
      expect(bootstrapMocks.renderWelcome).not.toHaveBeenCalled();
      expect(localStorage.getItem('reigh:perf-diagnostics')).toBe('false');
      expect(localStorage.getItem('astrid:perf-diagnostics')).toBe('true');
    });
  });

  it('injects no remote font link: typography is self-hosted', async () => {
    bootstrapMocks.migrateAstridBrowserStorage.mockResolvedValue({ success: true });
    bootstrapMocks.initializeVideoEditorExtensionRuntime.mockResolvedValue(undefined);

    const root = document.createElement('div');
    root.id = 'root';
    document.body.append(root);

    await import('@/app/main');
    await vi.waitFor(() => expect(bootstrapMocks.renderApp).toHaveBeenCalledOnce());

    const remoteHrefs = [...document.querySelectorAll('link')]
      .map((link) => link.getAttribute('href') ?? '')
      .filter((href) => /^https:\/\/(fonts\.(googleapis|gstatic)\.com|unpkg\.com|cdn\.jsdelivr\.net)/.test(href));
    expect(remoteHrefs).toEqual([]);
  });
});
