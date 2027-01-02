/** Extension metadata in Runtime user app-state; no browser metadata import. */
import { AstridRuntimeClient } from '@/integrations/runtime/client';
import type { AppStateAuthority } from '@/integrations/runtime/generated';
import { createRuntimeAppStateApi, type RuntimeAppStateApi } from '@/shared/settings/runtimeAppStateApi';
import type {
  ExtensionStateRepository,
  ExtensionPackRecord,
  ExtensionEnablementState,
  DevOverrideState,
  ExtensionSettingsSnapshot,
  ExtensionLifecycleEvent,
  ExtensionLockEntry,
  ExtensionLock,
  LifecycleEventQuery,
  FullExtensionState,
} from './extensionStateRepository';

// ---------------------------------------------------------------------------
// Provider-backed storage interface (subset of tool-settings)
// ---------------------------------------------------------------------------

/**
 * Minimal provider-backed storage interface.
 *
 * Production uses Runtime app-state; explicitly injected memory stores are useful in tests.
 */
export interface ProviderBackedStore {
  /** Retrieve a value by key. Returns null when not found. */
  get(key: string): Promise<string | null>;
  /** Store a value under a key. Overwrites any existing value. */
  set(key: string, value: string): Promise<void>;
  /** Delete a value by key. Idempotent. */
  delete(key: string): Promise<void>;
  /** Atomic read/modify/write for versioned stores. */
  mutate?(key: string, change: (raw: string | null) => string | null): Promise<void>;
}

// ---------------------------------------------------------------------------
// Reserved key constants
// ---------------------------------------------------------------------------

const KEY_ENABLEMENT = 'ext.state.enablement';
const KEY_OVERRIDES = 'ext.state.overrides';
const KEY_SETTINGS = 'ext.state.settings';
const KEY_EVENTS = 'ext.state.events';
const KEY_LOCK = 'ext.state.lock';
const KEY_PACKS = 'ext.state.packs';

// ---------------------------------------------------------------------------
// Explicit in-memory store (for testing)
// ---------------------------------------------------------------------------

/**
 * An in-memory implementation of ProviderBackedStore for testing.
 */
export class InMemoryProviderStore implements ProviderBackedStore {
  private _store = new Map<string, string>();

  async get(key: string): Promise<string | null> {
    return this._store.get(key) ?? null;
  }

  async set(key: string, value: string): Promise<void> {
    this._store.set(key, value);
  }

  async delete(key: string): Promise<void> {
    this._store.delete(key);
  }

  /** Expose the raw store for test assertions. */
  get raw(): ReadonlyMap<string, string> {
    return this._store;
  }
}

// ---------------------------------------------------------------------------
// Runtime app-state store
// ---------------------------------------------------------------------------

export interface RuntimeProviderStoreOptions {
  api: RuntimeAppStateApi;
  getAuthority: () => Promise<AppStateAuthority>;
}

function runtimeStoreOptions(): RuntimeProviderStoreOptions {
  const client = new AstridRuntimeClient();
  return {
    api: createRuntimeAppStateApi(client),
    async getAuthority() {
      const { handshake, health } = await client.ensureSession();
      return {
        actor_id: handshake.actor_id,
        realm_id: handshake.realm_id,
        runtime_instance_id: health.runtime_instance_id,
        runtime_session_id: health.runtime_session_id,
      };
    },
  };
}

/** Use the exact read version and frozen authority; never rebase a stale mutation. */
export class RuntimeProviderStore implements ProviderBackedStore {
  constructor(private readonly options: RuntimeProviderStoreOptions = runtimeStoreOptions()) {}

  private async authority(): Promise<AppStateAuthority> {
    const authority = Object.freeze({ ...await this.options.getAuthority() });
    if (Object.keys(authority).length !== 4
        || [authority.actor_id, authority.realm_id, authority.runtime_instance_id, authority.runtime_session_id]
          .some(value => typeof value !== 'string' || !value.trim())) {
      throw new Error('Extension app-state requires verified Runtime authority');
    }
    return authority;
  }

  private readValue(content: Record<string, unknown> | null): string | null {
    return typeof content?.value === 'string' ? content.value : null;
  }

  async get(key: string): Promise<string | null> {
    await this.authority();
    return this.readValue((await this.options.api.get(key)).content);
  }

  async mutate(key: string, change: (raw: string | null) => string | null): Promise<void> {
    const expectedAuthority = await this.authority();
    const current = await this.options.api.get(key);
    const value = change(this.readValue(current.content));
    await this.options.api.put(key, value === null ? {} : { value }, current.version, expectedAuthority);
  }

  async set(key: string, value: string): Promise<void> {
    await this.mutate(key, () => value);
  }

  async delete(key: string): Promise<void> {
    await this.mutate(key, () => null);
  }
}

// ---------------------------------------------------------------------------
// JSON helpers
// ---------------------------------------------------------------------------

function safeJsonParse<T>(raw: string | null, fallback: T): T {
  if (raw === null || raw === undefined) return fallback;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

// ---------------------------------------------------------------------------
// Runtime app-state size budget
// ---------------------------------------------------------------------------

/**
 * Ceiling Runtime enforces on one app-state value (`RuntimeService.APP_STATE_MAX_BYTES`).
 *
 * Runtime measures the canonical JSON of the content in UTF-8 bytes and answers
 * 422 above it, so every value written here — the `{"value":"…"}` envelope
 * included — must stay inside the limit.
 */
const APP_STATE_VALUE_MAX_BYTES = 16_384;

/** UTF-8 byte length of a well-formed string, without allocating an encoded copy. */
function utf8ByteLength(text: string): number {
  let bytes = 0;
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    if (code < 0x80) {
      bytes += 1;
    } else if (code < 0x800) {
      bytes += 2;
    } else if (code < 0xd800 || code > 0xdfff) {
      bytes += 3;
    } else if (code < 0xdc00 && text.charCodeAt(index + 1) >= 0xdc00 && text.charCodeAt(index + 1) <= 0xdfff) {
      bytes += 4;
      index += 1;
    } else {
      bytes += 3; // unpaired surrogate, encoded as the U+FFFD replacement
    }
  }
  return bytes;
}

/**
 * Exact UTF-8 byte count Runtime measures for a value stored under a key: the
 * canonical JSON of the `{ value }` content, including the escaping Runtime
 * applies to the quotes and backslashes inside the value itself.
 */
function appStateValueBytes(value: string): number {
  return utf8ByteLength(JSON.stringify({ value }));
}

/** Characters of free-form message text kept when an event has to be summarised. */
const EVENT_SUMMARY_MESSAGE_CHARS = 512;

/** Truncate free-form text, never splitting a surrogate pair. */
function truncateText(text: string, maxChars: number): string {
  if (text.length <= maxChars) return text;
  const lead = text.charCodeAt(maxChars - 1);
  const end = lead >= 0xd800 && lead <= 0xdbff ? maxChars - 1 : maxChars;
  return `${text.slice(0, end)}…`;
}

/**
 * Keep an event too large to store whole as a bounded summary.
 *
 * Identity and kind survive and the head of the message still explains what
 * happened; the potentially huge remainder (detail, diagnostic, stack) is
 * replaced by its measured size, so the record of the failure outlives it.
 */
function summarizeOversizedEvent(event: ExtensionLifecycleEvent): ExtensionLifecycleEvent {
  return Object.freeze({
    id: truncateText(event.id, 128),
    extensionId: truncateText(event.extensionId, 128),
    kind: event.kind,
    timestamp: truncateText(event.timestamp, 64),
    message: `${truncateText(event.message, EVENT_SUMMARY_MESSAGE_CHARS)} [truncated: event exceeded the app-state size budget]`,
    detail: Object.freeze({ truncated: true, originalBytes: appStateValueBytes(JSON.stringify([event])) }),
  });
}

/**
 * Bound the appended event log to the Runtime app-state ceiling.
 *
 * Runtime refuses oversized app-state content with a 422, so an unbounded
 * appender wedges for good: once the log crosses the limit every later append
 * rewrites an oversized value and is rejected. Oldest events are evicted first,
 * and an event too large to fit even on its own is summarised before eviction
 * runs, so no write built here can be oversized and no history is discarded on
 * behalf of an event that could not be stored anyway.
 */
function boundEventLog(events: ExtensionLifecycleEvent[]): ExtensionLifecycleEvent[] {
  const newest = events[events.length - 1];

  // An event that cannot fit alone is summarised rather than stored whole.
  if (appStateValueBytes(JSON.stringify([newest])) > APP_STATE_VALUE_MAX_BYTES) {
    events[events.length - 1] = summarizeOversizedEvent(newest);
  }

  // Common case: the log fits, so nothing is copied.
  if (appStateValueBytes(JSON.stringify(events)) <= APP_STATE_VALUE_MAX_BYTES) {
    return events;
  }

  // Evict oldest-first, re-measuring the serialized envelope Runtime will check.
  const survivors = events.slice();
  while (survivors.length > 1 && appStateValueBytes(JSON.stringify(survivors)) > APP_STATE_VALUE_MAX_BYTES) {
    survivors.shift();
  }
  return survivors;
}

// ---------------------------------------------------------------------------
// Provider-backed repository implementation
// ---------------------------------------------------------------------------

export class ProviderBackedExtensionStateRepository implements ExtensionStateRepository {
  private _store: ProviderBackedStore;
  private _disposed = false;

  constructor(store: ProviderBackedStore = new RuntimeProviderStore()) {
    this._store = store;
  }

  // ---- lifecycle ----------------------------------------------------------

  async initialize(): Promise<void> {
    if (this._disposed) {
      throw new Error('Repository is disposed');
    }
    // Provider-backed store is always ready — no explicit init needed
  }

  async dispose(): Promise<void> {
    this._disposed = true;
  }

  get isDisposed(): boolean {
    return this._disposed;
  }

  protected requireStore(): ProviderBackedStore {
    if (this._disposed) throw new Error('Repository is disposed');
    return this._store;
  }

  private async mutate(key: string, change: (raw: string | null) => string): Promise<void> {
    const store = this.requireStore();
    if (store.mutate) {
      await store.mutate(key, change);
    } else {
      await store.set(key, change(await store.get(key)));
    }
  }

  // ---- pack records -------------------------------------------------------

  async putPackRecord(record: ExtensionPackRecord): Promise<void> {
    await this.mutate(KEY_PACKS, raw => {
      const packs = safeJsonParse<Record<string, ExtensionPackRecord>>(raw, {});

      if (packs[record.extensionId]) {
        throw new Error(`Pack record already exists for extension "${record.extensionId}"`);
      }

      packs[record.extensionId] = record;
      return JSON.stringify(packs);
    });
  }

  async updatePackRecord(extensionId: string, record: ExtensionPackRecord): Promise<void> {
    await this.mutate(KEY_PACKS, raw => {
      const packs = safeJsonParse<Record<string, ExtensionPackRecord>>(raw, {});

      if (!packs[extensionId]) {
        throw new Error(`No pack record exists for extension "${extensionId}"`);
      }

      packs[extensionId] = record;
      return JSON.stringify(packs);
    });
  }

  async getPackRecord(extensionId: string): Promise<ExtensionPackRecord | null> {
    const store = this.requireStore();
    const raw = await store.get(KEY_PACKS);
    const packs = safeJsonParse<Record<string, ExtensionPackRecord>>(raw, {});
    return packs[extensionId] ?? null;
  }

  async getAllPackRecords(): Promise<ExtensionPackRecord[]> {
    const store = this.requireStore();
    const raw = await store.get(KEY_PACKS);
    const packs = safeJsonParse<Record<string, ExtensionPackRecord>>(raw, {});
    return Object.values(packs);
  }

  async deletePackRecord(extensionId: string): Promise<void> {
    await this.mutate(KEY_PACKS, raw => {
      const packs = safeJsonParse<Record<string, ExtensionPackRecord>>(raw, {});
      delete packs[extensionId];
      return JSON.stringify(packs);
    });
  }

  // ---- enablement state ---------------------------------------------------

  async putEnablementState(state: ExtensionEnablementState): Promise<void> {
    await this.mutate(KEY_ENABLEMENT, raw => {
      const states = safeJsonParse<Record<string, ExtensionEnablementState>>(raw, {});
      states[state.extensionId] = state;
      return JSON.stringify(states);
    });
  }

  async getEnablementState(extensionId: string): Promise<ExtensionEnablementState | null> {
    const store = this.requireStore();
    const raw = await store.get(KEY_ENABLEMENT);
    const states = safeJsonParse<Record<string, ExtensionEnablementState>>(raw, {});
    return states[extensionId] ?? null;
  }

  async getAllEnablementStates(): Promise<ExtensionEnablementState[]> {
    const store = this.requireStore();
    const raw = await store.get(KEY_ENABLEMENT);
    const states = safeJsonParse<Record<string, ExtensionEnablementState>>(raw, {});
    return Object.values(states);
  }

  async deleteEnablementState(extensionId: string): Promise<void> {
    await this.mutate(KEY_ENABLEMENT, raw => {
      const states = safeJsonParse<Record<string, ExtensionEnablementState>>(raw, {});
      delete states[extensionId];
      return JSON.stringify(states);
    });
  }

  // ---- dev overrides ------------------------------------------------------

  async putDevOverride(override: DevOverrideState): Promise<void> {
    await this.mutate(KEY_OVERRIDES, raw => {
      const overrides = safeJsonParse<Record<string, DevOverrideState>>(raw, {});
      overrides[override.extensionId] = override;
      return JSON.stringify(overrides);
    });
  }

  async getDevOverride(extensionId: string): Promise<DevOverrideState | null> {
    const store = this.requireStore();
    const raw = await store.get(KEY_OVERRIDES);
    const overrides = safeJsonParse<Record<string, DevOverrideState>>(raw, {});
    return overrides[extensionId] ?? null;
  }

  async getAllDevOverrides(): Promise<DevOverrideState[]> {
    const store = this.requireStore();
    const raw = await store.get(KEY_OVERRIDES);
    const overrides = safeJsonParse<Record<string, DevOverrideState>>(raw, {});
    return Object.values(overrides);
  }

  async deleteDevOverride(extensionId: string): Promise<void> {
    await this.mutate(KEY_OVERRIDES, raw => {
      const overrides = safeJsonParse<Record<string, DevOverrideState>>(raw, {});
      delete overrides[extensionId];
      return JSON.stringify(overrides);
    });
  }

  // ---- settings snapshots -------------------------------------------------

  async putSettingsSnapshot(snapshot: ExtensionSettingsSnapshot): Promise<void> {
    await this.mutate(KEY_SETTINGS, raw => {
      const settings = safeJsonParse<Record<string, ExtensionSettingsSnapshot>>(raw, {});
      settings[snapshot.extensionId] = snapshot;
      return JSON.stringify(settings);
    });
  }

  async getSettingsSnapshot(extensionId: string): Promise<ExtensionSettingsSnapshot | null> {
    const store = this.requireStore();
    const raw = await store.get(KEY_SETTINGS);
    const settings = safeJsonParse<Record<string, ExtensionSettingsSnapshot>>(raw, {});
    return settings[extensionId] ?? null;
  }

  async getAllSettingsSnapshots(): Promise<ExtensionSettingsSnapshot[]> {
    const store = this.requireStore();
    const raw = await store.get(KEY_SETTINGS);
    const settings = safeJsonParse<Record<string, ExtensionSettingsSnapshot>>(raw, {});
    return Object.values(settings);
  }

  async deleteSettingsSnapshot(extensionId: string): Promise<void> {
    await this.mutate(KEY_SETTINGS, raw => {
      const settings = safeJsonParse<Record<string, ExtensionSettingsSnapshot>>(raw, {});
      delete settings[extensionId];
      return JSON.stringify(settings);
    });
  }

  // ---- lifecycle events ---------------------------------------------------

  async appendLifecycleEvent(event: ExtensionLifecycleEvent): Promise<void> {
    await this.mutate(KEY_EVENTS, raw => {
      const events = safeJsonParse<ExtensionLifecycleEvent[]>(raw, []);

      // Reject duplicate IDs
      if (events.some((e) => e.id === event.id)) {
        throw new Error(`Lifecycle event with ID "${event.id}" already exists`);
      }

      events.push(event);
      return JSON.stringify(boundEventLog(events));
    });
  }

  async queryLifecycleEvents(query: LifecycleEventQuery): Promise<ExtensionLifecycleEvent[]> {
    const store = this.requireStore();
    const raw = await store.get(KEY_EVENTS);
    let all = safeJsonParse<ExtensionLifecycleEvent[]>(raw, []);

    // Filter in-memory
    if (query.extensionId) {
      all = all.filter((e) => e.extensionId === query.extensionId);
    }
    if (query.kinds && query.kinds.length > 0) {
      all = all.filter((e) => query.kinds!.includes(e.kind));
    }
    if (query.since) {
      all = all.filter((e) => e.timestamp >= query.since!);
    }
    if (query.until) {
      all = all.filter((e) => e.timestamp <= query.until!);
    }

    // Sort newest first
    all.sort((a, b) => b.timestamp.localeCompare(a.timestamp));

    const limit = query.limit ?? 100;
    if (all.length > limit) {
      all = all.slice(0, limit);
    }

    return all;
  }

  async getLifecycleEvents(extensionId: string, limit?: number): Promise<ExtensionLifecycleEvent[]> {
    return this.queryLifecycleEvents({ extensionId, limit });
  }

  // ---- project lock metadata ----------------------------------------------

  async getLock(): Promise<ExtensionLock> {
    const store = this.requireStore();
    const raw = await store.get(KEY_LOCK);
    const lock = safeJsonParse<ExtensionLock>(raw, {
      entries: {},
      lastUpdatedAt: new Date().toISOString(),
    });
    return Object.freeze({
      entries: Object.freeze({ ...lock.entries }),
      lastUpdatedAt: lock.lastUpdatedAt,
    });
  }

  async putLockEntry(entry: ExtensionLockEntry): Promise<void> {
    await this.mutate(KEY_LOCK, raw => {
      const lock = safeJsonParse<ExtensionLock>(raw, { entries: {}, lastUpdatedAt: new Date().toISOString() });
      const entries = { ...lock.entries, [entry.extensionId]: entry };
      return JSON.stringify({ entries, lastUpdatedAt: new Date().toISOString() });
    });
  }

  async deleteLockEntry(extensionId: string): Promise<void> {
    await this.mutate(KEY_LOCK, raw => {
      const lock = safeJsonParse<ExtensionLock>(raw, { entries: {}, lastUpdatedAt: new Date().toISOString() });
      const entries = { ...lock.entries };
      delete entries[extensionId];
      return JSON.stringify({ entries, lastUpdatedAt: new Date().toISOString() });
    });
  }

  // ---- composite ----------------------------------------------------------

  async getFullExtensionState(): Promise<FullExtensionState> {
    const store = this.requireStore();
    const [enablementRaw, overridesRaw, settingsRaw, packsRaw, lock] = await Promise.all([
      store.get(KEY_ENABLEMENT),
      store.get(KEY_OVERRIDES),
      store.get(KEY_SETTINGS),
      store.get(KEY_PACKS),
      this.getLock(),
    ]);

    const enablement = safeJsonParse<Record<string, ExtensionEnablementState>>(enablementRaw, {});
    const devOverrides = safeJsonParse<Record<string, DevOverrideState>>(overridesRaw, {});
    const settings = safeJsonParse<Record<string, ExtensionSettingsSnapshot>>(settingsRaw, {});
    const packs = safeJsonParse<Record<string, ExtensionPackRecord>>(packsRaw, {});

    return Object.freeze({ enablement, devOverrides, settings, packs, lock });
  }
}

/**
 * Create a provider-backed extension state repository.
 */
export function createProviderBackedExtensionStateRepository(
  store: ProviderBackedStore = new RuntimeProviderStore(),
): ProviderBackedExtensionStateRepository {
  return new ProviderBackedExtensionStateRepository(store);
}
