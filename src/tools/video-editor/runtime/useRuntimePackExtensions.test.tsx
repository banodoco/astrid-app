// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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
const wiring = vi.hoisted(() => ({ useExtensionLoaderWiring: vi.fn((_options: { refreshKey?: number; hostAuthorityGeneration?: number }) => ({})) }));
vi.mock('./useExtensionLoaderWiring', () => wiring);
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

function admission(packId: string, digest: string) {
  return { packId, digest, enabled: true,
    artifactManifest: { extensionManifest: { id: `com.test.${packId}`, version: '1.0.0', apiVersion: 1, label: packId } } };
}

describe('useRuntimePackExtensions re-resolves only when the admitted inventory changes', () => {
  let inventory: { version: 1; revision: number; packs: unknown[] };
  const refreshKeys = () => wiring.useExtensionLoaderWiring.mock.calls.map(([options]) => options.refreshKey);
  const latestKey = () => refreshKeys().at(-1);

  beforeEach(() => {
    wiring.useExtensionLoaderWiring.mockClear();
    inventory = { version: 1, revision: 1, packs: [admission('alpha', 'a'.repeat(64))] };
    fetchMock.mockImplementation(async () => new Response(JSON.stringify(inventory), { status: 200 }));
  });

  it('keeps the refresh key through timer, focus and inventory-changed signals while the inventory is unchanged', async () => {
    renderHook(() => useRuntimePackExtensions([], INTERVAL_MS, 'runtime-a'));
    await waitFor(() => expect(latestKey()).toBe(1));
    const fetched = fetchMock.mock.calls.length;
    await act(async () => {
      window.dispatchEvent(new Event('focus'));
      window.dispatchEvent(new Event('astrid:pack-inventory-changed'));
      await settle();
    });
    expect(fetchMock.mock.calls.length, 'each signal re-asks the Runtime').toBeGreaterThan(fetched);
    expect(latestKey()).toBe(1);
    expect(new Set(refreshKeys().filter((key) => key !== 0))).toEqual(new Set([1]));
  });

  it('does not re-resolve for an inventory revision that admits nothing new', async () => {
    renderHook(() => useRuntimePackExtensions([], INTERVAL_MS, 'runtime-a'));
    await waitFor(() => expect(latestKey()).toBe(1));
    inventory = { ...inventory, revision: 2 };
    await act(async () => { window.dispatchEvent(new Event('focus')); await settle(); });
    expect(latestKey()).toBe(1);
  });

  it('re-resolves once when the admitted executable changes, and once more when a pack is withdrawn', async () => {
    renderHook(() => useRuntimePackExtensions([], INTERVAL_MS, 'runtime-a'));
    await waitFor(() => expect(latestKey()).toBe(1));
    inventory = { version: 1, revision: 2, packs: [admission('alpha', 'b'.repeat(64))] };
    await act(async () => { window.dispatchEvent(new Event('astrid:pack-inventory-changed')); await settle(); });
    expect(latestKey()).toBe(2);
    inventory = { version: 1, revision: 3, packs: [] };
    await act(async () => { window.dispatchEvent(new Event('focus')); await settle(); });
    expect(latestKey()).toBe(3);
  });

  it('re-resolves on an explicit local refresh even though the inventory is unchanged', async () => {
    const { result } = renderHook(() => useRuntimePackExtensions([], INTERVAL_MS, 'runtime-a'));
    await waitFor(() => expect(latestKey()).toBe(1));
    act(() => result.current.triggerExtensionRefresh());
    await act(settle);
    expect(latestKey()).toBe(2);
  });

  it('starts a new host authority generation only when the Runtime identity changes', async () => {
    const generation = () => wiring.useExtensionLoaderWiring.mock.calls.at(-1)?.[0].hostAuthorityGeneration;
    const { rerender } = renderHook(({ runtimeKey }) => useRuntimePackExtensions([], INTERVAL_MS, runtimeKey), {
      initialProps: { runtimeKey: 'runtime-a' },
    });
    await waitFor(() => expect(latestKey()).toBe(1));
    expect(generation()).toBe(0);
    await act(async () => { window.dispatchEvent(new Event('focus')); await settle(); });
    expect(generation()).toBe(0);
    rerender({ runtimeKey: 'runtime-b' });
    await waitFor(() => expect(generation()).toBe(1));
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
