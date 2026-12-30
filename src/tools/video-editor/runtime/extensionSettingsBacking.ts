import { getSettingsPrefix, type ExtensionSettingsBacking } from '@/sdk/extensionSettingsService';
import { runtimeKeyPart } from '@/shared/settings/defineSetting';
import { getSettingsStore } from '@/shared/settings/instance';
import type { GroupRef, SettingRef } from '@/shared/settings/settingsStore';

/** The Runtime app-state key holding one extension's settings: `ext.<id>` with the id made key-safe. */
export function extensionSettingsGroup(extensionId: string): string {
  return `ext.${runtimeKeyPart(extensionId)}`.slice(0, 64);
}

/** Extension settings are private to the Runtime user: every read and write names the verified owner. */
function extensionGroupRef(extensionId: string): GroupRef {
  return { group: extensionSettingsGroup(extensionId), ownerBound: true };
}

/**
 * Reads an extension's settings record from the Runtime for the verified owner. False when the owner could not be
 * verified or the record could not be read, so a caller about to erase settings can refuse instead of skipping them.
 */
export function loadExtensionSettings(extensionId: string): Promise<boolean> {
  return getSettingsStore().loadGroup(extensionGroupRef(extensionId));
}

/**
 * An extension's settings kept in the Runtime per user (`ext.<extension>`) through the settings store, under the
 * verified owner. Until the owner is verified nothing is read, and a write reports that it was not stored. Values an
 * older browser kept under `astrid.ext.<id>.*` localStorage keys are imported once into the owner's record.
 */
export function createRuntimeSettingsBacking(extensionId: string): ExtensionSettingsBacking {
  const store = getSettingsStore();
  const groupRef = extensionGroupRef(extensionId);
  store.importLegacyPrefix(groupRef, getSettingsPrefix(extensionId));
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
