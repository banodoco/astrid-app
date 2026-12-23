import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeIndexedDB } from 'fake-indexeddb';
import { createOwnedSettingsHarness } from '@/test/settingsStoreHarness';
import { setSettingsStoreForTests } from '@/shared/settings/instance';
import { SettingsStore, toolPreferencesRef } from '@/shared/settings/settingsStore';
import { defineSetting } from '@/shared/settings/defineSetting';
import { TOOL_IDS } from '@/shared/lib/tooling/toolIds';
import type { PublishedGenerationHistory } from '@/integrations/runtime/client';
import type { VideoTravelSettings } from '../../settings';

vi.mock('@/shared/hooks/settings/useToolSettings', () => ({ useToolSettings: () => ({
  settings: null, isLoading: false, error: null, update: vi.fn(), hasShotSettings: false,
}) }));
vi.mock('./inheritedDefaults', () => ({ useSessionInheritedDefaults: () => null }));

import { publishedTravelDefaults, useShotSettings } from './useShotSettings';

const tool = TOOL_IDS.TRAVEL_BETWEEN_IMAGES;
let fake: ReturnType<typeof createOwnedSettingsHarness>;
let store: SettingsStore;
let instance = 0;
function travel(): PublishedGenerationHistory['entries'][number] {
  return {
    generation: { generation_id: 'g1', project_id: 'project-a', source_task_id: 'original-task', type: 'video',
      status: 'created', metadata: {}, version: 1, created_at: '', updated_at: '' },
    variant: { variant_id: 'v1', generation_id: 'g1', object_id: `sha256:${'a'.repeat(64)}`, variant_type: 'travel_video',
      created_at: '2026-12-08T01:00:00Z', metadata: { source_task_id: 'travel-task', output_name: 'generated_videos', output_ordinal: 0 } },
    task: { task_id: 'travel-task', project_id: 'project-a', state: 'succeeded', capability_id: 'generation.generate_video',
      spec: { spec: { family: 'generation.generate_video', params: { count: 1, model: 'wan-2.2', mode: 'flf', execution: 'cloud',
        prompt: 'published prompt', negative_prompt: 'published negative', frames: 81, steps: 24, guidance_scale: 5, seed: 42 } } } } as PublishedGenerationHistory['entries'][number]['task'],
  };
}
beforeEach(() => {
  localStorage.clear(); sessionStorage.clear();
  vi.stubGlobal('indexedDB', createFakeIndexedDB());
  fake = createOwnedSettingsHarness();
  fake.setOwner({ ...fake.owner(), runtime_session_id: `travel-test-${++instance}` });
  fake.setHistory('project-a', [travel()]);
  store = new SettingsStore({ api: fake.api, storage: localStorage });
  setSettingsStoreForTests(store);
});
afterEach(() => { vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('Travel Runtime consumer', () => {
  it('derives only from a published, succeeded FLF variant and never writes a last-used snapshot', async () => {
    const read = vi.spyOn(Storage.prototype, 'getItem');
    const write = vi.spyOn(Storage.prototype, 'setItem');
    const { result } = renderHook(() => useShotSettings('shot-a', 'project-a'));
    await waitFor(() => expect(result.current.settings.prompt).toBe('published prompt'));
    expect(result.current.settings).toMatchObject({ negativePrompt: 'published negative', batchVideoFrames: 81,
      batchVideoSteps: 24, guidanceScale: 5, selectedModel: 'wan-2.2', steerableMotionSettings: { seed: 42 } });
    await act(async () => { await store.flush(); });
    expect(fake.calls.filter(call => call.op.startsWith('put'))).toEqual([]);
    expect(read.mock.calls.some(([key]) => key.startsWith('last-active-shot-settings'))).toBe(false);
    expect(write.mock.calls.some(([key]) => key.startsWith('last-active-shot-settings'))).toBe(false);
  });

  it('keeps explicit project defaults and private project-over-global preferences above history', async () => {
    const shared = defineSetting<Partial<VideoTravelSettings>>({ id: tool, scope: 'project', default: {} }).ref('project-a');
    fake.seed(shared, { prompt: 'shared prompt', batchVideoSteps: 12 });
    fake.seed(toolPreferencesRef<VideoTravelSettings>(tool, 'project-a'), { prompt: 'private prompt' });
    fake.seed(toolPreferencesRef<VideoTravelSettings>(tool), { prompt: 'global prompt', batchVideoSteps: 99 });
    const { result } = renderHook(() => useShotSettings('shot-b', 'project-a'));
    await waitFor(() => expect(result.current.settings.prompt).toBe('private prompt'));
    expect(result.current.settings.batchVideoSteps).toBe(12);
    await waitFor(() => expect(result.current.settings.negativePrompt).toBe('published negative'));
    expect(fake.calls.filter(call => call.op.startsWith('put'))).toEqual([]);
  });

  it('retains a deliberate edit through a late history read and recovers it from the durable draft', async () => {
    const history = fake.api.history!;
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    fake.api.history = async (...args) => { await gate; return history(...args); };
    const { result, unmount } = renderHook(() => useShotSettings('shot-c', 'project-a'));
    await waitFor(() => expect(result.current.status).toBe('ready'));
    act(() => result.current.updateField('prompt', 'my unsent edit'));
    await act(async () => { release(); });
    expect(result.current.settings.prompt).toBe('my unsent edit');
    await act(async () => { await result.current.save(); });
    expect(result.current.isDirty).toBe(false);
    unmount();
    // A replacement session creates a new entity cache; recovery comes from IndexedDB.
    fake.setOwner({ ...fake.owner(), runtime_session_id: 'next-boot' });
    const replacement = new SettingsStore({ api: fake.api, storage: localStorage });
    setSettingsStoreForTests(replacement);
    store = replacement;
    const recovered = renderHook(() => useShotSettings('shot-c', 'project-a'));
    await waitFor(() => expect(recovered.result.current.settings.prompt).toBe('my unsent edit'));
    expect(fake.calls.filter(call => call.op.startsWith('put'))).toEqual([]);
  });

  it('isolates the same shot id across projects and actors, including callbacks held by the previous actor', async () => {
    const { result, rerender } = renderHook(({ project }) => useShotSettings('same-shot', project),
      { initialProps: { project: 'project-a' } });
    await waitFor(() => expect(result.current.settings.prompt).toBe('published prompt'));
    act(() => result.current.updateField('prompt', 'actor A draft'));
    await act(async () => { await result.current.save(); });
    const previous = result.current.updateField;
    rerender({ project: 'project-b' });
    await waitFor(() => expect(result.current.status).toBe('ready'));
    expect(result.current.settings.prompt).not.toBe('actor A draft');
    fake.setOwner({ ...fake.owner(), actor_id: 'actor-b' });
    await act(async () => { await store.refresh(); });
    rerender({ project: 'project-a' });
    await waitFor(() => expect(result.current.settings.prompt).toBe('published prompt'));
    act(() => previous('prompt', 'must stay with actor A'));
    await act(async () => { await store.flush(); });
    expect(result.current.settings.prompt).toBe('published prompt');
    expect(fake.calls.filter(call => call.op.startsWith('put'))).toEqual([]);
  });

  it('refuses nonpublished, failed, foreign and unsupported provenance without using the generation original task', async () => {
    const history = await fake.api.history!('project-a', fake.owner());
    expect(publishedTravelDefaults(history).prompt).toBe('published prompt');
    const mutations = [
      (entry: typeof history.entries[number]) => { entry.variant.object_id = null; },
      (entry: typeof history.entries[number]) => { entry.task.state = 'failed'; },
      (entry: typeof history.entries[number]) => { entry.task.project_id = 'project-b'; },
      (entry: typeof history.entries[number]) => { entry.variant.metadata.source_task_id = 'original-task'; },
      (entry: typeof history.entries[number]) => { entry.variant.metadata.output_ordinal = 1; },
      (entry: typeof history.entries[number]) => { entry.task.spec.spec = { family: 'generation.generate_video', params: { model: 'unsupported' } }; },
    ];
    for (const mutate of mutations) {
      const invalid = structuredClone(history);
      mutate(invalid.entries[0]);
      expect(publishedTravelDefaults(invalid)).toEqual({});
    }
  });
});
