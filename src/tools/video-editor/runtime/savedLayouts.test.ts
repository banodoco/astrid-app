/**
 * App-local *named* saved layouts (Plan 24 `LW-3`).
 *
 * A saved layout captures the registry's current arrangement and re-applies it
 * through the registry's own primitives — never a second placement path — and a
 * save never consumes the one-step prior layout `Esc` reverses.
 */

import { describe, expect, it } from 'vitest';
import {
  PANEL_INSPECTOR,
  PANEL_PREVIEW_MAIN,
  PANEL_TIMELINE,
  createPanelSlotRegistry,
} from './panelSlotRegistry.ts';
import { createSavedLayouts } from './savedLayouts.ts';

function threePanelRegistry() {
  const registry = createPanelSlotRegistry();
  registry.register(PANEL_PREVIEW_MAIN);
  registry.register(PANEL_TIMELINE);
  registry.register(PANEL_INSPECTOR);
  return registry;
}

describe('saved layouts', () => {
  it('re-applies a saved arrangement in one step: order, visibility and size', () => {
    const registry = threePanelRegistry();
    const saved = createSavedLayouts(registry);

    // The arrangement to keep: inspector first, preview hidden, timeline expanded.
    registry.movePanel(PANEL_INSPECTOR, { before: PANEL_PREVIEW_MAIN });
    registry.hide(PANEL_PREVIEW_MAIN);
    registry.setPanelSizeClass(PANEL_TIMELINE, 'expanded');
    saved.save('review');

    // Drift away from it.
    registry.show(PANEL_PREVIEW_MAIN);
    registry.movePanel(PANEL_INSPECTOR, { before: null });
    registry.setPanelSizeClass(PANEL_TIMELINE, 'compact');
    expect(registry.panelIds()[0]).toBe(PANEL_PREVIEW_MAIN);
    expect(registry.isHidden(PANEL_PREVIEW_MAIN)).toBe(false);

    expect(saved.apply('review')).toBe(true);
    expect(registry.panelIds()).toEqual([PANEL_INSPECTOR, PANEL_PREVIEW_MAIN, PANEL_TIMELINE]);
    expect(registry.isHidden(PANEL_PREVIEW_MAIN)).toBe(true);
    expect(registry.isHidden(PANEL_TIMELINE)).toBe(false);
    expect(registry.sizeClassOf(PANEL_TIMELINE)).toBe('expanded');
  });

  it('is inert for an unknown name and lists saved names in save order', () => {
    const registry = threePanelRegistry();
    const saved = createSavedLayouts(registry);

    saved.save('alpha');
    saved.save('beta');
    expect(saved.names()).toEqual(['alpha', 'beta']);
    saved.remove('alpha');
    expect(saved.names()).toEqual(['beta']);

    const before = registry.panelIds();
    expect(saved.apply('missing')).toBe(false);
    expect(registry.panelIds()).toEqual(before);
  });

  it('never resurrects a panel removed after the save', () => {
    const registry = threePanelRegistry();
    const saved = createSavedLayouts(registry);

    saved.save('full');
    registry.setLifecycle(PANEL_INSPECTOR, 'removed');

    expect(saved.apply('full')).toBe(true);
    expect(registry.has(PANEL_INSPECTOR)).toBe(false);
    expect(registry.has(PANEL_PREVIEW_MAIN)).toBe(true);
  });

  it('saving reads the layout and never consumes the one-step prior layout', () => {
    const registry = threePanelRegistry();
    const saved = createSavedLayouts(registry);

    registry.capturePriorLayout();
    registry.setLifecycle(PANEL_TIMELINE, 'hidden');
    // A save must not clobber the baseline that Esc will restore.
    saved.save('snapshot');

    registry.restorePriorLayout();
    expect(registry.isHidden(PANEL_TIMELINE)).toBe(false);
  });

  it('restores the exact saved order from a fully reversed arrangement (R1.6)', () => {
    const registry = threePanelRegistry();
    const saved = createSavedLayouts(registry);

    // Saved order is the registration order: preview, timeline, inspector.
    saved.save('ordered');
    // Drift to the reversed permutation — the one the old forward move loop
    // landed as [timeline, preview, inspector] instead of the saved order.
    registry.movePanel(PANEL_INSPECTOR, { before: PANEL_PREVIEW_MAIN });
    registry.movePanel(PANEL_TIMELINE, { before: PANEL_PREVIEW_MAIN });
    expect(registry.panelIds()).toEqual([PANEL_INSPECTOR, PANEL_TIMELINE, PANEL_PREVIEW_MAIN]);

    expect(saved.apply('ordered')).toBe(true);
    expect(registry.panelIds()).toEqual([PANEL_PREVIEW_MAIN, PANEL_TIMELINE, PANEL_INSPECTOR]);
  });

  it('never lets a replacement under a saved id inherit the captured state (R1.6)', () => {
    const registry = threePanelRegistry();
    const saved = createSavedLayouts(registry);

    // The captured arrangement: preview hidden and compact, timeline expanded.
    registry.hide(PANEL_PREVIEW_MAIN);
    registry.setPanelSizeClass(PANEL_PREVIEW_MAIN, 'compact');
    registry.setPanelSizeClass(PANEL_TIMELINE, 'expanded');
    saved.save('with-preview');

    // Remove the preview and bind a fresh instance under the same id.
    registry.setLifecycle(PANEL_PREVIEW_MAIN, 'removed');
    registry.register(PANEL_PREVIEW_MAIN);
    expect(registry.isHidden(PANEL_PREVIEW_MAIN)).toBe(false);
    const replacementSize = registry.sizeClassOf(PANEL_PREVIEW_MAIN);

    expect(saved.apply('with-preview')).toBe(true);
    // The replacement keeps its own visibility and size …
    expect(registry.isHidden(PANEL_PREVIEW_MAIN)).toBe(false);
    expect(registry.sizeClassOf(PANEL_PREVIEW_MAIN)).toBe(replacementSize);
    // … while an original instance still restores from the same snapshot.
    expect(registry.sizeClassOf(PANEL_TIMELINE)).toBe('expanded');
    expect(registry.isHidden(PANEL_TIMELINE)).toBe(false);
  });

});
