import { beforeEach, describe, expect, it } from 'vitest';
import { createExtensionSettingsService } from '@/sdk/extensionSettingsService';
import type { ExtensionManifest } from '@/sdk/manifest';
import { setSettingsStoreForTests } from '@/shared/settings/instance';
import { SettingsStore, type SettingRef } from '@/shared/settings/settingsStore';
import { createOwnedSettingsHarness } from '@/test/settingsStoreHarness';
import { clearExtensionSettings } from './diagnosticCollectionSync';
import { createRuntimeSettingsBacking, extensionSettingsGroup, loadExtensionSettings } from './extensionSettingsBacking';

const manifest = { id: 'acme.tool', settingsDefaults: { theme: 'light' } } as unknown as ExtensionManifest;
const ownerB = { actor_id: 'actor-b', realm_id: 'realm-a', runtime_instance_id: 'runtime-a', runtime_session_id: 'boot-a' };
const fieldIn = (group: string, name: string): SettingRef => ({ group, field: name, default: undefined, validate: () => true, ownerBound: true });
const field = (name: string): SettingRef => fieldIn(extensionSettingsGroup('acme.tool'), name);

let fake: ReturnType<typeof createOwnedSettingsHarness>;
let store: SettingsStore;

beforeEach(() => {
  localStorage.clear();
  fake = createOwnedSettingsHarness();
  store = new SettingsStore({ api: fake.api, storage: window.localStorage });
  setSettingsStoreForTests(store);
});

/** Lets the owner be verified and the extension record be read, so the synchronous backing can answer. */
async function settle(extensionId = 'acme.tool') {
  await loadExtensionSettings(extensionId);
}

describe('extension settings in the Runtime', () => {
  it('names each extension a Runtime-valid key in a reserved namespace that no other id or central state can reach', () => {
    const ids = ['Foo.Bar', 'foo.bar', 'state.settings', 'state.enablement', `${'long-prefix.'.repeat(8)}one`, `${'long-prefix.'.repeat(8)}two`,
      'x'.repeat(100), 'x'.repeat(101), 'Acme Tool/Pro', 'acme-tool-pro', 'a', 'A'];
    const keys = ids.map(extensionSettingsGroup);
    expect(new Set(keys).size).toBe(ids.length);
    for (const key of keys) {
      expect(key).toMatch(/^[a-z0-9][a-z0-9._-]{0,63}$/);
      expect(key.startsWith('ext.cfg.')).toBe(true);
      expect(key.startsWith('ext.state.')).toBe(false);
    }
    expect(extensionSettingsGroup('acme.tool')).toBe(extensionSettingsGroup('acme.tool'));
  });

  it('keeps case-distinct, long-prefix and state.settings extensions in independent records', async () => {
    const central = 'ext.state.settings';
    fake.seed(fieldIn(central, 'value'), '{"central":true}');
    const make = (id: string) => createRuntimeSettingsBacking(id);
    const ids = ['Foo.Bar', 'foo.bar', 'state.settings', `${'p'.repeat(70)}.one`, `${'p'.repeat(70)}.two`];
    const backings = ids.map(make);
    await Promise.all(ids.map((id) => settle(id)));
    backings.forEach((backing, index) => backing.set('v', index));
    await store.flush();
    await store.flush();
    backings.forEach((backing, index) => expect(backing.get('v')).toBe(index));
    ids.forEach((id, index) => expect(fake.record(fieldIn(extensionSettingsGroup(id), 'v')).content).toEqual({ v: index }));
    expect(fake.record(fieldIn(central, 'value')).content).toEqual({ value: '{"central":true}' });
  });

  it('saves a setting under the verified owner and reads it back through the service', async () => {
    const { service } = createExtensionSettingsService('acme.tool', manifest, { backing: createRuntimeSettingsBacking('acme.tool') });
    await settle();

    service.set('theme', 'dark');
    expect(service.get('theme')).toBe('dark');
    expect(service.keys()).toContain('theme');
    await store.flush();
    await store.flush();

    expect(fake.record(field('theme')).content).toEqual({ theme: 'dark' });
    const puts = fake.calls.filter((call) => call.op === 'put');
    expect(puts).toHaveLength(1);
    expect(puts[0]).toMatchObject({ key: extensionSettingsGroup('acme.tool'), authority: fake.owner() });
  });

  it('refuses a write before the owner is verified instead of sending it unconditioned', async () => {
    const backing = createRuntimeSettingsBacking('acme.tool');
    expect(backing.set('theme', 'dark')).toBe(false);
    expect(backing.remove('theme')).toBe(false);
    expect(backing.keys()).toEqual([]);
    await settle();
    expect(backing.set('theme', 'dark')).toBe(true);
    await store.flush();
    await store.flush();
    expect(fake.calls.filter((call) => call.op === 'put').every((call) => call.authority.actor_id === fake.owner().actor_id)).toBe(true);
  });

  it('get, keys and set all act on the same owner record', async () => {
    fake.seed(field('theme'), 'dark');
    fake.seed(field('size'), 3);
    const backing = createRuntimeSettingsBacking('acme.tool');
    await settle();

    expect(backing.get('theme')).toBe('dark');
    expect([...backing.keys()].sort()).toEqual(['size', 'theme']);
    backing.set('extra', 1);
    expect([...backing.keys()].sort()).toEqual(['extra', 'size', 'theme']);
    expect(fake.calls.every((call) => call.authority.realm_id === fake.owner().realm_id)).toBe(true);
  });

  it('never adopts unowned astrid.ext.<id>.* browser keys: another actor in the same browser sees none of them', async () => {
    localStorage.setItem('astrid.ext.acme.tool.theme', JSON.stringify('dark'));
    const unowned = () => Object.entries({ ...localStorage }).filter(([key]) => key.startsWith('astrid.ext.'));
    const before = unowned();
    const backing = createRuntimeSettingsBacking('acme.tool');
    await settle();
    expect(backing.get('theme')).toBeUndefined();
    expect(backing.keys()).toEqual([]);
    await store.flush();
    await store.flush();
    expect(fake.calls.filter((call) => call.op === 'put')).toEqual([]);
    expect(unowned()).toEqual(before);
  });

  it('actor B in actor A\'s browser gets nothing derived from A across realms and an interrupted first flush', async () => {
    // A used the extension before this release: values sit in unowned browser keys. A's session starts a first flush
    // (the Runtime is unreachable) and the tab is left; B then connects in a different realm in the same browser.
    localStorage.setItem('astrid.ext.acme.tool.theme', JSON.stringify('dark'));
    const backingA = createRuntimeSettingsBacking('acme.tool');
    fake.setUnreachable(true);
    await loadExtensionSettings('acme.tool');
    backingA.set('size', 3);
    await store.flush();
    store.dispose();

    fake.setUnreachable(false);
    fake.setOwner({ ...ownerB, realm_id: 'realm-b' });
    store = new SettingsStore({ api: fake.api, storage: window.localStorage });
    setSettingsStoreForTests(store);
    const backingB = createRuntimeSettingsBacking('acme.tool');
    await settle();
    expect(backingB.get('theme')).toBeUndefined();
    expect(backingB.keys()).toEqual([]);
    await store.flush();
    await store.flush();
    expect(fake.calls.filter((call) => call.op === 'put').every((call) => call.authority.actor_id === 'actor-b'
      && !JSON.stringify(call.content).includes('dark'))).toBe(true);
    expect(fake.calls.filter((call) => call.op === 'put' && 'theme' in (call.content ?? {}))).toEqual([]);
    expect(localStorage.getItem('astrid.ext.acme.tool.theme')).toBe(JSON.stringify('dark'));
  });

  /** The Runtime never reads, writes or lists an older shared `ext.<id>` record on an extension's behalf. */
  const untouchedLegacy = (legacyGroup: string, content: Record<string, unknown>, claimants: string[]) => {
    const legacyKey = fieldIn(legacyGroup, 'secret');
    const before = fake.record(legacyKey);
    expect(before.content).toEqual(content);
    return async () => {
      const backings = claimants.map((id) => createRuntimeSettingsBacking(id));
      await Promise.all(claimants.map((id) => settle(id)));
      for (const backing of backings) {
        expect(backing.get('secret')).toBeUndefined();
        expect(backing.keys()).toEqual([]);
      }
      claimants.forEach((id) => backings[claimants.indexOf(id)]!.set('mine', id));
      await store.flush();
      await store.flush();
      await store.refresh();
      // Neither a first load, a refresh, nor a write touched the old record.
      expect(fake.calls.filter((call) => call.key === legacyGroup)).toEqual([]);
      expect(fake.record(legacyKey)).toEqual(before);
      for (const id of claimants) expect(fake.record(fieldIn(extensionSettingsGroup(id), 'mine')).content).toEqual({ mine: id });
    };
  };

  it('does not inherit an earlier record that a case-distinct predecessor wrote: a lowercase claimant, and its own exact id', async () => {
    // `Foo.Bar` (and `FOO.BAR`) were stored as `ext.foo.bar`: the lowercase `foo.bar` cannot show the record was its own.
    fake.seed(fieldIn('ext.foo.bar', 'secret'), 'written-by-Foo.Bar');
    await untouchedLegacy('ext.foo.bar', { secret: 'written-by-Foo.Bar' }, ['foo.bar', 'Foo.Bar', 'FOO.BAR'])();
  });

  it('does not inherit an earlier record cut at 60 characters: a 60-character claimant against a longer predecessor', async () => {
    const claimant = `${'a'.repeat(30)}.${'b'.repeat(29)}`;
    expect(claimant).toHaveLength(60);
    const predecessor = `${claimant}-and-more`;
    // The longer id was cut to the claimant's own name, so the old record is the claimant's name and the predecessor's content.
    fake.seed(fieldIn(`ext.${claimant}`, 'secret'), 'written-by-the-longer-id');
    await untouchedLegacy(`ext.${claimant}`, { secret: 'written-by-the-longer-id' }, [claimant, predecessor])();
  });

  it('does not inherit an earlier record for an unambiguous-looking id either: no id can prove it wrote one', async () => {
    fake.seed(fieldIn('ext.acme.tool', 'secret'), 'old');
    fake.seed(fieldIn('ext.state.settings', 'secret'), 'central');
    await untouchedLegacy('ext.acme.tool', { secret: 'old' }, ['acme.tool', 'state.settings'])();
    expect(fake.record(fieldIn('ext.state.settings', 'secret')).content).toEqual({ secret: 'central' });
  });

  it('a delete made before the first read, with an earlier record present, stays deleted across a refresh and a new store', async () => {
    fake.seed(fieldIn('ext.acme.tool', 'theme'), 'old');
    fake.seed(field('size'), 3);
    fake.seed(field('theme'), 'dark');
    const backing = createRuntimeSettingsBacking('acme.tool');
    await store.loadGroup({ group: 'ui.test-owner', ownerBound: true });
    expect(backing.remove('theme')).toBe(true);
    await store.flush();
    await store.refresh();
    expect(fake.record(field('theme')).content).toEqual({ size: 3 });
    expect(backing.get('theme')).toBeUndefined();

    store.dispose();
    store = new SettingsStore({ api: fake.api, storage: window.localStorage });
    setSettingsStoreForTests(store);
    const again = createRuntimeSettingsBacking('acme.tool');
    await settle();
    await store.refresh();
    expect(again.get('theme')).toBeUndefined();
    expect(again.keys()).toEqual(['size']);
    expect(fake.calls.filter((call) => call.key === 'ext.acme.tool')).toEqual([]);
  });

  it('delete removes the key from the owner record and does not come back from a legacy key', async () => {
    fake.seed(field('theme'), 'dark');
    fake.seed(field('size'), 3);
    const { service } = createExtensionSettingsService('acme.tool', manifest, { backing: createRuntimeSettingsBacking('acme.tool') });
    await settle();

    service.delete('theme');
    await store.flush();
    await store.flush();

    expect(fake.record(field('theme')).content).toEqual({ size: 3 });
    expect(fake.calls.filter((call) => call.op === 'put').every((call) => call.authority.actor_id === fake.owner().actor_id)).toBe(true);
    expect(service.get('theme')).toBe('light');
  });

  it('notifies subscribers when the owner record is first read and when another tab changes it', async () => {
    const { service } = createExtensionSettingsService('acme.tool', manifest, { backing: createRuntimeSettingsBacking('acme.tool') });
    let calls = 0;
    service.subscribe(() => { calls += 1; });
    fake.seed(field('theme'), 'dark');

    await settle();
    expect(service.get('theme')).toBe('dark');
    expect(calls).toBeGreaterThan(0);

    const before = calls;
    fake.seed(field('theme'), 'blue');
    await store.refresh();
    expect(calls).toBe(before + 1);
    expect(service.get('theme')).toBe('blue');
  });

  it('does not notify an extension of another extension\'s group refreshing, and stops after unsubscribe', async () => {
    const a = createRuntimeSettingsBacking('acme.tool');
    const b = createRuntimeSettingsBacking('other.tool');
    await Promise.all([settle('acme.tool'), settle('other.tool')]);
    let aCalls = 0;
    let bCalls = 0;
    const offA = a.subscribe?.(() => { aCalls += 1; });
    b.subscribe?.(() => { bCalls += 1; });

    fake.seed(fieldIn(extensionSettingsGroup('other.tool'), 'x'), 1);
    await store.refresh();
    expect(bCalls).toBe(1);
    expect(aCalls).toBe(0);

    offA?.();
    fake.seed(fieldIn(extensionSettingsGroup('acme.tool'), 'y'), 1);
    await store.refresh();
    expect(aCalls).toBe(0);
  });

  it('tells subscribers when the owner changes', async () => {
    const backing = createRuntimeSettingsBacking('acme.tool');
    fake.seed(field('theme'), 'dark');
    await settle();
    let calls = 0;
    backing.subscribe?.(() => { calls += 1; });
    fake.setOwner({ ...ownerB });
    await store.refresh();
    expect(calls).toBeGreaterThan(0);
  });

  it('a delete made while the group is still being read is applied to the Runtime record, not dropped', async () => {
    fake.seed(field('theme'), 'dark');
    fake.seed(field('size'), 3);
    const backing = createRuntimeSettingsBacking('acme.tool');
    await store.loadGroup({ group: 'ui.test-owner', ownerBound: true });
    expect(backing.remove('theme')).toBe(true);
    await store.flush();
    await settle();
    await store.flush();
    await store.flush();
    expect(fake.record(field('theme')).content).toEqual({ size: 3 });
  });

  it('clearExtensionSettings erases the owner record before it resolves, and a service disposing does not', async () => {
    fake.seed(field('theme'), 'dark');
    const { service, dispose } = createExtensionSettingsService('acme.tool', manifest, { backing: createRuntimeSettingsBacking('acme.tool') });
    await settle();

    dispose();
    await store.flush();
    expect(fake.record(field('theme')).content).toEqual({ theme: 'dark' });
    expect(service.get('theme')).toBe('dark');

    await clearExtensionSettings('acme.tool');
    // No flush needed: the Runtime had already acknowledged the empty record.
    expect(fake.record(field('theme')).content).toEqual({});
    expect(service.get('theme')).toBe('light');
  });

  it('clearExtensionSettings erases keys another device added since this browser last read', async () => {
    fake.seed(field('theme'), 'dark');
    createRuntimeSettingsBacking('acme.tool');
    await settle();
    fake.writeElsewhere(extensionSettingsGroup('acme.tool'), { theme: 'dark', remote: 1 });
    await clearExtensionSettings('acme.tool');
    expect(fake.record(field('theme')).content).toEqual({});
  });

  it('clearExtensionSettings fails loudly rather than skipping settings it could not read', async () => {
    fake.seed(field('theme'), 'dark');
    fake.setUnreachable(true);
    await expect(clearExtensionSettings('acme.tool')).rejects.toThrow('could not be loaded');
    fake.setUnreachable(false);
    expect(fake.record(field('theme')).content).toEqual({ theme: 'dark' });
  });

  it('clearExtensionSettings rejects, with the settings still stored, when the Runtime refuses the erase', async () => {
    fake.seed(field('theme'), 'dark');
    createRuntimeSettingsBacking('acme.tool');
    await settle();
    fake.setPutFailure(Object.assign(new Error('refused'), { status: 503 }));
    await expect(clearExtensionSettings('acme.tool')).rejects.toThrow('was not erased');
    expect(fake.record(field('theme')).content).toEqual({ theme: 'dark' });
  });

  it('clearExtensionSettings never writes for a new owner when the owner changes during the erase', async () => {
    fake.seed(field('theme'), 'dark');
    createRuntimeSettingsBacking('acme.tool');
    await settle();
    const ownerA = fake.owner();
    fake.setAfterGet((key) => { if (key === extensionSettingsGroup('acme.tool')) fake.setOwner({ ...ownerB }); });
    await expect(clearExtensionSettings('acme.tool')).rejects.toThrow();
    fake.setAfterGet(null);
    expect(fake.calls.filter((call) => call.op === 'put')).toEqual([]);
    fake.setOwner(ownerA);
    expect(fake.record(field('theme')).content).toEqual({ theme: 'dark' });
  });
});
