/**
 * Per-surface timeline view state (Plan 24 `LW-2` §4; §8.2 file 5).
 *
 * A provider can hold several live surfaces. Each publishes under its own
 * stable `panelId`, so a move, a hide or a removal of one surface never
 * reports another surface as unmounted, and the flat `viewport`/`geometry`/
 * `surfaceMounted` projection always follows the focused surface.
 */

import { describe, expect, it } from 'vitest';
import { createTimelineViewStore } from '@/tools/video-editor/lib/timeline-view-store';
import type { TimelineViewportSnapshot } from '@/sdk/video/families/timelineOverlays';

const SURFACE_A = 'timeline:main';
const SURFACE_B = 'timeline:side';

function viewport(scrollLeft: number): TimelineViewportSnapshot {
  return {
    scrollLeft,
    scrollTop: 0,
    viewportWidth: 800,
    viewportHeight: 400,
    totalWidth: 1600,
    totalHeight: 400,
  };
}

describe('per-surface timeline view state', () => {
  it('keeps a stable snapshot reference between publishes (identity for useSyncExternalStore)', () => {
    const store = createTimelineViewStore();
    const first = store.getSnapshot();
    expect(first.surfaces).toEqual({});
    expect(first.focusedPanelId).toBeNull();
    expect(store.getSnapshot()).toBe(first);
  });

  it('never falsely reports a global unmount: moving A leaves B identical', () => {
    const store = createTimelineViewStore();
    store.publishSurface(SURFACE_A, { viewport: viewport(10), surfaceMounted: true });
    store.publishSurface(SURFACE_B, { viewport: viewport(20), surfaceMounted: true });
    const bBefore = store.getSnapshot().surfaces[SURFACE_B];
    expect(bBefore?.surfaceMounted).toBe(true);

    // A republishes its own layout (a layout move, a resize, a Full Screen).
    store.publishSurface(SURFACE_A, { viewport: viewport(30) });

    const snap = store.getSnapshot();
    expect(snap.surfaces[SURFACE_B]).toBe(bBefore);
    expect(snap.surfaces[SURFACE_B]?.surfaceMounted).toBe(true);
    expect(snap.surfaceMounted).toBe(true);
  });

  it('only a genuinely removed surface publishes surfaceMounted:false, and disposes once', () => {
    const store = createTimelineViewStore();
    store.publishSurface(SURFACE_A, { viewport: viewport(10), surfaceMounted: true });
    store.publishSurface(SURFACE_B, { viewport: viewport(20), surfaceMounted: true });
    const bBefore = store.getSnapshot().surfaces[SURFACE_B];

    // The TimelineCanvas dispose path: only this surface's entry clears.
    store.publishSurface(SURFACE_A, { surfaceMounted: false, viewport: null, geometry: null });

    const snap = store.getSnapshot();
    expect(snap.surfaces[SURFACE_A]?.surfaceMounted).toBe(false);
    expect(snap.surfaces[SURFACE_A]?.viewport).toBeNull();
    expect(snap.surfaces[SURFACE_B]).toBe(bBefore);
    expect(snap.surfaceMounted).toBe(true);
    expect(snap.focusedPanelId).toBe(SURFACE_B);
  });

  it('releases focus to a still-mounted surface when the focused one is removed', () => {
    const store = createTimelineViewStore();
    store.publishSurface(SURFACE_A, { surfaceMounted: true });
    store.publishSurface(SURFACE_B, { surfaceMounted: true });
    store.focusSurface(SURFACE_B);
    expect(store.getSnapshot().focusedPanelId).toBe(SURFACE_B);

    store.publishSurface(SURFACE_B, { surfaceMounted: false, viewport: null, geometry: null });

    const snap = store.getSnapshot();
    expect(snap.focusedPanelId).toBe(SURFACE_A);
    expect(snap.surfaceMounted).toBe(true);

    store.publishSurface(SURFACE_A, { surfaceMounted: false, viewport: null, geometry: null });
    expect(store.getSnapshot().focusedPanelId).toBeNull();
    expect(store.getSnapshot().surfaceMounted).toBe(false);
  });

  it('derives the flat viewport and geometry from the focused surface', () => {
    const store = createTimelineViewStore();
    store.publishSurface(SURFACE_A, { viewport: viewport(11), surfaceMounted: true });
    expect(store.getSnapshot().viewport?.scrollLeft).toBe(11);
    store.publishSurface(SURFACE_B, { viewport: viewport(22), surfaceMounted: true });
    // A real focus event moves focus to B; B mounting never stole it.
    store.focusSurface(SURFACE_B);
    expect(store.getSnapshot().viewport?.scrollLeft).toBe(22);
  });

  it('a hidden surface keeps publishing its layout (its entry stays mounted)', () => {
    const store = createTimelineViewStore();
    store.publishSurface(SURFACE_A, { viewport: viewport(5), surfaceMounted: true });
    store.publishSurface(SURFACE_B, { viewport: viewport(6), surfaceMounted: true });

    store.publishSurface(SURFACE_A, { viewport: viewport(7) });
    const snap = store.getSnapshot();
    expect(snap.surfaces[SURFACE_A]?.surfaceMounted).toBe(true);
    expect(snap.surfaces[SURFACE_A]?.viewport?.scrollLeft).toBe(7);
    expect(snap.surfaces[SURFACE_B]?.surfaceMounted).toBe(true);
  });

  it('RS1.13: a nonfocused surface remeasuring does not steal the flat focus', () => {
    const store = createTimelineViewStore();
    store.publishSurface(SURFACE_A, { viewport: viewport(10), surfaceMounted: true });
    store.publishSurface(SURFACE_B, { viewport: viewport(20), surfaceMounted: true });
    store.focusSurface(SURFACE_B);
    const bBefore = store.getSnapshot().surfaces[SURFACE_B];

    // TimelineCanvas re-sends its actual publication shape — `surfaceMounted:
    // true` included — on every layout, zoom and scroll effect.
    store.publishSurface(SURFACE_A, { viewport: viewport(30), geometry: null, surfaceMounted: true });

    const snap = store.getSnapshot();
    expect(snap.focusedPanelId).toBe(SURFACE_B);
    expect(snap.surfaces[SURFACE_B]).toBe(bBefore);
    expect(snap.viewport?.scrollLeft).toBe(20);
    expect(snap.surfaceMounted).toBe(true);
  });

  it('RS1.13: focusSurface is the one acquisition path and never re-acquires', () => {
    const store = createTimelineViewStore();
    store.publishSurface(SURFACE_A, { viewport: viewport(1), surfaceMounted: true });
    // The first mount claims focus while none is held...
    expect(store.getSnapshot().focusedPanelId).toBe(SURFACE_A);
    store.publishSurface(SURFACE_B, { viewport: viewport(2), surfaceMounted: true });
    // ...but a later mount does not steal it.
    expect(store.getSnapshot().focusedPanelId).toBe(SURFACE_A);

    store.focusSurface(SURFACE_B);
    expect(store.getSnapshot().focusedPanelId).toBe(SURFACE_B);
    store.focusSurface(null);
    expect(store.getSnapshot().focusedPanelId).toBeNull();

    // A re-publication never re-acquires focus once it is released.
    store.publishSurface(SURFACE_A, { viewport: viewport(3), surfaceMounted: true });
    expect(store.getSnapshot().focusedPanelId).toBeNull();
  });

  it('RS1.13: changing a surface identity retires only its own entry, keeping focus', () => {
    const store = createTimelineViewStore();
    store.publishSurface(SURFACE_A, { viewport: viewport(10), surfaceMounted: true });
    store.publishSurface(SURFACE_B, { viewport: viewport(20), surfaceMounted: true });
    store.focusSurface(SURFACE_B);
    const bBefore = store.getSnapshot().surfaces[SURFACE_B];

    // A canvas re-mounts under a new id: the new entry mounts and the old id
    // retires on the same unmount, neither touching the focused B.
    store.publishSurface('timeline:main-remounted', { viewport: viewport(11), surfaceMounted: true });
    store.publishSurface(SURFACE_A, { surfaceMounted: false, viewport: null, geometry: null });

    const snap = store.getSnapshot();
    expect(Object.keys(snap.surfaces).sort()).toEqual([SURFACE_A, SURFACE_B, 'timeline:main-remounted'].sort());
    expect(snap.surfaces[SURFACE_A]?.surfaceMounted).toBe(false);
    expect(snap.surfaces['timeline:main-remounted']?.surfaceMounted).toBe(true);
    expect(snap.surfaces[SURFACE_B]).toBe(bBefore);
    expect(snap.focusedPanelId).toBe(SURFACE_B);
    expect(snap.viewport?.scrollLeft).toBe(20);
  });

  it('RS1.13: each live player keeps its own entry when a sibling is removed', () => {
    const store = createTimelineViewStore();
    store.publishSurface(SURFACE_A, { viewport: viewport(10), surfaceMounted: true });
    store.publishSurface(SURFACE_B, { viewport: viewport(20), surfaceMounted: true });
    // A preview host publishes its own panel, not a canvas-only map.
    store.publishSurface('preview:side', { surfaceMounted: true });
    store.focusSurface(SURFACE_B);

    store.publishSurface('preview:side', { surfaceMounted: false, viewport: null, geometry: null });

    const snap = store.getSnapshot();
    expect(snap.surfaces['preview:side']?.surfaceMounted).toBe(false);
    expect(snap.surfaces[SURFACE_A]?.surfaceMounted).toBe(true);
    expect(snap.surfaces[SURFACE_B]?.surfaceMounted).toBe(true);
    expect(snap.focusedPanelId).toBe(SURFACE_B);
  });
});
