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

// ---------------------------------------------------------------------------
// Runtime app-state byte budget
//
// RuntimeService.APP_STATE_MAX_BYTES (runtime_protocol/service.py) measures
// canonical_json(content) in UTF-8 bytes and answers 422 above the limit, so an
// unbounded append loop wedged on every later write. These tests reproduce the
// stored payload measured live and prove no write can exceed the ceiling.
// ---------------------------------------------------------------------------

describe('Lifecycle event log stays inside the Runtime app-state budget', () => {
  const APP_STATE_MAX_BYTES = 16_384;
  /** Size of the stored payload on the live runtime when appends began looping. */
  const INCIDENT_BYTES = 16_365;
  const EVENTS_KEY = 'ext.state.events';

  /** Exactly what the Runtime measures for a stored value, escaping included. */
  const envelopeBytes = (value: string) => new TextEncoder().encode(JSON.stringify({ value })).length;

  function seededEvents(count: number, messageChars: number): ExtensionLifecycleEvent[] {
    return Array.from({ length: count }, (_, index) => ({
      id: `evt-${index}`,
      extensionId: 'test.extension',
      kind: 'load' as const,
      timestamp: `2026-06-20T12:${String(index % 60).padStart(2, '0')}:00.000Z`,
      message: `${'z'.repeat(messageChars)} ${index}`,
    }));
  }

  /** A stored event log whose `{ value }` envelope measures exactly `bytes`. */
  function incidentLog(bytes: number = INCIDENT_BYTES): ExtensionLifecycleEvent[] {
    const events = seededEvents(30, 400);
    const newest = events[events.length - 1];
    const pad = bytes - envelopeBytes(JSON.stringify(events));
    expect(pad).toBeGreaterThan(0);
    events[events.length - 1] = { ...newest, message: `${newest.message}${'a'.repeat(pad)}` };
    expect(envelopeBytes(JSON.stringify(events))).toBe(bytes);
    return events;
  }

  function seed(records: Map<string, AppStateRecord>, events: ExtensionLifecycleEvent[], version = 4): void {
    records.set(EVENTS_KEY, { version, content: { value: JSON.stringify(events) } });
  }

  function readStored(records: Map<string, AppStateRecord>): ExtensionLifecycleEvent[] {
    const content = records.get(EVENTS_KEY)?.content as { value: string } | undefined;
    expect(typeof content?.value).toBe('string');
    return JSON.parse(content!.value) as ExtensionLifecycleEvent[];
  }

  function expectNoOversizedWrite(api: RuntimeAppStateApi): void {
    // Canonical JSON in UTF-8 is what RuntimeService measures before it answers 422.
    const writes = vi.mocked(api.put).mock.calls
      .map(call => new TextEncoder().encode(JSON.stringify(call[1])).length);
    expect(writes.length).toBeGreaterThan(0);
    for (const bytes of writes) expect(bytes).toBeLessThanOrEqual(APP_STATE_MAX_BYTES);
  }

  it('bounds an append onto the 16,365-byte incident payload by evicting oldest first', async () => {
    const { store, api, records } = runtimeFixture();
    const existing = incidentLog();
    seed(records, existing);

    const repo = createProviderBackedExtensionStateRepository(store);
    await repo.appendLifecycleEvent({
      id: 'evt-appended',
      extensionId: 'test.extension',
      kind: 'enable',
      timestamp: '2026-06-20T13:00:00.000Z',
      message: 'appended after the incident',
    });

    const calls = vi.mocked(api.put).mock.calls;
    expect(calls).toHaveLength(1);
    expectNoOversizedWrite(api);
    // The conditional write still carries the read version and frozen authority.
    expect(calls[0][0]).toBe(EVENTS_KEY);
    expect(calls[0][2]).toBe(4);
    expect(calls[0][3]).toEqual(VERIFIED_AUTHORITY);
    expect(Object.isFrozen(calls[0][3])).toBe(true);

    const stored = readStored(records);
    const appended = [...existing.map(event => event.id), 'evt-appended'];
    expect(stored[stored.length - 1].id).toBe('evt-appended');
    expect(stored.length).toBeLessThan(appended.length);
    // Eviction stopped the moment it fit: restoring the first evicted event
    // would breach the ceiling again.
    const evicted = existing[0];
    expect(stored.map(event => event.id)).toEqual(appended.slice(appended.length - stored.length));
    expect(envelopeBytes(JSON.stringify([evicted, ...stored]))).toBeGreaterThan(APP_STATE_MAX_BYTES);
  });

  it('counts UTF-8 bytes of multibyte text and escaped quotes, not characters', async () => {
    const { store, api, records } = runtimeFixture();
    const existing = incidentLog();
    seed(records, existing);

    const repo = createProviderBackedExtensionStateRepository(store);
    const multibyte: ExtensionLifecycleEvent = {
      id: 'evt-multibyte',
      extensionId: 'test.extension',
      kind: 'activation_failure',
      timestamp: '2026-06-20T13:05:00.000Z',
      message: '渲染失败：片段 “a\\b” 🎬🚀 '.repeat(60),
      detail: { stack: '错误 "quoted" \\ escaped 🚀'.repeat(10) },
    };
    // Guard the branch under test: the new event fits on its own, so history is
    // what has to give.
    expect(envelopeBytes(JSON.stringify([multibyte]))).toBeLessThanOrEqual(APP_STATE_MAX_BYTES);

    await repo.appendLifecycleEvent(multibyte);

    expectNoOversizedWrite(api);
    const stored = readStored(records);
    expect(stored[stored.length - 1]).toEqual(multibyte);
    const appended = [...existing.map(event => event.id), multibyte.id];
    expect(stored.map(event => event.id)).toEqual(appended.slice(appended.length - stored.length));
    // One more event than retained would overflow: eviction is minimal.
    expect(envelopeBytes(JSON.stringify([existing[appended.length - stored.length - 1], ...stored])))
      .toBeGreaterThan(APP_STATE_MAX_BYTES);
  });

  it('summarises a single event too large to store whole without discarding history', async () => {
    const { store, api, records } = runtimeFixture();
    const existing = seededEvents(3, 20);
    seed(records, existing, 0);

    const repo = createProviderBackedExtensionStateRepository(store);
    const huge: ExtensionLifecycleEvent = {
      id: 'evt-huge',
      extensionId: 'test.extension',
      kind: 'activation_failure',
      timestamp: '2026-06-20T13:10:00.000Z',
      message: 'E'.repeat(40_000),
      detail: { stack: 'F'.repeat(40_000) },
    };
    // Guard the branch under test: this event cannot fit even alone.
    expect(envelopeBytes(JSON.stringify([huge]))).toBeGreaterThan(APP_STATE_MAX_BYTES);

    await repo.appendLifecycleEvent(huge);

    expectNoOversizedWrite(api);
    const stored = readStored(records);
    expect(stored.map(event => event.id)).toEqual([...existing.map(event => event.id), 'evt-huge']);
    const summary = stored[stored.length - 1];
    expect(summary.kind).toBe('activation_failure');
    expect(summary.extensionId).toBe('test.extension');
    expect(summary.timestamp).toBe(huge.timestamp);
    expect(summary.message.length).toBeLessThan(1_000);
    expect(summary.message).toContain('truncated');
    expect(summary.detail).toEqual({ truncated: true, originalBytes: envelopeBytes(JSON.stringify([huge])) });
    expect(envelopeBytes(JSON.stringify(stored))).toBeLessThanOrEqual(APP_STATE_MAX_BYTES);
  });

  it('never writes an oversized payload across repeated appends after the incident', async () => {
    const { store, api, records } = runtimeFixture();
    seed(records, incidentLog());

    const repo = createProviderBackedExtensionStateRepository(store);
    for (let index = 0; index < 40; index += 1) {
      await repo.appendLifecycleEvent({
        id: `evt-loop-${index}`,
        extensionId: 'test.extension',
        kind: 'load',
        timestamp: `2026-06-20T14:${String(index).padStart(2, '0')}:00.000Z`,
        message: `append ${index} — 渲染 ${'🎬'.repeat(index % 7)} "${'x'.repeat(200)}"`,
      });
    }

    const calls = vi.mocked(api.put).mock.calls;
    expect(calls).toHaveLength(40);
    expectNoOversizedWrite(api);
    // Each append used the version it read, so no write rebased over another.
    expect(calls.map(call => call[2])).toEqual(Array.from({ length: 40 }, (_, index) => 4 + index));
    const stored = readStored(records);
    expect(stored[stored.length - 1].id).toBe('evt-loop-39');
    expect(envelopeBytes(JSON.stringify(stored))).toBeLessThanOrEqual(APP_STATE_MAX_BYTES);
  });

  it('leaves every other ext.* key and its conditional write untouched', async () => {
    const { store, api, records } = runtimeFixture();
    const repo = createProviderBackedExtensionStateRepository(store);
    await repo.putPackRecord(makePackRecord('ext.a'));
    await repo.putEnablementState(makeEnablementState('ext.a', false));
    await repo.putDevOverride(makeDevOverride('ext.a', true));
    await repo.putSettingsSnapshot(makeSettingsSnapshot('ext.a', 7, { theme: 'dark', nested: { depth: 2 } }));
    await repo.putLockEntry(makeLockEntry('ext.a'));
    seed(records, incidentLog(), 3);

    await repo.appendLifecycleEvent(makeLifecycleEvent('ext.a', 'install'));
    await repo.appendLifecycleEvent(makeLifecycleEvent('ext.a', 'enable'));

    expectNoOversizedWrite(api);
    const eventCalls = vi.mocked(api.put).mock.calls.filter(call => call[0] === EVENTS_KEY);
    expect(eventCalls.map(call => call[2])).toEqual([3, 4]);
    for (const call of eventCalls) {
      expect(Object.isFrozen(call[3])).toBe(true);
      expect(call[3]).toEqual(VERIFIED_AUTHORITY);
    }
    expect(await repo.getAllPackRecords()).toHaveLength(1);
    expect((await repo.getEnablementState('ext.a'))!.enabled).toBe(false);
    expect((await repo.getDevOverride('ext.a'))!.preferLocalSource).toBe(true);
    const snapshot = await repo.getSettingsSnapshot('ext.a');
    expect(snapshot!.schemaVersion).toBe(7);
    expect(snapshot!.values).toEqual({ theme: 'dark', nested: { depth: 2 } });
    expect((await repo.getLock()).entries['ext.a'].version).toBe('1.2.3');
  });
});
