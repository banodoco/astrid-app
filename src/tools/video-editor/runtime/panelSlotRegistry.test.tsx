/**
 * panelSlotRegistry — the App-local persistent panel registry contract
 * (Plan 24 `LW-2` §1.1; §8.2 file 6).
 *
 * One DOM host node per panel for its whole life: a re-parent is a pure DOM
 * move (`moveBefore` preferred, `appendChild` fallback), never a React
 * remount, so a mounted player keeps its decoders and an active gesture
 * survives the move. The registry is decoupled from the React tree that
 * arranges the panels.
 */

import { cleanup, render } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  PANEL_PREVIEW_MAIN,
  PANEL_TIMELINE,
  createPanelSlotRegistry,
  placePanelNode,
  type PanelSlotRegistryApi,
} from './panelSlotRegistry';

afterEach(() => {
  cleanup();
  document.body.innerHTML = '';
});

function appendSlot(): HTMLDivElement {
  const slot = document.createElement('div');
  document.body.append(slot);
  return slot;
}

describe('createPanelSlotRegistry', () => {
  it('creates one display:contents host node per panel and keeps its identity', () => {
    const registry = createPanelSlotRegistry();
    const host = registry.hostNode(PANEL_PREVIEW_MAIN);
    expect(host).not.toBeNull();
    expect(host!.style.display).toBe('contents');
    expect(registry.hostNode(PANEL_PREVIEW_MAIN)).toBe(host);
    expect(registry.hostNode(PANEL_TIMELINE)).not.toBe(host);
  });

  it('re-parents the host node with a pure DOM move (same node, never recreated)', () => {
    const registry = createPanelSlotRegistry();
    const host = registry.hostNode(PANEL_PREVIEW_MAIN)!;
    const first = appendSlot();
    const second = appendSlot();
    const ref = registry.slotRef(PANEL_PREVIEW_MAIN);
    ref(first);
    expect(host.parentNode).toBe(first);
    ref(second);
    expect(host.parentNode).toBe(second);
    expect(first.contains(host)).toBe(false);
    expect(registry.hostNode(PANEL_PREVIEW_MAIN)).toBe(host);
  });

  it('prefers moveBefore on a connected slot and does not call appendChild', () => {
    const registry = createPanelSlotRegistry();
    const host = registry.hostNode(PANEL_PREVIEW_MAIN)!;
    // Attach the host first so both it and its target are connected.
    registry.slotRef(PANEL_PREVIEW_MAIN)(appendSlot());
    expect(host.isConnected).toBe(true);
    const slot = appendSlot();
    const moveBefore = vi.fn();
    Object.assign(slot, { moveBefore });
    const appendChild = vi.spyOn(slot, 'appendChild');
    registry.slotRef(PANEL_PREVIEW_MAIN)(slot);
    expect(moveBefore).toHaveBeenCalledWith(host, null);
    expect(appendChild).not.toHaveBeenCalled();
  });

  it('falls back to appendChild when the slot has no moveBefore', () => {
    const registry = createPanelSlotRegistry();
    const host = registry.hostNode(PANEL_PREVIEW_MAIN)!;
    const slot = appendSlot();
    const appendChild = vi.spyOn(slot, 'appendChild');
    registry.slotRef(PANEL_PREVIEW_MAIN)(slot);
    expect(slot.lastChild).toBe(host);
  });

  it('is decoupled from the React tree: a layout-branch change never recreates the node', () => {
    const registry = createPanelSlotRegistry();
    const host = registry.hostNode(PANEL_PREVIEW_MAIN)!;

    // Different element types force React to replace the DOM node, so the test
    // really exercises a branch change rather than an in-place update.
    function Layout({ branch }: { branch: 'left' | 'right' }): ReactNode {
      const ref = registry.slotRef(PANEL_PREVIEW_MAIN);
      return branch === 'left'
        ? <div data-side="left" ref={ref} />
        : <section data-side="right" ref={ref} />;
    }

    const { container, rerender } = render(<Layout branch="left" />);
    const left = container.querySelector('[data-side="left"]')!;
    expect(left.contains(host)).toBe(true);

    rerender(<Layout branch="right" />);
    const right = container.querySelector('[data-side="right"]')!;
    expect(right).not.toBe(left);
    expect(right.contains(host)).toBe(true);
    expect(left.contains(host)).toBe(false);
    expect(registry.hostNode(PANEL_PREVIEW_MAIN)).toBe(host);
  });

  it('keeps the panel id list in registration order and drops an unregistered panel', () => {
    const registry: PanelSlotRegistryApi = createPanelSlotRegistry();
    expect(registry.panelIds()).toEqual([]);
    registry.register(PANEL_PREVIEW_MAIN);
    registry.register(PANEL_TIMELINE);
    expect(registry.panelIds()).toEqual([PANEL_PREVIEW_MAIN, PANEL_TIMELINE]);
    registry.unregister(PANEL_TIMELINE);
    expect(registry.panelIds()).toEqual([PANEL_PREVIEW_MAIN]);
    expect(registry.has(PANEL_TIMELINE)).toBe(false);
  });

  it('detaches every host node on dispose', () => {
    const registry = createPanelSlotRegistry();
    const host = registry.hostNode(PANEL_PREVIEW_MAIN)!;
    registry.slotRef(PANEL_PREVIEW_MAIN)(appendSlot());
    expect(host.isConnected).toBe(true);
    registry.dispose();
    expect(host.isConnected).toBe(false);
    expect(registry.panelIds()).toEqual([]);
  });
});

describe('placePanelNode', () => {
  it('is a no-op when the node is already the last child of the parent', () => {
    const registry = createPanelSlotRegistry();
    const host = registry.hostNode(PANEL_PREVIEW_MAIN)!;
    const slot = appendSlot();
    registry.slotRef(PANEL_PREVIEW_MAIN)(slot);
    const moveBefore = vi.fn();
    Object.assign(slot, { moveBefore });
    placePanelNode(host, slot);
    expect(moveBefore).not.toHaveBeenCalled();
  });
});
