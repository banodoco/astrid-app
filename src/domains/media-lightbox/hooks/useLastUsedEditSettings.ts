import type { Generation, GenerationVariant, Project, Task } from '@/integrations/runtime/generated';
import { toObjectRecord } from '@/shared/lib/jsonRecord';
import { useCallback, useEffect, useMemo } from 'react';
import { useToolSettings } from '@/shared/hooks/settings/useToolSettings';
import { SETTINGS_IDS } from '@/shared/lib/settingsIds';
import { deepEqual } from '@/shared/lib/utils/deepEqual';
import { createEntityStore, type EntityStoreApi } from '@/shared/state/createEntityStore';

import {
  type LastUsedEditSettings,
  type VideoEditSubMode,
  type PanelMode,
  DEFAULT_LAST_USED,
  parseVideoEditSubMode,
} from '../model/editSettingsTypes';

export type { LastUsedEditSettings, VideoEditSubMode, PanelMode };


/** Presence must be taken from the saved preferences before merging UI defaults. */
export type SavedEditCount =
  | { kind: 'present'; count: unknown }
  | { kind: 'absent' }
  | { kind: 'unavailable' };

export interface PublishedEditCountEvidence {
  generation: Pick<Generation, 'generation_id' | 'project_id' | 'source_task_id'>;
  variant: Pick<GenerationVariant, 'variant_id' | 'generation_id' | 'object_id' | 'variant_type' | 'metadata' | 'created_at'>;
  task: Pick<Task, 'task_id' | 'project_id' | 'state' | 'capability_id' | 'spec'>;
}

export type EditCountHistory =
  | { kind: 'unavailable' }
  | {
      kind: 'complete';
      project: Pick<Project, 'project_id' | 'realm_id' | 'archived'>;
      entries: readonly PublishedEditCountEvidence[];
    };

type ResolvedEditCount =
  | { kind: 'saved'; count: number }
  | { kind: 'published'; count: 1; taskId: string; variantId: string }
  | { kind: 'absent' }
  | { kind: 'unavailable' };

const EDIT_CAPABILITY = 'generation.generate_image_edit';

function isPublishedEditCount(
  projectId: string,
  { generation, variant, task }: PublishedEditCountEvidence,
): boolean {
  const spec = toObjectRecord(task.spec.spec);
  const params = toObjectRecord(spec?.params);
  if (!generation.generation_id || !variant.variant_id || !task.task_id
    || generation.project_id !== projectId || task.project_id !== projectId
    || variant.generation_id !== generation.generation_id
    || variant.metadata.source_task_id !== task.task_id
    || variant.metadata.output_name !== 'generated_images'
    || variant.metadata.output_ordinal !== 0
    || !/^sha256:[a-f0-9]{64}$/.test(variant.object_id ?? '')
    || !Number.isFinite(Date.parse(variant.created_at))
    || task.state !== 'succeeded' || task.capability_id !== EDIT_CAPABILITY
    || spec?.family !== EDIT_CAPABILITY
    || spec.producer_origin !== 'astrid-app.edit-images.v1'
    || params?.count !== 1 || params.execution !== 'cloud') {
    return false;
  }
  if (params.mode === 'edit') {
    return variant.variant_type === 'magic_edit'
      && (params.model === 'qwen-image-edit-2511'
        || params.model === 'flux2-klein-4b'
        || params.model === 'flux2-klein-9b');
  }
  return params.mode === 'inpaint' && params.model === 'qwen-image-edit-inpaint'
    && (variant.variant_type === 'inpaint' || variant.variant_type === 'annotated_edit');
}

/**
 * Pure selection over supplied evidence, not an authority check or a live reader.
 * The caller must establish same-request receiving identity and complete history
 * before supplying a complete snapshot. The producer marker is classification only.
 * An appended variant uses its own source task, not the original generation's task.
 */
export function resolvePublishedEditCount(
  scope: { projectId: string; realmId: string },
  saved: SavedEditCount,
  history: EditCountHistory,
): ResolvedEditCount {
  if (saved.kind === 'present') {
    return typeof saved.count === 'number' && Number.isSafeInteger(saved.count) && saved.count > 0
      ? { kind: 'saved', count: saved.count }
      : { kind: 'unavailable' };
  }
  if (saved.kind === 'unavailable' || history.kind === 'unavailable'
    || !scope.projectId || !scope.realmId
    || history.project.project_id !== scope.projectId
    || history.project.realm_id !== scope.realmId || history.project.archived) {
    return { kind: 'unavailable' };
  }
  const latest = history.entries
    .filter(entry => isPublishedEditCount(scope.projectId, entry))
    .sort((a, b) => Date.parse(b.variant.created_at) - Date.parse(a.variant.created_at)
      || (a.variant.variant_id < b.variant.variant_id ? -1 : a.variant.variant_id > b.variant.variant_id ? 1 : 0)
      || (a.task.task_id < b.task.task_id ? -1 : a.task.task_id > b.task.task_id ? 1 : 0))[0];
  return latest
    ? { kind: 'published', count: 1, taskId: latest.task.task_id, variantId: latest.variant.variant_id }
    : { kind: 'absent' };
}

const STORAGE_KEY_PROJECT = (projectId: string) => `lightbox-edit-last-used-${projectId}`;
const STORAGE_KEY_GLOBAL = 'lightbox-edit-last-used-global';
const DISABLED_ENTITY_ID = '__lightbox-last-used-disabled__';
const LAST_USED_DOMAIN_KEY = 'lightbox-last-used-edit-settings';

interface UseLastUsedEditSettingsReturn {
  lastUsed: LastUsedEditSettings;
  updateLastUsed: (settings: Partial<LastUsedEditSettings>) => void;
  isLoading: boolean;
}

interface UseLastUsedEditSettingsProps {
  projectId: string | null;
  enabled?: boolean;
}

interface LastUsedStoreRuntime {
  updateDbSettingsRef: {
    current: ((scope: 'user' | 'project' | 'shot', settings: Partial<LastUsedEditSettings>) => Promise<void>) | null;
  };
}

function hasSettingsChanged(prev: LastUsedEditSettings, next: LastUsedEditSettings): boolean {
  return !deepEqual(prev, next);
}

function withCurrentVideoEditSubMode(settings: LastUsedEditSettings): LastUsedEditSettings {
  const videoEditSubMode = parseVideoEditSubMode(settings.videoEditSubMode)
    ?? DEFAULT_LAST_USED.videoEditSubMode;
  return videoEditSubMode === settings.videoEditSubMode ? settings : { ...settings, videoEditSubMode };
}

function readLocalStorageSettings(projectId: string | null): LastUsedEditSettings {
  if (!projectId) {
    return DEFAULT_LAST_USED;
  }

  try {
    const projectStored = localStorage.getItem(STORAGE_KEY_PROJECT(projectId));
    if (projectStored) {
      return withCurrentVideoEditSubMode({ ...DEFAULT_LAST_USED, ...JSON.parse(projectStored) });
    }

    const globalStored = localStorage.getItem(STORAGE_KEY_GLOBAL);
    if (globalStored) {
      return withCurrentVideoEditSubMode({ ...DEFAULT_LAST_USED, ...JSON.parse(globalStored) });
    }
  } catch {
    // Ignore storage corruption and fall back to defaults.
  }

  return DEFAULT_LAST_USED;
}

function writeLocalStorageSettings(projectId: string, settings: LastUsedEditSettings): void {
  try {
    localStorage.setItem(STORAGE_KEY_PROJECT(projectId), JSON.stringify(settings));
    localStorage.setItem(STORAGE_KEY_GLOBAL, JSON.stringify(settings));
  } catch {
    // Ignore storage write failures; DB sync remains best effort.
  }
}

let lastUsedStoreCache:
  | {
      store: EntityStoreApi<LastUsedEditSettings>;
      runtime: LastUsedStoreRuntime;
    }
  | null = null;

function getLastUsedStore(): {
  store: EntityStoreApi<LastUsedEditSettings>;
  runtime: LastUsedStoreRuntime;
} {
  if (lastUsedStoreCache) {
    return lastUsedStoreCache;
  }

  const runtime: LastUsedStoreRuntime = {
    updateDbSettingsRef: { current: null },
  };

  const store = createEntityStore<LastUsedEditSettings>({
    toolId: LAST_USED_DOMAIN_KEY,
    defaults: DEFAULT_LAST_USED,
    load: async (entityId) => ({
      db: null,
      lastUsed: entityId === DISABLED_ENTITY_ID ? null : readLocalStorageSettings(entityId),
    }),
    save: async (entityId, data) => {
      if (entityId === DISABLED_ENTITY_ID) {
        return;
      }

      writeLocalStorageSettings(entityId, data);
      try {
        await runtime.updateDbSettingsRef.current?.('user', data);
      } catch {
        // Preserve local writes even if cross-device sync fails.
      }
    },
  });

  lastUsedStoreCache = { store, runtime };
  return lastUsedStoreCache;
}

export function useLastUsedEditSettings({
  projectId,
  enabled = true,
}: UseLastUsedEditSettingsProps): UseLastUsedEditSettingsReturn {
  const entityId = enabled && projectId ? projectId : null;
  const activeEntityId = entityId ?? DISABLED_ENTITY_ID;
  const { store, runtime } = useMemo(() => getLastUsedStore(), []);

  const {
    settings: dbSettings,
    isLoading: isDbLoading,
    update: updateDbSettings,
  } = useToolSettings<LastUsedEditSettings>(SETTINGS_IDS.LIGHTBOX_EDIT, {
    projectId: projectId || undefined,
    enabled: enabled && !!projectId,
  });

  runtime.updateDbSettingsRef.current = updateDbSettings;

  const entity = store.useEntity(activeEntityId);
  const storeState = store.getState();
  const bootstrapEntity = storeState.bootstrapEntity;
  const updateStoredFields = storeState.updateFields;
  const saveStoredEntityImmediately = storeState.saveImmediate;
  const reloadStoredEntity = storeState.reloadEntity;
  const fallbackLastUsed = useMemo(
    () => (entityId ? readLocalStorageSettings(entityId) : DEFAULT_LAST_USED),
    [entityId]
  );

  useEffect(() => {
    if (!entityId) {
      return;
    }

    void reloadStoredEntity(entityId).catch(() => {});
  }, [entityId, reloadStoredEntity]);

  useEffect(() => {
    if (!entityId) {
      return;
    }

    const localSettings = readLocalStorageSettings(entityId);
    const dbSnapshot = dbSettings
      ? withCurrentVideoEditSubMode({ ...localSettings, ...dbSettings })
      : null;
    const currentEntity = store.getState().entities[entityId];
    const nextSeed = dbSnapshot ?? localSettings;

    if (
      currentEntity
      && currentEntity.loaded
      && currentEntity.hasPersistedData === (dbSnapshot !== null)
      && deepEqual(currentEntity.cleanSnapshot, nextSeed)
    ) {
      return;
    }

    bootstrapEntity({
      entityId,
      db: dbSnapshot,
      lastUsed: localSettings,
    });
  }, [bootstrapEntity, dbSettings, entityId, store]);

  const updateLastUsed = useCallback((updates: Partial<LastUsedEditSettings>) => {
    if (!entityId) {
      return;
    }

    const currentSettings = store.getState().entities[entityId]?.settings ?? readLocalStorageSettings(entityId);
    const nextSettings = { ...currentSettings, ...updates };
    if (!hasSettingsChanged(currentSettings, nextSettings)) {
      return;
    }

    updateStoredFields(entityId, updates);
    void saveStoredEntityImmediately(entityId).catch(() => {});
  }, [entityId, saveStoredEntityImmediately, store, updateStoredFields]);

  const currentEntity = entityId ? store.getState().entities[entityId] : undefined;
  const lastUsed = entityId
    ? (currentEntity?.loaded ? entity.settings : fallbackLastUsed)
    : DEFAULT_LAST_USED;

  return useMemo(() => ({
    lastUsed,
    updateLastUsed,
    isLoading: !!entityId && isDbLoading,
  }), [entityId, isDbLoading, lastUsed, updateLastUsed]);
}
