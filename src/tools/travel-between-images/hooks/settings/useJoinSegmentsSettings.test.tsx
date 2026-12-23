import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeIndexedDB } from 'fake-indexeddb';
import { createOwnedSettingsHarness } from '@/test/settingsStoreHarness';
import { setSettingsStoreForTests } from '@/shared/settings/instance';
import { SettingsStore, toolPreferencesRef } from '@/shared/settings/settingsStore';
import { SETTINGS_IDS } from '@/shared/lib/settingsIds';

vi.mock('@/shared/hooks/settings/useToolSettings', () => ({ useToolSettings: () => ({
  settings: null, isLoading: false, error: null, update: vi.fn(), hasShotSettings: false,
}) }));
vi.mock('./inheritedDefaults', () => ({ useSessionInheritedDefaults: () => null }));

import { useJoinSegmentsSettings, type JoinSegmentsSettings } from './useJoinSegmentsSettings';

let fake: ReturnType<typeof createOwnedSettingsHarness>;
let store: SettingsStore;
let instance = 0;
beforeEach(() => {
  localStorage.clear(); sessionStorage.clear();
  vi.stubGlobal('indexedDB', createFakeIndexedDB());
  fake = createOwnedSettingsHarness();
  fake.setOwner({ ...fake.owner(), runtime_session_id: `join-test-${++instance}` });
  store = new SettingsStore({ api: fake.api, storage: localStorage });
  setSettingsStoreForTests(store);
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('Join settings Runtime consumer', () => {
  it('reads explicit saved preferences without inventing an admitted Join generation producer', async () => {
    fake.seed(toolPreferencesRef<JoinSegmentsSettings>(SETTINGS_IDS.JOIN_SEGMENTS), { prompt: 'saved global', generateMode: 'join' });
    const write = vi.spyOn(Storage.prototype, 'setItem');
    const { result } = renderHook(() => useJoinSegmentsSettings('shot-a', 'project-a'));
    await waitFor(() => expect(result.current.settings.prompt).toBe('saved global'));
    expect(result.current.settings.generateMode).toBe('join');
    expect(fake.calls.filter(call => call.op === 'history' || call.op.startsWith('put'))).toEqual([]);
    expect(write.mock.calls.some(([key]) => key.startsWith('last-active-join-settings'))).toBe(false);
  });

  it('recovers unsent edits for the same owner and project, but never for another actor', async () => {
    const { result, unmount } = renderHook(() => useJoinSegmentsSettings('shot-b', 'project-a'));
    await waitFor(() => expect(result.current.status).toBe('ready'));
    act(() => result.current.updateFields({ prompt: 'unsent join', stitchAfterGenerate: true }));
    await act(async () => { await result.current.save(); });
    expect(result.current.isDirty).toBe(false);
    unmount();
    fake.setOwner({ ...fake.owner(), runtime_session_id: 'new-boot' });
    store = new SettingsStore({ api: fake.api, storage: localStorage });
    setSettingsStoreForTests(store);
    const recovered = renderHook(() => useJoinSegmentsSettings('shot-b', 'project-a'));
    await waitFor(() => expect(recovered.result.current.settings.prompt).toBe('unsent join'));
    expect(recovered.result.current.settings.stitchAfterGenerate).toBe(true);
    fake.setOwner({ ...fake.owner(), actor_id: 'actor-b' });
    await act(async () => { await store.refresh(); });
    await waitFor(() => expect(recovered.result.current.settings.prompt).not.toBe('unsent join'));
    expect(fake.calls.filter(call => call.op.startsWith('put'))).toEqual([]);
  });
});
