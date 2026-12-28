import type { ActiveLora } from '@/domains/lora/types/lora';
import { normalizeAndPresentError } from '@/shared/lib/errorHandling/runtimeError';
import { getSettingsStore } from '@/shared/settings/instance';
import type { SettingRef } from '@/shared/settings/settingsStore';
import { toObjectRecord } from '@/shared/lib/jsonRecord';

export type LastEditedLoraValue = ActiveLora | null | undefined;

function asString(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined;
}

function asNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined;
}

function asBoolean(value: unknown): boolean | undefined {
  return typeof value === 'boolean' ? value : undefined;
}

function normalizeLastEditedLora(value: unknown): LastEditedLoraValue {
  if (value === null) {
    return null;
  }

  const record = toObjectRecord(value);
  if (!record) {
    return undefined;
  }

  const id = asString(record.id);
  const name = asString(record.name);
  const path = asString(record.path);
  const strength = asNumber(record.strength);
  if (!id || !name || !path || strength === undefined) {
    return undefined;
  }

  return {
    id,
    name,
    path,
    strength,
    ...(asString(record.previewImageUrl) ? { previewImageUrl: asString(record.previewImageUrl) } : {}),
    ...(asString(record.trigger_word) ? { trigger_word: asString(record.trigger_word) } : {}),
    ...(asString(record.lowNoisePath) ? { lowNoisePath: asString(record.lowNoisePath) } : {}),
    ...(asBoolean(record.isMultiStage) !== undefined ? { isMultiStage: asBoolean(record.isMultiStage) } : {}),
  };
}

export function lastEditedLoraRef(projectId: string): SettingRef<LastEditedLoraValue> {
  return { group: `preferences:${JSON.stringify(['last-edited-lora', projectId])}`, field: 'lora',
    default: undefined, ownerBound: true, validate: value => normalizeLastEditedLora(value) !== undefined };
}

export function writeLastEditedLora(
  projectId: string | null | undefined,
  lora: ActiveLora | null,
): void {
  if (!projectId) {
    return;
  }

  const store = getSettingsStore();
  const ref = lastEditedLoraRef(projectId);
  const owner = store.getAuthority();
  if (!owner) return; // A choice made without a verified owner cannot be assigned to a later actor.
  store.setForAuthority(ref, lora, owner);
}

/** Compatibility name for existing callers; the value now comes only from the settings store. */
export function readLastEditedLoraFromLocalStorage(
  projectId: string | null | undefined,
): LastEditedLoraValue {
  if (!projectId) {
    return undefined;
  }

  return normalizeLastEditedLora(getSettingsStore().get(lastEditedLoraRef(projectId)));
}

export async function readLastEditedLora(projectId: string): Promise<LastEditedLoraValue> {
  try {
    const saved = await getSettingsStore().loadSetting(lastEditedLoraRef(projectId));
    return saved.status === 'ready' ? normalizeLastEditedLora(saved.value) : undefined;
  } catch (error) {
    normalizeAndPresentError(error, { context: 'lastEditedLora.readSettings', showToast: false });
    return undefined;
  }
}
