import { afterEach, describe, expect, it, vi } from 'vitest';
import { createOwnedSettingsHarness } from '@/test/settingsStoreHarness';
import { toolPreferencesRef } from './settingsStore';
import { defineSetting } from './defineSetting';

const mock = vi.hoisted(() => ({ create: vi.fn() }));
vi.mock('./runtimeAppStateApi', () => ({ createRuntimeAppStateApi: mock.create }));
vi.mock('@/shared/lib/navigation/documentNavigation', () => ({ isDocumentNavigating: () => false, registerNavigationOwner: vi.fn() }));

afterEach(() => { vi.unstubAllEnvs(); vi.resetModules(); });

describe('settings store lazy Runtime forwarding', () => {
  it('waits for connection and forwards private preferences, project defaults and history with the verified authority', async () => {
    vi.stubEnv('MODE', 'production');
    vi.resetModules();
    const fake = createOwnedSettingsHarness();
    mock.create.mockReturnValue(fake.api);
    const { getSettingsStore, setSettingsStoreForTests } = await import('./instance');
    const store = getSettingsStore();
    const privateRef = toolPreferencesRef<{ count: number }>('lightbox', 'project-a');
    const projectRef = defineSetting({ id: 'travel.instance-test', scope: 'project', default: { steps: 1 } }).ref('project-a');
    expect(store.get(privateRef)).toBeUndefined();
    expect(mock.create).not.toHaveBeenCalled();
    await store.connect();
    await store.saveSetting(privateRef, { count: 3 }, fake.owner());
    await store.saveSetting(projectRef, { steps: 7 }, fake.owner());
    await store.loadPublishedHistory('project-a');
    expect(mock.create).toHaveBeenCalledTimes(1);
    expect(fake.calls.map(call => call.op)).toEqual(['get', 'put', 'get-project', 'put-project', 'history']);
    expect(fake.calls.every(call => JSON.stringify(call.authority) === JSON.stringify(fake.owner()))).toBe(true);
    expect(fake.record(privateRef).content).toEqual({ settings: { count: 3 } });
    expect(fake.record(projectRef).content).toEqual({ 'travel.instance-test': { steps: 7 } });
    setSettingsStoreForTests(null);
  });
});
