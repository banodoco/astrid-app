import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createOwnedSettingsHarness, type OwnedSettingsHarness } from '@/test/settingsStoreHarness';
import { SettingsStore, type AppStateApi, type GroupRef, type SettingRef } from './settingsStore';

const GROUP = 'ext.cfg.reset.fixture';
const groupRef: GroupRef = { group: GROUP, ownerBound: true };
const fieldRef = (field: string): SettingRef<unknown> => ({ ...groupRef, field, default: undefined, validate: () => true });

let fake: OwnedSettingsHarness;
let stores: SettingsStore[] = [];

function newStore(api: AppStateApi = fake.api): SettingsStore {
  const store = new SettingsStore({ api, storage: window.localStorage });
  stores.push(store);
  return store;
}

beforeEach(() => {
  localStorage.clear();
  fake = createOwnedSettingsHarness();
  stores = [];
});

afterEach(() => { for (const store of stores) store.dispose(); });

/** An api whose reads can be held back and released one by one. */
function holdingApi() {
  const held: Array<{ key: string; release: () => void }> = [];
  let holding = false;
  const api: AppStateApi = {
    ...fake.api,
    async get(key, authority) {
      // The read is answered with what the Runtime holds *now*, then delivered late: a stale answer.
      const answer = await fake.api.get(key, authority);
      if (!holding) return answer;
      await new Promise<void>((resolve) => held.push({ key, release: resolve }));
      return answer;
    },
  };
  return { api, held, hold: (value: boolean) => { holding = value; } };
}

/** Lets every promise continuation already queued run (no wall-clock wait). */
async function tick(): Promise<void> {
  for (let turn = 0; turn < 50; turn += 1) await Promise.resolve();
}

/** What a fresh store (a reload) sees for the group, after its own refresh. */
async function reloaded(): Promise<{ fields: string[]; value: unknown }> {
  const store = newStore();
  await store.loadGroup(groupRef);
  await store.refresh();
  return { fields: store.fields(groupRef).sort(), value: store.get(fieldRef('theme')) };
}

describe('resetting an owner-bound group', () => {
  it('establishes a versioned empty record when the group was absent, before it resolves', async () => {
    const store = newStore();
    expect(fake.record(fieldRef('theme'))).toEqual({ version: 0, content: null });

    await store.clearGroup(groupRef);

    // The Runtime acknowledged an explicit empty record under the owner: nothing is left to infer from absence.
    expect(fake.record(fieldRef('theme'))).toEqual({ version: 1, content: {} });
    const puts = fake.calls.filter((call) => call.op === 'put');
    expect(puts).toHaveLength(1);
    expect(puts[0]).toMatchObject({ key: GROUP, content: {}, authority: fake.owner() });

    await store.refresh();
    expect(store.fields(groupRef)).toEqual([]);
    expect(await reloaded()).toEqual({ fields: [], value: undefined });
  });

  it('still writes the empty record when the group already holds an empty one', async () => {
    fake.writeElsewhere(GROUP, {});
    const before = fake.record(fieldRef('theme')).version;
    await newStore().clearGroup(groupRef);
    expect(fake.record(fieldRef('theme'))).toEqual({ version: before + 1, content: {} });
  });

  it('erases a write another device makes right after an empty read', async () => {
    const store = newStore();
    let injected = false;
    fake.setAfterGet((key) => {
      if (key === GROUP && !injected) { injected = true; fake.writeElsewhere(GROUP, { remote: 1 }); }
    });

    await store.clearGroup(groupRef);

    fake.setAfterGet(null);
    expect(injected).toBe(true);
    expect(fake.record(fieldRef('remote')).content).toEqual({});
    await store.refresh();
    expect(store.fields(groupRef)).toEqual([]);
    expect(await reloaded()).toEqual({ fields: [], value: undefined });
  });

  it('is not undone by a read that began before the reset and answers after it started', async () => {
    fake.writeElsewhere(GROUP, { theme: 'dark' });
    const { api, held, hold } = holdingApi();
    const store = newStore(api);
    await store.loadGroup({ group: 'ui.test-owner', ownerBound: true });
    hold(true);
    // The first read of the group starts, holding the Runtime's old record.
    expect(store.get(fieldRef('theme'))).toBeUndefined();
    await tick();
    expect(held.map((item) => item.key)).toEqual([GROUP]);
    hold(false);

    let done = false;
    const reset = store.clearGroup(groupRef).then(() => { done = true; });
    await tick();
    // The reset waits for the read already in flight rather than racing it.
    expect(done).toBe(false);
    held[0]!.release();
    await reset;

    expect(fake.record(fieldRef('theme')).content).toEqual({});
    expect(store.get(fieldRef('theme'))).toBeUndefined();
    await store.refresh();
    expect(store.get(fieldRef('theme'))).toBeUndefined();
    expect(store.fields(groupRef)).toEqual([]);
    expect(await reloaded()).toEqual({ fields: [], value: undefined });
  });

  it('keeps reads begun during the reset from bringing the old record back', async () => {
    fake.writeElsewhere(GROUP, { theme: 'dark' });
    const store = newStore();
    await store.loadGroup(groupRef);
    // A focus refresh and a first read both start while the reset's own read and write are in flight.
    fake.setAfterGet((key) => { if (key === GROUP) { void store.refresh(); void store.loadGroup(groupRef); } });
    await store.clearGroup(groupRef);
    fake.setAfterGet(null);
    await tick();
    await store.refresh();
    expect(fake.record(fieldRef('theme')).content).toEqual({});
    expect(store.get(fieldRef('theme'))).toBeUndefined();
    expect(await reloaded()).toEqual({ fields: [], value: undefined });
  });

  it('waits for a write in flight and then erases it too', async () => {
    const store = newStore();
    await store.loadGroup(groupRef);
    store.set(fieldRef('theme'), 'dark');
    const write = store.flush();
    const reset = store.clearGroup(groupRef);
    await Promise.all([write, reset]);
    expect(fake.record(fieldRef('theme')).content).toEqual({});
    expect(store.get(fieldRef('theme'))).toBeUndefined();
    expect(await reloaded()).toEqual({ fields: [], value: undefined });
  });

  it('writes nothing for a replacement owner and keeps the old owner\'s record when the owner changes during the reset', async () => {
    fake.writeElsewhere(GROUP, { theme: 'dark' });
    const store = newStore();
    await store.loadGroup(groupRef);
    const original = fake.owner();
    fake.setAfterGet((key) => { if (key === GROUP) fake.setOwner({ ...original, actor_id: 'actor-b' }); });
    await expect(store.clearGroup(groupRef)).rejects.toThrow();
    fake.setAfterGet(null);
    expect(fake.calls.filter((call) => call.op === 'put')).toEqual([]);
    fake.setOwner(original);
    expect(fake.record(fieldRef('theme')).content).toEqual({ theme: 'dark' });
  });

  it('a delete made before the first read stays deleted after a refresh and after the store is rebuilt', async () => {
    fake.writeElsewhere(GROUP, { theme: 'dark', size: 3 });
    const store = newStore();
    await store.loadGroup({ group: 'ui.test-owner', ownerBound: true });
    store.remove(fieldRef('theme'));
    await store.flush();
    await store.refresh();
    expect(fake.record(fieldRef('theme')).content).toEqual({ size: 3 });
    expect(store.get(fieldRef('theme'))).toBeUndefined();
    expect((await reloaded()).fields).toEqual(['size']);

    // Deleting a field the Runtime never held is not undone by a later read either.
    store.remove(fieldRef('never-there'));
    await store.flush();
    await store.refresh();
    expect(store.fields(groupRef)).toEqual(['size']);
  });
});
