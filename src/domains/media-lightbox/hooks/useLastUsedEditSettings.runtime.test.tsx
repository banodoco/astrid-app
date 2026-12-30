import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createOwnedSettingsHarness } from '@/test/settingsStoreHarness';
import { setSettingsStoreForTests } from '@/shared/settings/instance';
import { SettingsStore, toolPreferencesRef } from '@/shared/settings/settingsStore';
import { SETTINGS_IDS } from '@/shared/lib/settingsIds';
import type { PublishedGenerationHistory } from '@/integrations/runtime/client';
import { DEFAULT_LAST_USED, type LastUsedEditSettings } from '../model/editSettingsTypes';
import { useLastUsedEditSettings } from './useLastUsedEditSettings';

const projectRef = (projectId = 'project-a') => toolPreferencesRef<LastUsedEditSettings>(SETTINGS_IDS.LIGHTBOX_EDIT, projectId);
const globalRef = toolPreferencesRef<LastUsedEditSettings>(SETTINGS_IDS.LIGHTBOX_EDIT);
let fake: ReturnType<typeof createOwnedSettingsHarness>;
let store: SettingsStore;

function published(): PublishedGenerationHistory['entries'] {
  return [{
    generation: { generation_id: 'g1', project_id: 'project-a', source_task_id: 'original-task', type: 'image', status: 'created',
      metadata: {}, version: 1, created_at: '', updated_at: '' },
    variant: { variant_id: 'v1', generation_id: 'g1', object_id: `sha256:${'a'.repeat(64)}`, variant_type: 'magic_edit',
      created_at: '2026-12-08T00:00:00Z', metadata: { source_task_id: 'edit-task', output_name: 'generated_images', output_ordinal: 0 } },
    task: { task_id: 'edit-task', project_id: 'project-a', state: 'succeeded', capability_id: 'generation.generate_image_edit',
      spec: { spec: { family: 'generation.generate_image_edit', producer_origin: 'astrid-app.edit-images.v1',
        params: { count: 1, mode: 'edit', model: 'qwen-image-edit-2511', execution: 'cloud' } } } } as PublishedGenerationHistory['entries'][number]['task'],
  }];
}

beforeEach(() => {
  localStorage.clear();
  fake = createOwnedSettingsHarness();
  fake.setHistory('project-a', published());
  store = new SettingsStore({ api: fake.api, storage: localStorage });
  setSettingsStoreForTests(store);
});

describe('Lightbox Runtime consumer', () => {
  it('keeps an explicit project count and project-over-global record precedence despite newer history', async () => {
    fake.seed(projectRef(), { numGenerations: 3, customLoraUrl: 'project-lora' });
    fake.seed(globalRef, { numGenerations: 7, editMode: 'annotate' });
    const { result, rerender } = renderHook(() => useLastUsedEditSettings({ projectId: 'project-a' }));
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.lastUsed).toMatchObject({ numGenerations: 3, customLoraUrl: 'project-lora', editMode: DEFAULT_LAST_USED.editMode });
    const update = result.current.updateLastUsed;
    rerender();
    expect(result.current.updateLastUsed).toBe(update);
    expect(fake.calls.some(call => call.op === 'history')).toBe(true);
    expect(fake.calls.filter(call => call.op === 'put')).toEqual([]);
    act(() => result.current.updateLastUsed({ panelMode: 'edit' }));
    await act(async () => { await store.flush(); });
    expect(fake.record(globalRef).content).toEqual({ settings: { numGenerations: 3, customLoraUrl: 'project-lora', panelMode: 'edit' } });
  });

  it('uses the saved global count only when the project record is absent', async () => {
    fake.seed(globalRef, { numGenerations: 4 });
    const { result } = renderHook(() => useLastUsedEditSettings({ projectId: 'project-a' }));
    await waitFor(() => expect(result.current.lastUsed.numGenerations).toBe(4));
    fake.seed(projectRef(), { panelMode: 'edit' });
    await act(async () => { await store.refresh(); });
    await waitFor(() => expect(result.current.lastUsed.panelMode).toBe('edit'));
    expect(result.current.lastUsed.numGenerations).toBe(1);
    expect(fake.record(projectRef()).content).toEqual({ settings: { panelMode: 'edit' } });
  });

  it('does not materialize a derived count or defaults when the person changes only panel mode', async () => {
    const { result } = renderHook(() => useLastUsedEditSettings({ projectId: 'project-a' }));
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    await waitFor(() => expect(fake.calls.some(call => call.op === 'history')).toBe(true));
    act(() => result.current.updateLastUsed({ panelMode: 'edit' }));
    await act(async () => { await store.flush(); });
    expect(result.current.lastUsed.numGenerations).toBe(1);
    expect(fake.record(projectRef()).content).toEqual({ settings: { panelMode: 'edit' } });
    expect(fake.record(globalRef).content).toEqual({ settings: { panelMode: 'edit' } });
    expect(fake.calls.filter(call => call.op === 'put')).toHaveLength(2);
  });

  it('does not treat unavailable preferences as absent or overwrite their eventual saved count', async () => {
    fake.seed(projectRef(), { numGenerations: 6 });
    fake.setUnreachable(true);
    const { result } = renderHook(() => useLastUsedEditSettings({ projectId: 'project-a' }));
    await waitFor(() => expect(store.readSetting(projectRef()).status).toBe('unavailable'));
    act(() => result.current.updateLastUsed({ panelMode: 'edit' }));
    await act(async () => { await store.flush(); });
    expect(fake.calls.filter(call => call.op === 'put')).toEqual([]);
    fake.setUnreachable(false);
    await act(async () => { await store.refresh(); });
    await waitFor(() => expect(result.current.lastUsed.numGenerations).toBe(6));
    await act(async () => { await store.flush(); });
    expect(fake.record(projectRef()).content).toEqual({ settings: { numGenerations: 6, panelMode: 'edit' } });
  });

  it('preserves a user edit made while the same owner preference read is pending', async () => {
    const get = fake.api.get;
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    fake.seed(projectRef(), { numGenerations: 3 });
    fake.api.get = async (key, authority) => { await gate; return get(key, authority); };
    const { result } = renderHook(() => useLastUsedEditSettings({ projectId: 'project-a' }));
    await waitFor(() => expect(store.getAuthority()).not.toBeNull());
    act(() => result.current.updateLastUsed({ numGenerations: 8 }));
    expect(result.current.lastUsed.numGenerations).toBe(8);
    await act(async () => { release(); });
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    await act(async () => { await store.flush(); });
    expect(result.current.lastUsed.numGenerations).toBe(8);
    expect(fake.record(projectRef()).content).toEqual({ settings: { numGenerations: 8 } });
  });

  it('invalidates old actor callbacks and cached project values on an owner switch', async () => {
    fake.seed(projectRef(), { numGenerations: 3 });
    const { result } = renderHook(() => useLastUsedEditSettings({ projectId: 'project-a' }));
    await waitFor(() => expect(result.current.lastUsed.numGenerations).toBe(3));
    const oldUpdate = result.current.updateLastUsed;
    fake.setOwner({ ...fake.owner(), actor_id: 'actor-b' });
    fake.seed(projectRef(), { numGenerations: 7 });
    await act(async () => { await store.refresh(); });
    await waitFor(() => expect(result.current.lastUsed.numGenerations).toBe(7));
    act(() => oldUpdate({ numGenerations: 99 }));
    await act(async () => { await store.flush(); });
    expect(result.current.lastUsed.numGenerations).toBe(7);
    expect(fake.record(projectRef()).content).toEqual({ settings: { numGenerations: 7 } });
    expect(fake.calls.filter(call => call.op === 'put')).toEqual([]);
  });

  it('does not read or write legacy last-used keys, and disabled consumers make no calls', async () => {
    localStorage.setItem('lightbox-edit-last-used-project-a', JSON.stringify({ numGenerations: 99 }));
    const read = vi.spyOn(Storage.prototype, 'getItem');
    const write = vi.spyOn(Storage.prototype, 'setItem');
    const { result, rerender } = renderHook(({ enabled }) => useLastUsedEditSettings({ projectId: 'project-a', enabled }),
      { initialProps: { enabled: false } });
    expect(result.current.lastUsed).toEqual(DEFAULT_LAST_USED);
    expect(fake.calls).toEqual([]);
    rerender({ enabled: true });
    await waitFor(() => expect(result.current.isLoading).toBe(false));
    expect(result.current.lastUsed.numGenerations).toBe(1);
    expect(read.mock.calls.some(([key]) => key.startsWith('lightbox-edit-last-used-'))).toBe(false);
    expect(write.mock.calls.some(([key]) => key.startsWith('lightbox-edit-last-used-'))).toBe(false);
    read.mockRestore(); write.mockRestore();
  });
});
