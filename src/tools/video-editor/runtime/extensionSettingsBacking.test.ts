import { beforeEach, describe, expect, it } from 'vitest';
import { createExtensionSettingsService } from '@/sdk/extensionSettingsService';
import type { ExtensionManifest } from '@/sdk/manifest';
import { setSettingsStoreForTests } from '@/shared/settings/instance';
import { SettingsStore, type SettingRef } from '@/shared/settings/settingsStore';
import { createOwnedSettingsHarness } from '@/test/settingsStoreHarness';
import { clearExtensionSettings } from './diagnosticCollectionSync';
import { createRuntimeSettingsBacking, extensionSettingsGroup } from './extensionSettingsBacking';

const manifest = { id: 'acme.tool', settingsDefaults: { theme: 'light' } } as unknown as ExtensionManifest;
const field = (name: string): SettingRef => ({ group: 'ext.acme.tool', field: name, default: undefined, validate: () => true, ownerBound: true });

let fake: ReturnType<typeof createOwnedSettingsHarness>;
let store: SettingsStore;

beforeEach(() => {
  localStorage.clear();
  fake = createOwnedSettingsHarness();
  store = new SettingsStore({ api: fake.api, storage: window.localStorage });
  setSettingsStoreForTests(store);
});

/** Lets the owner be verified and the extension record be read, so the synchronous backing can answer. */
async function settle() {
  await store.loadGroup({ group: 'ext.acme.tool', ownerBound: true });
}

describe('extension settings in the Runtime', () => {
  it('names the group ext.<id> with the id made key-safe', () => {
    expect(extensionSettingsGroup('acme.tool')).toBe('ext.acme.tool');
    expect(extensionSettingsGroup('Acme Tool/Pro')).toBe('ext.acme-tool-pro');
    expect(extensionSettingsGroup('x'.repeat(100))).toHaveLength(64);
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
    expect(puts[0]).toMatchObject({ key: 'ext.acme.tool', authority: fake.owner() });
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

  it('imports the old astrid.ext.<id>.* browser keys once into the owner record and removes them', async () => {
    localStorage.setItem('astrid.ext.acme.tool.theme', JSON.stringify('dark'));
    const backing = createRuntimeSettingsBacking('acme.tool');
    // The owner is not known yet: the legacy value is not adopted by anyone, nor written anywhere.
    expect(backing.get('theme')).toBeUndefined();
    expect(fake.calls).toEqual([]);

    await settle();
    expect(backing.get('theme')).toBe('dark');
    await store.flush();
    await store.flush();

    expect(fake.record(field('theme')).content).toEqual({ theme: 'dark' });
    expect(fake.calls.filter((call) => call.op === 'put')[0]?.authority).toEqual(fake.owner());
    expect(localStorage.getItem('astrid.ext.acme.tool.theme')).toBeNull();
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
    expect(calls).toBeGreaterThan(before);
    expect(service.get('theme')).toBe('blue');
  });

  it('clearExtensionSettings (uninstall or reset) erases the owner record, and a service disposing does not', async () => {
    fake.seed(field('theme'), 'dark');
    const { service, dispose } = createExtensionSettingsService('acme.tool', manifest, { backing: createRuntimeSettingsBacking('acme.tool') });
    await settle();

    dispose();
    await store.flush();
    expect(fake.record(field('theme')).content).toEqual({ theme: 'dark' });
    expect(service.get('theme')).toBe('dark');

    await clearExtensionSettings('acme.tool');
    await store.flush();
    await store.flush();
    expect(fake.record(field('theme')).content).toEqual({});
  });

  it('clearExtensionSettings fails loudly rather than skipping settings it could not read', async () => {
    fake.seed(field('theme'), 'dark');
    fake.setUnreachable(true);
    await expect(clearExtensionSettings('acme.tool')).rejects.toThrow('could not be loaded');
    fake.setUnreachable(false);
    expect(fake.record(field('theme')).content).toEqual({ theme: 'dark' });
  });
});
