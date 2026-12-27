/**
 * App-local *named* saved layouts (Plan 24 `LW-3`).
 *
 * A saved layout captures the registry's current arrangement and re-applies it
 * through the registry's own primitives — never a second placement path — and a
 * save never consumes the one-step prior layout `Esc` reverses.
 */

import { describe, expect, it } from 'vitest';
import {
  ASTRID_PREVIEW_PLAYER,
  PANEL_BINDING_PREVIEW,
  PANEL_INSPECTOR,
  PANEL_PREVIEW_MAIN,
  PANEL_TIMELINE,
  createPanelSlotRegistry,
} from './panelSlotRegistry.ts';
import {
  SAVED_LAYOUT_FORMAT_VERSION,
  createSavedLayouts,
  savedLayoutsStorageKey,
  type SavedLayoutStorage,
} from './savedLayouts.ts';

/** Stand-in for the browser's durable App-local store. */
function memoryStorage(): SavedLayoutStorage {
  const entries = new Map<string, string>();
  return {
    getItem: (key) => entries.get(key) ?? null,
    setItem: (key, value) => {
      entries.set(key, value);
    },
  };
}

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

  it('reopens a named layout saved before the editor was destroyed (R1.5)', () => {
    const storage = memoryStorage();
    const scopeKey = 'workspace-1';
    const editor = threePanelRegistry();
    editor.movePanel(PANEL_INSPECTOR, { before: PANEL_PREVIEW_MAIN });
    editor.hide(PANEL_PREVIEW_MAIN);
    editor.setPanelSizeClass(PANEL_TIMELINE, 'expanded');
    createSavedLayouts(editor, { storage, scopeKey }).save('review');

    // The editor is gone; a new one opens the same workspace against the same
    // durable store. The layout is still listed, and still applies — to the
    // panels this editor re-registered under those ids.
    const reopened = threePanelRegistry();
    const reopenedLayouts = createSavedLayouts(reopened, { storage, scopeKey });
    expect(reopenedLayouts.names()).toEqual(['review']);
    expect(reopenedLayouts.recordOf('review')).toMatchObject({
      formatVersion: SAVED_LAYOUT_FORMAT_VERSION,
      name: 'review',
    });

    expect(reopenedLayouts.apply('review')).toBe(true);
    expect(reopened.panelIds()).toEqual([PANEL_INSPECTOR, PANEL_PREVIEW_MAIN, PANEL_TIMELINE]);
    expect(reopened.isHidden(PANEL_PREVIEW_MAIN)).toBe(true);
    expect(reopened.sizeClassOf(PANEL_TIMELINE)).toBe('expanded');

    // Another workspace's store is a different one: the key is per editor.
    expect(createSavedLayouts(threePanelRegistry(), { storage, scopeKey: 'workspace-2' }).names()).toEqual([]);
  });

  it('reopens the captured placement order, not the order it was reopened in (R1.5)', () => {
    const storage = memoryStorage();
    const scopeKey = 'workspace-1';
    const editor = threePanelRegistry();
    editor.movePanel(PANEL_INSPECTOR, { before: PANEL_PREVIEW_MAIN });
    editor.movePanel(PANEL_TIMELINE, { before: PANEL_PREVIEW_MAIN });
    const savedOrder = [...editor.panelIds()];
    createSavedLayouts(editor, { storage, scopeKey }).save('reordered');

    const reopened = threePanelRegistry();
    // Drift before the reopened layout is applied.
    reopened.movePanel(PANEL_TIMELINE, { before: PANEL_PREVIEW_MAIN });
    expect(createSavedLayouts(reopened, { storage, scopeKey }).apply('reordered')).toBe(true);
    expect(reopened.panelIds()).toEqual(savedOrder);
  });

  it('refuses a saved layout written in a format version this build does not apply (R1.5)', () => {
    const storage = memoryStorage();
    const scopeKey = 'workspace-1';
    storage.setItem(savedLayoutsStorageKey(scopeKey), JSON.stringify([{
      formatVersion: SAVED_LAYOUT_FORMAT_VERSION + 1,
      name: 'from-the-future',
      savedAt: 0,
      panels: [{
        panelId: PANEL_PREVIEW_MAIN,
        hidden: true,
        order: 0,
        sizeClass: 'expanded',
        componentId: ASTRID_PREVIEW_PLAYER.componentId,
        definitionVersion: ASTRID_PREVIEW_PLAYER.version,
        binding: PANEL_BINDING_PREVIEW,
      }],
    }]));
    const registry = threePanelRegistry();
    const saved = createSavedLayouts(registry, { storage, scopeKey });

    // Read but not trusted: it stays listed so a surface can say why.
    expect(saved.names()).toEqual(['from-the-future']);
    const before = [...registry.panelIds()];
    expect(saved.apply('from-the-future')).toBe(false);
    expect(saved.lastRefusal()).toMatchObject({ name: 'from-the-future', reason: 'format-version' });
    // Refused, not half-applied — and the map in memory is intact: a layout
    // this build does write still saves and still applies.
    expect(registry.panelIds()).toEqual(before);
    expect(registry.isHidden(PANEL_PREVIEW_MAIN)).toBe(false);
    saved.save('now');
    expect(saved.apply('now')).toBe(true);
  });

  it('refuses a saved layout whose panel is bound to another definition version (R1.5)', () => {
    const storage = memoryStorage();
    const scopeKey = 'workspace-1';
    const editor = threePanelRegistry();
    editor.setPanelSizeClass(PANEL_TIMELINE, 'expanded');
    createSavedLayouts(editor, { storage, scopeKey }).save('review');

    // The reopened editor binds the preview panel to a NEWER version of its
    // definition, which the saved representation was not captured against.
    const nextDefinition = { ...ASTRID_PREVIEW_PLAYER, version: ASTRID_PREVIEW_PLAYER.version + 1 };
    const reopened = createPanelSlotRegistry();
    reopened.defineComponent(nextDefinition);
    reopened.register(PANEL_PREVIEW_MAIN, {
      componentId: nextDefinition.componentId,
      version: nextDefinition.version,
      binding: PANEL_BINDING_PREVIEW,
    });
    reopened.register(PANEL_TIMELINE);
    reopened.register(PANEL_INSPECTOR);

    const saved = createSavedLayouts(reopened, { storage, scopeKey });
    expect(saved.apply('review')).toBe(false);
    expect(saved.lastRefusal()).toMatchObject({
      name: 'review',
      reason: 'definition-incompatible',
      detail: expect.stringContaining(PANEL_PREVIEW_MAIN),
    });
    // Nothing moved, and the layout is still listed for a surface to explain.
    expect(reopened.sizeClassOf(PANEL_TIMELINE)).toBe('compact');
    expect(saved.names()).toEqual(['review']);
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
