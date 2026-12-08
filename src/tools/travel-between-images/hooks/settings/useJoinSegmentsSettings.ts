import { useMemo, useEffect } from 'react';
import { normalizeAndPresentError } from '@/shared/lib/errorHandling/runtimeError';
import { useAutoSaveSettings } from '@/shared/settings/hooks/useAutoSaveSettings';
import { joinClipsSettings, JoinClipsSettings } from '@/shared/lib/joinClips/defaults';
import type { ActiveLora } from '@/domains/lora/types/lora';
import { STORAGE_KEYS } from '@/shared/lib/storage/storageKeys';
import { SETTINGS_IDS } from '@/shared/lib/settingsIds';
import { useSessionInheritedDefaults } from './inheritedDefaults';
import { useRuntimeGenerationDefaults, useRuntimeSettingsDraft } from './useShotSettings';

/**
 * Extended settings for Join Segments in travel-between-images
 * Adds generateMode toggle and full LoRA objects (with names for display)
 */
export interface JoinSegmentsSettings extends JoinClipsSettings {
  /** Which mode the user last had selected: 'batch' for Batch Generate, 'join' for Join Segments */
  generateMode: 'batch' | 'join';
  /** Full LoRA objects with names for display (extends the base loras array which only has id/strength) */
  selectedLoras: ActiveLora[];
  /** Whether to automatically stitch generated clips using Join Segments settings after batch generation */
  stitchAfterGenerate: boolean;
  [key: string]: unknown;
}

/**
 * Default settings for Join Segments — spreads from join-clips canonical defaults
 * and adds join-segments-specific extension fields.
 */
const DEFAULT_JOIN_SEGMENTS_SETTINGS: JoinSegmentsSettings = {
  ...joinClipsSettings.defaults,
  // Extension fields for join-segments
  generateMode: 'batch',
  selectedLoras: [],
  stitchAfterGenerate: false,
};

interface UseJoinSegmentsSettingsReturn {
  // State
  settings: JoinSegmentsSettings;
  status: 'idle' | 'loading' | 'ready' | 'saving' | 'error';
  /** The shot ID these settings are confirmed for (null if not yet loaded) */
  shotId: string | null;
  isDirty: boolean;
  error: Error | null;
  
  // Field Updates
  updateField: <K extends keyof JoinSegmentsSettings>(
    key: K, 
    value: JoinSegmentsSettings[K]
  ) => void;
  
  updateFields: (updates: Partial<JoinSegmentsSettings>) => void;
  
  // Saving
  save: () => Promise<void>;
  saveImmediate: () => Promise<void>;
  revert: () => void;
}

/**
 * Hook for managing Join Segments settings at the SHOT level
 * 
 * This is separate from useJoinClipsSettings (which is project-level)
 * because the Join Segments form in ShotEditor should persist settings
 * per-shot, similar to how video generation settings work.
 * 
 * Unpublished edits use an owner/project/shot recovery slot in the settings store.
 * 
 * Features:
 * - Session storage inheritance for new shots
 * - Runtime-backed explicit project/user defaults
 * - All join settings (gap frames, context frames, prompt, etc.)
 * - Generate mode toggle (batch vs join)
 * - LoRAs for join segments (full objects with names)
 * 
 * @param shotId - The shot ID to persist settings for
 * @param projectId - The selected Runtime project
 */
export function useJoinSegmentsSettings(
  shotId: string | null | undefined,
  projectId?: string | null
): UseJoinSegmentsSettingsReturn {
  const runtimeDefaults = useRuntimeGenerationDefaults<JoinSegmentsSettings>(SETTINGS_IDS.JOIN_SEGMENTS, projectId);
  const draft = useRuntimeSettingsDraft<JoinSegmentsSettings>(SETTINGS_IDS.JOIN_SEGMENTS, projectId, shotId);
  const inheritedSettings = useSessionInheritedDefaults<JoinSegmentsSettings>({
    shotId,
    storageKeyForShot: STORAGE_KEYS.APPLY_JOIN_SEGMENTS_DEFAULTS,
    mergeDefaults: (defaults) => ({
      ...DEFAULT_JOIN_SEGMENTS_SETTINGS,
      ...defaults,
    } as JoinSegmentsSettings),
    context: 'useJoinSegmentsSettings',
  });
  const defaults = useMemo(() => inheritedSettings ?? { ...DEFAULT_JOIN_SEGMENTS_SETTINGS, ...runtimeDefaults },
    [inheritedSettings, runtimeDefaults]);
  
  // Use the shared auto-save hook with inherited settings as initial defaults
  const autoSave = useAutoSaveSettings<JoinSegmentsSettings>({
    toolId: SETTINGS_IDS.JOIN_SEGMENTS,
    shotId,
    projectId: projectId || undefined,
    scope: 'shot',
    defaults,
    enabled: !!shotId,
    debounceMs: 300,
    customLoadSave: draft,
    bootstrapData: defaults,
  });
  const {
    settings,
    status,
    entityId,
    isDirty,
    error,
    hasShotSettings,
    updateField,
    updateFields,
    saveImmediate,
    revert,
  } = autoSave;

  // Retain an inherited seed only when this form has no existing recovery draft.
  useEffect(() => {
    if (inheritedSettings && shotId && status === 'ready') {
      if (!hasShotSettings) {
        saveImmediate(inheritedSettings).catch(err => {
          normalizeAndPresentError(err, { context: 'useJoinSegmentsSettings', showToast: false });
        });
      }
    }
  }, [hasShotSettings, inheritedSettings, saveImmediate, shotId, status]);
  
  // Memoize return value
  return useMemo(() => ({
    settings,
    status: status as 'idle' | 'loading' | 'ready' | 'saving' | 'error',
    shotId: entityId,
    isDirty,
    error,
    updateField,
    updateFields,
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
    updateFields,
    saveImmediate,
    revert,
  ]);
}
