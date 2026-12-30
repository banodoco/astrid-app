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
import { StrictMode, type ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ASTRID_INSPECTOR,
  ASTRID_PREVIEW_OVERLAY,
  ASTRID_PREVIEW_PLAYER,
  ASTRID_PREVIEW_STAGE,
  ASTRID_TIMELINE,
  PANEL_BINDING_INSPECTOR,
  PANEL_BINDING_OVERLAY,
  PANEL_BINDING_PREVIEW,
  PANEL_BINDING_STAGE,
  PANEL_BINDING_TIMELINE,
  PANEL_INSPECTOR,
  PANEL_PREVIEW_MAIN,
  PANEL_PREVIEW_OVERLAY,
  PANEL_PREVIEW_STAGE,
  PANEL_TIMELINE,
  createPanelSlotRegistry,
  type PanelSlotRegistryApi,
} from './panelSlotRegistry';
import { placePanelNode } from './placePanelNode';
import { PanelRegistryProvider } from './PanelRegistryProvider';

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

  it('RS1.8 — keeps the host connected across a layout-slot replacement', () => {
    const registry = createPanelSlotRegistry();
    registry.register(PANEL_PREVIEW_MAIN);
    const host = registry.hostNode(PANEL_PREVIEW_MAIN)!;
    const ref = registry.slotRef(PANEL_PREVIEW_MAIN);
    // The live player the host owns; the same DOM object must survive the swap.
    const player = document.createElement('video');
    host.appendChild(player);

    const desktop = appendSlot();
    ref(desktop);
    expect(host.parentNode).toBe(desktop);
    expect(host.isConnected).toBe(true);

    // React swaps the desktop branch for the condensed branch: it detaches the
    // old ref, removes the old slot, then attaches the replacement. The host
    // must not ride the removed slot into a detached subtree.
    ref(null);
    desktop.remove();
    expect(host.isConnected).toBe(true);
    expect(host.contains(player)).toBe(true);

    const condensed = appendSlot();
    ref(condensed);
    expect(host.parentNode).toBe(condensed);
    expect(host.isConnected).toBe(true);
    expect(host.contains(player)).toBe(true);
    expect(registry.hostNode(PANEL_PREVIEW_MAIN)).toBe(host);
    expect(
      registry.getSnapshot().panels.find((panel) => panel.panelId === PANEL_PREVIEW_MAIN)!.slotNode,
    ).toBe(condensed);
    // The parking node is gone once the swap is complete.
    expect(document.querySelector('[data-panel-holding]')).toBeNull();
  });

  it('RS1.8 — re-parents a parked host with a connected move, not appendChild', () => {
    const registry = createPanelSlotRegistry();
    registry.register(PANEL_PREVIEW_MAIN);
    const host = registry.hostNode(PANEL_PREVIEW_MAIN)!;
    const ref = registry.slotRef(PANEL_PREVIEW_MAIN);
    ref(appendSlot());
    ref(null); // the slot detaches; the host parks in the connected holding node
    const next = appendSlot();
    // A connected Chromium slot: moveBefore keeps the live player running.
    const moveBefore = vi.fn((node: Node) => {
      next.insertBefore(node, null);
    });
    Object.assign(next, { moveBefore });
    const appendChild = vi.spyOn(next, 'appendChild');
    ref(next);
    expect(moveBefore).toHaveBeenCalledWith(host, null);
    expect(appendChild).not.toHaveBeenCalled();
    expect(host.parentNode).toBe(next);
    expect(host.isConnected).toBe(true);
    expect(document.querySelector('[data-panel-holding]')).toBeNull();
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
    // binding a bare register mounts it through. RS1.9 added the three surfaces
    // the shell hosts around the player: the complete preview, its overlay row
    // and the inspector.
    expect(registry.definitions().map((definition) => definition.componentId)).toEqual([
      ASTRID_PREVIEW_PLAYER.componentId,
      ASTRID_TIMELINE.componentId,
      ASTRID_PREVIEW_STAGE.componentId,
      ASTRID_PREVIEW_OVERLAY.componentId,
      ASTRID_INSPECTOR.componentId,
    ]);
    expect(registry.definitionFor(PANEL_TIMELINE)?.capabilities).toContain('zoom');
    // RS1.9 — each new surface declares exactly its own binding, and a bare
    // register mounts it through that binding's component (never the player's).
    for (const [panelId, definition, binding] of [
      [PANEL_PREVIEW_STAGE, ASTRID_PREVIEW_STAGE, PANEL_BINDING_STAGE],
      [PANEL_PREVIEW_OVERLAY, ASTRID_PREVIEW_OVERLAY, PANEL_BINDING_OVERLAY],
      [PANEL_INSPECTOR, ASTRID_INSPECTOR, PANEL_BINDING_INSPECTOR],
    ] as const) {
      expect(definition.bindings).toEqual([binding]);
      registry.register(panelId);
      expect(registry.bindingOf(panelId)).toBe(binding);
      expect(registry.definitionFor(panelId)?.componentId).toBe(definition.componentId);
    }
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

describe('panel adaptive size protocol (RS1.2)', () => {
  it('classifies two instances independently, from their own measured containers', () => {
    const registry = createPanelSlotRegistry();
    const main = registry.register(PANEL_PREVIEW_MAIN);
    const side = registry.register('preview:side');
    const previewRef = registry.previewRef(PANEL_PREVIEW_MAIN);

    // One definition (preview: min 160x90, ideal 480x270), two containers.
    expect(registry.measurePanelSize(PANEL_PREVIEW_MAIN, { width: 640, height: 360 })).toBe('expanded');
    expect(registry.measurePanelSize('preview:side', { width: 240, height: 135 })).toBe('compact');
    expect(registry.sizeClassOf(PANEL_PREVIEW_MAIN)).toBe('expanded');
    expect(registry.sizeClassOf('preview:side')).toBe('compact');

    // A third panel in a container below the declared minimum is refused the
    // layout niceties, never the instance: same id, same definition, same
    // player handles, and its class stays readable.
    const cramped = 'preview:cramped';
    const instance = registry.register(cramped);
    expect(registry.measurePanelSize(cramped, { width: 120, height: 60 })).toBe('below-minimum');
    expect(registry.instanceOf(cramped)).toBe(instance);
    expect(registry.instanceOf(cramped)?.definition).toBe(main.definition);
    expect(registry.definitionFor(cramped)).toBe(main.definition);
    expect(registry.sizeClassOf(cramped)).toBe('below-minimum');

    // Re-measuring after a resize re-classifies in place: identity and handles
    // are untouched.
    expect(registry.measurePanelSize('preview:side', { width: 1200, height: 700 })).toBe('expanded');
    expect(registry.instanceOf('preview:side')).toBe(side);
    expect(registry.instanceOf(PANEL_PREVIEW_MAIN)).toBe(main);
    expect(registry.previewRef(PANEL_PREVIEW_MAIN)).toBe(previewRef);
  });

  it('exposes the class in the registry snapshot and keeps it per instance', () => {
    const registry = createPanelSlotRegistry();
    registry.register(PANEL_PREVIEW_MAIN);
    registry.register(PANEL_TIMELINE);
    const listener = vi.fn();
    registry.subscribe(listener);

    // A panel is classed conservatively until its own container is measured.
    expect(registry.sizeClassOf(PANEL_PREVIEW_MAIN)).toBe('compact');
    expect(registry.getSnapshot().panels.find((panel) => panel.panelId === PANEL_PREVIEW_MAIN)?.sizeClass)
      .toBe('compact');

    registry.measurePanelSize(PANEL_PREVIEW_MAIN, { width: 640, height: 360 });
    registry.measurePanelSize(PANEL_TIMELINE, { width: 200, height: 100 });
    expect(listener).toHaveBeenCalled();
    const snapshot = registry.getSnapshot().panels;
    expect(snapshot.find((panel) => panel.panelId === PANEL_PREVIEW_MAIN)?.sizeClass).toBe('expanded');
    // The timeline declares 320x120 minimum, so the same box is below its minimum.
    expect(snapshot.find((panel) => panel.panelId === PANEL_TIMELINE)?.sizeClass).toBe('below-minimum');

    // An unmeasurable box never rewrites a class, and a fresh snapshot identity
    // is only published on a real change.
    const settled = registry.getSnapshot();
    expect(registry.measurePanelSize(PANEL_PREVIEW_MAIN, null)).toBe('expanded');
    expect(registry.getSnapshot()).toBe(settled);
  });

  it('records a caller-classified class (the shell hint) without a measurement', () => {
    const registry = createPanelSlotRegistry();
    registry.register(PANEL_PREVIEW_MAIN);
    expect(registry.setPanelSizeClass(PANEL_PREVIEW_MAIN, 'compact')).toBe('compact');
    expect(registry.sizeClassOf(PANEL_PREVIEW_MAIN)).toBe('compact');
    // A real measurement still wins over the recorded hint.
    expect(registry.measurePanelSize(PANEL_PREVIEW_MAIN, { width: 640, height: 360 })).toBe('expanded');
  });
});

describe('RS1.20 / RS1.21 — registry and catalog identity truth', () => {
  it('RS1.20 — a removed panel id is released by the catalog and re-binds as a fresh instance', () => {
    const registry = createPanelSlotRegistry();
    const first = registry.register(PANEL_PREVIEW_MAIN);
    expect(registry.instanceOf(PANEL_PREVIEW_MAIN)).toBe(first);

    registry.setLifecycle(PANEL_PREVIEW_MAIN, 'removed');
    expect(registry.instanceOf(PANEL_PREVIEW_MAIN)).toBeNull();

    // Before the fix the catalog kept the id bound, so re-registering returned
    // the released instance instead of binding a new one.
    const second = registry.register(PANEL_PREVIEW_MAIN);
    expect(second).not.toBe(first);
    expect(registry.instanceOf(PANEL_PREVIEW_MAIN)).toBe(second);
  });

  it('RS1.20 — a removed panel id can be re-bound to a different compatible definition', () => {
    const registry = createPanelSlotRegistry();
    registry.register(PANEL_PREVIEW_MAIN, {
      componentId: ASTRID_PREVIEW_PLAYER.componentId,
      version: ASTRID_PREVIEW_PLAYER.version,
      binding: PANEL_BINDING_PREVIEW,
    });
    registry.setLifecycle(PANEL_PREVIEW_MAIN, 'removed');

    // Before the fix this threw `instance-id-conflict` forever, because the
    // catalog still held the released preview binding under the same id.
    const rebound = registry.register(PANEL_PREVIEW_MAIN, {
      componentId: ASTRID_TIMELINE.componentId,
      version: ASTRID_TIMELINE.version,
      binding: PANEL_BINDING_TIMELINE,
    });
    expect(rebound.definition.componentId).toBe(ASTRID_TIMELINE.componentId);
    expect(registry.definitionFor(PANEL_PREVIEW_MAIN)?.componentId).toBe(ASTRID_TIMELINE.componentId);
  });

  it('RS1.20 — unregister releases the binding too', () => {
    const registry = createPanelSlotRegistry();
    const first = registry.register(PANEL_PREVIEW_MAIN);
    registry.unregister(PANEL_PREVIEW_MAIN);
    const second = registry.register(PANEL_PREVIEW_MAIN);
    expect(second).not.toBe(first);
  });

  it('RS1.21 — a registration never notifies with an unbound instance', () => {
    const registry = createPanelSlotRegistry();
    const observed: (string | null)[] = [];
    registry.subscribe(() => {
      observed.push(registry.instanceOf(PANEL_PREVIEW_MAIN)?.panelId ?? null);
    });

    registry.register(PANEL_PREVIEW_MAIN);

    // Before the fix `ensure` notified on entry creation, before the instance
    // was assigned, so the first observed value was null.
    expect(observed).toEqual([PANEL_PREVIEW_MAIN]);
  });
});

describe('R1.22 — connected live host and truthful mount state', () => {
  it('R1.22 — a slot detached from the document never reports mounted', () => {
    const registry = createPanelSlotRegistry();
    registry.register(PANEL_PREVIEW_MAIN);
    const host = registry.hostNode(PANEL_PREVIEW_MAIN)!;
    const ref = registry.slotRef(PANEL_PREVIEW_MAIN);
    const detachedSlot = document.createElement('div'); // never appended
    ref(detachedSlot);
    expect(host.parentNode).toBe(detachedSlot);
    // Before the fix `mounted` was only `host.parentNode === slotNode`, which a
    // slot React had detached — but not yet dropped — still satisfied.
    expect(registry.getSnapshot().panels.find((candidate) => candidate.panelId === PANEL_PREVIEW_MAIN)!.mounted)
      .toBe(false);

    ref(appendSlot());
    expect(registry.getSnapshot().panels.find((candidate) => candidate.panelId === PANEL_PREVIEW_MAIN)!.mounted)
      .toBe(true);
  });

  it('R1.22 — a parked host stays connected but is neither rendered nor interactive', () => {
    const registry = createPanelSlotRegistry();
    registry.register(PANEL_PREVIEW_MAIN);
    const host = registry.hostNode(PANEL_PREVIEW_MAIN)!;
    const ref = registry.slotRef(PANEL_PREVIEW_MAIN);
    ref(appendSlot());

    ref(null); // the slot leaves the DOM; the host parks in the holding node
    const holding = document.querySelector<HTMLDivElement>('[data-panel-holding]');
    expect(holding).not.toBeNull();
    expect(holding!.contains(host)).toBe(true);
    expect(host.isConnected).toBe(true);
    // Before the fix the holding node was `display:contents`, so the parked
    // subtree rendered at `body` level — visible and pointer-live.
    expect(holding!.style.display).toBe('none');
    expect(holding!.getAttribute('aria-hidden')).toBe('true');
    expect(registry.getSnapshot().panels
      .find((candidate) => candidate.panelId === PANEL_PREVIEW_MAIN)!.mounted).toBe(false);
  });

  it('R1.22 — a StrictMode provider unmount disposes the registry and its nodes', async () => {
    const registry = createPanelSlotRegistry();
    registry.register(PANEL_PREVIEW_MAIN);
    const host = registry.hostNode(PANEL_PREVIEW_MAIN)!;

    function Surface(): ReactNode {
      const ref = registry.slotRef(PANEL_PREVIEW_MAIN);
      return <div ref={ref} />;
    }

    const { unmount } = render(
      <StrictMode>
        <PanelRegistryProvider registry={registry}>
          <Surface />
        </PanelRegistryProvider>
      </StrictMode>,
    );
    expect(host.isConnected).toBe(true);

    unmount();
    // Terminal disposal is deferred past StrictMode's setup/cleanup replay, so
    // it lands on a microtask after the unmount.
    await vi.waitFor(() => expect(registry.panelIds()).toEqual([]));
    expect(host.isConnected).toBe(false);
    expect(document.querySelector('[data-panel-holding]')).toBeNull();
  });
});
