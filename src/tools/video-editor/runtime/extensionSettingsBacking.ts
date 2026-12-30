import type { ExtensionSettingsBacking } from '@/sdk/extensionSettingsService';
import { sha256Hex } from '@/shared/lib/sha256';
import { runtimeKeyPart } from '@/shared/settings/defineSetting';
import { getSettingsStore } from '@/shared/settings/instance';
import type { GroupRef, SettingRef } from '@/shared/settings/settingsStore';

/** The Runtime app-state keys are at most 64 characters; `ext.cfg.` + readable part + `.` + 32 hex digits fits. */
const SLUG_LENGTH = 20;

/**
 * The Runtime app-state key holding one extension's settings: `ext.cfg.<readable part>.<digest of the exact id>`.
 * The digest covers the whole id as written, so ids differing in case, or only after the readable part is cut short,
 * never share a record; `ext.cfg.` is reserved for these records and cannot meet the central `ext.state.*` keys.
 */
export function extensionSettingsGroup(extensionId: string): string {
  const slug = runtimeKeyPart(extensionId).replace(/^[^a-z0-9]+/, '').slice(0, SLUG_LENGTH).replace(/[^a-z0-9]+$/, '') || 'x';
  return `ext.cfg.${slug}.${sha256Hex(extensionId).slice(0, 32)}`;
}

/**
 * The record older releases used for an extension's settings (`ext.<id>` made key-safe), when that name was the id's
 * own: other ids that were lowercased or cut short shared such a record, and central `ext.state.*` keys and this
 * namespace are not settings, so none of those are carried over.
 */
function legacyExtensionSettingsGroup(extensionId: string): string | undefined {
  if (extensionId !== runtimeKeyPart(extensionId) || extensionId.length > 60) return undefined;
  if (/^(state|cfg)(\.|$)/.test(extensionId) || !/^[a-z0-9]/.test(extensionId)) return undefined;
  return `ext.${extensionId}`;
}

/** Extension settings are private to the Runtime user: every read and write names the verified owner. */
function extensionGroupRef(extensionId: string): GroupRef {
  return { group: extensionSettingsGroup(extensionId), ownerBound: true, migrateFrom: legacyExtensionSettingsGroup(extensionId) };
}

/**
 * Reads an extension's settings record from the Runtime for the verified owner. False when the owner could not be
 * verified or the record could not be read.
 */
export function loadExtensionSettings(extensionId: string): Promise<boolean> {
  return getSettingsStore().loadGroup(extensionGroupRef(extensionId));
}

/**
 * Erases an extension's settings record in the Runtime for the verified owner. Resolves only once the Runtime has
 * acknowledged the empty record; rejects when it could not be read or written, or the owner changed meanwhile.
 */
export function clearExtensionSettingsRecord(extensionId: string): Promise<void> {
  return getSettingsStore().clearGroup(extensionGroupRef(extensionId));
}

/**
 * An extension's settings kept in the Runtime per user (`ext.cfg.…`) through the settings store, under the verified
 * owner. Until the owner is verified nothing is read, and a write reports that it was not stored. Browser keys an
 * older release kept under `astrid.ext.<id>.*` are not adopted: nothing records whose they are.
 */
export function createRuntimeSettingsBacking(extensionId: string): ExtensionSettingsBacking {
  const store = getSettingsStore();
  const groupRef = extensionGroupRef(extensionId);
  const refs = new Map<string, SettingRef>();
  const refFor = (key: string): SettingRef => {
    let ref = refs.get(key);
    if (!ref) {
      ref = { ...groupRef, field: key, default: undefined, validate: () => true };
      refs.set(key, ref);
    }
    return ref;
  };
  return {
    get: (key) => store.get(refFor(key)),
    set(key, value) {
      if (!store.getAuthority()) return false;
      store.set(refFor(key), value);
      return true;
    },
    remove(key) {
      if (!store.getAuthority()) return false;
      store.remove(refFor(key));
      return true;
    },
    keys: () => store.fields(groupRef),
    subscribe: (listener) => store.subscribeGroup(groupRef, listener),
  };
}
