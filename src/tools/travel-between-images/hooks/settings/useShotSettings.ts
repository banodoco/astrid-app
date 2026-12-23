import { useCallback, useRef, useMemo, useEffect, useReducer, useState } from 'react';
import type { PublishedGenerationHistory } from '@/integrations/runtime/client';
import { getSettingsStore } from '@/shared/settings/instance';
import { defineSetting } from '@/shared/settings/defineSetting';
import { sameSettingsAuthority, toolPreferencesRef } from '@/shared/settings/settingsStore';
import { toObjectRecord } from '@/shared/lib/jsonRecord';
import { TOOL_IDS } from '@/shared/lib/tooling/toolIds';
import { normalizeAndPresentError } from '@/shared/lib/errorHandling/runtimeError';
import { useAutoSaveSettings, type CustomLoadSave } from '@/shared/settings/hooks/useAutoSaveSettings';
import {
  VideoTravelSettings,
  DEFAULT_PHASE_CONFIG,
  createDefaultVideoTravelSettings,
  normalizeVideoTravelSettings,
} from '../../settings';
import { STORAGE_KEYS } from '@/shared/lib/storage/storageKeys';
import { readLastEditedLora } from '@/shared/lib/lastEditedLora';
import { DEFAULT_STEERABLE_MOTION_SETTINGS } from '../../components/ShotEditor/state/types';
import { useSessionInheritedDefaults } from './inheritedDefaults';

export interface UseShotSettingsReturn {
  // State
  settings: VideoTravelSettings;
  status: 'idle' | 'loading' | 'ready' | 'saving' | 'error';
  /** The shot ID these settings are confirmed for (null if not yet loaded) */
  shotId: string | null;
  isDirty: boolean;
  error: Error | null;
  
  // Field Updates
  updateField: <K extends keyof VideoTravelSettings>(
    key: K, 
    value: VideoTravelSettings[K]
  ) => void;
  
  updateFields: (updates: Partial<VideoTravelSettings>) => void;
  
  // Operations
  resetToDefaults: () => void;
  
  // Saving
  save: () => Promise<void>;
  saveImmediate: () => Promise<void>;
  revert: () => void;
}

export interface ShotSettingsPersistenceOptions {
  customLoadSave?: CustomLoadSave<VideoTravelSettings>;
  bootstrapData?: VideoTravelSettings | null;
}

/** Only the currently admitted FLF producer can supply a Travel seed. It has project, not shot, provenance. */
export function publishedTravelDefaults(history: PublishedGenerationHistory): Partial<VideoTravelSettings> {
  const latest = [...history.entries].filter(({ generation, variant, task }) => {
    const spec = toObjectRecord(task.spec.spec);
    const params = toObjectRecord(spec?.params);
    return generation.project_id === history.project.project_id && task.project_id === history.project.project_id
      && variant.generation_id === generation.generation_id && variant.metadata.source_task_id === task.task_id
      && /^sha256:[a-f0-9]{64}$/.test(variant.object_id ?? '') && Number.isFinite(Date.parse(variant.created_at))
      && variant.variant_type === 'travel_video' && variant.metadata.output_name === 'generated_videos'
      && variant.metadata.output_ordinal === 0 && task.state === 'succeeded'
      && task.capability_id === 'generation.generate_video' && spec?.family === task.capability_id
      && params?.model === 'wan-2.2' && params.mode === 'flf' && params.execution === 'cloud' && params.count === 1;
  }).sort((a, b) => Date.parse(b.variant.created_at) - Date.parse(a.variant.created_at)
    || a.variant.variant_id.localeCompare(b.variant.variant_id))[0];
  if (!latest || history.project.archived || history.project.realm_id !== history.authority.realm_id) return {};
  const params = toObjectRecord(toObjectRecord(latest.task.spec.spec)?.params)!;
  return {
    selectedModel: 'wan-2.2',
    ...(typeof params.prompt === 'string' ? { prompt: params.prompt } : {}),
    ...(typeof params.negative_prompt === 'string' ? { negativePrompt: params.negative_prompt } : {}),
    ...(Number.isSafeInteger(params.frames) && (params.frames as number) > 0 ? { batchVideoFrames: params.frames as number } : {}),
    ...(Number.isSafeInteger(params.steps) && (params.steps as number) > 0 ? { batchVideoSteps: params.steps as number } : {}),
    ...(typeof params.guidance_scale === 'number' && Number.isFinite(params.guidance_scale) ? { guidanceScale: params.guidance_scale } : {}),
    ...(Number.isSafeInteger(params.seed) ? { steerableMotionSettings: { ...DEFAULT_STEERABLE_MOTION_SETTINGS, seed: params.seed as number } } : {}),
  };
}

/** Shared consumer read seam; Join has no admitted producer and therefore uses explicit defaults only. */
export function useRuntimeGenerationDefaults<T extends object>(toolId: string, projectId: string | null | undefined, enabled = true): Partial<T> | null {
  const store = getSettingsStore();
  const active = enabled && !!projectId;
  const projectRef = useMemo(() => projectId ? defineSetting<Partial<T>>({ id: toolId, scope: 'project', default: {} }).ref(projectId) : null,
    [projectId, toolId]);
  const privateRef = useMemo(() => toolPreferencesRef<T>(toolId, projectId), [projectId, toolId]);
  const globalRef = useMemo(() => toolPreferencesRef<T>(toolId), [toolId]);
  const [, changed] = useReducer(value => value + 1, 0);
  useEffect(() => {
    if (!active || !projectRef) return;
    const subscriptions = [projectRef, privateRef, globalRef].map(ref => store.subscribe(ref, changed));
    return () => { subscriptions.forEach(unsubscribe => unsubscribe()); };
  }, [active, globalRef, privateRef, projectRef, store]);
  const project = active && projectRef ? store.readSetting(projectRef) : null;
  const personal = active ? store.readSetting(privateRef) : null;
  const global = active ? store.readSetting(globalRef) : null;
  const owner = personal?.authority ?? null;
  const key = JSON.stringify([projectId, toolId, owner]);
  const [history, setHistory] = useState<{ key: string; settings: Partial<T> } | null>(null);
  useEffect(() => {
    if (!active || !projectId || !owner || toolId !== TOOL_IDS.TRAVEL_BETWEEN_IMAGES) return;
    let cancelled = false;
    const read = () => {
      void store.loadPublishedHistory(projectId).then(history => {
        if (!cancelled && sameSettingsAuthority(owner, store.getAuthority())) {
          setHistory({ key, settings: publishedTravelDefaults(history) as Partial<T> });
        }
      }).catch(() => { if (!cancelled) setHistory({ key, settings: {} }); });
    };
    read();
    window.addEventListener('focus', read);
    return () => { cancelled = true; window.removeEventListener('focus', read); };
  }, [active, key, owner, projectId, store, toolId]);
  const saved = personal?.status === 'ready' ? (personal.present ? personal : global) : personal;
  return useMemo(() => project?.status === 'ready' && saved?.status === 'ready'
    ? { ...(history?.key === key ? history.settings : {}), ...project.value, ...saved.value }
    : null, [history, key, project?.status, project?.value, saved?.status, saved?.value]);
}

/** Unpublished form edits are owner/project/shot recovery work, not a last-used preference snapshot. */
export function useRuntimeSettingsDraft<T extends object>(toolId: string, projectId: string | null | undefined, shotId: string | null | undefined): CustomLoadSave<T> {
  const store = getSettingsStore();
  const owner = store.getAuthority();
  const ref = useMemo(() => projectId && shotId ? defineSetting<T | undefined>({
    id: `${toolId}:${shotId}`, scope: 'draft', default: undefined,
    validate: value => !!value && typeof value === 'object' && !Array.isArray(value),
  }).ref(projectId) : null, [projectId, shotId, toolId]);
  return useMemo(() => ({
    entityId: owner && ref ? shotId! : null,
    domainKey: `runtime-form:${JSON.stringify([toolId, projectId, shotId, owner])}`,
    load: async () => {
      if (!owner || !ref || !sameSettingsAuthority(owner, store.getAuthority())) throw new Error('Settings draft owner changed');
      const state = await store.loadSetting(ref);
      if (state.status !== 'ready' || !sameSettingsAuthority(owner, state.authority)) throw new Error('Settings draft unavailable');
      return state.value ?? null;
    },
    save: async (_id: string, value: T) => {
      if (!owner || !ref) throw new Error('Settings draft has no verified owner');
      await store.saveSetting(ref, value, owner);
    },
  }), [owner, projectId, ref, shotId, store, toolId]);
}

/**
 * Shot-specific settings hook built on useAutoSaveSettings.
 * 
 * Adds shot-specific functionality:
 * - Session storage inheritance for new shots
 * - Runtime publication history and explicit project/user defaults
 * - Special handling for advancedMode/phaseConfig initialization
 */
export const useShotSettings = (
  shotId: string | null | undefined,
  projectId: string | null | undefined,
  options: ShotSettingsPersistenceOptions = {},
): UseShotSettingsReturn => {
  const runtimeDefaults = useRuntimeGenerationDefaults<VideoTravelSettings>(TOOL_IDS.TRAVEL_BETWEEN_IMAGES, projectId, !options.customLoadSave);
  const draft = useRuntimeSettingsDraft<VideoTravelSettings>(TOOL_IDS.TRAVEL_BETWEEN_IMAGES, projectId, shotId);
  const inheritedSettings = useSessionInheritedDefaults<VideoTravelSettings>({
    shotId,
    storageKeyForShot: STORAGE_KEYS.APPLY_PROJECT_DEFAULTS,
    mergeDefaults: (defaults) => {
      const { _uiSettings, ...validSettings } = defaults;
      return normalizeVideoTravelSettings({
        ...createDefaultVideoTravelSettings(),
        ...validSettings,
        steerableMotionSettings: {
          ...DEFAULT_STEERABLE_MOTION_SETTINGS,
          ...(typeof validSettings.steerableMotionSettings === 'object' && validSettings.steerableMotionSettings
            ? validSettings.steerableMotionSettings
            : {}),
        },
      });
    },
    context: 'useShotSettings',
  });
  
  // Memoize defaults so the reference is stable across renders — an unstable
  // `defaults` ripples into useAutoSaveSettings' load effects (their deps include
  // `defaults`), causing the whole settings tree to re-render on every tick.
  const stableDefaults = useMemo(
    () => inheritedSettings || normalizeVideoTravelSettings({ ...createDefaultVideoTravelSettings(), ...runtimeDefaults }),
    [inheritedSettings, runtimeDefaults],
  );

  // Use the shared auto-save hook with inherited settings as initial defaults
  const autoSave = useAutoSaveSettings<VideoTravelSettings>({
    toolId: TOOL_IDS.TRAVEL_BETWEEN_IMAGES,
    shotId,
    projectId,
    scope: 'shot',
    defaults: stableDefaults,
    enabled: !!shotId,
    debounceMs: 300,
    customLoadSave: options.customLoadSave ?? draft,
    bootstrapData: options.bootstrapData ?? (options.customLoadSave ? undefined : stableDefaults),
  });
  const {
    settings,
    status,
    entityId,
    isDirty,
    error,
    hasShotSettings,
    updateField: autoSaveUpdateField,
    updateFields: autoSaveUpdateFields,
    saveImmediate,
    revert,
  } = autoSave;
  const seededLastEditedLoraShotIdRef = useRef<string | null>(null);
  const appliedInheritedShotIdRef = useRef<string | null>(null);

  useEffect(() => {
    seededLastEditedLoraShotIdRef.current = null;
    appliedInheritedShotIdRef.current = null;
  }, [draft.domainKey, shotId]);

  // An inherited seed may become recovery work for a new form, but must never
  // replace an existing draft or initialize a canonical document on mount.
  useEffect(() => {
    // A canonical popup is a view of a pinned document revision. Applying
    // session-inherited defaults while it mounts is an initialization write,
    // not an edit to that occurrence; keep them display-only until the user
    // changes a setting.
    if (options.customLoadSave || !inheritedSettings || !shotId || hasShotSettings) return;
    if (appliedInheritedShotIdRef.current === shotId) return;
    appliedInheritedShotIdRef.current = shotId;
    try {
      autoSaveUpdateFields(inheritedSettings);
    } catch (err) {
      appliedInheritedShotIdRef.current = null;
      normalizeAndPresentError(err, { context: 'useShotSettings', showToast: false });
    }
  }, [autoSaveUpdateFields, hasShotSettings, inheritedSettings, options.customLoadSave, shotId]);

  useEffect(() => {
    if (
      !shotId
      || options.customLoadSave
      || status !== 'ready'
      || hasShotSettings
      || inheritedSettings
      || !settings
      || (settings.loras ?? []).length > 0
      || seededLastEditedLoraShotIdRef.current === shotId
    ) {
      return;
    }

    seededLastEditedLoraShotIdRef.current = shotId;
    let cancelled = false;

    const seedUnopenedShotLoras = async () => {
      try {
        const lastEditedLora = projectId ? await readLastEditedLora(projectId) : undefined;
        if (cancelled) {
          return;
        }

        // An absent choice is not an explicit empty LoRA selection.
        if (!lastEditedLora) {
          return;
        }

        await saveImmediate({
          ...settings,
          loras: [lastEditedLora],
        });
      } catch (err) {
        seededLastEditedLoraShotIdRef.current = null;
        if (!cancelled) {
          normalizeAndPresentError(err, { context: 'useShotSettings.seedLastEditedLora', showToast: false });
        }
      }
    };

    void seedUnopenedShotLoras();

    return () => {
      cancelled = true;
    };
  }, [draft.domainKey, hasShotSettings, inheritedSettings, options.customLoadSave, projectId, saveImmediate, settings, shotId, status]);
  
  // Refs for callbacks that need latest values without recreation
  const autoSaveSettingsRef = useRef(autoSave.settings);
  autoSaveSettingsRef.current = autoSave.settings;

  // Wrapped updateField with special handling for advancedMode/phaseConfig
  const updateField = useCallback(<K extends keyof VideoTravelSettings>(
    key: K,
    value: VideoTravelSettings[K]
  ) => {
    // Handle special case: when switching to advanced mode, initialize phaseConfig
    if (key === 'advancedMode' && value === true) {
      const currentSettings = autoSaveSettingsRef.current;
      if (!currentSettings.phaseConfig) {
        autoSaveUpdateFields({
          [key]: value,
          phaseConfig: DEFAULT_PHASE_CONFIG,
        } as Partial<VideoTravelSettings>);
        return;
      }
    }
    if (key === 'motionMode' && value === 'advanced') {
      const currentSettings = autoSaveSettingsRef.current;
      if (!currentSettings.phaseConfig) {
        autoSaveUpdateFields({
          [key]: value,
          phaseConfig: DEFAULT_PHASE_CONFIG,
        } as Partial<VideoTravelSettings>);
        return;
      }
    }

    autoSaveUpdateField(key, value);
  }, [autoSaveUpdateField, autoSaveUpdateFields]);
  
  // Reset to hardcoded defaults
  const resetToDefaults = useCallback(() => {
    autoSaveUpdateFields(createDefaultVideoTravelSettings());
  }, [autoSaveUpdateFields]);
  
  // Memoize return value
  return useMemo(() => ({
    settings,
    status: status as 'idle' | 'loading' | 'ready' | 'saving' | 'error',
    shotId: entityId,
    isDirty,
    error,
    updateField,
    updateFields: autoSaveUpdateFields,
    resetToDefaults,
    save: saveImmediate,
    saveImmediate,
    revert,
  }), [
    settings,
    status,
    entityId,
    isDirty,
    error,
    updateField,
    autoSaveUpdateFields,
    saveImmediate,
    revert,
    resetToDefaults,
  ]);
};
