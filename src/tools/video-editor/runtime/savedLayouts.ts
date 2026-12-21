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

  function applySnapshot(snapshot: PanelLayoutSnapshot): void {
    // Visibility and size first, so the placement moves act on the intended
    // panels. A panel the snapshot never named is left exactly as it is.
    for (const entry of snapshot.entries) {
      if (!registry.has(entry.panelId)) continue;
      if (entry.hidden) registry.hide(entry.panelId);
      else registry.show(entry.panelId);
      registry.setPanelSizeClass(entry.panelId, entry.sizeClass);
    }
    // Placement: re-order the live ids back to the captured order, each inserted
    // before the next one and the last going to the end. A removed id is never
    // resurrected, and a panel registered since keeps its place after them.
    const live = snapshot.entries
      .map((entry) => entry.panelId)
      .filter((panelId) => registry.has(panelId));
    live.forEach((panelId, index) => {
      registry.movePanel(panelId, { before: index + 1 < live.length ? live[index + 1] : null });
    });
  }

  return {
    save(name) {
      const snapshot = capture(registry);
      saved.set(name, snapshot);
      return snapshot;
    },
    apply(name) {
      const snapshot = saved.get(name);
      if (!snapshot) return false;
      applySnapshot(snapshot);
      return true;
    },
    has: (name) => saved.has(name),
    names: () => [...saved.keys()],
    remove(name) {
      saved.delete(name);
    },
    snapshotOf: (name) => saved.get(name) ?? null,
  };
}
