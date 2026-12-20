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
  ASTRID_PREVIEW_PLAYER,
  ASTRID_TIMELINE,
  PANEL_BINDING_PREVIEW,
  PANEL_BINDING_TIMELINE,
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

  it('RS1.11 — invalidates the snapshot on slot attach and reports truthful mounted/slotNode', () => {
    const registry = createPanelSlotRegistry();
    registry.register(PANEL_PREVIEW_MAIN);
    const listener = vi.fn();
    registry.subscribe(listener);

    const host = registry.hostNode(PANEL_PREVIEW_MAIN)!;
    // Before any slot the host exists but is not mounted anywhere.
    const entryBefore = registry.getSnapshot().panels.find((p) => p.panelId === PANEL_PREVIEW_MAIN)!;
    expect(entryBefore.slotNode).toBeNull();
    expect(entryBefore.mounted).toBe(false);

    const slot = appendSlot();
    registry.slotRef(PANEL_PREVIEW_MAIN)(slot);
    expect(listener).toHaveBeenCalled();

    const entryAttached = registry.getSnapshot().panels.find((p) => p.panelId === PANEL_PREVIEW_MAIN)!;
    expect(entryAttached.slotNode).toBe(slot);
    expect(entryAttached.hostNode).toBe(host);
    expect(entryAttached.mounted).toBe(true);

    // Moving to a connected slot keeps it mounted and updates slotNode.
    const other = appendSlot();
    registry.slotRef(PANEL_PREVIEW_MAIN)(other);
    const moved = registry.getSnapshot().panels.find((p) => p.panelId === PANEL_PREVIEW_MAIN)!;
    expect(moved.slotNode).toBe(other);
    expect(moved.mounted).toBe(true);

    // Detaching reports unmounted with a null slot, never a stale former slot.
    registry.slotRef(PANEL_PREVIEW_MAIN)(null);
    const detached = registry.getSnapshot().panels.find((p) => p.panelId === PANEL_PREVIEW_MAIN)!;
    expect(detached.slotNode).toBeNull();
    expect(detached.mounted).toBe(false);
  });

  it('RS1.11 — a host created after its slot still attaches (slot-first ordering)', () => {
    const registry = createPanelSlotRegistry();
    registry.register(PANEL_PREVIEW_MAIN);
    const slot = appendSlot();
    // The layout renders the slot before the panel side asks for its host.
    registry.slotRef(PANEL_PREVIEW_MAIN)(slot);
    const host = registry.hostNode(PANEL_PREVIEW_MAIN)!;
    expect(host.parentNode).toBe(slot);
    const entry = registry.getSnapshot().panels.find((p) => p.panelId === PANEL_PREVIEW_MAIN)!;
    expect(entry.slotNode).toBe(slot);
    expect(entry.mounted).toBe(true);
  });

  it('RS1.11 — keeps snapshot identity stable between real changes', () => {
    const registry = createPanelSlotRegistry();
    registry.register(PANEL_PREVIEW_MAIN);
    registry.hostNode(PANEL_PREVIEW_MAIN);
    registry.slotRef(PANEL_PREVIEW_MAIN)(appendSlot());
    const first = registry.getSnapshot();
    expect(registry.getSnapshot()).toBe(first);
    // A no-op host read must not invalidate the cached snapshot.
    registry.hostNode(PANEL_PREVIEW_MAIN);
    expect(registry.getSnapshot()).toBe(first);
  });

  it('RS1.3 — reading a removed panel does not recreate a live entry', () => {
    const registry = createPanelSlotRegistry();
    registry.register(PANEL_PREVIEW_MAIN);
    const host = registry.hostNode(PANEL_PREVIEW_MAIN)!;
    registry.slotRef(PANEL_PREVIEW_MAIN)(appendSlot());

    registry.setLifecycle(PANEL_PREVIEW_MAIN, 'removed');
    expect(registry.has(PANEL_PREVIEW_MAIN)).toBe(false);

    // Every read path the provider and the surface hooks use must stay inert.
    const previewRef = registry.previewRef(PANEL_PREVIEW_MAIN);
    const playerContainerRef = registry.playerContainerRef(PANEL_PREVIEW_MAIN);
    const slotRef = registry.slotRef(PANEL_PREVIEW_MAIN);
    expect(registry.hostNode(PANEL_PREVIEW_MAIN)).toBeNull();
    expect(previewRef.current).toBeNull();
    expect(playerContainerRef.current).toBeNull();

    // A stale ref callback must not re-attach the detached host.
    const staleSlot = appendSlot();
    slotRef(staleSlot);
    expect(staleSlot.contains(host)).toBe(false);
    expect(registry.has(PANEL_PREVIEW_MAIN)).toBe(false);
    expect(registry.lifecycleOf(PANEL_PREVIEW_MAIN)).toBe('removed');
    expect(registry.panelIds()).not.toContain(PANEL_PREVIEW_MAIN);

    // Only an explicit register brings the panel back.
    registry.register(PANEL_PREVIEW_MAIN);
    expect(registry.has(PANEL_PREVIEW_MAIN)).toBe(true);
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

describe('panel component contract (RS1.1)', () => {
  it('binds two instances of one versioned definition with distinct ids and local state', () => {
    const registry = createPanelSlotRegistry();
    const main = registry.register(PANEL_PREVIEW_MAIN);
    const side = registry.register('preview:side');

    // One definition, two instances: the definition object is shared, the
    // instance identity is the panel id and is never derived from placement.
    expect(main.definition).toBe(side.definition);
    // The catalog stores a frozen copy, so compare by value, not identity.
    expect(main.definition).toEqual(ASTRID_PREVIEW_PLAYER);
    expect(main.panelId).not.toBe(side.panelId);
    expect(main.binding).toBe(PANEL_BINDING_PREVIEW);
    expect(registry.instanceOf(PANEL_PREVIEW_MAIN)).toBe(main);
    expect(registry.instanceOf('preview:side')).toBe(side);

    // Local state is per instance: separate handles and separate lifecycle.
    expect(registry.previewRef(main.panelId)).not.toBe(registry.previewRef(side.panelId));
    expect(registry.hostNode(main.panelId)).not.toBe(registry.hostNode(side.panelId));
    registry.setLifecycle(side.panelId, 'hidden');
    expect(registry.isHidden(side.panelId)).toBe(true);
    expect(registry.isHidden(main.panelId)).toBe(false);
  });

  it('makes supported bindings, capabilities and constraints discoverable', () => {
    const registry = createPanelSlotRegistry();
    registry.register(PANEL_PREVIEW_MAIN);
    registry.register(PANEL_TIMELINE);

    const preview = registry.definitionFor(PANEL_PREVIEW_MAIN);
    expect(preview?.componentId).toBe(ASTRID_PREVIEW_PLAYER.componentId);
    expect(preview?.version).toBe(1);
    expect(preview?.owner).toBe('Move C');
    expect(preview?.capabilities).toContain('fullscreen');
    expect(preview?.bindings).toEqual([PANEL_BINDING_PREVIEW]);
    expect(preview?.constraints).toEqual({
      minWidth: 160,
      minHeight: 90,
      idealWidth: 480,
      idealHeight: 270,
    });
    expect(preview?.extensionPoints).toEqual(['panel.overlay']);

    // Every declared definition is readable, and a panel id's namespace is the
    // binding a bare register mounts it through.
    expect(registry.definitions().map((definition) => definition.componentId)).toEqual([
      ASTRID_PREVIEW_PLAYER.componentId,
      ASTRID_TIMELINE.componentId,
    ]);
    expect(registry.definitionFor(PANEL_TIMELINE)?.capabilities).toContain('zoom');
    expect(registry.definitionFor('nothing:here')).toBeNull();
  });

  it('refuses an incompatible definition version and an undeclared binding', () => {
    const registry = createPanelSlotRegistry();

    expect(() => registry.register(PANEL_PREVIEW_MAIN, {
      componentId: ASTRID_PREVIEW_PLAYER.componentId,
      version: 2,
      binding: PANEL_BINDING_PREVIEW,
    })).toThrow(/no definition astrid\.preview-player@2/);
    // A named definition refuses a binding it does not declare.
    expect(() => registry.register(PANEL_PREVIEW_MAIN, {
      componentId: ASTRID_PREVIEW_PLAYER.componentId,
      version: ASTRID_PREVIEW_PLAYER.version,
      binding: PANEL_BINDING_TIMELINE,
    })).toThrow(/does not support binding/);
    // A binding the App declares no component for is refused as well, and a
    // refused registration never becomes a live panel.
    expect(() => registry.register('dock:left')).toThrow(/no declared component supports/);
    expect(registry.has('dock:left')).toBe(false);
    expect(registry.panelIds()).toEqual([]);

    // One id always means one instance: a different definition under it is a
    // conflict, never a silent swap.
    const main = registry.register(PANEL_PREVIEW_MAIN);
    expect(() => registry.register(PANEL_PREVIEW_MAIN, {
      componentId: ASTRID_TIMELINE.componentId,
      version: ASTRID_TIMELINE.version,
      binding: PANEL_BINDING_TIMELINE,
    })).toThrow(/already bound to astrid\.preview-player@1/);
    expect(registry.instanceOf(PANEL_PREVIEW_MAIN)).toBe(main);
  });

  it('keeps both instance identities across a move, a hide and Full Screen', () => {
    const registry = createPanelSlotRegistry();
    const main = registry.register(PANEL_PREVIEW_MAIN);
    const side = registry.register('preview:side');
    const mainHost = registry.hostNode(PANEL_PREVIEW_MAIN)!;
    const sideHost = registry.hostNode('preview:side')!;

    // Full Screen hides the sibling; the prior layout brings it back.
    registry.capturePriorLayout();
    registry.setLifecycle(side.panelId, 'hidden');
    registry.restorePriorLayout();
    // A move re-parents the same host node through a new slot.
    const dock = appendSlot();
    registry.slotRef(PANEL_PREVIEW_MAIN)(dock);

    expect(dock.contains(mainHost)).toBe(true);
    expect(registry.instanceOf(PANEL_PREVIEW_MAIN)).toBe(main);
    expect(registry.instanceOf('preview:side')).toBe(side);
    expect(registry.hostNode(PANEL_PREVIEW_MAIN)).toBe(mainHost);
    expect(registry.hostNode('preview:side')).toBe(sideHost);
    expect(registry.definitionFor(PANEL_PREVIEW_MAIN)).toBe(main.definition);
  });
});
