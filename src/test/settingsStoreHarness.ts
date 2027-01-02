import { setSettingsStoreForTests } from '@/shared/settings/instance';
import { SettingsStore, type AppStateApi, type AppStateRecord } from '@/shared/settings/settingsStore';
import { sameSettingsAuthority, type SettingRef } from '@/shared/settings/settingsStore';
import type { AppStateAuthority } from '@/integrations/runtime/generated';
import type { PublishedGenerationHistory } from '@/integrations/runtime/client';

/** An in-memory stand-in for the Runtime's per-user app-state, with the real version and 409 rules. */
export function createFakeAppStateApi() {
  const records = new Map<string, AppStateRecord>();
  const calls: Array<{ op: 'get' | 'put'; key: string; content?: Record<string, unknown>; expectedVersion?: number }> = [];
  const state = { unreachable: false };

  const api: AppStateApi = {
    async get(key) {
      calls.push({ op: 'get', key });
      if (state.unreachable) throw new Error('Runtime unreachable');
      const record = records.get(key) ?? { version: 0, content: null };
      return structuredClone(record);
    },
    async put(key, content, expectedVersion) {
      calls.push({ op: 'put', key, content: structuredClone(content), expectedVersion });
      if (state.unreachable) throw new Error('Runtime unreachable');
      const current = records.get(key)?.version ?? 0;
      if (expectedVersion !== current) throw Object.assign(new Error('app-state version conflict'), { status: 409 });
      const next = { version: current + 1, content: structuredClone(content) };
      records.set(key, next);
      return structuredClone(next);
    },
  };

  return {
    api,
    calls,
    /** Make every call fail like an unreachable Runtime (or work again). */
    setUnreachable(value: boolean) { state.unreachable = value; },
    /** What the Runtime holds for a key. */
    record(key: string): AppStateRecord { return structuredClone(records.get(key) ?? { version: 0, content: null }); },
    /** Another tab or machine writes: the version moves and the content is replaced. */
    writeElsewhere(key: string, content: Record<string, unknown>) {
      records.set(key, { version: (records.get(key)?.version ?? 0) + 1, content: structuredClone(content) });
    },
    puts() { return calls.filter((call) => call.op === 'put'); },
  };
}

export type FakeAppStateApi = ReturnType<typeof createFakeAppStateApi>;

/** Installs a fresh settings store on a fake Runtime for one test (the global setup resets it afterwards). */
export function installTestSettingsStore(fake: FakeAppStateApi = createFakeAppStateApi()) {
  const store = new SettingsStore({ api: fake.api, storage: window.localStorage });
  setSettingsStoreForTests(store);
  return { store, fake };
}

export type OwnedSettingsHarness = ReturnType<typeof createOwnedSettingsHarness>;

/** Conditional receiver for the migrated settings consumers; an omitted condition is deliberately refused. */
export function createOwnedSettingsHarness() {
  let owner: AppStateAuthority = { actor_id: 'actor-a', realm_id: 'realm-a', runtime_instance_id: 'runtime-a', runtime_session_id: 'boot-a' };
  let unreachable = false;
  let historyUnavailable = false;
  let putFailure: Error | null = null;
  let afterGet: ((key: string) => void) | null = null;
  const records = new Map<string, AppStateRecord>();
  const histories = new Map<string, PublishedGenerationHistory['entries']>();
  const calls: Array<{ op: string; key: string; authority: AppStateAuthority; content?: Record<string, unknown> }> = [];
  const ownerKey = (key: string) => JSON.stringify([owner.realm_id, owner.actor_id, key]);
  const projectKey = (id: string) => JSON.stringify([owner.realm_id, 'project', id]);
  const check = (authority?: AppStateAuthority) => {
    if (!sameSettingsAuthority(owner, authority ?? null)) throw Object.assign(new Error('Settings authority mismatch'), {
      status: 409, details: { reason: 'app_state_authority_mismatch' },
    });
  };
  const get = (key: string) => structuredClone(records.get(key) ?? { version: 0, content: null });
  const put = (key: string, content: Record<string, unknown>, version: number) => {
    const previous = get(key);
    if (previous.version !== version) throw Object.assign(new Error('Version conflict'), { status: 409 });
    const next = { version: version + 1, content: structuredClone(content) };
    records.set(key, next);
    return structuredClone(next);
  };
  const api: AppStateApi = {
    authority: async () => ({ ...owner }),
    async get(key, authority) {
      check(authority);
      calls.push({ op: 'get', key, authority: { ...authority! } });
      if (unreachable) throw new Error('Settings unavailable');
      const record = get(ownerKey(key));
      afterGet?.(key);
      return record;
    },
    async put(key, content, version, authority) {
      check(authority);
      calls.push({ op: 'put', key, authority: { ...authority! }, content: structuredClone(content) });
      if (unreachable) throw new Error('Settings unavailable');
      if (putFailure) throw putFailure;
      return put(ownerKey(key), content, version);
    },
    async getProjectSettings(projectId, authority) {
      check(authority);
      calls.push({ op: 'get-project', key: projectId, authority: { ...authority } });
      if (unreachable) throw new Error('Project settings unavailable');
      return get(projectKey(projectId));
    },
    async putProjectSettings(projectId, content, version, authority) {
      check(authority);
      calls.push({ op: 'put-project', key: projectId, authority: { ...authority }, content: structuredClone(content) });
      return put(projectKey(projectId), content, version);
    },
    async history(projectId, authority) {
      check(authority);
      calls.push({ op: 'history', key: projectId, authority: { ...authority } });
      if (historyUnavailable) throw new Error('History unavailable');
      return { authority: { ...authority }, project: { project_id: projectId, realm_id: owner.realm_id,
        slug: projectId, name: projectId, metadata: {}, version: 1, created_at: '', updated_at: '' },
      entries: structuredClone(histories.get(projectId) ?? []) };
    },
  };
  return {
    api, calls,
    owner: () => ({ ...owner }),
    setOwner: (next: AppStateAuthority) => { owner = { ...next }; },
    setUnreachable: (next: boolean) => { unreachable = next; },
    /** Every write is refused with this error until it is cleared (null). */
    setPutFailure: (next: Error | null) => { putFailure = next; },
    /** Runs after each owner-record read has been answered (a test changes the world mid-operation). */
    setAfterGet: (next: ((key: string) => void) | null) => { afterGet = next; },
    /** Another device writes the owner's record. */
    writeElsewhere(key: string, content: Record<string, unknown>) {
      const previous = get(ownerKey(key));
      records.set(ownerKey(key), { version: previous.version + 1, content: structuredClone(content) });
    },
    setHistoryUnavailable: (next: boolean) => { historyUnavailable = next; },
    setHistory: (projectId: string, entries: PublishedGenerationHistory['entries']) => { histories.set(projectId, entries); },
    seed<T>(ref: SettingRef<T>, value: T) {
      const key = ref.scope === 'project' ? projectKey(ref.scopeId!) : ownerKey(ref.group);
      const previous = get(key);
      records.set(key, { version: previous.version + 1, content: { ...previous.content, [ref.field]: structuredClone(value) } });
    },
    record(ref: SettingRef) { return get(ref.scope === 'project' ? projectKey(ref.scopeId!) : ownerKey(ref.group)); },
  };
}

/**
 * Installs a settings store whose Runtime owner is already verified, for suites whose subject is not settings but which
 * use owner-bound ones (extension settings). Resolves once owner-bound reads and writes work synchronously.
 */
export async function installOwnedTestSettingsStore() {
  const fake = createOwnedSettingsHarness();
  const store = new SettingsStore({ api: fake.api, storage: window.localStorage });
  setSettingsStoreForTests(store);
  await store.loadGroup({ group: 'ui.test-owner', ownerBound: true });
  return { store, fake };
}
