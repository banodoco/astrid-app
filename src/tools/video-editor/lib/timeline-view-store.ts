/**
 * createTimelineViewStore — host factory for the provider-owned
 * TimelineViewStore primitive.
 *
 * The runtime assembly owns ONE store per provider mount and injects it as
 * `ctx.creative.timelineView`. Each mounted timeline surface publishes its own
 * layout through `publishSurface(panelId, patch)` regardless of whether the
 * overlay host is enabled; extensions observe the per-surface entries plus a
 * flat projection of the focused surface through the read-only SDK contract.
 *
 * The write surface (`publish` / `publishSurface`) is host-only: it never
 * appears on the SDK `TimelineViewStore` type, so extensions cannot mutate
 * timeline view state.
 */

import type {
  TimelineSurfaceView,
  TimelineViewSnapshot,
  TimelineViewStore,
} from '@/sdk/video/timeline/viewState';
import type { TimelineOverlayGeometry, TimelineViewportSnapshot } from '@/sdk/video/families/timelineOverlays';
import type { DisposeHandle } from '@/sdk/dispose';

/** The per-surface patch a mounted surface publishes about itself. */
export interface TimelineSurfacePatch {
  readonly viewport?: TimelineViewportSnapshot | null;
  readonly geometry?: TimelineOverlayGeometry | null;
  readonly surfaceMounted?: boolean;
}

/** Zeroed snapshot used before any surface publishes its first layout. */
export function createEmptyTimelineViewSnapshot(): TimelineViewSnapshot {
  return Object.freeze({
    playhead: Object.freeze({ time: 0, isPlaying: false }),
    selection: Object.freeze({
      selectedClipIds: Object.freeze(new Set<string>()),
      hasSelection: false,
    }),
    viewport: null,
    geometry: null,
    surfaceMounted: false,
    surfaces: Object.freeze({}),
    focusedPanelId: null,
  });
}

/** Host write surface for the provider-owned timeline view store. */
export interface TimelineViewStoreApi extends TimelineViewStore {
  /** Merge a partial snapshot into the store and notify subscribers. */
  publish(next: Partial<TimelineViewSnapshot>): void;
  /**
   * Publish ONE surface's own layout state (Plan 24 `LW-2`). Only this
   * surface's entry changes; every other surface keeps its identity, so a
   * move, a hide or a removal never reports another surface as unmounted.
   *
   * A publication never INFERS focus (Plan 24 `RS1.13`): a resize, a scroll or
   * a surface re-mounting under a new id must not steal the focused surface.
   * The first mount claims focus only while none is held; `focusSurface` is the
   * one real writer. Removing the focused surface still releases focus.
   */
  publishSurface(panelId: string, patch: TimelineSurfacePatch): void;
  /**
   * Move focus to `panelId` on a REAL focus event (a pointer-down or focus
   * inside the panel's player; Plan 24 `RS1.13`). Passing `null`, or a surface
   * that is not mounted, releases focus. This is the only operation that
   * acquires focus, so a nonfocused surface remeasuring cannot steal it.
   */
  focusSurface(panelId: string | null): void;
  /** Release all subscribers and drop the snapshot. */
  dispose(): void;
}

function freezeSurface(
  panelId: string,
  previous: TimelineSurfaceView | undefined,
  patch: TimelineSurfacePatch,
): TimelineSurfaceView {
  return Object.freeze({
    panelId,
    viewport: patch.viewport !== undefined
      ? (patch.viewport ? Object.freeze({ ...patch.viewport }) : null)
      : (previous?.viewport ?? null),
    geometry: patch.geometry !== undefined ? patch.geometry : (previous?.geometry ?? null),
    surfaceMounted: patch.surfaceMounted ?? previous?.surfaceMounted ?? false,
  });
}

/**
 * The focused surface is the most recently mounted one. When it is removed the
 * focus falls back to whichever surface is still mounted, else `null`.
 */
function resolveFocusedPanelId(
  surfaces: Readonly<Record<string, TimelineSurfaceView>>,
  preferred: string | null,
): string | null {
  if (preferred) {
    const entry = surfaces[preferred];
    if (entry?.surfaceMounted) {
      return preferred;
    }
  }
  let fallback: string | null = null;
  for (const id of Object.keys(surfaces)) {
    if (surfaces[id]!.surfaceMounted) {
      fallback = id;
    }
  }
  return fallback;
}

/**
 * Create one provider-owned timeline view store.
 *
 * Snapshots are immutable and reference-stable between publishes; every
 * publish replaces the snapshot with a fresh frozen object so identity
 * comparison works for `useSyncExternalStore`-style consumers.
 */
export function createTimelineViewStore(): TimelineViewStoreApi {
  let snapshot: TimelineViewSnapshot = createEmptyTimelineViewSnapshot();
  const listeners = new Set<() => void>();

  function notify(): void {
    for (const listener of listeners) {
      listener();
    }
  }

  function commit(next: {
    playhead?: TimelineViewSnapshot['playhead'];
    selection?: TimelineViewSnapshot['selection'];
    surfaces: Readonly<Record<string, TimelineSurfaceView>>;
    focusedPanelId: string | null;
    /** Explicit flat values win over the focused-surface projection (legacy `publish`). */
    flat?: { viewport?: TimelineViewportSnapshot | null; geometry?: TimelineOverlayGeometry | null; surfaceMounted?: boolean };
  }): void {
    const focused = next.focusedPanelId ? next.surfaces[next.focusedPanelId] : undefined;
    const playhead = next.playhead ?? snapshot.playhead;
    const selection = next.selection ?? snapshot.selection;
    snapshot = Object.freeze({
      playhead: Object.freeze({ ...playhead }),
      // Selection is a defensive COPY of the publisher's set, published
      // under the repo-wide ReadonlySet contract (JS Sets cannot be
      // runtime-frozen; the copy prevents aliasing mutations from leaking
      // in after publish, and consumers must treat it as read-only).
      selection: selection === null || selection === undefined
        ? createEmptyTimelineViewSnapshot().selection
        : Object.freeze({
            ...selection,
            selectedClipIds: new Set(selection.selectedClipIds) as ReadonlySet<string>,
          }),
      viewport: next.flat?.viewport !== undefined
        ? (next.flat.viewport ? Object.freeze({ ...next.flat.viewport }) : null)
        : (focused?.viewport ?? null),
      geometry: next.flat?.geometry !== undefined ? next.flat.geometry : (focused?.geometry ?? null),
      surfaceMounted: next.flat?.surfaceMounted !== undefined
        ? next.flat.surfaceMounted
        : (focused?.surfaceMounted ?? false),
      surfaces: next.surfaces,
      focusedPanelId: next.focusedPanelId,
    });
    notify();
  }

  return {
    getSnapshot: () => snapshot,

    subscribe(listener: () => void): DisposeHandle {
      listeners.add(listener);
      return {
        dispose(): void {
          listeners.delete(listener);
        },
      };
    },

    publish(next: Partial<TimelineViewSnapshot>): void {
      const surfaces = next.surfaces ?? snapshot.surfaces;
      const focusedPanelId = next.focusedPanelId !== undefined
        ? next.focusedPanelId
        : resolveFocusedPanelId(surfaces, snapshot.focusedPanelId);
      commit({
        playhead: next.playhead ?? snapshot.playhead,
        selection: next.selection ?? snapshot.selection,
        surfaces,
        focusedPanelId,
        // Legacy partial merge (RS1.14): an omitted flat field keeps the value
        // already published instead of collapsing to the focused-surface
        // projection, so `publish({ surfaceMounted: true, viewport })`
        // followed by `publish({ playhead })` leaves the layout intact.
        flat: {
          viewport: next.viewport !== undefined ? next.viewport : snapshot.viewport,
          geometry: next.geometry !== undefined ? next.geometry : snapshot.geometry,
          surfaceMounted: next.surfaceMounted !== undefined
            ? next.surfaceMounted
            : snapshot.surfaceMounted,
        },
      });
    },

    publishSurface(panelId: string, patch: TimelineSurfacePatch): void {
      const previous = snapshot.surfaces[panelId];
      const surfaces = Object.freeze({
        ...snapshot.surfaces,
        [panelId]: freezeSurface(panelId, previous, patch),
      });
      // A publication never INFERS focus (Plan 24 `RS1.13`). A resize, a
      // scroll or a surface re-mounting under a new id must not steal the
      // focused surface, so the first mount claims focus only while none is
      // held and a real focus event is the one writer. Removing the focused
      // surface still releases focus to another mounted surface (or null).
      const held = snapshot.focusedPanelId;
      const firstMount = patch.surfaceMounted === true
        && previous?.surfaceMounted !== true
        && held === null;
      const focusedPanelId = firstMount
        ? panelId
        : (held === null ? null : resolveFocusedPanelId(surfaces, held));
      commit({ surfaces, focusedPanelId });
    },

    focusSurface(panelId: string | null): void {
      const focused = panelId !== null && snapshot.surfaces[panelId]?.surfaceMounted
        ? panelId
        : null;
      if (focused === snapshot.focusedPanelId) {
        return;
      }
      commit({ surfaces: snapshot.surfaces, focusedPanelId: focused });
    },

    dispose(): void {
      listeners.clear();
      snapshot = createEmptyTimelineViewSnapshot();
    },
  };
}
