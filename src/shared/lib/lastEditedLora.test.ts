import { beforeEach, describe, expect, it } from 'vitest';
import { createOwnedSettingsHarness } from '@/test/settingsStoreHarness';
import { SettingsStore } from '@/shared/settings/settingsStore';
import { setSettingsStoreForTests } from '@/shared/settings/instance';
import { lastEditedLoraRef, readLastEditedLora, readLastEditedLoraFromLocalStorage, writeLastEditedLora } from './lastEditedLora';

let fake: ReturnType<typeof createOwnedSettingsHarness>;
let store: SettingsStore;
const lora = { id: 'lora-a', name: 'A', path: '/models/a', strength: 0.75 };
beforeEach(() => {
  localStorage.clear();
  fake = createOwnedSettingsHarness();
  store = new SettingsStore({ api: fake.api, storage: null });
  setSettingsStoreForTests(store);
});

describe('last edited LoRA through verified settings', () => {
  it('ignores the unowned old key and persists an explicit choice under the verified owner', async () => {
    localStorage.setItem('last-edited-lora-project-a', JSON.stringify({ ...lora, name: 'unowned' }));
    expect(await readLastEditedLora('project-a')).toBeUndefined();
    writeLastEditedLora('project-a', lora);
    await store.flush();
    expect(readLastEditedLoraFromLocalStorage('project-a')).toEqual(lora);
    expect(fake.record(lastEditedLoraRef('project-a')).content).toEqual({ lora });
    expect(JSON.parse(localStorage.getItem('last-edited-lora-project-a')!).name).toBe('unowned');
  });

  it('preserves null as a deliberate clear and undefined as absent or malformed', async () => {
    fake.seed(lastEditedLoraRef('project-a'), lora);
    expect(await readLastEditedLora('project-a')).toEqual(lora);
    writeLastEditedLora('project-a', null);
    await store.flush();
    expect(await readLastEditedLora('project-a')).toBeNull();
    fake.seed(lastEditedLoraRef('project-b'), { id: 'broken' } as never);
    expect(await readLastEditedLora('project-b')).toBeUndefined();
  });

  it('does not expose one actor or project choice to another', async () => {
    fake.seed(lastEditedLoraRef('project-a'), lora);
    expect(await readLastEditedLora('project-a')).toEqual(lora);
    expect(await readLastEditedLora('project-b')).toBeUndefined();
    fake.setOwner({ ...fake.owner(), actor_id: 'actor-b' });
    await store.refresh();
    expect(await readLastEditedLora('project-a')).toBeUndefined();
    expect(fake.calls.filter(call => call.op === 'put')).toEqual([]);
  });
});
