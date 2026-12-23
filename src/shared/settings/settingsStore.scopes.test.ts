import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeIndexedDB } from 'fake-indexeddb';
import { createOwnedSettingsHarness } from '@/test/settingsStoreHarness';
import { defineSetting } from './defineSetting';
import { SettingsStore, toolPreferencesRef, type SettingRef } from './settingsStore';

let fake: ReturnType<typeof createOwnedSettingsHarness>;
let store: SettingsStore;
const ref = toolPreferencesRef<{ count: number; mode: string }>('lightbox', 'project-a');

beforeEach(() => {
  localStorage.clear();
  vi.stubGlobal('indexedDB', createFakeIndexedDB());
  fake = createOwnedSettingsHarness();
  store = new SettingsStore({ api: fake.api, storage: localStorage });
});
afterEach(() => { store.dispose(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('verified private preferences', () => {
  it('does not adopt an unowned browser snapshot or legacy value', async () => {
    localStorage.setItem(`astrid.settings.snapshot.v1:${ref.group}`, JSON.stringify({ content: { settings: { count: 99 } }, pending: ['settings'] }));
    localStorage.setItem('legacy-count', '99');
    const legacy = { ...ref, legacyKey: 'legacy-count' };
    expect(store.get(legacy)).toBeUndefined();
    expect(fake.calls).toEqual([]);
    const loaded = await store.loadSetting(legacy);
    expect(loaded).toMatchObject({ status: 'ready', present: false, value: undefined, authority: fake.owner() });
    expect(fake.calls).toEqual([{ op: 'get', key: ref.group, authority: fake.owner() }]);
    expect(localStorage.getItem('legacy-count')).toBe('99');
  });

  it('keeps absent, unavailable and explicit values distinct', async () => {
    expect(await store.loadSetting(ref)).toMatchObject({ status: 'ready', present: false });
    fake.seed(ref, { count: 3 });
    await store.refresh();
    expect(store.readSetting(ref)).toMatchObject({ status: 'ready', present: true, value: { count: 3 } });
    fake.setUnreachable(true);
    await store.refresh();
    expect(store.readSetting(ref).status).toBe('unavailable');
    expect(fake.calls.filter(call => call.op === 'put')).toEqual([]);
  });

  it.each(['actor_id', 'realm_id', 'runtime_instance_id', 'runtime_session_id'] as const)(
    'partitions cached values and pending edits by %s', async field => {
      fake.seed(ref, { count: 3 });
      await store.loadSetting(ref);
      const original = fake.owner();
      store.setForAuthority(ref, { count: 7 }, original);
      fake.setOwner({ ...original, [field]: 'replacement' });
      await store.refresh();
      // The old group's pending write is retained, never reassigned to the new tuple.
      expect(store.get(ref)).toBeUndefined();
      expect(() => store.setForAuthority(ref, { count: 8 }, original)).toThrow('owner changed');
      expect(fake.calls.filter(call => call.op === 'put')).toEqual([]);
      expect(Object.keys(localStorage).some(key => key.startsWith('astrid.settings.snapshot.v2:'))).toBe(true);
    },
  );

  it('rejects a late response from the previous owner', async () => {
    const read = fake.api.get;
    let release!: () => void;
    const gate = new Promise<void>(resolve => { release = resolve; });
    let first = true;
    fake.api.get = async (key, authority) => {
      if (first) {
        first = false;
        await gate;
        return { version: 1, content: { settings: { count: 91 } } };
      }
      return read(key, authority);
    };
    const loading = store.loadSetting(ref);
    await vi.waitFor(() => expect(first).toBe(false));
    fake.setOwner({ ...fake.owner(), actor_id: 'actor-b' });
    const refresh = store.refresh();
    await vi.waitFor(() => expect(store.getAuthority()?.actor_id).toBe('actor-b'));
    release();
    await Promise.all([loading, refresh]);
    expect(await store.loadSetting(ref)).toMatchObject({ present: false, value: undefined, authority: fake.owner() });
    expect(store.get(ref)).not.toEqual({ count: 91 });
  });

  it('does not retry or rebase a typed authority conflict', async () => {
    await store.loadSetting(ref);
    let writes = 0;
    fake.api.put = async () => {
      writes++;
      throw Object.assign(new Error('authority changed'), { status: 409, details: { reason: 'app_state_authority_mismatch' } });
    };
    store.setForAuthority(ref, { count: 7 }, fake.owner());
    await store.flush();
    await store.flush();
    expect(writes).toBe(1);
    expect(fake.calls.filter(call => call.op === 'get')).toHaveLength(1);
    expect(store.getAuthority()).toBeNull();
    expect(store.readSetting(ref).status).toBe('unavailable');
  });

  it('rebases only a version conflict under the same owner without losing unrelated fields', async () => {
    const first: SettingRef<number> = { ...ref, field: 'first', default: 0, validate: value => typeof value === 'number' };
    const second: SettingRef<number> = { ...first, field: 'second' };
    await store.loadSetting(first);
    store.setForAuthority(first, 3, fake.owner());
    fake.seed(second, 9);
    await store.flush();
    expect(fake.record(first).content).toEqual({ first: 3, second: 9 });
    expect(fake.calls.filter(call => call.op === 'put')).toHaveLength(2);
    expect(fake.calls.every(call => call.authority.actor_id === fake.owner().actor_id)).toBe(true);
  });
});

describe('project, draft and boot scopes', () => {
  it('uses shared project documents with exact, unsanitized project identity', async () => {
    const setting = defineSetting({ id: 'travel.defaults.test', scope: 'project', default: { steps: 1 } });
    const project = setting.ref('project/A');
    const other = setting.ref('project-a');
    expect(project.group).not.toBe(other.group);
    await store.loadSetting(project);
    await store.saveSetting(project, { steps: 7 }, fake.owner());
    expect(fake.record(project).content).toEqual({ 'travel.defaults.test': { steps: 7 } });
    expect(fake.calls.map(call => call.op)).toEqual(['get-project', 'put-project']);
    expect(fake.calls.every(call => call.key === 'project/A')).toBe(true);
    expect(await store.loadSetting(other)).toMatchObject({ value: { steps: 1 }, present: false });
  });

  it('keeps one durable draft slot per owner, project and declaration; clearing requires the exact acknowledged revision', async () => {
    const setting = defineSetting({ id: 'travel.shot-a.test', scope: 'draft', default: { prompt: '' } });
    const draft = setting.ref('project-a');
    await store.loadSetting(draft);
    await store.saveSetting(draft, { prompt: 'first' }, fake.owner());
    const first = store.draftVersion(draft)!;
    await store.saveSetting(draft, { prompt: 'newer' }, fake.owner());
    expect(await store.acknowledgeDraft(draft, first, { project_id: 'project-a' }, fake.owner())).toBe(false);
    expect(await store.acknowledgeDraft(draft, store.draftVersion(draft)!, { project_id: 'other' }, fake.owner())).toBe(false);
    const reloaded = new SettingsStore({ api: fake.api, storage: null });
    expect(await reloaded.loadSetting(draft)).toMatchObject({ value: { prompt: 'newer' } });
    reloaded.dispose();
    const second = store.draftVersion(draft)!;
    expect(await store.acknowledgeDraft(draft, second, { project_id: 'project-a' }, fake.owner())).toBe(true);
    await store.saveSetting(draft, { prompt: 'recreated' }, fake.owner());
    expect(await store.acknowledgeDraft(draft, second, { project_id: 'project-a' }, fake.owner())).toBe(false);
    expect(store.get(draft)).toEqual({ prompt: 'recreated' });
    expect(fake.calls).toEqual([]);
    expect(Object.keys(localStorage)).toEqual([]);
  });

  it('allows same-owner draft recovery after reboot, but no other actor or project can read it', async () => {
    const setting = defineSetting({ id: 'join.shot-a.test', scope: 'draft', default: { prompt: '' } });
    const draft = setting.ref('project-a');
    await store.loadSetting(draft);
    await store.saveSetting(draft, { prompt: 'recover me' }, fake.owner());
    fake.setOwner({ ...fake.owner(), runtime_session_id: 'next-boot' });
    await store.refresh();
    expect(await store.loadSetting(draft)).toMatchObject({ value: { prompt: 'recover me' } });
    expect(await store.loadSetting(setting.ref('project-b'))).toMatchObject({ value: { prompt: '' }, present: false });
    fake.setOwner({ ...fake.owner(), actor_id: 'actor-b' });
    await store.refresh();
    expect(await store.loadSetting(draft)).toMatchObject({ value: { prompt: '' }, present: false });
    expect(fake.calls).toEqual([]);
  });

  it('surfaces a durable save failure without pretending to have an acknowledgement', async () => {
    const draft = defineSetting({ id: 'draft-failed.test', scope: 'draft', default: '' }).ref('project-a');
    await store.loadSetting(draft);
    vi.stubGlobal('indexedDB', undefined);
    await expect(store.saveSetting(draft, 'keep this', fake.owner())).rejects.toThrow('not acknowledged');
    expect(store.get(draft)).toBe('keep this');
    expect(store.draftVersion(draft)).toBeNull();
  });

  it('refuses a stale tab draft write while retaining both the newer durable revision and the unsaved edit', async () => {
    const draft = defineSetting({ id: 'draft-conflict.test', scope: 'draft', default: '' }).ref('project-a');
    const other = new SettingsStore({ api: fake.api, storage: null });
    await store.loadSetting(draft);
    await other.loadSetting(draft);
    await other.saveSetting(draft, 'newer durable edit', fake.owner());
    await expect(store.saveSetting(draft, 'stale tab edit', fake.owner())).rejects.toThrow('not acknowledged');
    expect(store.get(draft)).toBe('stale tab edit');
    expect(store.draftVersion(draft)).toBeNull();
    const recovered = new SettingsStore({ api: fake.api, storage: null });
    expect(await recovered.loadSetting(draft)).toMatchObject({ value: 'newer durable edit' });
    other.dispose(); recovered.dispose();
  });

  it('reads and writes an explicit boot key before connection without any Runtime I/O', async () => {
    const boot = defineSetting({ id: 'boot-theme.test', scope: 'boot', default: 'day', legacyKey: 'theme-before-connect' }).ref();
    localStorage.setItem('theme-before-connect', JSON.stringify('night'));
    expect(store.get(boot)).toBe('night');
    expect(await store.loadSetting(boot)).toMatchObject({ value: 'night', present: true, status: 'ready', authority: null });
    store.set(boot, 'dusk');
    await store.flush();
    expect(localStorage.getItem('theme-before-connect')).toBe(JSON.stringify('dusk'));
    expect(fake.calls).toEqual([]);
    expect(store.getAuthority()).toBeNull();
  });

  it('verifies a bound consumer first used before the connection becomes available', async () => {
    store.dispose();
    store = new SettingsStore({ api: fake.api, connected: false, storage: localStorage });
    fake.seed(ref, { count: 4 });
    expect(store.get(ref)).toBeUndefined();
    expect(fake.calls).toEqual([]);
    await store.connect();
    expect(await store.loadSetting(ref)).toMatchObject({ value: { count: 4 }, authority: fake.owner(), status: 'ready' });
  });
});
