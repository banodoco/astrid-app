// @vitest-environment jsdom
import { useEffect, useMemo } from 'react';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AstridExtension } from '@astrid/editor-sdk';
import { devLocalAddonPacks, devLocalExtensions } from '@/tools/video-editor/dev/localExtensions';
import { createExtensionContext } from './extensionContextFactory';
import { createExtensionLifecycleHost } from './extensionLifecycle';
import { LiveSceneOperationPort } from './liveSceneOperationPort';
import { admitByInstalledPacks, setInstalledPackIds, useInstalledPackIds } from './runtimePackSupport';
import { useRuntimePackExtensions } from './useRuntimePackExtensions';
import * as packs from './useRuntimePackExtensions';

const repo = vi.hoisted(() => ({
  initialize: vi.fn(async () => {}),
  putBundleContent: vi.fn(async () => {}),
  getPackRecord: vi.fn(async () => undefined),
  putPackRecord: vi.fn(async () => {}),
  updatePackRecord: vi.fn(async () => {}),
  getAllPackRecords: vi.fn(async () => []),
  deletePackRecord: vi.fn(async () => {}),
}));
vi.mock('./extensionStateRepositoryIndexedDB', () => ({ createIndexedDBExtensionStateRepository: () => repo }));
vi.mock('./useExtensionLoaderWiring', () => ({ useExtensionLoaderWiring: () => ({}) }));
vi.mock('@/integrations/runtime/connection', () => ({ runtimeApiBase: () => 'http://127.0.0.1:17340/api/runtime' }));

// The interval is short so several polls would show within the settle window.
const INTERVAL_MS = 20;
const settle = () => new Promise<void>((resolve) => setTimeout(resolve, 120));
const pause = () => new Promise<void>((resolve) => setTimeout(resolve, 30));

let fetchMock: ReturnType<typeof vi.fn>;
beforeEach(() => {
  // A Runtime that predates packs answers the inventory route with 404.
  fetchMock = vi.fn(async () => new Response('Not Found', { status: 404 }));
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  cleanup();
  setInstalledPackIds(null);
  vi.unstubAllGlobals();
});

describe('useRuntimePackExtensions against a Runtime without packs (404 from the inventory route)', () => {
  it('stops polling after a 404 and does not report a transport error', async () => {
    const { result } = renderHook(() => useRuntimePackExtensions([], INTERVAL_MS, 'runtime-a'));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    await act(settle);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(result.current.error).toBeFalsy();
  });

  it('does not poll again on focus after a 404', async () => {
    renderHook(() => useRuntimePackExtensions([], INTERVAL_MS, 'runtime-a'));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    await act(async () => {
      window.dispatchEvent(new Event('focus'));
      await pause();
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('polls once more when the Runtime identity changes, and stops again on another 404', async () => {
    const { rerender } = renderHook(({ runtimeKey }) => useRuntimePackExtensions([], INTERVAL_MS, runtimeKey), {
      initialProps: { runtimeKey: 'runtime-a' },
    });
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    await act(settle);
    rerender({ runtimeKey: 'runtime-b' });
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    await act(settle);
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});

describe('runtimePackKey', () => {
  const schemaDigest = `sha256:${'a'.repeat(64)}`;
  const release11 = { isConnected: true, realmName: 'Astrid', schemaDigest, runtimeRelease: 11 };

  it('changes when the Runtime release changes, even though releases 11 and 12 share a schema digest', () => {
    expect(packs.runtimePackKey(release11)).not.toBe(packs.runtimePackKey({ ...release11, runtimeRelease: 12 }));
  });

  it('is the same for the same connection, so an unchanged Runtime does not re-poll', () => {
    expect(packs.runtimePackKey({ ...release11 })).toBe(packs.runtimePackKey(release11));
  });

  it('changes when the connection drops', () => {
    expect(packs.runtimePackKey({ ...release11, isConnected: false })).not.toBe(packs.runtimePackKey(release11));
  });
});

// The bundled Three.js Live Editor belongs to the `threejs_worlds` pack. Its handler, panel and commands follow
// the Runtime's installed inventory through the real lifecycle host and the real live-scene port.
describe('the bundled Three.js Live Editor follows the installed inventory', () => {
  const LIVE_EDITOR_ID = 'haus.astrid.threejs-live-editor';
  const WORLD = 'threejs_worlds';
  const GRAPHIC = 'graphic_overlay';
  const admission = (packId: string) => ({
    packId,
    digest: `digest-${packId}`,
    enabled: true,
    artifactManifest: { extensionManifest: { id: `fixture.${packId}`, version: '1.0.0', apiVersion: 1, publisher: 'fixture', license: 'MIT' } },
  });
  const inventory = (revision: number, packIds: string[]) => ({ version: 1, revision, packs: packIds.map(admission) });

  function mount() {
    const active = { handlers: 0, panels: 0, commands: 0, activations: 0 };
    // Counts only the live editor's own registrations; the core transcript extension is not under test.
    const countedFor = (id: string) => (key: 'handlers' | 'panels' | 'commands') => {
      if (id !== LIVE_EDITOR_ID) return { dispose() {} };
      active[key] += 1;
      let live = true;
      return { dispose: () => { if (live) { live = false; active[key] -= 1; } } };
    };
    const port = new LiveSceneOperationPort();
    const host = createExtensionLifecycleHost();
    const contextFor = (extension: AstridExtension) => {
      const id = extension.manifest.id as string;
      const registration = port.registration(id);
      const counted = countedFor(id);
      if (id === LIVE_EDITOR_ID) active.activations += 1;
      return createExtensionContext(
        extension, undefined,
        { registerCommand: () => counted('commands') } as never,
        undefined, undefined,
        { registerClipType: () => ({ dispose() {} }) } as never,
        undefined, undefined, undefined,
        { registerRenderer: () => counted('panels') } as never,
        undefined,
        registration && { register: (handler) => { const handle = registration.register(handler); const own = counted('handlers'); return { dispose() { own.dispose(); handle.dispose(); } }; } },
        () => null,
      );
    };
    const rendered = renderHook(() => {
      useRuntimePackExtensions([], INTERVAL_MS, 'runtime-a');
      const installed = useInstalledPackIds();
      const admitted = useMemo(() => admitByInstalledPacks(devLocalExtensions, devLocalAddonPacks, installed), [installed]);
      useEffect(() => { host.synchronize(admitted, contextFor); }, [admitted]);
      return installed;
    });
    return { active, port, host, rendered };
  }

  const publish = async (answer: unknown) => {
    fetchMock.mockImplementation(async () => new Response(JSON.stringify(answer), { status: 200 }));
    await act(async () => { window.dispatchEvent(new Event('astrid:pack-inventory-changed')); await settle(); });
  };

  it('carries the pack provenance the generated entry dropped, and only for addon packs', () => {
    expect(devLocalAddonPacks.get(LIVE_EDITOR_ID)).toBe(WORLD);
    expect([...devLocalAddonPacks.values()]).not.toContain('rendering');
  });

  it.each([
    ['both packs', [GRAPHIC, WORLD], 1],
    ['the graphic pack only', [GRAPHIC], 0],
    ['neither pack', [], 0],
    ['the world pack only', [WORLD], 1],
  ])('with %s installed, the same bundled catalog activates the live editor handler as expected', async (_name, installed, handlers) => {
    const { active, port, host } = mount();
    await publish(inventory(1, installed));
    await waitFor(() => expect(active.handlers).toBe(handlers));
    expect(active.panels).toBe(handlers);
    expect(active.commands).toBe(handlers);
    expect(host.lifecycles.has(LIVE_EDITOR_ID)).toBe(handlers === 1);
    // The port still refuses every ID but the live editor's own.
    expect(port.registration('haus.astrid.not-the-live-editor')).toBeUndefined();
    expect(port.registration(`${LIVE_EDITOR_ID}.copy`)).toBeUndefined();
  });

  it('disposes on deselection and restores exactly once, with no duplicate activation on refresh', async () => {
    const { active, rendered } = mount();
    await publish(inventory(1, [GRAPHIC, WORLD]));
    await waitFor(() => expect(active.handlers).toBe(1));
    expect(active.activations).toBe(1);

    // Unchanged answers and repeated refreshes keep the one activation.
    await publish(inventory(1, [GRAPHIC, WORLD]));
    await publish(inventory(2, [WORLD, GRAPHIC]));
    expect(active).toEqual({ handlers: 1, panels: 1, commands: 1, activations: 1 });

    // Deselecting the world pack disposes the handler, the panel and the commands.
    await publish(inventory(3, [GRAPHIC]));
    await waitFor(() => expect(active).toMatchObject({ handlers: 0, panels: 0, commands: 0 }));
    expect([...rendered.result.current ?? []]).toEqual([GRAPHIC]);

    // Restoring it activates once more, however many refreshes follow.
    await publish(inventory(4, [GRAPHIC, WORLD]));
    await waitFor(() => expect(active.handlers).toBe(1));
    await publish(inventory(4, [GRAPHIC, WORLD]));
    await act(async () => { window.dispatchEvent(new Event('focus')); await settle(); });
    expect(active).toEqual({ handlers: 1, panels: 1, commands: 1, activations: 2 });
  });

  it('keeps the live editor while the inventory is unknown, as on a Runtime that predates packs', async () => {
    const { active } = mount();
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    await act(settle);
    expect(active.handlers).toBe(1);
  });
});
