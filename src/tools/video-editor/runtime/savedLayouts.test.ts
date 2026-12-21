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
});
