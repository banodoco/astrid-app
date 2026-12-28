import React from 'react';
import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createOwnedSettingsHarness } from '@/test/settingsStoreHarness';
import { setSettingsStoreForTests } from '@/shared/settings/instance';
import { SettingsStore, toolPreferencesRef } from '@/shared/settings/settingsStore';
import { SETTINGS_IDS } from '@/shared/lib/settingsIds';

vi.mock('@tanstack/react-query', () => ({
  useQueryClient: () => ({ invalidateQueries: vi.fn() }),
}));

vi.mock('@/shared/hooks/settings/useAutoSaveSettings', () => ({
  useAutoSaveSettings: vi.fn(),
}));

vi.mock('./useGenerationEditSettings', async () => {
  const actual = await vi.importActual<typeof import('./useGenerationEditSettings')>('./useGenerationEditSettings');
  return {
    ...actual,
    useGenerationEditSettings: vi.fn(),
  };
});

import {
  DEFAULT_EDIT_SETTINGS,
  DEFAULT_LAST_USED,
  type EditAdvancedSettings,
  type LastUsedEditSettings,
} from '../model/editSettingsTypes';
import { useEditSettingsPersistence } from './persistence/useEditSettingsPersistence';
import { useGenerationEditSettings, convertToHiresFixApiParams } from './useGenerationEditSettings';
import { useLastUsedEditSettings, resolvePublishedEditCount, type PublishedEditCountEvidence, type EditCountHistory } from './useLastUsedEditSettings';

const baseSettings: EditAdvancedSettings = {
  enabled: false,
  num_inference_steps: 14,
  resolution_scale: 1.5,
  base_steps: 9,
  hires_scale: 1.2,
  hires_steps: 10,
  hires_denoise: 0.45,
  lightning_lora_strength_phase_1: 0.8,
  lightning_lora_strength_phase_2: 0.6,
};

const projectPreferences = (projectId: string) =>
  toolPreferencesRef<LastUsedEditSettings>(SETTINGS_IDS.LIGHTBOX_EDIT, projectId);
const globalPreferences = toolPreferencesRef<LastUsedEditSettings>(SETTINGS_IDS.LIGHTBOX_EDIT);
let fake: ReturnType<typeof createOwnedSettingsHarness>;
let store: SettingsStore;

function resetPreferences() {
  localStorage.clear();
  vi.clearAllMocks();
  fake = createOwnedSettingsHarness();
  store = new SettingsStore({ api: fake.api, storage: localStorage });
  setSettingsStoreForTests(store);
}

describe('convertToHiresFixApiParams', () => {
  it('returns undefined when settings are missing', () => {
    expect(convertToHiresFixApiParams(undefined)).toBeUndefined();
  });

  it('returns single-pass params when two-pass mode is disabled', () => {
    expect(convertToHiresFixApiParams(baseSettings)).toEqual({
      num_inference_steps: 14,
    });
  });

  it('returns two-pass hires params when enabled', () => {
    expect(convertToHiresFixApiParams({
      ...baseSettings,
      enabled: true,
    })).toEqual({
      num_inference_steps: 9,
      hires_scale: 1.2,
      hires_steps: 10,
      hires_denoise: 0.45,
      lightning_lora_strength_phase_1: 0.8,
      lightning_lora_strength_phase_2: 0.6,
    });
  });
});

describe('useLastUsedEditSettings', () => {
  beforeEach(resetPreferences);

  it('prefers project preferences, then refreshes Runtime settings, while keeping stable callback references', async () => {
    const projectRef = projectPreferences('project-1');
    fake.seed(globalPreferences, {
      editMode: 'annotate',
      panelMode: 'edit',
    });
    fake.seed(projectRef, {
      numGenerations: 3,
      customLoraUrl: 'project-lora',
    });

    const { result, rerender } = renderHook(() =>
      useLastUsedEditSettings({ projectId: 'project-1', enabled: true }),
    );

    await waitFor(() => expect(result.current.isLoading).toBe(false));

    expect(result.current.lastUsed).toMatchObject({
      ...DEFAULT_LAST_USED,
      numGenerations: 3,
      customLoraUrl: 'project-lora',
    });

    const stableUpdater = result.current.updateLastUsed;
    rerender();
    expect(result.current.updateLastUsed).toBe(stableUpdater);

    fake.seed(projectRef, {
      numGenerations: 3,
      loraMode: 'custom',
      customLoraUrl: 'db-lora',
    });
    await act(async () => { await store.refresh(); });

    expect(result.current.lastUsed).toMatchObject({
      numGenerations: 3,
      customLoraUrl: 'db-lora',
      loraMode: 'custom',
    });

    act(() => {
      result.current.updateLastUsed({ panelMode: 'edit' });
    });
    await act(async () => { await store.flush(); });

    const puts = fake.calls.filter(call => call.op === 'put');
    expect(puts).toHaveLength(2);
    for (const ref of [projectRef, globalPreferences]) {
      expect(puts).toContainEqual({
        op: 'put',
        key: ref.group,
        authority: fake.owner(),
        content: { settings: {
          panelMode: 'edit',
          numGenerations: 3,
          customLoraUrl: 'db-lora',
          loraMode: 'custom',
        } },
      });
    }
  });

  it('reads a persisted Trim sub-mode as the default sub-mode, from saved preferences and from Runtime sync', async () => {
    const projectRef = projectPreferences('project-trim');
    fake.seed(projectRef, {
      panelMode: 'edit',
      videoEditSubMode: 'trim' as never,
    });

    const { result } = renderHook(() =>
      useLastUsedEditSettings({ projectId: 'project-trim', enabled: true }),
    );
    await waitFor(() => expect(result.current.isLoading).toBe(false));

    expect(result.current.lastUsed.panelMode).toBe('edit');
    expect(result.current.lastUsed.videoEditSubMode).toBe(DEFAULT_LAST_USED.videoEditSubMode);
    expect(DEFAULT_LAST_USED.videoEditSubMode).toBe('replace');

    fake.seed(projectRef, { panelMode: 'edit', videoEditSubMode: 'trim' as never });
    await act(async () => { await store.refresh(); });
    expect(result.current.lastUsed.videoEditSubMode).toBe('replace');

    fake.seed(projectRef, { panelMode: 'edit', videoEditSubMode: 'enhance' });
    await act(async () => { await store.refresh(); });
    expect(result.current.lastUsed.videoEditSubMode).toBe('enhance');
  });
});

describe('useEditSettingsPersistence', () => {
  beforeEach(resetPreferences);

  it('passes last-used bootstrap settings through the generation hook in strict mode without imperative initialization churn', async () => {
    const projectRef = projectPreferences('project-strict');
    fake.seed(projectRef, {
      editMode: 'img2img',
      numGenerations: 4,
      customLoraUrl: 'strict-lora',
    });
    // Keep the bootstrap case warm before its first render, now through the bound Runtime read.
    await Promise.all([store.loadSetting(projectRef), store.loadSetting(globalPreferences)]);

    const initializeFromLastUsed = vi.fn();
    const generationHookCalls: Array<Record<string, unknown>> = [];

    (useGenerationEditSettings as unknown as ReturnType<typeof vi.fn>).mockImplementation((input) => {
      generationHookCalls.push(input as Record<string, unknown>);
      return {
        settings: {
          ...DEFAULT_EDIT_SETTINGS,
          prompt: '',
          customLoraUrl: 'strict-lora',
          numGenerations: 4,
        },
        setEditMode: vi.fn(),
        setLoraMode: vi.fn(),
        setCustomLoraUrl: vi.fn(),
        setNumGenerations: vi.fn(),
        setPrompt: vi.fn(),
        setQwenEditModel: vi.fn(),
        setImg2imgPrompt: vi.fn(),
        setImg2imgStrength: vi.fn(),
        setImg2imgEnablePromptExpansion: vi.fn(),
        setAdvancedSettings: vi.fn(),
        setEnhanceSettings: vi.fn(),
        setCreateAsGeneration: vi.fn(),
        updateSettings: vi.fn(),
        flushTextFields: vi.fn().mockResolvedValue(undefined),
        isLoading: false,
        hasPersistedSettings: false,
        initializeFromLastUsed,
      };
    });

    const wrapper = ({ children }: { children: React.ReactNode }) =>
      React.createElement(React.StrictMode, null, children);

    const { result } = renderHook(
      () => useEditSettingsPersistence({
        generationId: 'gen-1',
        projectId: 'project-strict',
        enabled: true,
      }),
      { wrapper },
    );

    await act(async () => {});

    expect(generationHookCalls.length).toBeGreaterThan(0);
    for (const call of generationHookCalls) {
      expect(call).toMatchObject({
        generationId: 'gen-1',
        enabled: true,
        bootstrapSettings: expect.objectContaining({
          editMode: 'img2img',
          numGenerations: 4,
          customLoraUrl: 'strict-lora',
        }),
      });
    }
    expect(initializeFromLastUsed).not.toHaveBeenCalled();
    expect(result.current.editMode).toBe('img2img');
    expect(result.current.numGenerations).toBe(4);
    expect(result.current.isReady).toBe(true);
  });
});


describe('resolvePublishedEditCount (supplied evidence only)', () => {
  const scope = { projectId: 'project-1', realmId: 'realm-1' };
  const missing = { kind: 'absent' } as const;

  function entry(id = '1', createdAt = '2026-12-01T10:00:00Z'): PublishedEditCountEvidence {
    return {
      generation: { generation_id: 'g1', project_id: scope.projectId, source_task_id: 'original-task' },
      variant: {
        variant_id: 'v' + id, generation_id: 'g1', object_id: 'sha256:' + 'a'.repeat(64),
        variant_type: 'magic_edit', created_at: createdAt,
        metadata: { source_task_id: 't' + id, output_name: 'generated_images', output_ordinal: 0 },
      },
      task: {
        task_id: 't' + id, project_id: scope.projectId, state: 'succeeded',
        capability_id: 'generation.generate_image_edit',
        spec: { spec: {
          family: 'generation.generate_image_edit', producer_origin: 'astrid-app.edit-images.v1',
          params: { count: 1, mode: 'edit', model: 'qwen-image-edit-2511', execution: 'cloud' },
        } },
      },
    };
  }
  function history(...entries: PublishedEditCountEvidence[]): EditCountHistory {
    return { kind: 'complete', project: { project_id: scope.projectId, realm_id: scope.realmId }, entries };
  }

  it('keeps an explicit saved count even if history is newer or unavailable', () => {
    expect(resolvePublishedEditCount(scope, { kind: 'present', count: 4 }, history(entry())))
      .toEqual({ kind: 'saved', count: 4 });
    expect(resolvePublishedEditCount(scope, { kind: 'present', count: 3 }, { kind: 'unavailable' }))
      .toEqual({ kind: 'saved', count: 3 });
  });

  it('distinguishes an absent saved count from malformed or unavailable preferences', () => {
    for (const count of [undefined, null, '1', 0, -1, 1.5, NaN, Infinity]) {
      expect(resolvePublishedEditCount(scope, { kind: 'present', count }, history(entry())))
        .toEqual({ kind: 'unavailable' });
    }
    expect(resolvePublishedEditCount(scope, { kind: 'unavailable' }, history(entry())))
      .toEqual({ kind: 'unavailable' });
  });

  it('uses the newest matching published variant, including an append to another task’s generation', () => {
    const initial = entry('1');
    initial.generation.source_task_id = initial.task.task_id;
    const appended = entry('2', '2026-12-02T10:00:00Z');
    expect(resolvePublishedEditCount(scope, missing, history(appended, initial)))
      .toEqual({ kind: 'published', count: 1, taskId: 't2', variantId: 'v2' });
    expect(resolvePublishedEditCount(scope, missing, history(initial, appended)))
      .toEqual({ kind: 'published', count: 1, taskId: 't2', variantId: 'v2' });
  });

  it('does not use unrelated, foreign, unfinished, unlinked or malformed evidence', () => {
    const valid = entry();
    const newer = entry('2', '2026-12-02T10:00:00Z');
    const invalid: PublishedEditCountEvidence[] = [
      { ...newer, generation: { ...newer.generation, project_id: 'other' } },
      { ...newer, variant: { ...newer.variant, generation_id: 'other' } },
      { ...newer, variant: { ...newer.variant, object_id: null } },
      { ...newer, variant: { ...newer.variant, created_at: 'invalid' } },
      { ...newer, variant: { ...newer.variant, variant_type: 'original' } },
      { ...newer, variant: { ...newer.variant, metadata: { ...newer.variant.metadata, source_task_id: 'original-task' } } },
      { ...newer, variant: { ...newer.variant, metadata: { ...newer.variant.metadata, output_name: 'preview' } } },
      { ...newer, variant: { ...newer.variant, metadata: { ...newer.variant.metadata, output_ordinal: 1 } } },
      { ...newer, task: { ...newer.task, project_id: 'other' } },
      { ...newer, task: { ...newer.task, state: 'failed' } },
      { ...newer, task: { ...newer.task, capability_id: 'generation.other' } },
      { ...newer, task: { ...newer.task, spec: {} } },
      { ...newer, task: { ...newer.task, spec: { spec: { family: 'generation.generate_image_edit', params: { count: 1 } } } } },
    ];
    for (const evidence of invalid) {
      expect(resolvePublishedEditCount(scope, missing, history(evidence))).toEqual({ kind: 'absent' });
      expect(resolvePublishedEditCount(scope, missing, history(valid, evidence)))
        .toEqual({ kind: 'published', count: 1, taskId: 't1', variantId: 'v1' });
    }
  });

  it('requires the exact admitted count, origin, model and mode, and accepts bounded masked edits', () => {
    const evidence = entry();
    const make = (params: Record<string, unknown>, origin = 'astrid-app.edit-images.v1') => ({
      ...evidence, task: { ...evidence.task, spec: { spec: {
        family: 'generation.generate_image_edit', producer_origin: origin,
        params: { count: 1, mode: 'edit', model: 'qwen-image-edit-2511', execution: 'cloud', ...params },
      } } },
    });
    for (const invalid of [make({ count: 2 }), make({ count: '1' }), make({ model: 'other' }),
      make({ mode: 'inpaint' }), make({ execution: 'local' }), make({}, 'another-origin')]) {
      expect(resolvePublishedEditCount(scope, missing, history(invalid))).toEqual({ kind: 'absent' });
    }
    for (const variantType of ['inpaint', 'annotated_edit']) {
      const masked = make({ mode: 'inpaint', model: 'qwen-image-edit-inpaint' });
      expect(resolvePublishedEditCount(scope, missing, history({
        ...masked, variant: { ...masked.variant, variant_type: variantType },
      }))).toEqual({ kind: 'published', count: 1, taskId: 't1', variantId: 'v1' });
    }
  });

  it('distinguishes empty from unavailable history and rejects a different project or realm', () => {
    expect(resolvePublishedEditCount(scope, missing, history())).toEqual({ kind: 'absent' });
    expect(resolvePublishedEditCount(scope, missing, { kind: 'unavailable' })).toEqual({ kind: 'unavailable' });
    expect(resolvePublishedEditCount({ ...scope, projectId: 'other' }, missing, history(entry())))
      .toEqual({ kind: 'unavailable' });
    expect(resolvePublishedEditCount({ ...scope, realmId: 'other' }, missing, history(entry())))
      .toEqual({ kind: 'unavailable' });
  });
});
