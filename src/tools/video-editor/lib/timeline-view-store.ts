/**
 * createTimelineViewStore — host factory for the provider-owned
 * TimelineViewStore primitive.
 *
 * The runtime assembly owns ONE store per provider mount and injects it as
 * `ctx.creative.timelineView`. Each mounted surface publishes its own state
 * through `publishSurface(panelId, patch)` — a timeline canvas with its
 * viewport and geometry, a preview host with its mount truth — regardless of
 * whether the overlay host is enabled; extensions observe the per-surface
 * entries plus a flat projection of the live timeline through the read-only SDK
 * contract.
 *
 * R1.23 — the store keeps no focus opinion of its own. The flat projection's
 * source is derived from the surfaces themselves (see
 * `resolveProjectionPanelId`) and the focused panel is the editor's one focus
 * authority, mirrored by the host, so the two can never disagree.
 *
 * The write surface (`publish` / `publishSurface` / `focusSurface`) is
 * host-only: it never appears on the SDK `TimelineViewStore` type, so
 * extensions cannot mutate timeline view state.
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
   *
   * R1.23 — only a publication that carries real timeline layout can claim.
   * A mount-only reporter (a preview host rendering its player) has no viewport
   * or geometry, so it never takes focus and never blanks the flat projection
   * while a real timeline is live.
   */
  publishSurface(panelId: string, patch: TimelineSurfacePatch): void;
  /**
   * Move focus to `panelId` on a REAL focus event (a pointer-down or focus
   * inside the panel's player; Plan 24 `RS1.13`). Passing `null`, or a surface
   * that is not mounted, releases focus.
   *
   * R1.23 — this store keeps no focus opinion of its own: the host mirrors the
   * editor's one focus authority (the timeline store's `focusedPanelId`) into
   * this operation, so the SDK's focus and the editor's focus cannot disagree.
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
 * The surface the flat `viewport`/`geometry`/`surfaceMounted` projection
 * describes (Plan 24 `RS1.13`, finding R1.23).
 *
 * The focused surface describes the projection while it publishes real timeline
 * layout. A surface that only reports its mount — a preview host rendering a
 * live player — has no viewport or geometry of its own, so a player taking the
 * artist's focus must never blank the timeline projection: it falls back to the
 * live timeline surface (the most recently published surface that carries
 * layout). With no layout published anywhere the focused surface still
 * describes it, so a mounted surface with a pre-layout frame reads as
 * mounted-but-not-ready instead of disappearing.
 */
function resolveProjectionPanelId(
  surfaces: Readonly<Record<string, TimelineSurfaceView>>,
  focusedPanelId: string | null,
): string | null {
  const focused = focusedPanelId ? surfaces[focusedPanelId] : undefined;
  if (focused?.surfaceMounted && (focused.viewport !== null || focused.geometry !== null)) {
    return focusedPanelId;
  }
  let fallback: string | null = null;
  for (const id of Object.keys(surfaces)) {
    const entry = surfaces[id]!;
    if (entry.surfaceMounted && (entry.viewport !== null || entry.geometry !== null)) {
      fallback = id;
    }
  }
  if (fallback) return fallback;
  return focused?.surfaceMounted ? focusedPanelId : null;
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
    /** Explicit flat values win over the surface projection (legacy `publish`). */
    flat?: { viewport?: TimelineViewportSnapshot | null; geometry?: TimelineOverlayGeometry | null; surfaceMounted?: boolean };
  }): void {
    // R1.23 — the flat projection describes the live timeline, never a surface
    // that only reported its mount.
    const projectionId = resolveProjectionPanelId(next.surfaces, next.focusedPanelId);
    const projected = projectionId ? next.surfaces[projectionId] : undefined;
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
        : (projected?.viewport ?? null),
      geometry: next.flat?.geometry !== undefined ? next.flat.geometry : (projected?.geometry ?? null),
      surfaceMounted: next.flat?.surfaceMounted !== undefined
        ? next.flat.surfaceMounted
        : (projected?.surfaceMounted ?? false),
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
      //
      // R1.23 — only a publication that carries real timeline layout can claim.
      // A mount-only reporter (a preview host rendering its player) has no
      // viewport or geometry, so it can neither take focus nor blank the flat
      // projection of a live timeline.
      const held = snapshot.focusedPanelId;
      const firstMount = patch.surfaceMounted === true
        && previous?.surfaceMounted !== true
        && held === null
        && ((patch.viewport ?? null) !== null || (patch.geometry ?? null) !== null);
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
