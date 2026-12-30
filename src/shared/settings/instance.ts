import { isDocumentNavigating, registerNavigationOwner } from '@/shared/lib/navigation/documentNavigation';
import { SettingsStore, type AppStateApi } from './settingsStore';
import type { RuntimeAppStateApi } from './runtimeAppStateApi';

/** Unit tests run without a Runtime: every read is "unreachable" until a test installs its own store. */
const unreachableApi: AppStateApi = {
  get: () => Promise.reject(new Error('no Runtime in tests')),
  put: () => Promise.reject(new Error('no Runtime in tests')),
};

/** The Runtime client loads on first use, so importing the store stays cheap. */
let runtimeApi: Promise<RuntimeAppStateApi> | null = null;
const lazyRuntimeApi: RuntimeAppStateApi = {
  async authority() {
    runtimeApi ??= import('./runtimeAppStateApi').then((module) => module.createRuntimeAppStateApi());
    return (await runtimeApi).authority!();
  },
  async get(key, expectedAuthority) {
    const authority = expectedAuthority === undefined ? undefined : Object.freeze({ ...expectedAuthority });
    runtimeApi ??= import('./runtimeAppStateApi').then((module) => module.createRuntimeAppStateApi());
    return (await runtimeApi).get(key, authority);
  },
  async put(key, content, expectedVersion, expectedAuthority) {
    // Preserve the supplied condition across the first lazy import as well.
    const authority = expectedAuthority === undefined ? undefined : Object.freeze({ ...expectedAuthority });
    runtimeApi ??= import('./runtimeAppStateApi').then((module) => module.createRuntimeAppStateApi());
    return (await runtimeApi).put(key, content, expectedVersion, authority);
  },
  async getProjectSettings(projectId, expectedAuthority) {
    const authority = Object.freeze({ ...expectedAuthority });
    runtimeApi ??= import('./runtimeAppStateApi').then((module) => module.createRuntimeAppStateApi());
    return (await runtimeApi).getProjectSettings!(projectId, authority);
  },
  async putProjectSettings(projectId, content, version, expectedAuthority) {
    const authority = Object.freeze({ ...expectedAuthority });
    runtimeApi ??= import('./runtimeAppStateApi').then((module) => module.createRuntimeAppStateApi());
    return (await runtimeApi).putProjectSettings!(projectId, content, version, authority);
  },
  async history(projectId, expectedAuthority) {
    const authority = Object.freeze({ ...expectedAuthority });
    runtimeApi ??= import('./runtimeAppStateApi').then((module) => module.createRuntimeAppStateApi());
    return (await runtimeApi).history!(projectId, authority);
  },
};

let store: SettingsStore | null = null;

/** The one settings store of this page. */
export function getSettingsStore(): SettingsStore {
  // In the app the store stays off the Runtime until the connection provider says it answered.
  if (!store) {
    if (import.meta.env.MODE === 'test') store = new SettingsStore({ api: unreachableApi });
    else {
      const created = new SettingsStore({ api: lazyRuntimeApi, connected: false, isNavigating: isDocumentNavigating });
      // Before the page navigates away its settings are sent and acknowledged, instead of being sent as it unloads.
      registerNavigationOwner({ label: 'settings', prepare: () => created.flush(), release: () => { void created.refresh(); } });
      store = created;
    }
  }
  return store;
}

/** Replaces the process-wide store, or clears it so the next use makes a fresh one (tests). */
export function setSettingsStoreForTests(next: SettingsStore | null): void {
  store?.dispose();
  store = next;
}
