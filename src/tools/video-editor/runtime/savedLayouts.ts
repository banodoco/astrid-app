/**
 * savedLayouts — App-local *named* saved layouts over the panel slot registry
 * (Plan 24 `LW-3`; durable and versioned by `R1.5`).
 *
 * The registry keeps exactly one *step* of prior layout (owner amendment 8),
 * which is what `Esc` / "restore prior layout" reverses. A creator also wants to
 * name an arrangement and come back to it later ("my review layout"). That is a
 * different, equally App-local thing: a small map from a name to a captured
 * arrangement, re-applied through the registry's own primitives so a restored
 * layout never invents a second placement path.
 *
 * The map is not only in memory (R1.5). Every save serializes a plain, JSON-safe
 * `SavedLayoutRecord` — its own `formatVersion`, the captured placement order,
 * visibility and size class, and the definition/binding each panel was saved
 * against — and writes the set through to App-local browser storage, keyed per
 * workspace/editor. Creating the map reads that store back, so a named layout
 * saved before a shell/provider remount is still listed and still applies when
 * the same workspace reopens. Applying one checks the record's format version
 * and its panel-definition bindings against the live registry, and refuses — with
 * a recorded reason, never a throw into the UI — a representation this build
 * cannot honestly reproduce.
 *
 * Nothing here is a document, a revision or a second state owner (owner Move C):
 * a saved layout is a plain snapshot the App holds, and applying one is the same
 * `show`/`hide`/`movePanel`/`setPanelSizeClass` vocabulary the registry already
 * exposes (owner Move C — synchronous App-local operations over persistent
 * mounted slots).
 */

import {
  DEFAULT_PANEL_SIZE_CLASS,
  PANEL_SIZE_CLASSES,
  type PanelSizeBox,
  type PanelSizeClass,
} from './panelAdaptiveSize.ts';
import type {
  PanelLayoutSnapshot,
  PanelSlotRegistryApi,
} from './panelSlotRegistry.ts';

/** The saved-layout representation this build writes and reads (R1.5). */
export const SAVED_LAYOUT_FORMAT_VERSION = 1;

/** The App-local storage key root; the workspace/editor scope is appended. */
export const SAVED_LAYOUTS_STORAGE_KEY = 'astrid.app.videoEditor.savedLayouts';

/** The durable key one workspace/editor's saved layouts live under. */
export function savedLayoutsStorageKey(scope?: string | null): string {
  return scope ? `${SAVED_LAYOUTS_STORAGE_KEY}:${scope}` : SAVED_LAYOUTS_STORAGE_KEY;
}

/**
 * The durable App-local store a saved layout lives in: the two operations of the
 * browser's own `localStorage`, so a test can hand in its own and nothing here
 * depends on a storage singleton.
 */
export interface SavedLayoutStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/**
 * The browser's durable App-local store, or null where there is none (a server
 * render, or a privacy mode that refuses access). Nothing is persisted in that
 * case; the in-memory map still works for the session.
 */
export function browserSavedLayoutStorage(): SavedLayoutStorage | null {
  if (typeof window === 'undefined') return null;
  try {
    return window.localStorage ?? null;
  } catch {
    return null;
  }
}

/** One panel's captured arrangement, as persisted: JSON-safe, no live identity. */
export interface SavedLayoutPanelRecord {
  readonly panelId: string;
  readonly hidden: boolean;
  readonly order: number;
  readonly sizeClass: PanelSizeClass;
  /**
   * R1.3 — the panel's own box as saved, or null for a panel the layout sized
   * itself. A class alone cannot tell two widths in one class apart, so this is
   * what makes a reopened named layout put back the width the artist had.
   */
  readonly sizeBox: PanelSizeBox | null;
  /**
   * RS1.1 — the definition the panel was bound to when the layout was saved
   * (`null` for a panel that was live but unbound). Applying checks these against
   * the live registry, so a layout saved against another definition or version is
   * refused instead of silently placing the wrong component.
   */
  readonly componentId: string | null;
  readonly definitionVersion: number | null;
  readonly binding: string | null;
}

/** One named layout as it is persisted (R1.5). */
export interface SavedLayoutRecord {
  /** The representation's own version; a reader refuses one it does not know. */
  readonly formatVersion: number;
  readonly name: string;
  /** When it was saved, on the App-local clock — for a surface that lists them. */
  readonly savedAt: number;
  readonly panels: readonly SavedLayoutPanelRecord[];
}

/** Why `apply` refused a saved layout (R1.5). */
export type SavedLayoutRefusalReason = 'unknown-name' | 'format-version' | 'definition-incompatible';

/** A refused apply, with the reason recorded rather than thrown (R1.5). */
export interface SavedLayoutRefusal {
  readonly name: string;
  readonly reason: SavedLayoutRefusalReason;
  readonly detail: string;
}

/** How a caller wires the durable store and its workspace/editor scope (R1.5). */
export interface SavedLayoutsOptions {
  /** Durable App-local storage; omit (or null) for an editor that has none. */
  readonly storage?: SavedLayoutStorage | null;
  /** The workspace/editor these layouts belong to; scopes the storage key. */
  readonly scopeKey?: string | null;
}

export interface SavedLayouts {
  /** Capture the current arrangement under `name`, replacing any earlier one. */
  save(name: string): PanelLayoutSnapshot;
  /**
   * Re-apply a saved arrangement. False (and inert) when no such name is saved,
   * when the record's format version is not the one this build writes, or when
   * its panel-definition bindings do not match the live registry (R1.5) — the
   * refusal is recorded for {@link SavedLayouts.lastRefusal} and nothing moves.
   */
  apply(name: string): boolean;
  /**
   * The reason `apply(name)` would refuse right now, or null when it would
   * apply; the answer is recorded, so a surface can say why (R1.5). Ask it
   * *before* an apply that must not disturb the arrangement if it is refused.
   */
  refusalFor(name: string): SavedLayoutRefusal | null;
  /** Why the last `apply`/`refusalFor` was refused, or null (R1.5). */
  lastRefusal(): SavedLayoutRefusal | null;
  has(name: string): boolean;
  /** Saved names, in first-saved order. */
  names(): readonly string[];
  remove(name: string): void;
  /** The stored snapshot, or null — for a surface that lists saved layouts. */
  snapshotOf(name: string): PanelLayoutSnapshot | null;
  /** The durable representation of a saved layout, or null (R1.5). */
  recordOf(name: string): SavedLayoutRecord | null;
}

function isPanelSizeClass(value: unknown): value is PanelSizeClass {
  return typeof value === 'string' && (PANEL_SIZE_CLASSES as readonly string[]).includes(value);
}

/**
 * R1.3 — read a persisted panel box. A record this build wrote carries the two
 * numbers it measured; anything else (a record from before the box was saved, a
 * value a creator edited by hand) is "no box", so the layout sizes that panel
 * itself rather than being clamped to a phantom dimension.
 */
function readSizeBox(raw: unknown): PanelSizeBox | null {
  if (!raw || typeof raw !== 'object') return null;
  const value = raw as Record<string, unknown>;
  const { width, height } = value;
  if (typeof width !== 'number' || typeof height !== 'number') return null;
  if (!Number.isFinite(width) || !Number.isFinite(height)) return null;
  if (width <= 0 || height <= 0) return null;
  return { width, height };
}

/**
 * Read the persisted panel records. Storage is App-local and a creator can edit
 * it by hand, so an entry that is not a panel record is skipped rather than
 * trusted; everything a live reader needs from a record this build wrote is
 * preserved, including the definition identity the compatibility check uses.
 */
function readPanelRecords(raw: unknown): readonly SavedLayoutPanelRecord[] {
  if (!Array.isArray(raw)) return [];
  const panels: SavedLayoutPanelRecord[] = [];
  raw.forEach((candidate, order) => {
    if (!candidate || typeof candidate !== 'object') return;
    const value = candidate as Record<string, unknown>;
    if (typeof value.panelId !== 'string' || value.panelId.length === 0) return;
    panels.push({
      panelId: value.panelId,
      hidden: value.hidden === true,
      order: typeof value.order === 'number' ? value.order : order,
      sizeClass: isPanelSizeClass(value.sizeClass) ? value.sizeClass : DEFAULT_PANEL_SIZE_CLASS,
      sizeBox: readSizeBox(value.sizeBox),
      componentId: typeof value.componentId === 'string' ? value.componentId : null,
      definitionVersion: typeof value.definitionVersion === 'number' ? value.definitionVersion : null,
      binding: typeof value.binding === 'string' ? value.binding : null,
    });
  });
  return panels;
}

/**
 * Read the persisted layouts. A record whose `formatVersion` is not the one this
 * build writes is kept, not dropped: `apply` then refuses it with the reason
 * recorded, so a surface can explain a layout written by another build instead
 * of it silently vanishing from the list.
 */
function readRecords(raw: string | null): readonly SavedLayoutRecord[] {
  if (!raw) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const records: SavedLayoutRecord[] = [];
  for (const candidate of parsed) {
    if (!candidate || typeof candidate !== 'object') continue;
    const value = candidate as Record<string, unknown>;
    if (typeof value.name !== 'string' || value.name.length === 0) continue;
    records.push({
      formatVersion: typeof value.formatVersion === 'number' ? value.formatVersion : 0,
      name: value.name,
      savedAt: typeof value.savedAt === 'number' ? value.savedAt : 0,
      panels: readPanelRecords(value.panels),
    });
  }
  return records;
}

export function createSavedLayouts(registry: PanelSlotRegistryApi, options?: SavedLayoutsOptions): SavedLayouts {
  const storage = options?.storage ?? null;
  const storageKey = savedLayoutsStorageKey(options?.scopeKey);
  // The working copy, and the durable truth of the last write. Reading the store
  // once, here, is the reopen reader: a provider remount starts from exactly what
  // the previous editor session saved.
  const saved = new Map<string, SavedLayoutRecord>();
  // R1.6 — instance identity per saved name. A capture records each live entry's
  // host node; a panel removed after the save and re-registered under the same
  // id gets a NEW host node, so comparing the recorded one against the live one
  // tells an original instance from its replacement. A replacement keeps its own
  // visibility, size and place instead of inheriting the captured ones, exactly
  // as the registry's own `RS1.12` restore distinguishes them.
  //
  // A record read back from App-local storage has no live identity to compare —
  // the editor it was saved in is gone — so its ids are the instances the reopen
  // re-registered; that is what the compatibility check below is for.
  const savedIdentity = new Map<string, ReadonlyMap<string, unknown>>();
  let refusal: SavedLayoutRefusal | null = null;

  for (const record of readRecords(storage ? storage.getItem(storageKey) : null)) {
    saved.set(record.name, record);
  }

  /** Each live panel's current entry identity, keyed by panel id. */
  function identityNow(): ReadonlyMap<string, unknown> {
    return new Map(registry.getSnapshot().panels.map((panel) => [panel.panelId, panel.hostNode]));
  }

  /** The current arrangement as the durable record for `name` (R1.5). */
  function captureRecord(name: string): SavedLayoutRecord {
    return Object.freeze({
      formatVersion: SAVED_LAYOUT_FORMAT_VERSION,
      name,
      savedAt: Date.now(),
      panels: Object.freeze(registry.getSnapshot().panels.map((panel, order) => {
        const definition = registry.definitionFor(panel.panelId);
        return Object.freeze({
          panelId: panel.panelId,
          hidden: panel.hidden,
          order,
          sizeClass: panel.sizeClass,
          // R1.3 — the box travels with the class, so applying a saved layout
          // restores the width and not only the class it happened to share.
          sizeBox: panel.sizeBox,
          componentId: definition?.componentId ?? null,
          definitionVersion: definition?.version ?? null,
          binding: registry.bindingOf(panel.panelId),
        });
      })),
    });
  }

  /** The registry-shaped snapshot one record describes. */
  function snapshotOfRecord(record: SavedLayoutRecord): PanelLayoutSnapshot {
    return Object.freeze({
      entries: Object.freeze(record.panels.map((panel, order) => Object.freeze({
        panelId: panel.panelId,
        lifecycle: panel.hidden ? ('hidden' as const) : ('visible' as const),
        hidden: panel.hidden,
        order: panel.order ?? order,
        sizeClass: panel.sizeClass,
        sizeBox: panel.sizeBox,
        // A saved layout restores placement and visibility, not a DOM node: the
        // mount point that existed at save time is gone by the time it applies.
        slotNode: null,
      }))),
    });
  }

  function persist(): void {
    if (!storage) return;
    try {
      storage.setItem(storageKey, JSON.stringify([...saved.values()]));
    } catch {
      // A full or blocked store must not lose the layout the App already holds.
    }
  }

  /**
   * The compatibility check (R1.5). A record is applicable only while the
   * definition each saved panel was bound to is still the definition the live
   * registry binds that id to — same component, same version, same binding. A
   * panel the record names that is not live is not a refusal: a removed panel is
   * never resurrected, exactly as the apply itself leaves it out.
   */
  function incompatibleBinding(record: SavedLayoutRecord): string | null {
    for (const panel of record.panels) {
      if (panel.componentId === null || !registry.has(panel.panelId)) continue;
      const definition = registry.definitionFor(panel.panelId);
      const binding = registry.bindingOf(panel.panelId);
      if (
        definition?.componentId === panel.componentId
        && definition.version === panel.definitionVersion
        && binding === panel.binding
      ) {
        continue;
      }
      const live = definition ? `${definition.componentId}@${definition.version}` : 'no definition';
      return `panel '${panel.panelId}' is bound to ${live}, but '${record.name}' was saved against ${panel.componentId}@${panel.definitionVersion}`;
    }
    return null;
  }

  /** The verdict for one name; recorded so `lastRefusal` can report it. */
  function evaluate(name: string): SavedLayoutRefusal | null {
    const record = saved.get(name);
    if (!record) {
      refusal = { name, reason: 'unknown-name', detail: `no saved layout named '${name}'` };
    } else if (record.formatVersion !== SAVED_LAYOUT_FORMAT_VERSION) {
      refusal = {
        name,
        reason: 'format-version',
        detail: `saved layout '${name}' is format version ${record.formatVersion}; this editor applies ${SAVED_LAYOUT_FORMAT_VERSION}`,
      };
    } else {
      const incompatible = incompatibleBinding(record);
      refusal = incompatible ? { name, reason: 'definition-incompatible', detail: incompatible } : null;
    }
    return refusal;
  }

  function applySnapshot(name: string, record: SavedLayoutRecord): void {
    const snapshot = snapshotOfRecord(record);
    const captured = savedIdentity.get(name);
    const current = identityNow();
    // A panel applies only while its ORIGINAL instance is still live: neither a
    // removed id nor a replacement bound under it may inherit the captured
    // visibility or size.
    const isOriginal = (panelId: string): boolean =>
      registry.has(panelId) && (captured === undefined || captured.get(panelId) === current.get(panelId));

    // Visibility and size first, so the placement moves act on the intended
    // panels. A panel the snapshot never named is left exactly as it is.
    for (const entry of snapshot.entries) {
      if (!isOriginal(entry.panelId)) continue;
      if (entry.hidden) registry.hide(entry.panelId);
      else registry.show(entry.panelId);
      // R1.3 — a saved box is re-applied as the panel's own box (which
      // re-classifies it); a panel saved without one takes the captured class.
      if (entry.sizeBox) registry.setPanelSizeBox(entry.panelId, entry.sizeBox);
      else registry.setPanelSizeClass(entry.panelId, entry.sizeClass);
    }
    // Placement restores the captured order ahead of anything registered since,
    // exactly as `restorePriorLayout` does. The old loop moved each panel while
    // reading the mutating list, so it landed saved A,B,C from C,B,A as B,A,C.
    // Build the whole target order once — captured originals in their saved
    // order, then every other live panel in its current order — and move from
    // the last panel backwards, so each move settles the one before it.
    const wanted: string[] = [];
    const placed = new Set<string>();
    for (const entry of snapshot.entries) {
      if (placed.has(entry.panelId) || !isOriginal(entry.panelId)) continue;
      placed.add(entry.panelId);
      wanted.push(entry.panelId);
    }
    for (const panelId of registry.panelIds()) {
      if (!placed.has(panelId)) wanted.push(panelId);
    }
    for (let index = wanted.length - 1; index >= 0; index -= 1) {
      registry.movePanel(wanted[index], {
        before: index + 1 < wanted.length ? wanted[index + 1] : null,
      });
    }
  }

  return {
    save(name) {
      const record = captureRecord(name);
      saved.set(name, record);
      savedIdentity.set(name, identityNow());
      refusal = null;
      persist();
      return snapshotOfRecord(record);
    },
    apply(name) {
      if (evaluate(name)) return false;
      const record = saved.get(name);
      if (!record) return false;
      applySnapshot(name, record);
      return true;
    },
    refusalFor: (name) => evaluate(name),
    lastRefusal: () => refusal,
    has: (name) => saved.has(name),
    names: () => [...saved.keys()],
    remove(name) {
      saved.delete(name);
      savedIdentity.delete(name);
      persist();
    },
    snapshotOf: (name) => {
      const record = saved.get(name);
      return record ? snapshotOfRecord(record) : null;
    },
    recordOf: (name) => saved.get(name) ?? null,
  };
}
