import type { Generation, GenerationVariant, Project, Task } from '@/integrations/runtime/generated';
import { toObjectRecord } from '@/shared/lib/jsonRecord';
import { useCallback, useEffect, useMemo, useReducer, useState } from 'react';
import { getSettingsStore } from '@/shared/settings/instance';
import { sameSettingsAuthority, toolPreferencesRef } from '@/shared/settings/settingsStore';
import { SETTINGS_IDS } from '@/shared/lib/settingsIds';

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

interface UseLastUsedEditSettingsReturn {
  lastUsed: LastUsedEditSettings;
  updateLastUsed: (settings: Partial<LastUsedEditSettings>) => void;
  isLoading: boolean;
}

interface UseLastUsedEditSettingsProps {
  projectId: string | null;
  enabled?: boolean;
}

function withCurrentVideoEditSubMode(settings: LastUsedEditSettings): LastUsedEditSettings {
  const videoEditSubMode = parseVideoEditSubMode(settings.videoEditSubMode)
    ?? DEFAULT_LAST_USED.videoEditSubMode;
  return videoEditSubMode === settings.videoEditSubMode ? settings : { ...settings, videoEditSubMode };
}

/** Saved choices win. Publication history is a read-only seed and is never copied back into preferences. */
export function useLastUsedEditSettings({ projectId, enabled = true }: UseLastUsedEditSettingsProps): UseLastUsedEditSettingsReturn {
  const store = getSettingsStore();
  const active = enabled && !!projectId;
  const projectRef = useMemo(() => toolPreferencesRef<LastUsedEditSettings>(SETTINGS_IDS.LIGHTBOX_EDIT, projectId), [projectId]);
  const globalRef = useMemo(() => toolPreferencesRef<LastUsedEditSettings>(SETTINGS_IDS.LIGHTBOX_EDIT), []);
  const [, changed] = useReducer(value => value + 1, 0);
  useEffect(() => {
    if (!active) return;
    const project = store.subscribe(projectRef, changed);
    const global = store.subscribe(globalRef, changed);
    return () => { project(); global(); };
  }, [store, projectRef, globalRef, active]);

  const project = active ? store.readSetting(projectRef) : null;
  const global = active ? store.readSetting(globalRef) : null;
  const owner = project?.authority ?? null;
  const scope = JSON.stringify([projectId, owner]);
  const [pending, setPending] = useState<{ scope: string; updates: Partial<LastUsedEditSettings> } | null>(null);
  const [history, setHistory] = useState<{ scope: string; value: EditCountHistory } | null>(null);
  useEffect(() => {
    if (!active || !projectId || !owner) return;
    let cancelled = false;
    const read = () => {
      void store.loadPublishedHistory(projectId).then(value => {
        if (!cancelled && sameSettingsAuthority(owner, store.getAuthority())) {
          setHistory({ scope, value: { kind: 'complete', project: value.project, entries: value.entries } });
        }
      }).catch(() => { if (!cancelled) setHistory({ scope, value: { kind: 'unavailable' } }); });
    };
    read();
    window.addEventListener('focus', read);
    return () => { cancelled = true; window.removeEventListener('focus', read); };
  }, [active, owner, projectId, scope, store]);

  // Project presence, not a truthy field or merged default, decides whether global preferences apply.
  const saved = project?.status === 'ready' ? (project.present ? project : global) : project;
  const raw = saved?.status === 'ready' ? saved.value : undefined;
  const savedCount: SavedEditCount = saved?.status !== 'ready' || (saved.present && !raw)
    ? { kind: 'unavailable' }
    : raw && Object.prototype.hasOwnProperty.call(raw, 'numGenerations')
      ? { kind: 'present', count: raw.numGenerations } : { kind: 'absent' };
  const selected = resolvePublishedEditCount({ projectId: projectId ?? '', realmId: owner?.realm_id ?? '' }, savedCount,
    history?.scope === scope ? history.value : { kind: 'unavailable' });
  const lastUsed = useMemo(() => active ? withCurrentVideoEditSubMode({
    ...DEFAULT_LAST_USED,
    ...raw,
    numGenerations: selected.kind === 'published' || selected.kind === 'saved' ? selected.count : DEFAULT_LAST_USED.numGenerations,
    ...(pending?.scope === scope ? pending.updates : {}),
  }) : DEFAULT_LAST_USED, [active, raw, selected.kind, 'count' in selected ? selected.count : undefined, pending, scope]);

  const persistUpdates = useCallback((updates: Partial<LastUsedEditSettings>): boolean => {
    if (!active || !owner || !sameSettingsAuthority(owner, store.getAuthority())) return false;
    const project = store.readSetting(projectRef);
    const global = store.readSetting(globalRef);
    // Do not turn failed/unfinished reads into an empty preference record.
    if (project.status !== 'ready' || (!project.present && global.status !== 'ready')) return false;
    const original = project.present ? project.value : global.value;
    store.setForAuthority(projectRef, { ...original, ...updates }, owner);
    // Keep the historical global fallback in step with the explicit saved choices,
    // without materializing defaults or the count derived from a publication.
    if (global.status === 'ready') store.setForAuthority(globalRef, { ...original, ...updates }, owner);
    return true;
  }, [active, globalRef, owner, projectRef, store]);
  const updateLastUsed = useCallback((updates: Partial<LastUsedEditSettings>) => {
    if (!active || !owner || !sameSettingsAuthority(owner, store.getAuthority())) return;
    if (!persistUpdates(updates)) {
      setPending(current => ({ scope, updates: { ...(current?.scope === scope ? current.updates : {}), ...updates } }));
    }
  }, [active, owner, persistUpdates, scope, store]);
  useEffect(() => {
    if (pending?.scope === scope && persistUpdates(pending.updates)) setPending(null);
  }, [pending, scope, persistUpdates, project?.status, global?.status]);

  return useMemo(() => ({ lastUsed, updateLastUsed,
    isLoading: active && (project?.status === 'loading' || global?.status === 'loading'),
  }), [active, global?.status, lastUsed, project?.status, updateLastUsed]);
}
