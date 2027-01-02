import type { AppStateAuthority } from '@/integrations/runtime/generated';
import type { PublishedGenerationHistory } from '@/integrations/runtime/client';

/**
 * The one settings store. Settings are declared in `defineSetting`, read and written through `useSetting`, and kept
 * in the Runtime's per-user app-state (one record per group: `ui.panes`, `ui.timeline.<id>`, `ext.<extension>`).
 *
 * - A group loads once when it is first used (and again on window focus or when the Runtime connects) and lives in memory.
 * - Changes are written per group after a debounce, with `expected_version`. On a 409 the group is read again and
 *   only the changed fields are laid back on top of what the Runtime now holds.
 * - A localStorage snapshot per group covers first paint and an unreachable Runtime. Callers never see it.
 * - A declaration's legacy key is imported once (written to the Runtime, then removed).
 * - Device settings are plain localStorage values behind the same API.
 */

export interface SettingRef<T = unknown> {
  /** The Runtime app-state key (`ui.panes`), or `device`. */
  readonly group: string;
  /** The field inside the group's record; for `device` the localStorage key. */
  readonly field: string;
  readonly default: T;
  readonly validate: (value: unknown) => boolean;
  readonly legacyKey?: string;
  readonly legacyParse?: (raw: string) => unknown;
  readonly mirrorKey?: string;
  readonly debounceMs?: number;
  readonly device?: boolean;
  readonly scope?: 'project' | 'draft' | 'boot';
  readonly scopeId?: string;
  /** Private preferences require a verified owner before any cache or Runtime access. */
  readonly ownerBound?: boolean;
}

export interface AppStateRecord {
  version: number;
  content: Record<string, unknown> | null;
}

export interface AppStateApi {
  get(key: string, expectedAuthority?: AppStateAuthority): Promise<AppStateRecord>;
  put(key: string, content: Record<string, unknown>, expectedVersion: number, expectedAuthority?: AppStateAuthority): Promise<AppStateRecord>;
  authority?(): Promise<Readonly<AppStateAuthority>>;
  getProjectSettings?(projectId: string, expectedAuthority: AppStateAuthority): Promise<AppStateRecord>;
  putProjectSettings?(projectId: string, content: Record<string, unknown>, expectedVersion: number, expectedAuthority: AppStateAuthority): Promise<AppStateRecord>;
  history?(projectId: string, expectedAuthority: AppStateAuthority): Promise<PublishedGenerationHistory>;
}

export interface SettingState<T> {
  status: 'loading' | 'unavailable' | 'ready';
  present: boolean;
  value: T;
  authority: Readonly<AppStateAuthority> | null;
}

export function sameSettingsAuthority(a: AppStateAuthority | null, b: AppStateAuthority | null): boolean {
  return a === b || (!!a && !!b && a.actor_id === b.actor_id && a.realm_id === b.realm_id
    && a.runtime_instance_id === b.runtime_instance_id && a.runtime_session_id === b.runtime_session_id);
}

/** A user choice in a project is private app-state, not a shared project document. */
export function toolPreferencesRef<T extends object>(toolId: string, projectId?: string | null): SettingRef<Partial<T> | undefined> {
  return { group: `preferences:${JSON.stringify([toolId, projectId ?? null])}`, field: 'settings',
    default: undefined, validate: value => !!value && typeof value === 'object' && !Array.isArray(value), ownerBound: true };
}

/** What names one group: a `SettingRef` is one, and so is `{ group, ownerBound }` for settings whose fields are not declared. */
export type GroupRef = Pick<SettingRef, 'group' | 'ownerBound' | 'scope' | 'scopeId'>;

function boundRef(ref: GroupRef): boolean {
  return ref.ownerBound === true || ref.scope === 'project' || ref.scope === 'draft';
}

export interface SettingsStoreOptions {
  api: AppStateApi;
  /** The browser storage for snapshots, legacy keys and device settings; `null` for none. */
  storage?: Storage | null;
  /**
   * False keeps the store off the Runtime until `connect()`: a page that has not connected yet makes no Runtime
   * request (its permission prompt comes first). Reads use the snapshot and changes wait. Defaults to true.
   */
  connected?: boolean;
  /**
   * True while the page is preparing to navigate away (`documentNavigation.ts`): nothing new is sent or read, changes
   * stay pending in the snapshot for the next page, and `refresh()` picks them up if the page stays.
   */
  isNavigating?: () => boolean;
}

/** The Runtime refuses records over 16 KiB of JSON. */
export const APP_STATE_MAX_BYTES = 16 * 1024;
const SNAPSHOT_PREFIX = 'astrid.settings.snapshot.v1:';
const REMOVED = Symbol('removed');
type Pending = unknown | typeof REMOVED;

type GroupStatus = 'idle' | 'loading' | 'loaded' | 'unreachable';
interface LegacyEntry { key: string; value: unknown }

interface Group {
  name: string;
  /** What readers see: the Runtime's record with this browser's unsent changes on top. */
  content: Record<string, unknown>;
  /** The Runtime's record as last read. */
  server: Record<string, unknown>;
  version: number;
  status: GroupStatus;
  pending: Map<string, Pending>;
  refs: Map<string, SettingRef>;
  legacy: Map<string, LegacyEntry>;
  /** Legacy keys to delete once the Runtime holds the value. */
  legacyGarbage: Set<string>;
  listeners: Set<() => void>;
  timer: ReturnType<typeof setTimeout> | null;
  loading: Promise<void> | null;
  flushing: Promise<void> | null;
  /** Set while a reset erases the group: nothing reads or writes it meanwhile, and the promise settles once the reset ends. */
  clearing: Promise<void> | null;
  flushAgain: boolean;
  /** The Runtime refused the pending changes (too large, or a 4xx): nothing more is sent until the next change. */
  blocked: boolean;
  authority?: Readonly<AppStateAuthority>;
  scope?: SettingRef['scope'];
  scopeId?: string;
  /** Counts the changes to what readers see; a load that changed nothing but the group's status still tells its subscribers. */
  revision: number;
  snapshotKey: string | null;
}

function sameJson(a: unknown, b: unknown): boolean {
  if (a === b) return true;
  try { return JSON.stringify(a) === JSON.stringify(b); } catch { return false; }
}

function statusOf(error: unknown): number | undefined {
  const status = typeof error === 'object' && error !== null ? (error as { status?: unknown }).status : undefined;
  return typeof status === 'number' ? status : undefined;
}

/** How long a group waits after a change before it writes. */
export function defaultDebounceMs(group: string): number {
  if (group === 'ui.editor') return 300;
  if (group.startsWith('ui.timeline.')) return 1500;
  if (group.startsWith('ext.')) return 500;
  return 0;
}

export class SettingsStore {
  private readonly api: AppStateApi;
  private readonly storage: Storage | null;
  private readonly groups = new Map<string, Group>();
  private readonly deviceListeners = new Set<() => void>();
  private readonly deviceCache = new Map<string, { raw: string | null; value: unknown }>();
  private detach: (() => void) | null = null;
  private connected: boolean;
  private readonly isNavigating: () => boolean;
  private owner: Readonly<AppStateAuthority> | null = null;
  private ownerStatus: 'idle' | 'loading' | 'ready' | 'unavailable' = 'idle';
  private ownerLoading: Promise<void> | null = null;
  private ownerRequested = false;
  private readonly ownerListeners = new Set<() => void>();
  /** Subscribers to an owner-bound group by name: told of that group's changes for the current owner, and of owner changes. */
  private readonly boundGroupListeners = new Map<string, Set<() => void>>();
  private disposed = false;

  constructor(options: SettingsStoreOptions) {
    this.api = options.api;
    this.isNavigating = options.isNavigating ?? (() => false);
    this.storage = options.storage === undefined ? safeLocalStorage() : options.storage;
    this.connected = options.connected ?? true;
  }

  // -- reading -------------------------------------------------------------------------------------------------

  get<T>(ref: SettingRef<T>): T {
    if (ref.device || ref.scope === 'boot') return this.getDevice(ref);
    const g = this.groupForRef(ref);
    if (!g) return ref.default;
    this.register(g, ref);
    this.ensureLoaded(g);
    const stored = g.content[ref.field];
    if (stored !== undefined && ref.validate(stored)) return stored as T;
    const legacy = g.legacy.get(ref.field);
    if (legacy !== undefined && !g.pending.has(ref.field) && ref.validate(legacy.value)) return legacy.value as T;
    return ref.default;
  }

  /** True once the group has been read from the Runtime (not merely from the snapshot). */
  isLoaded(group: string): boolean {
    return this.groups.get(group)?.status === 'loaded';
  }

  /** The fields a group holds, for settings whose names are not declared (extension settings). */
  fields(ref: GroupRef): string[] {
    const g = this.groupForRef(ref);
    if (!g) return [];
    this.ensureLoaded(g);
    return [...new Set([...Object.keys(g.content), ...g.legacy.keys()])].filter((field) => g.pending.get(field) !== REMOVED);
  }

  // -- writing -------------------------------------------------------------------------------------------------

  set<T>(ref: SettingRef<T>, value: T): void {
    if (ref.device || ref.scope === 'boot') { this.setDevice(ref, value); return; }
    const g = this.groupForRef(ref);
    if (!g) throw new Error('Settings owner has not been verified');
    this.register(g, ref);
    if (sameJson(this.get(ref), value) && g.content[ref.field] !== undefined) return;
    this.mutate(g, ref.field, value, ref.debounceMs);
  }

  /** Deletes a field (extension settings only; declared settings just take their default back by being set to it). */
  remove(ref: SettingRef): void {
    if (ref.device || ref.scope === 'boot') { this.removeDevice(ref); return; }
    const g = this.groupForRef(ref);
    if (!g) throw new Error('Settings owner has not been verified');
    this.register(g, ref);
    // Until the group is read from the Runtime, absence here proves nothing: the removal waits and is applied to the record.
    if (g.status === 'loaded' && g.content[ref.field] === undefined && !g.legacy.has(ref.field)) return;
    this.mutate(g, ref.field, REMOVED, ref.debounceMs);
  }

  subscribe(ref: SettingRef, listener: () => void): () => void {
    if (ref.device || ref.scope === 'boot') {
      this.deviceListeners.add(listener);
      this.attach();
      return () => { this.deviceListeners.delete(listener); };
    }
    if (boundRef(ref)) {
      this.ownerListeners.add(listener);
      this.attach();
      this.get(ref);
      return () => { this.ownerListeners.delete(listener); };
    }
    const g = this.group(ref.group);
    this.register(g, ref);
    g.listeners.add(listener);
    this.attach();
    this.ensureLoaded(g);
    return () => { g.listeners.delete(listener); };
  }

  subscribeGroup(ref: GroupRef, listener: () => void): () => void {
    if (boundRef(ref)) {
      // The owner's group does not exist until the owner is verified: the listener hears of that and of an owner
      // change, and otherwise only of this group's changes for the current owner.
      let listeners = this.boundGroupListeners.get(ref.group);
      if (!listeners) this.boundGroupListeners.set(ref.group, listeners = new Set());
      listeners.add(listener);
      this.attach();
      const g = this.groupForRef(ref);
      if (g) this.ensureLoaded(g);
      return () => {
        listeners.delete(listener);
        if (listeners.size === 0 && this.boundGroupListeners.get(ref.group) === listeners) this.boundGroupListeners.delete(ref.group);
      };
    }
    const g = this.group(ref.group);
    g.listeners.add(listener);
    this.attach();
    this.ensureLoaded(g);
    return () => { g.listeners.delete(listener); };
  }

  /** Verifies the owner (for an owner-bound group) and reads the group from the Runtime; false when that did not happen. */
  async loadGroup(ref: GroupRef): Promise<boolean> {
    if (boundRef(ref)) await this.resolveOwner();
    const g = this.groupForRef(ref);
    if (!g) return false;
    if (g.status !== 'loaded') await this.load(g);
    return g.status === 'loaded';
  }

  /**
   * Erases an owner-bound group in the Runtime and resolves only once the Runtime has acknowledged a versioned empty
   * record, even when the group was absent or already empty (a conditional write is what makes the erase hold against
   * a write landing right after the read). The group is read afresh (so fields another device added are erased too)
   * and written under the owner verified when the call began: if the owner changes meanwhile nothing is written for
   * the new owner, and this rejects.
   *
   * A reset starts only once nothing is loading or writing the group, and while it runs nothing else reads or writes
   * it, so a read begun before the reset cannot land on the acknowledged empty state. Changes this browser had not
   * yet sent are dropped with the record; changes made while the reset runs are sent after it.
   */
  async clearGroup(ref: GroupRef): Promise<void> {
    if (!boundRef(ref) || ref.scope === 'draft') throw new Error('Only an owner-bound group can be cleared');
    await this.resolveOwner();
    const g = this.groupForRef(ref);
    if (!g?.authority) throw new Error(`Settings group "${ref.group}" could not be loaded, so it was not cleared`);
    const frozen = g.authority;
    // Resets of one group run one after another; each waits for the loads and writes already in flight (one can start the other).
    for (;;) {
      if (g.clearing) await g.clearing;
      else if (g.loading) await g.loading;
      else if (g.flushing) await g.flushing.catch(() => undefined);
      else break;
    }
    let release!: () => void;
    g.clearing = new Promise<void>((resolve) => { release = resolve; });
    try {
      if (g.timer) { clearTimeout(g.timer); g.timer = null; }
      g.pending.clear();
      g.blocked = false;
      for (let attempt = 0; attempt < 4; attempt += 1) {
        if (!this.isCurrent(g)) break;
        let record: AppStateRecord;
        try { record = await this.api.get(g.name, frozen); } catch (error) {
          if (this.isAuthorityFailure(error)) this.forgetOwner(frozen);
          throw new Error(`Settings group "${ref.group}" could not be loaded, so it was not cleared`);
        }
        if (!this.isCurrent(g)) break;
        let acknowledged: AppStateRecord;
        try { acknowledged = await this.api.put(g.name, {}, record.version, frozen); } catch (error) {
          if (statusOf(error) === 409 && !this.isAuthorityFailure(error)) continue;
          if (this.isAuthorityFailure(error)) this.forgetOwner(frozen);
          throw new Error(`Settings group "${ref.group}" was not erased by the Runtime`);
        }
        if (!this.isCurrent(g)) break;
        g.legacy.clear();
        g.version = acknowledged.version;
        g.server = {};
        g.status = 'loaded';
        this.rebuild(g);
        return;
      }
      throw new Error(`Settings group "${ref.group}" was not cleared: the Runtime owner changed or the record kept changing`);
    } finally {
      g.clearing = null;
      release();
    }
  }

  // -- Runtime I/O ---------------------------------------------------------------------------------------------

  /** Writes everything pending now (the tab is hiding, or a test). */
  async flush(): Promise<void> {
    await Promise.all([...this.groups.values()].map((g) => this.flushGroup(g)));
  }

  /** The Runtime answered: load every group the page has used and send what waited. */
  async connect(): Promise<void> {
    this.connected = true;
    await this.refresh();
  }

  /** Reads every group again: window focus. */
  async refresh(): Promise<void> {
    if (this.ownerRequested) await this.resolveOwner(true);
    await Promise.all([...this.groups.values()].map(async (g) => {
      if (g.pending.size > 0) { await this.flushGroup(g); return; }
      await this.load(g);
    }));
  }

  /** Raw presence is kept separate from defaults, snapshots and an unavailable read. */
  readSetting<T>(ref: SettingRef<T>): SettingState<T> {
    const value = this.get(ref);
    if (ref.device || ref.scope === 'boot') {
      let present = false;
      try { present = this.storage?.getItem(ref.field) != null; } catch { /* Device storage may be unavailable. */ }
      return { value, authority: null, status: 'ready', present };
    }
    const g = this.groupForRef(ref);
    return { value, authority: boundRef(ref) ? this.getAuthority() : null,
      status: g?.status === 'loaded' ? 'ready'
        : g?.status === 'unreachable' || this.ownerStatus === 'unavailable' ? 'unavailable' : 'loading',
      present: !!g && Object.prototype.hasOwnProperty.call(g.content, ref.field) };
  }

  async loadSetting<T>(ref: SettingRef<T>): Promise<SettingState<T>> {
    if (ref.device || ref.scope === 'boot') return this.readSetting(ref);
    if (boundRef(ref)) await this.resolveOwner();
    const g = this.groupForRef(ref);
    if (g) {
      this.register(g, ref);
      if (g.status !== 'loaded') await this.load(g);
    }
    return this.readSetting(ref);
  }

  /** Capture this tuple in an edit callback; an old callback cannot write into a replacement owner. */
  getAuthority(): Readonly<AppStateAuthority> | null { return this.ownerStatus === 'ready' ? this.owner : null; }

  setForAuthority<T>(ref: SettingRef<T>, value: T, authority: AppStateAuthority): void {
    if (!sameSettingsAuthority(this.getAuthority(), authority)) throw new Error('Settings owner changed; edit retained locally');
    this.set(ref, value);
  }

  async saveSetting<T>(ref: SettingRef<T>, value: T, authority: AppStateAuthority): Promise<void> {
    if (ref.device || ref.scope === 'boot') { this.set(ref, value); return; }
    const state = await this.loadSetting(ref);
    if (state.status !== 'ready') throw new Error('Settings could not be loaded; draft retained');
    this.setForAuthority(ref, value, authority);
    const g = this.groupForRef(ref)!;
    await this.flushGroup(g);
    if (!this.isCurrent(g) || g.pending.size || g.status !== 'loaded') throw new Error('Settings save was not acknowledged; draft retained');
  }

  async loadPublishedHistory(projectId: string): Promise<PublishedGenerationHistory> {
    await this.resolveOwner();
    const owner = this.owner;
    if (!owner || !this.api.history) throw new Error('Generation history is unavailable');
    try {
      const history = await this.api.history(projectId, owner);
      if (!sameSettingsAuthority(owner, this.owner) || !sameSettingsAuthority(owner, history.authority)) {
        throw new Error('Generation history owner changed');
      }
      return history;
    } catch (error) {
      if (this.isAuthorityFailure(error)) this.forgetOwner(owner);
      throw error;
    }
  }

  private resolveOwner(refresh = false): Promise<void> {
    if (this.ownerLoading) return this.ownerLoading;
    if (!this.connected || this.disposed || this.isNavigating()) return Promise.resolve();
    if (!refresh && this.ownerStatus !== 'idle') return Promise.resolve();
    const previousOwner = this.ownerStatus === 'ready' ? this.owner : null;
    const previousStatus = this.ownerStatus;
    this.ownerStatus = 'loading';
    this.ownerLoading = (async () => {
      try {
        const owner = await this.api.authority?.();
        if (!owner || Object.keys(owner).length !== 4
          || [owner.actor_id, owner.realm_id, owner.runtime_instance_id, owner.runtime_session_id]
            .some(value => typeof value !== 'string' || !value)) throw new Error('Settings authority unavailable');
        if (this.disposed) return;
        if (!sameSettingsAuthority(owner, this.owner)) this.owner = Object.freeze({ ...owner });
        this.ownerStatus = 'ready';
      } catch {
        this.owner = null;
        this.ownerStatus = 'unavailable';
      }
    })().finally(() => {
      this.ownerLoading = null;
      for (const listener of [...this.ownerListeners]) listener();
      // A re-verification that finds the same owner changes nothing for a group's subscribers.
      const current = this.ownerStatus === 'ready' ? this.owner : null;
      if (previousStatus !== this.ownerStatus || !sameSettingsAuthority(previousOwner, current)) this.notifyAllBoundGroups();
    });
    if (refresh) for (const listener of [...this.ownerListeners]) listener();
    return this.ownerLoading;
  }

  private notifyAllBoundGroups(): void {
    for (const listeners of [...this.boundGroupListeners.values()]) for (const listener of [...listeners]) listener();
  }

  private notifyBoundGroup(name: string): void {
    const listeners = this.boundGroupListeners.get(name);
    if (listeners) for (const listener of [...listeners]) if (listeners.has(listener)) listener();
  }

  private isAuthorityFailure(error: unknown): boolean {
    const value = error as { kind?: string; details?: { reason?: string }; message?: string } | null;
    return value?.kind === 'identity' || /authority|owner changed/i.test(value?.details?.reason ?? value?.message ?? '');
  }

  private forgetOwner(owner: AppStateAuthority): void {
    if (!sameSettingsAuthority(this.owner, owner)) return;
    this.owner = null;
    this.ownerStatus = 'unavailable';
    for (const listener of [...this.ownerListeners]) listener();
    this.notifyAllBoundGroups();
  }

  private isCurrent(g: Group): boolean {
    return !this.disposed && (!g.authority || sameSettingsAuthority(g.authority, this.owner));
  }

  private groupForRef(ref: GroupRef): Group | null {
    if (!boundRef(ref)) return this.group(ref.group);
    this.ownerRequested = true;
    if (!this.owner || this.ownerStatus !== 'ready') { void this.resolveOwner(); return null; }
    return this.group(ref.group, ref, this.owner);
  }

  private readGroup(g: Group): Promise<AppStateRecord> {
    if (g.scope === 'draft') return draftRecord(g.snapshotKey!, undefined);
    if (g.scope === 'project') {
      if (!this.api.getProjectSettings) return Promise.reject(new Error('Project settings unavailable'));
      return this.api.getProjectSettings(g.scopeId!, g.authority!);
    }
    return g.authority ? this.api.get(g.name, g.authority) : this.api.get(g.name);
  }

  private writeGroup(g: Group, body: Record<string, unknown>): Promise<AppStateRecord> {
    if (g.scope === 'draft') return draftRecord(g.snapshotKey!, { content: body, version: g.version });
    if (g.scope === 'project') {
      if (!this.api.putProjectSettings) return Promise.reject(new Error('Project settings unavailable'));
      return this.api.putProjectSettings(g.scopeId!, body, g.version, g.authority!);
    }
    return g.authority ? this.api.put(g.name, body, g.version, g.authority) : this.api.put(g.name, body, g.version);
  }

  /** A save receipt can only clear the exact durable draft revision its caller saved. */
  async acknowledgeDraft(ref: SettingRef, version: number, receipt: { project_id: string }, authority: AppStateAuthority): Promise<boolean> {
    if (ref.scope !== 'draft' || receipt.project_id !== ref.scopeId || !sameSettingsAuthority(this.owner, authority)) return false;
    const g = this.groupForRef(ref);
    if (!g || g.pending.size || g.version !== version) return false;
    const removed = await deleteDraftRecord(g.snapshotKey!, version);
    if (removed && this.isCurrent(g) && g.version === version && g.pending.size === 0) {
      g.version = version + 1;
      g.server = {};
      this.rebuild(g);
    }
    return removed;
  }

  draftVersion(ref: SettingRef): number | null {
    const g = this.groupForRef(ref);
    return ref.scope === 'draft' && g?.status === 'loaded' && !g.pending.size ? g.version : null;
  }

  private ensureLoaded(g: Group): void {
    if (g.status === 'idle' && this.connected) void this.load(g);
  }

  private load(g: Group): Promise<void> {
    if (g.loading) return g.loading;
    // A reset is erasing the group: reading now could bring back what it erases, and it leaves the group loaded.
    if (g.clearing) return g.clearing;
    if (!this.connected || this.isNavigating() || !this.isCurrent(g)) return Promise.resolve();
    const statusBefore = g.status;
    g.status = g.status === 'loaded' ? 'loaded' : 'loading';
    const revision = g.revision;
    g.loading = (async () => {
      try {
        const record = await this.readGroup(g);
        if (!this.isCurrent(g)) return;
        g.version = record.version;
        g.server = record.content ?? {};
        g.status = 'loaded';
        this.afterServerState(g);
      } catch (error) {
        if (g.authority || g.status !== 'loaded') g.status = 'unreachable';
        if (g.authority && this.isAuthorityFailure(error)) this.forgetOwner(g.authority);
      } finally {
        g.loading = null;
        if (g.authority) {
          for (const listener of [...this.ownerListeners]) listener();
          if (this.isCurrent(g) && g.revision === revision && g.status !== statusBefore) this.notifyBoundGroup(g.name);
        }
      }
    })();
    return g.loading;
  }

  private flushGroup(g: Group): Promise<void> {
    if (g.timer) { clearTimeout(g.timer); g.timer = null; }
    if (g.blocked || !this.connected || this.isNavigating() || !this.isCurrent(g)) return Promise.resolve();
    // A reset is erasing the group: what is pending now is sent once it is done.
    if (g.clearing) return g.clearing.then(() => this.flushGroup(g));
    // A write already in flight: this call resolves after the changes made meanwhile have been sent too.
    if (g.flushing) { g.flushAgain = true; return g.flushing.then(() => (g.pending.size > 0 ? this.flushGroup(g) : undefined)); }
    // A load in flight may import legacy values: wait for it, then send what it left pending.
    if (g.pending.size === 0) return g.loading ? g.loading.then(() => (g.pending.size > 0 ? this.flushGroup(g) : undefined)) : Promise.resolve();
    g.flushing = (async () => {
      if (g.loading) await g.loading;
      if (g.status !== 'loaded') await this.load(g);
      if (g.status !== 'loaded' || !this.isCurrent(g)) return;
      for (let attempt = 0; attempt < 4 && g.pending.size > 0; attempt += 1) {
        const sent = new Map(g.pending);
        const body: Record<string, unknown> = { ...g.server };
        for (const [field, value] of sent) {
          if (value === REMOVED) delete body[field]; else body[field] = value;
        }
        if (new TextEncoder().encode(JSON.stringify(body)).length > APP_STATE_MAX_BYTES) {
          console.warn(`[settings] ${g.name} is over the ${APP_STATE_MAX_BYTES} byte limit; the change stays on this browser`);
          g.blocked = true;
          return;
        }
        try {
          if (!this.isCurrent(g)) return;
          const record = await this.writeGroup(g, body);
          if (!this.isCurrent(g)) return;
          g.version = record.version;
          g.server = record.content ?? body;
          for (const [field, value] of sent) if (g.pending.get(field) === value) g.pending.delete(field);
          this.afterServerState(g, false);
          return;
        } catch (error) {
          if (g.authority && this.isAuthorityFailure(error)) {
            g.blocked = true;
            this.forgetOwner(g.authority);
            return;
          }
          const status = statusOf(error);
          if (status === 409) {
            // A recovery slot belongs to one exact revision. A stale tab must retain
            // its edit locally instead of rebasing it over a newer durable draft.
            if (g.scope === 'draft') { g.blocked = true; return; }
            // Someone else wrote first: read again and lay only our changed fields back on top.
            try {
              const record = await this.readGroup(g);
              if (!this.isCurrent(g)) return;
              g.version = record.version;
              g.server = record.content ?? {};
              this.afterServerState(g, false);
            } catch (readError) {
              g.status = 'unreachable';
              if (g.authority && this.isAuthorityFailure(readError)) this.forgetOwner(g.authority);
              return;
            }
            continue;
          }
          if (status !== undefined && status >= 400 && status < 500 && status !== 401 && status !== 408 && status !== 429) {
            // The Runtime refuses this content: keep the change (and its old browser key) here and stop
            // retrying until the next change.
            console.warn(`[settings] ${g.name} was refused (${status}); the change stays on this browser`);
            g.blocked = true;
            return;
          }
          g.status = 'unreachable';
          return;
        }
      }
    })().finally(() => {
      // Runs after `g.flushing` is assigned (a synchronous return from the body would otherwise leave it set for good).
      g.flushing = null;
      if (g.flushAgain) { g.flushAgain = false; if (g.pending.size > 0) this.schedule(g, 0); }
    });
    return g.flushing;
  }

  // -- state ---------------------------------------------------------------------------------------------------

  private group(name: string, ref?: GroupRef, authority?: Readonly<AppStateAuthority>): Group {
    const identity = authority && [authority.realm_id, authority.actor_id, authority.runtime_instance_id, authority.runtime_session_id];
    const key = authority ? JSON.stringify([identity, name]) : name;
    let g = this.groups.get(key);
    if (!g) {
      g = {
        name, content: {}, server: {}, version: 0, status: 'idle', pending: new Map(), refs: new Map(), legacy: new Map(),
        legacyGarbage: new Set(), listeners: new Set(), timer: null, loading: null,
        flushing: null, clearing: null, flushAgain: false, blocked: false, authority, scope: ref?.scope, scopeId: ref?.scopeId,
        revision: 0,
        snapshotKey: ref?.scope === 'draft'
          ? JSON.stringify([authority!.realm_id, authority!.actor_id, name])
          : authority ? `astrid.settings.snapshot.v2:${key}` : SNAPSHOT_PREFIX + name,
      };
      if (g.scope !== 'draft') this.restoreSnapshot(g);
      this.groups.set(key, g);
    }
    return g;
  }

  private register(g: Group, ref: SettingRef): void {
    if (g.refs.has(ref.field)) return;
    g.refs.set(ref.field, ref);
    const legacyKey = ref.legacyKey ?? ref.mirrorKey;
    // An unowned browser key cannot establish who owns a private preference.
    if (legacyKey && !g.authority) this.readLegacy(g, ref, legacyKey);
    if (g.status === 'loaded') this.afterServerState(g);
  }

  private readLegacy(g: Group, ref: SettingRef, key: string): void {
    const raw = this.read(key);
    if (raw === null) return;
    let value: unknown;
    try { value = ref.legacyParse ? ref.legacyParse(raw) : JSON.parse(raw); } catch { value = undefined; }
    if (value !== undefined && ref.validate(value)) g.legacy.set(ref.field, { key, value });
    else if (ref.legacyKey) g.legacyGarbage.add(key);
  }

  /** The Runtime's record is known: lay pending changes on top, import legacy values, tidy legacy keys. */
  private afterServerState(g: Group, scheduleWrite = true): void {
    for (const [field, entry] of [...g.legacy]) {
      if (field in g.server) {
        // The Runtime already holds it (or has just been given it): the old browser key is spent.
        g.legacyGarbage.add(entry.key);
        g.legacy.delete(field);
      } else if (!g.pending.has(field)) {
        // Import: a legacy value the Runtime does not hold yet becomes a pending write.
        g.pending.set(field, entry.value);
      }
    }
    // A removal of a field the Runtime does not hold is already done.
    for (const [field, value] of [...g.pending]) if (value === REMOVED && !(field in g.server)) g.pending.delete(field);
    this.rebuild(g);
    if (g.pending.size > 0) { if (scheduleWrite && !g.timer) this.schedule(g, 0); } else this.removeLegacyKeys(g);
  }

  private removeLegacyKeys(g: Group): void {
    if (g.status !== 'loaded' || g.pending.size > 0) return;
    const mirrored = new Set([...g.refs.values()].map((ref) => ref.mirrorKey));
    for (const key of g.legacyGarbage) if (!mirrored.has(key)) this.remove_(key);
    g.legacyGarbage.clear();
  }

  private mutate(g: Group, field: string, value: Pending, debounceMs: number | undefined): void {
    g.pending.set(field, value);
    g.blocked = false;
    const legacy = g.legacy.get(field);
    if (legacy) { g.legacyGarbage.add(legacy.key); g.legacy.delete(field); }
    this.rebuild(g);
    this.schedule(g, debounceMs ?? defaultDebounceMs(g.name));
  }

  private schedule(g: Group, delay: number): void {
    if (g.timer) clearTimeout(g.timer);
    g.timer = setTimeout(() => { g.timer = null; void this.flushGroup(g); }, delay);
  }

  /** Recomputes what readers see, keeps old object identities where nothing changed, writes the snapshot, notifies. */
  private rebuild(g: Group): void {
    const next: Record<string, unknown> = {};
    for (const [field, value] of Object.entries(g.server)) {
      next[field] = sameJson(g.content[field], value) ? g.content[field] : value;
    }
    for (const [field, value] of g.pending) {
      if (value === REMOVED) delete next[field]; else next[field] = sameJson(g.content[field], value) ? g.content[field] : value;
    }
    const changed = !sameJson(Object.keys(next).sort(), Object.keys(g.content).sort())
      || Object.keys(next).some((field) => next[field] !== g.content[field]);
    g.content = next;
    this.writeSnapshot(g);
    this.mirror(g);
    if (changed) {
      g.revision += 1;
      for (const listener of [...g.listeners]) listener();
      if (g.authority) {
        for (const listener of [...this.ownerListeners]) listener();
        if (this.isCurrent(g)) this.notifyBoundGroup(g.name);
      }
    }
  }

  private mirror(g: Group): void {
    for (const ref of g.refs.values()) {
      if (!ref.mirrorKey) continue;
      const value = g.content[ref.field];
      if (value !== undefined && ref.validate(value)) this.write(ref.mirrorKey, JSON.stringify(value));
    }
  }

  private restoreSnapshot(g: Group): void {
    const raw = g.snapshotKey && this.read(g.snapshotKey);
    if (!raw) return;
    try {
      const snapshot = JSON.parse(raw) as { content?: unknown; pending?: unknown; removed?: unknown };
      if (!snapshot.content || typeof snapshot.content !== 'object' || Array.isArray(snapshot.content)) return;
      g.content = snapshot.content as Record<string, unknown>;
      // The snapshot is the last state this browser knew of the Runtime (less its unsent changes): until the Runtime
      // answers, changes are laid on top of it. A write always loads first, so this seed is never sent as is.
      g.server = { ...g.content };
      // Changes this browser made but the Runtime never confirmed (the tab closed first) are still to be sent.
      if (Array.isArray(snapshot.pending)) {
        for (const field of snapshot.pending) {
          if (typeof field === 'string' && field in g.content) { g.pending.set(field, g.content[field]); delete g.server[field]; }
        }
      }
      if (Array.isArray(snapshot.removed)) {
        for (const field of snapshot.removed) if (typeof field === 'string') g.pending.set(field, REMOVED);
      }
    } catch { /* A broken snapshot is the same as none. */ }
  }

  private writeSnapshot(g: Group): void {
    if (g.scope === 'draft' || !g.snapshotKey) return;
    const pending: string[] = [];
    const removed: string[] = [];
    for (const [field, value] of g.pending) (value === REMOVED ? removed : pending).push(field);
    this.write(g.snapshotKey, JSON.stringify({ content: g.content, pending, removed }));
  }

  // -- device settings -----------------------------------------------------------------------------------------

  private getDevice<T>(ref: SettingRef<T>): T {
    const raw = this.read(ref.field);
    const cached = this.deviceCache.get(ref.field);
    if (cached && cached.raw === raw) return (cached.value === undefined ? ref.default : cached.value) as T;
    let value: unknown;
    if (raw !== null) {
      try { value = ref.legacyParse ? ref.legacyParse(raw) : JSON.parse(raw); } catch { value = undefined; }
      if (value !== undefined && !ref.validate(value)) value = undefined;
    }
    this.deviceCache.set(ref.field, { raw, value });
    return (value === undefined ? ref.default : value) as T;
  }

  private setDevice<T>(ref: SettingRef<T>, value: T): void {
    this.write(ref.field, JSON.stringify(value));
    // With storage blocked the write is lost; keeping the value here means the page still sees what the person chose.
    this.deviceCache.set(ref.field, { raw: this.read(ref.field), value });
    for (const listener of [...this.deviceListeners]) listener();
  }

  private removeDevice(ref: SettingRef): void {
    this.remove_(ref.field);
    for (const listener of [...this.deviceListeners]) listener();
  }

  // -- browser -------------------------------------------------------------------------------------------------

  private read(key: string): string | null {
    try { return this.storage?.getItem(key) ?? null; } catch { return null; }
  }

  private write(key: string, value: string): void {
    try { this.storage?.setItem(key, value); } catch { /* Storage full or blocked: the Runtime still holds the value. */ }
  }

  private remove_(key: string): void {
    try { this.storage?.removeItem(key); } catch { /* Nothing to tidy. */ }
  }

  /** Window focus re-reads, a hiding tab flushes, another tab's device write wakes device readers. Attached once. */
  private attach(): void {
    if (this.detach || typeof window === 'undefined' || typeof window.addEventListener !== 'function' || typeof document === 'undefined') return;
    const onFocus = () => { void this.refresh(); };
    const onHide = () => { void this.flush(); };
    const onVisibility = () => { if (document.visibilityState === 'hidden') onHide(); };
    const onStorage = (event: StorageEvent) => {
      if (event.storageArea !== this.storage) return;
      for (const listener of [...this.deviceListeners]) listener();
    };
    window.addEventListener('focus', onFocus);
    window.addEventListener('pagehide', onHide);
    window.addEventListener('storage', onStorage);
    document.addEventListener('visibilitychange', onVisibility);
    this.detach = () => {
      window.removeEventListener('focus', onFocus);
      window.removeEventListener('pagehide', onHide);
      window.removeEventListener('storage', onStorage);
      document.removeEventListener('visibilitychange', onVisibility);
      this.detach = null;
    };
  }

  /** Stops the window listeners and timers (tests). */
  dispose(): void {
    this.disposed = true;
    this.detach?.();
    for (const g of this.groups.values()) if (g.timer) clearTimeout(g.timer);
  }
}

// Drafts are recovery slots, never an outbox. CAS and acknowledgement run in one IndexedDB transaction.
async function openDrafts(): Promise<IDBDatabase> {
  if (typeof indexedDB === 'undefined') throw new Error('IndexedDB draft recovery is unavailable');
  return new Promise((resolve, reject) => {
    const request = indexedDB.open('astrid.settings-drafts', 1);
    request.addEventListener('upgradeneeded', () => { request.result.createObjectStore('drafts'); });
    request.addEventListener('success', () => resolve(request.result));
    request.addEventListener('error', () => reject(request.error));
  });
}

async function draftRecord(key: string, write: AppStateRecord | undefined): Promise<AppStateRecord> {
  const db = await openDrafts();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction('drafts', write ? 'readwrite' : 'readonly');
      const store = tx.objectStore('drafts');
      const request = store.get(key);
      let result: AppStateRecord;
      let failure: Error | undefined;
      request.addEventListener('success', () => {
        result = request.result ?? { version: 0, content: null };
        if (!write) return;
        if (result.version !== write.version) {
          failure = Object.assign(new Error('Draft version conflict'), { status: 409 });
          return;
        }
        result = { version: result.version + 1, content: write.content };
        store.put(result, key);
      });
      tx.addEventListener('complete', () => failure ? reject(failure) : resolve(result));
      tx.addEventListener('abort', () => reject(tx.error ?? new Error('Draft transaction aborted')));
      tx.addEventListener('error', () => reject(tx.error ?? new Error('Draft transaction failed')));
    });
  } finally { db.close(); }
}

async function deleteDraftRecord(key: string, version: number): Promise<boolean> {
  const db = await openDrafts();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction('drafts', 'readwrite');
      const store = tx.objectStore('drafts');
      const request = store.get(key);
      let removed = false;
      request.addEventListener('success', () => {
        // Keep a versioned tombstone so an old receipt cannot match a later recreated slot (ABA).
        if (request.result?.version === version) { store.put({ version: version + 1, content: null }, key); removed = true; }
      });
      tx.addEventListener('complete', () => resolve(removed));
      tx.addEventListener('abort', () => reject(tx.error ?? new Error('Draft acknowledgement aborted')));
      tx.addEventListener('error', () => reject(tx.error ?? new Error('Draft acknowledgement failed')));
    });
  } finally { db.close(); }
}

function safeLocalStorage(): Storage | null {
  try { return typeof localStorage === 'undefined' ? null : localStorage; } catch { return null; }
}
