/**
 * Tests for provider-backed ExtensionStateRepository.
 *
 * Validates:
 *  - All CRUD operations through the ProviderBackedStore interface
 *  - Reserved keys are used for metadata only (no bundle bytes)
 *  - InMemoryProviderStore and RuntimeProviderStore work correctly
 *  - Preserve-on-disable and delete-on-uninstall semantics
 *  - JSON corruption produces fallback, not crash
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import type { AppStateAuthority } from '@/integrations/runtime/generated';
import type { AppStateRecord } from '@/shared/settings/settingsStore';
import type { RuntimeAppStateApi } from '@/shared/settings/runtimeAppStateApi';

import {
  ProviderBackedExtensionStateRepository,
  InMemoryProviderStore,
  RuntimeProviderStore,
  createProviderBackedExtensionStateRepository,
} from './extensionStateRepositoryProvider';
import type { ProviderBackedStore } from './extensionStateRepositoryProvider';
import {
  toPackRecord,
  createEnablementState,
  createSettingsSnapshot,
  createLifecycleEvent,
} from './extensionStateRepository';
import type {
  ExtensionPackRecord,
  ExtensionEnablementState,
  DevOverrideState,
  ExtensionSettingsSnapshot,
  ExtensionLifecycleEvent,
  ExtensionLockEntry,
  ExtensionLock,
} from './extensionStateRepository';
import type {
  InstalledExtensionMetadata,
  ExtensionManifest,
  IntegrityHash,
} from '@astrid/editor-sdk';

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const TEST_INTEGRITY: IntegrityHash = Object.freeze({
  algorithm: 'sha256',
  value: 'dGVzdC1oYXNoLXZhbHVlLWZvci10ZXN0aW5nLXB1cnBvc2Vz',
});

const TEST_MANIFEST: ExtensionManifest = Object.freeze({
  id: 'test.extension' as any,
  version: '1.2.3',
  label: 'Test Extension',
  description: 'A test extension',
  apiVersion: 1,
  publisher: 'Test Publisher',
  license: 'MIT',
  contributions: [],
});

const TEST_METADATA: InstalledExtensionMetadata = Object.freeze({
  extensionId: 'test.extension' as any,
  version: '1.2.3',
  apiVersion: 1,
  integrity: TEST_INTEGRITY,
  installedAt: '2026-06-20T12:00:00.000Z',
  enabled: true,
  settingsSchemaVersion: 1,
  publisher: 'Test Publisher',
  license: 'MIT',
});

function makePackRecord(extId: string = 'test.extension', version: string = '1.2.3', ref: string = 'bundle-001'): ExtensionPackRecord {
  return toPackRecord(
    { ...TEST_METADATA, extensionId: extId as any, version },
    { ...TEST_MANIFEST, id: extId as any, version } as ExtensionManifest,
    ref,
  );
}

function makeEnablementState(extId: string, enabled: boolean = true): ExtensionEnablementState {
  return createEnablementState(extId, enabled);
}

function makeDevOverride(extId: string, preferLocal: boolean = true): DevOverrideState {
  return Object.freeze({
    extensionId: extId,
    preferLocalSource: preferLocal,
    setAt: new Date().toISOString(),
  });
}

function makeSettingsSnapshot(extId: string, schemaVersion: number = 1, values: Record<string, unknown> = {}): ExtensionSettingsSnapshot {
  return createSettingsSnapshot(extId, schemaVersion, values);
}

function makeLifecycleEvent(extId: string, kind: 'install' | 'enable' = 'install'): ExtensionLifecycleEvent {
  return createLifecycleEvent(extId, kind, `Event: ${kind}`);
}

function makeLockEntry(extId: string, version: string = '1.2.3'): ExtensionLockEntry {
  return Object.freeze({
    extensionId: extId,
    version,
    contributionRefs: ['cmd.test'],
    integrity: TEST_INTEGRITY,
    lockedAt: new Date().toISOString(),
  });
}

/** The Runtime refuses an app-state record over 16 KiB of JSON, measured on the serialized record it stores. */
const APP_STATE_MAX_BYTES = 16 * 1024;

/** The bytes the Runtime counts for a record: the serialized envelope, not the value inside it. */
function recordBytes(content: Record<string, unknown>): number {
  return new TextEncoder().encode(JSON.stringify(content)).length;
}

function seededEvent(id: string, message: string): ExtensionLifecycleEvent {
  return Object.freeze({
    id,
    extensionId: 'ext.a',
    kind: 'install' as const,
    timestamp: '2026-12-31T00:00:00.000Z',
    message,
  });
}

/** A recorded diagnostic row that already filled `limit` bytes of the envelope, newest last. */
function seedEventsRow(limit: number): ExtensionLifecycleEvent[] {
  const events: ExtensionLifecycleEvent[] = [];
  for (let i = 0; recordBytes({ value: JSON.stringify([...events, seededEvent(`event-${i}`, 'seeded diagnostic')]) }) <= limit; i += 1) {
    events.push(seededEvent(`event-${i}`, 'seeded diagnostic'));
  }
  const pad = limit - recordBytes({ value: JSON.stringify(events) });
  const last = events[events.length - 1];
  events[events.length - 1] = { ...last, message: last.message + 'x'.repeat(pad) };
  return events;
}

// ---------------------------------------------------------------------------
// Run tests against both explicit memory and Runtime stores
// ---------------------------------------------------------------------------

const VERIFIED_AUTHORITY: AppStateAuthority = {
  actor_id: 'actor', realm_id: 'realm',
  runtime_instance_id: 'instance', runtime_session_id: 'session',
};

function runtimeFixture() {
  const records = new Map<string, AppStateRecord>();
  let authority = { ...VERIFIED_AUTHORITY };
  const getAuthority = vi.fn(async () => authority);
  const api: RuntimeAppStateApi = {
    get: vi.fn(async (key: string) => structuredClone(records.get(key) ?? { version: 0, content: null })),
    put: vi.fn(async (key: string, content: Record<string, unknown>, version: number, expected?: AppStateAuthority) => {
      if (!expected || Object.keys(VERIFIED_AUTHORITY).some(key => expected[key as keyof AppStateAuthority] !== authority[key as keyof AppStateAuthority])) {
        throw new Error('authority mismatch');
      }
      if ((records.get(key)?.version ?? 0) !== version) throw new Error('version conflict');
      if (recordBytes(content) > APP_STATE_MAX_BYTES) {
        throw Object.assign(new Error(`app-state record is over the ${APP_STATE_MAX_BYTES} byte limit`), { status: 422 });
      }
      const record = { version: version + 1, content: structuredClone(content) };
      records.set(key, record);
      return structuredClone(record);
    }),
  };
  return {
    records, api, getAuthority,
    store: new RuntimeProviderStore({ api, getAuthority }),
    changeAuthority: (next: AppStateAuthority) => { authority = next; },
  };
}

function runTests(storeFactory: () => { store: ProviderBackedStore; cleanup: () => void | Promise<void> }, label: string) {
  describe(`ProviderBackedExtensionStateRepository with ${label}`, () => {
    let repo: ProviderBackedExtensionStateRepository;
    let cleanupFn: () => void | Promise<void>;

    beforeEach(async () => {
      const { store, cleanup } = storeFactory();
      repo = createProviderBackedExtensionStateRepository(store);
      cleanupFn = cleanup;
      await repo.initialize();
    });

    afterEach(async () => {
      if (repo && !repo.isDisposed) {
        try { await repo.dispose(); } catch { /* ok */ }
      }
      await cleanupFn();
    });

    // ---- lifecycle --------------------------------------------------------

    describe('lifecycle', () => {
      it('initialize succeeds', async () => {
        expect(repo.isDisposed).toBe(false);
      });

      it('dispose marks as disposed', async () => {
        await repo.dispose();
        expect(repo.isDisposed).toBe(true);
      });

      it('operations reject after dispose', async () => {
        await repo.dispose();
        await expect(repo.getPackRecord('any')).rejects.toThrow('disposed');
      });
    });

    // ---- pack records -----------------------------------------------------

    describe('pack records', () => {
      it('put and get pack record', async () => {
        const record = makePackRecord();
        await repo.putPackRecord(record);
        const retrieved = await repo.getPackRecord('test.extension');
        expect(retrieved).not.toBeNull();
        expect(retrieved!.version).toBe('1.2.3');
      });

      it('put rejects duplicate', async () => {
        await repo.putPackRecord(makePackRecord());
        await expect(repo.putPackRecord(makePackRecord())).rejects.toThrow('already exists');
      });

      it('update updates existing', async () => {
        await repo.putPackRecord(makePackRecord('ext.a', '1.0.0', 'ref-1'));
        await repo.updatePackRecord('ext.a', makePackRecord('ext.a', '2.0.0', 'ref-2'));
        const r = await repo.getPackRecord('ext.a');
        expect(r!.version).toBe('2.0.0');
      });

      it('update rejects when missing', async () => {
        await expect(repo.updatePackRecord('nonexistent', makePackRecord('nonexistent'))).rejects.toThrow('No pack record exists');
      });

      it('delete pack record', async () => {
        await repo.putPackRecord(makePackRecord());
        await repo.deletePackRecord('test.extension');
        expect(await repo.getPackRecord('test.extension')).toBeNull();
      });

      it('getAllPackRecords returns all', async () => {
        await repo.putPackRecord(makePackRecord('ext.a'));
        await repo.putPackRecord(makePackRecord('ext.b'));
        expect(await repo.getAllPackRecords()).toHaveLength(2);
      });

      it('getPackRecord returns null for missing', async () => {
        expect(await repo.getPackRecord('missing')).toBeNull();
      });
    });

    // ---- enablement state -------------------------------------------------

    describe('enablement state', () => {
      it('put and get', async () => {
        await repo.putEnablementState(makeEnablementState('ext.a', false));
        const state = await repo.getEnablementState('ext.a');
        expect(state!.enabled).toBe(false);
      });

      it('returns null for missing', async () => {
        expect(await repo.getEnablementState('missing')).toBeNull();
      });

      it('overwrites existing', async () => {
        await repo.putEnablementState(makeEnablementState('ext.a', true));
        await repo.putEnablementState(makeEnablementState('ext.a', false));
        expect((await repo.getEnablementState('ext.a'))!.enabled).toBe(false);
      });

      it('delete removes state', async () => {
        await repo.putEnablementState(makeEnablementState('ext.a'));
        await repo.deleteEnablementState('ext.a');
        expect(await repo.getEnablementState('ext.a')).toBeNull();
      });

      it('getAll returns all', async () => {
        await repo.putEnablementState(makeEnablementState('ext.a'));
        await repo.putEnablementState(makeEnablementState('ext.b'));
        expect(await repo.getAllEnablementStates()).toHaveLength(2);
      });
    });

    // ---- dev overrides ----------------------------------------------------

    describe('dev overrides', () => {
      it('put and get', async () => {
        await repo.putDevOverride(makeDevOverride('ext.a', false));
        const o = await repo.getDevOverride('ext.a');
        expect(o!.preferLocalSource).toBe(false);
      });

      it('returns null for missing', async () => {
        expect(await repo.getDevOverride('missing')).toBeNull();
      });

      it('delete removes', async () => {
        await repo.putDevOverride(makeDevOverride('ext.a'));
        await repo.deleteDevOverride('ext.a');
        expect(await repo.getDevOverride('ext.a')).toBeNull();
      });
    });

    // ---- settings snapshots -----------------------------------------------

    describe('settings snapshots', () => {
      it('put and get', async () => {
        await repo.putSettingsSnapshot(makeSettingsSnapshot('ext.a', 3, { k: 'v' }));
        const s = await repo.getSettingsSnapshot('ext.a');
        expect(s!.schemaVersion).toBe(3);
        expect(s!.values.k).toBe('v');
      });

      it('returns null for missing', async () => {
        expect(await repo.getSettingsSnapshot('missing')).toBeNull();
      });

      it('delete removes', async () => {
        await repo.putSettingsSnapshot(makeSettingsSnapshot('ext.a'));
        await repo.deleteSettingsSnapshot('ext.a');
        expect(await repo.getSettingsSnapshot('ext.a')).toBeNull();
      });
    });

    // ---- lifecycle events -------------------------------------------------

    describe('lifecycle events', () => {
      it('append and query', async () => {
        await repo.appendLifecycleEvent(makeLifecycleEvent('ext.a', 'install'));
        const events = await repo.getLifecycleEvents('ext.a');
        expect(events).toHaveLength(1);
        expect(events[0].kind).toBe('install');
      });

      it('rejects duplicate IDs', async () => {
        const event = makeLifecycleEvent('ext.a', 'install');
        await repo.appendLifecycleEvent(event);
        await expect(repo.appendLifecycleEvent(event)).rejects.toThrow('already exists');
      });

      it('filters by kind', async () => {
        await repo.appendLifecycleEvent(makeLifecycleEvent('ext.a', 'install'));
        await repo.appendLifecycleEvent(makeLifecycleEvent('ext.a', 'enable'));
        const events = await repo.queryLifecycleEvents({ extensionId: 'ext.a', kinds: ['install'] });
        expect(events).toHaveLength(1);
      });

      it('respects limit', async () => {
        for (let i = 0; i < 5; i++) {
          await repo.appendLifecycleEvent({
            id: `evt-${i}`,
            extensionId: 'ext.a',
            kind: 'install',
            timestamp: `2026-01-0${i + 1}T00:00:00.000Z`,
            message: `Event ${i}`,
          });
        }
        expect(await repo.queryLifecycleEvents({ limit: 3 })).toHaveLength(3);
      });
    });

    // ---- lock metadata ----------------------------------------------------

    describe('lock metadata', () => {
      it('empty lock', async () => {
        const lock = await repo.getLock();
        expect(lock.entries).toEqual({});
      });

      it('put and get lock entry', async () => {
        await repo.putLockEntry(makeLockEntry('ext.a'));
        const lock = await repo.getLock();
        expect(lock.entries['ext.a'].version).toBe('1.2.3');
      });

      it('delete lock entry', async () => {
        await repo.putLockEntry(makeLockEntry('ext.a'));
        await repo.deleteLockEntry('ext.a');
        expect((await repo.getLock()).entries['ext.a']).toBeUndefined();
      });
    });

    // ---- full state -------------------------------------------------------

    describe('getFullExtensionState', () => {
      it('returns empty when nothing stored', async () => {
        const state = await repo.getFullExtensionState();
        expect(state.enablement).toEqual({});
        expect(state.packs).toEqual({});
      });

      it('returns populated state', async () => {
        await repo.putPackRecord(makePackRecord('ext.a'));
        await repo.putEnablementState(makeEnablementState('ext.a', true));
        await repo.putLockEntry(makeLockEntry('ext.a'));
        const state = await repo.getFullExtensionState();
        expect(state.packs['ext.a']).not.toBeNull();
        expect(state.enablement['ext.a'].enabled).toBe(true);
      });
    });

    // ---- semantics --------------------------------------------------------

    describe('semantics', () => {
      it('preserve-on-disable: pack record survives disable', async () => {
        await repo.putPackRecord(makePackRecord('ext.a'));
        await repo.putEnablementState(createEnablementState('ext.a', false));
        expect(await repo.getPackRecord('ext.a')).not.toBeNull();
      });

      it('delete-on-uninstall: all metadata removed', async () => {
        await repo.putPackRecord(makePackRecord('ext.a'));
        await repo.putEnablementState(makeEnablementState('ext.a'));
        await repo.putSettingsSnapshot(makeSettingsSnapshot('ext.a'));
        await repo.putDevOverride(makeDevOverride('ext.a'));
        await repo.putLockEntry(makeLockEntry('ext.a'));

        // Full uninstall
        await repo.deletePackRecord('ext.a');
        await repo.deleteEnablementState('ext.a');
        await repo.deleteSettingsSnapshot('ext.a');
        await repo.deleteDevOverride('ext.a');
        await repo.deleteLockEntry('ext.a');

        expect(await repo.getPackRecord('ext.a')).toBeNull();
        expect(await repo.getEnablementState('ext.a')).toBeNull();
        expect(await repo.getSettingsSnapshot('ext.a')).toBeNull();
        expect(await repo.getDevOverride('ext.a')).toBeNull();
        expect((await repo.getLock()).entries['ext.a']).toBeUndefined();
      });
    });
  });
}

// ---------------------------------------------------------------------------
// Register tests for each store type
// ---------------------------------------------------------------------------

runTests(
  () => ({ store: new InMemoryProviderStore(), cleanup: () => {} }),
  'InMemoryProviderStore',
);

runTests(
  () => ({ store: runtimeFixture().store, cleanup: () => {} }),
  'RuntimeProviderStore',
);

// ---------------------------------------------------------------------------
// Reserved keys — verify no bundle bytes stored in provider-backed state
// ---------------------------------------------------------------------------

describe('Provider-backed store reserved key usage', () => {
  it('uses reserved tool-settings keys for metadata only', async () => {
    const { store, records } = runtimeFixture();
    const repo = createProviderBackedExtensionStateRepository(store);
    await repo.initialize();

    await repo.putPackRecord(makePackRecord('ext.a'));
    await repo.putEnablementState(makeEnablementState('ext.a'));

    // Verify keys are the reserved ones
    const rawKeys = Array.from(records.keys()).sort();
    expect(rawKeys).toContain('ext.state.packs');
    expect(rawKeys).toContain('ext.state.enablement');

    // Verify no bundle bytes are stored in provider-backed keys
    for (const key of rawKeys) {
      const value = JSON.stringify(records.get(key)?.content ?? {});
      // Bundle content should not appear in provider state
      expect(value).not.toContain('export default');
      expect(value).not.toContain('function(');
    }

    await repo.dispose();
  });
});

// ---------------------------------------------------------------------------
// JSON corruption fallback
// ---------------------------------------------------------------------------

describe('Provider-backed store corruption handling', () => {
  it('recovers from corrupted JSON with empty fallback', async () => {
    const { store } = runtimeFixture();
    // Pre-populate the Runtime record with corrupted data
    await store.set('ext.state.packs', 'not-valid-json{{{');
    await store.set('ext.state.enablement', '{corrupt}');

    const repo = createProviderBackedExtensionStateRepository(store);
    await repo.initialize();

    // Should not crash — returns empty/null
    const packs = await repo.getAllPackRecords();
    expect(packs).toEqual([]);

    const enablement = await repo.getEnablementState('any');
    expect(enablement).toBeNull();

    // Should still be able to write after corruption recovery
    await repo.putPackRecord(makePackRecord('ext.a'));
    const retrieved = await repo.getPackRecord('ext.a');
    expect(retrieved).not.toBeNull();
    expect(retrieved!.extensionId).toBe('ext.a');

    await repo.dispose();
  });
});

describe('Runtime extension state conditional writes', () => {
  it('uses the verified frozen tuple and the read version on each PUT', async () => {
    const { store, api, records } = runtimeFixture();
    const repo = createProviderBackedExtensionStateRepository(store);
    await repo.putEnablementState(makeEnablementState('ext.a'));
    await repo.putEnablementState(makeEnablementState('ext.b', false));
    const calls = vi.mocked(api.put).mock.calls;
    expect(calls.map(call => [call[0], call[2], call[3]])).toEqual([
      ['ext.state.enablement', 0, VERIFIED_AUTHORITY],
      ['ext.state.enablement', 1, VERIFIED_AUTHORITY],
    ]);
    expect(Object.isFrozen(calls[0][3])).toBe(true);
    expect(records.get('ext.state.enablement')?.version).toBe(2);
    expect(await repo.getAllEnablementStates()).toHaveLength(2);
  });

  it('refuses missing authority before reading or writing', async () => {
    const { store, api, getAuthority } = runtimeFixture();
    getAuthority.mockResolvedValueOnce({ ...VERIFIED_AUTHORITY, actor_id: '' });
    const repo = createProviderBackedExtensionStateRepository(store);
    await expect(repo.putEnablementState(makeEnablementState('ext.a'))).rejects.toThrow('verified Runtime authority');
    expect(api.get).not.toHaveBeenCalled();
    expect(api.put).not.toHaveBeenCalled();
  });

  it('refuses stale authority without retrying or publishing the mutation', async () => {
    const { store, api, records, changeAuthority } = runtimeFixture();
    vi.mocked(api.get).mockImplementationOnce(async () => {
      changeAuthority({ ...VERIFIED_AUTHORITY, runtime_session_id: 'replacement' });
      return { version: 0, content: null };
    });
    const repo = createProviderBackedExtensionStateRepository(store);
    await expect(repo.putEnablementState(makeEnablementState('ext.a'))).rejects.toThrow('authority mismatch');
    expect(api.put).toHaveBeenCalledTimes(1);
    expect(records.size).toBe(0);
  });

  it('refuses CAS conflict without rebasing over a concurrent write', async () => {
    const { store, api, records } = runtimeFixture();
    const concurrent = { version: 1, content: { value: '{}' } };
    vi.mocked(api.get).mockImplementationOnce(async key => {
      records.set(key, concurrent);
      return { version: 0, content: null };
    });
    const repo = createProviderBackedExtensionStateRepository(store);
    await expect(repo.putEnablementState(makeEnablementState('ext.a'))).rejects.toThrow('version conflict');
    expect(api.put).toHaveBeenCalledTimes(1);
    expect(records.get('ext.state.enablement')).toEqual(concurrent);
  });
});

describe('Runtime extension state events budget', () => {
  it('upgrades a full events row and accepts the next write instead of refusing it 422 forever', async () => {
    const { store, api, records } = runtimeFixture();
    const repo = createProviderBackedExtensionStateRepository(store);
    await repo.initialize();

    // The other groups and the authority must come through the upgrade intact.
    await repo.putEnablementState(makeEnablementState('ext.a'));
    await repo.putSettingsSnapshot(makeSettingsSnapshot('ext.a', 1, { theme: 'dark' }));
    await repo.putDevOverride(makeDevOverride('ext.a'));

    // The recorded row: 16,365 B of the 16,384 B limit, so the next append would be refused.
    const seeded = seedEventsRow(16_365);
    expect(recordBytes({ value: JSON.stringify(seeded) })).toBe(16_365);
    records.set('ext.state.events', { version: 3, content: { value: JSON.stringify(seeded) } });

    await repo.appendLifecycleEvent(makeLifecycleEvent('ext.a', 'enable'));

    const stored = records.get('ext.state.events')!;
    const value = stored.content!.value as string;
    expect(recordBytes(stored.content!)).toBeLessThanOrEqual(APP_STATE_MAX_BYTES);
    const events = JSON.parse(value) as ExtensionLifecycleEvent[];
    expect(events[events.length - 1].message).toBe('Event: enable');
    expect(events.length).toBeLessThan(seeded.length);
    expect(events.some(event => event.id === seeded[0].id)).toBe(false);

    expect(await repo.getEnablementState('ext.a')).not.toBeNull();
    expect(await repo.getSettingsSnapshot('ext.a')).not.toBeNull();
    expect(await repo.getDevOverride('ext.a')).not.toBeNull();
    expect(vi.mocked(api.put).mock.calls.at(-1)![3]).toEqual(VERIFIED_AUTHORITY);

    await repo.dispose();
  });

  it('keeps the newest diagnostics and stays inside the budget as the log keeps growing', async () => {
    const { store, records } = runtimeFixture();
    const repo = createProviderBackedExtensionStateRepository(store);
    await repo.initialize();

    for (let i = 0; i < 400; i += 1) {
      await repo.appendLifecycleEvent(seededEvent(`event-${i}`, 'x'.repeat(200)));
    }

    const events = JSON.parse(records.get('ext.state.events')!.content!.value as string) as ExtensionLifecycleEvent[];
    expect(recordBytes({ value: JSON.stringify(events) })).toBeLessThanOrEqual(APP_STATE_MAX_BYTES);
    expect(events[events.length - 1].id).toBe('event-399');
    expect(events.some(event => event.id === 'event-0')).toBe(false);

    await repo.dispose();
  });
});
