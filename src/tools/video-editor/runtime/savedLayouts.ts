/**
 * savedLayouts — App-local *named* saved layouts over the panel slot registry
 * (Plan 24 `LW-3`).
 *
 * The registry keeps exactly one *step* of prior layout (owner amendment 8),
 * which is what `Esc` / "restore prior layout" reverses. A creator also wants to
 * name an arrangement and come back to it later ("my review layout"). That is a
 * different, equally App-local thing: a small map from a name to a captured
 * `PanelLayoutSnapshot`, re-applied through the registry's own primitives so a
 * restored layout never invents a second placement path.
 *
 * Nothing here is a document, a revision or a second state owner (owner Move C):
 * a saved layout is a plain frozen snapshot the App holds in memory, and applying
 * one is the same `show`/`hide`/`movePanel`/`setPanelSizeClass` vocabulary the
 * registry already exposes (owner Move C — synchronous App-local operations over
 * persistent mounted slots).
 */

import type {
  PanelLayoutSnapshot,
  PanelSlotRegistryApi,
} from './panelSlotRegistry.ts';

export interface SavedLayouts {
  /** Capture the current arrangement under `name`, replacing any earlier one. */
  save(name: string): PanelLayoutSnapshot;
  /** Re-apply a saved arrangement. False (and inert) when no such name is saved. */
  apply(name: string): boolean;
  has(name: string): boolean;
  /** Saved names, in first-saved order. */
  names(): readonly string[];
  remove(name: string): void;
  /** The stored snapshot, or null — for a surface that lists saved layouts. */
  snapshotOf(name: string): PanelLayoutSnapshot | null;
}

/**
 * A read-only capture of the registry's current arrangement: placement order
 * plus each live panel's own visibility and size class. It never consumes the
 * registry's one-step prior layout, so a save cannot clobber the `Esc` baseline.
 */
function capture(registry: PanelSlotRegistryApi): PanelLayoutSnapshot {
  return Object.freeze({
    entries: Object.freeze(registry.getSnapshot().panels.map((panel, order) => Object.freeze({
      panelId: panel.panelId,
      lifecycle: panel.lifecycle,
      hidden: panel.hidden,
      order,
      sizeClass: panel.sizeClass,
    }))),
  });
}

export function createSavedLayouts(registry: PanelSlotRegistryApi): SavedLayouts {
  const saved = new Map<string, PanelLayoutSnapshot>();
  // R1.6 — instance identity per saved name. A capture records each live entry's
  // host node; a panel removed after the save and re-registered under the same
  // id gets a NEW host node, so comparing the recorded one against the live one
  // tells an original instance from its replacement. A replacement keeps its own
  // visibility, size and place instead of inheriting the captured ones, exactly
  // as the registry's own `RS1.12` restore distinguishes them.
  const savedIdentity = new Map<string, ReadonlyMap<string, unknown>>();

  /** Each live panel's current entry identity, keyed by panel id. */
  function identityNow(): ReadonlyMap<string, unknown> {
    return new Map(registry.getSnapshot().panels.map((panel) => [panel.panelId, panel.hostNode]));
  }

  function applySnapshot(name: string, snapshot: PanelLayoutSnapshot): void {
    const captured = savedIdentity.get(name) ?? new Map<string, unknown>();
    const current = identityNow();
    // A panel applies only while its ORIGINAL instance is still live: neither a
    // removed id nor a replacement bound under it may inherit the captured
    // visibility or size.
    const isOriginal = (panelId: string): boolean =>
      registry.has(panelId) && captured.get(panelId) === current.get(panelId);

    // Visibility and size first, so the placement moves act on the intended
    // panels. A panel the snapshot never named is left exactly as it is.
    for (const entry of snapshot.entries) {
      if (!isOriginal(entry.panelId)) continue;
      if (entry.hidden) registry.hide(entry.panelId);
      else registry.show(entry.panelId);
      registry.setPanelSizeClass(entry.panelId, entry.sizeClass);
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
      const snapshot = capture(registry);
      saved.set(name, snapshot);
      savedIdentity.set(name, identityNow());
      return snapshot;
    },
    apply(name) {
      const snapshot = saved.get(name);
      if (!snapshot) return false;
      applySnapshot(name, snapshot);
      return true;
    },
    has: (name) => saved.has(name),
    names: () => [...saved.keys()],
    remove(name) {
      saved.delete(name);
      savedIdentity.delete(name);
    },
    snapshotOf: (name) => saved.get(name) ?? null,
  };
}
