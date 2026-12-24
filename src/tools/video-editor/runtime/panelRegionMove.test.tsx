// @vitest-environment jsdom
/**
 * R1.2 (Slice 1) — the production shell exposes the four regions as real drop
 * targets, a release names the box it landed on, and one Esc puts the panel
 * back.
 *
 * The proof is on the shared primitives the shell binds directly: the drag
 * driver's release, the registry's placement, and the one-step reverse. A host
 * node that is re-parented between two live regions is the same instance before
 * and after, and `restorePriorLayout` returns it — no remount, no second
 * movement path.
 */
import { describe, expect, it, afterEach } from 'vitest';
import { renderHook } from '@testing-library/react';
import { resolvePanelDropSlot, usePanelChromeDrag } from './panelDragOperations.ts';
import { createLayoutOperations, type LayoutOperations } from './layoutOperations.ts';
import { PANEL_INSPECTOR, PANEL_TIMELINE, createPanelSlotRegistry } from './panelSlotRegistry.ts';

afterEach(() => {
  document.body.innerHTML = '';
});

describe('R1.2 — a release names the region it landed on', () => {
  it('hands movePanel the target node, not only a place in the order', () => {
    document.body.innerHTML = `
      <div data-video-editor-instance="one">
        <button id="grip"></button>
        <div id="a" data-panel-drop-id="preview:main"></div>
        <div id="b" data-panel-drop-id="timeline:main"></div>
      </div>
    `;
    const calls: Array<{ panelId: string; before: string | null; slot: HTMLElement | null }> = [];
    const operations = {
      operationNames: [],
      movePanel: (panelId: string, target?: { before?: string | null; slot?: HTMLElement | null }) => {
        calls.push({ panelId, before: target?.before ?? null, slot: target?.slot ?? null });
      },
      resizePanel: () => {},
      showPanels: () => {},
      enterFullScreen: () => {},
      exitFullScreen: () => {},
      fullScreenPanelId: () => null,
      hasPendingRestore: () => false,
      restorePriorLayout: () => {},
      saveLayout: () => {},
      applySavedLayout: () => {},
      savedLayoutNames: () => [],
      run: () => {},
    } as unknown as LayoutOperations;

    const { result } = renderHook(() => usePanelChromeDrag('preview:main', operations));
    result.current.onPointerDown({ button: 0, preventDefault: () => {}, stopPropagation: () => {} } as never);
    // Released past the last box: the drag means "into the timeline region".
    window.dispatchEvent(new PointerEvent('pointerup', { clientX: 5_000, clientY: 10 }));

    expect(calls).toEqual([
      { panelId: 'preview:main', before: null, slot: document.getElementById('b') },
    ]);
  });

  it('never resolves the dragged panel as its own destination', () => {
    const only = document.createElement('div');
    document.body.append(only);
    expect(resolvePanelDropSlot('a', [{ panelId: 'a', node: only, top: 0, left: 0, width: 10, height: 10 }], { x: 5, y: 5 }))
      .toBeNull();
  });
});

describe('R1.2 — one Esc reverses a region move', () => {
  it('re-parents the live host into the target region and puts it back in one step', () => {
    const regionA = document.createElement('div');
    const regionB = document.createElement('div');
    document.body.append(regionA, regionB);
    const registry = createPanelSlotRegistry();
    const timelineInstance = registry.register(PANEL_TIMELINE);
    registry.register(PANEL_INSPECTOR);
    registry.slotRef(PANEL_TIMELINE)(regionA);
    registry.slotRef(PANEL_INSPECTOR)(regionB);

    const hostNodeOf = (panelId: string) => registry.getSnapshot().panels
      .find((panel) => panel.panelId === panelId)?.hostNode ?? null;
    expect(hostNodeOf(PANEL_TIMELINE)?.parentNode).toBe(regionA);

    const operations = createLayoutOperations(registry);
    operations.movePanel(PANEL_TIMELINE, { slot: regionB });

    // The move is a placement: the same instance's one host node now lives in
    // the region the artist dropped it on.
    expect(hostNodeOf(PANEL_TIMELINE)?.parentNode).toBe(regionB);
    expect(registry.instanceOf(PANEL_TIMELINE)).toBe(timelineInstance);
    expect(operations.hasPendingRestore()).toBe(true);

    operations.restorePriorLayout();
    expect(hostNodeOf(PANEL_TIMELINE)?.parentNode).toBe(regionA);
    expect(registry.instanceOf(PANEL_TIMELINE)).toBe(timelineInstance);
    expect(operations.hasPendingRestore()).toBe(false);
  });
});
