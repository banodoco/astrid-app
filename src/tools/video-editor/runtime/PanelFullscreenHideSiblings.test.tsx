/**
 * Full Screen hide-siblings primitive (Plan 24 `LW-2` §8.2 file 3).
 *
 * `LW-2` lands the registry primitive (`setLifecycle` + one-step
 * `capturePriorLayout`/`restorePriorLayout`) so nothing re-derives a second
 * full-screen mode; `LW-3` owns the Full Screen *operation* over it. These
 * tests pin the primitive the operation must use.
 */

import { describe, expect, it } from 'vitest';
import { createPanelSlotRegistry, type PanelSlotRegistryApi } from './panelSlotRegistry';

const P = 'preview:p';
const Q = 'preview:q';
const R = 'preview:r';

function appendSlot(): HTMLDivElement {
  const slot = document.createElement('div');
  document.body.append(slot);
  return slot;
}

function threePanels(): PanelSlotRegistryApi {
  const registry = createPanelSlotRegistry();
  registry.register(P);
  registry.register(Q);
  registry.register(R);
  return registry;
}

describe('full screen hides siblings, restores only those it hid', () => {
  it('restores exactly the siblings it hid; a sibling hidden earlier stays hidden', () => {
    const registry = threePanels();
    // R was hidden earlier, not by Full Screen.
    registry.setLifecycle(R, 'hidden');

    registry.capturePriorLayout(); // records: P visible, Q visible, R hidden
    registry.setLifecycle(Q, 'hidden'); // Full Screen on P hides Q

    expect(registry.isHidden(P)).toBe(false);
    expect(registry.isHidden(Q)).toBe(true);
    expect(registry.isHidden(R)).toBe(true);

    registry.restorePriorLayout(); // exit: restore exactly what was hid
    expect(registry.isHidden(Q)).toBe(false);
    expect(registry.isHidden(R)).toBe(true);
  });

  it('never unmounts the full-screened panel node', () => {
    const registry = threePanels();
    const hostP = registry.hostNode(P)!;
    registry.slotRef(P)(appendSlot());
    expect(hostP.isConnected).toBe(true);

    registry.capturePriorLayout();
    registry.setLifecycle(Q, 'hidden');
    registry.setLifecycle(R, 'hidden');
    expect(hostP.isConnected).toBe(true);

    registry.restorePriorLayout();
    expect(hostP.isConnected).toBe(true);
  });

  it('does not resurrect a removed sibling', () => {
    const registry = threePanels();
    registry.capturePriorLayout();
    registry.setLifecycle(R, 'removed');
    registry.restorePriorLayout();
    expect(registry.has(R)).toBe(false);
    expect(registry.has(P)).toBe(true);
    expect(registry.has(Q)).toBe(true);
  });
});

/**
 * RS1.12 — the Full Screen *operation* over the primitive (LW-3) must restore
 * exactly the siblings this call hid, with the placement and sizes in force
 * before it ran, and the primitive itself must be one step: a repeated exit is
 * inert and a replacement instance never inherits a captured visibility.
 */
describe('the full screen call restores only what it hid, to its prior layout (RS1.12)', () => {
  /**
   * The operation LW-3 runs over the primitive. Entering a second panel leaves
   * the first, so a new call never captures a baseline taken while another
   * panel is already full screen.
   */
  function fullScreen(registry: PanelSlotRegistryApi) {
    let active: string | null = null;
    return {
      activePanelId: () => active,
      enter(panelId: string) {
        if (active !== null) this.exit();
        registry.capturePriorLayout();
        for (const id of registry.panelIds()) {
          if (id !== panelId) registry.setLifecycle(id, 'hidden');
        }
        active = panelId;
      },
      exit() {
        if (active === null) return;
        registry.restorePriorLayout();
        active = null;
      },
    };
  }

  /** P and Q visible with their own sizes; R hidden by the user, not by Full Screen. */
  function sizedRegistry(): PanelSlotRegistryApi {
    const registry = createPanelSlotRegistry();
    registry.register(P);
    registry.register(Q);
    registry.register(R);
    registry.setPanelSizeClass(P, 'expanded');
    registry.setPanelSizeClass(Q, 'compact');
    registry.setPanelSizeClass(R, 'below-minimum');
    registry.setLifecycle(R, 'hidden');
    return registry;
  }

  it('restores only the siblings the call hid, through a switched target and a replaced sibling', () => {
    const registry = sizedRegistry();
    const full = fullScreen(registry);

    full.enter(P);
    expect(registry.isHidden(P)).toBe(false);
    expect(registry.isHidden(Q)).toBe(true);

    // The hidden sibling re-measures; switching targets must restore it first.
    registry.setPanelSizeClass(Q, 'below-minimum');
    full.enter(Q);
    expect(registry.isHidden(P)).toBe(true);
    expect(registry.isHidden(Q)).toBe(false);
    expect(registry.sizeClassOf(Q)).toBe('compact');

    // A sibling is removed and replaced under its old id while Q is full screen.
    registry.setLifecycle(R, 'removed');
    registry.register(R);

    full.exit();
    expect(registry.isHidden(P)).toBe(false); // the only sibling this call hid
    expect(registry.isHidden(Q)).toBe(false);
    expect(registry.isHidden(R)).toBe(false); // the replacement keeps its own visibility
    expect(registry.sizeClassOf(P)).toBe('expanded');
    expect(registry.sizeClassOf(Q)).toBe('compact');
    expect(registry.panelIds()).toEqual([P, Q, R]); // captured placement
  });

  it('returns the captured placement, ahead of a panel registered since', () => {
    const registry = createPanelSlotRegistry();
    registry.register(R);
    registry.register(P);
    registry.register(Q);
    registry.capturePriorLayout(); // captured order: R, P, Q
    registry.unregister(R);
    registry.register(R); // live order is now P, Q, R
    expect(registry.panelIds()).toEqual([P, Q, R]);

    registry.restorePriorLayout();
    expect(registry.panelIds()).toEqual([R, P, Q]);
  });

  it('restores the size class each hidden instance had before the call', () => {
    const registry = createPanelSlotRegistry();
    registry.register(P);
    registry.register(Q);
    registry.setPanelSizeClass(Q, 'compact');
    registry.capturePriorLayout();
    registry.setLifecycle(Q, 'hidden');
    registry.setPanelSizeClass(Q, 'below-minimum');

    registry.restorePriorLayout();
    expect(registry.sizeClassOf(Q)).toBe('compact');
  });

  it('lets a replacement registered under a removed id keep its own visibility', () => {
    const registry = createPanelSlotRegistry();
    registry.register(P);
    registry.register(Q);
    registry.setLifecycle(Q, 'hidden'); // Q hidden before the call
    registry.capturePriorLayout();
    registry.setLifecycle(Q, 'removed');
    registry.register(Q); // a fresh instance under Q's old id, visible on its own

    registry.restorePriorLayout();
    expect(registry.has(Q)).toBe(true);
    expect(registry.isHidden(Q)).toBe(false);
    expect(registry.isHidden(P)).toBe(false);
  });

  it('is one step: a repeated exit is inert', () => {
    const registry = createPanelSlotRegistry();
    registry.register(P);
    registry.register(Q);
    registry.capturePriorLayout();
    registry.setLifecycle(Q, 'hidden');
    registry.restorePriorLayout();
    expect(registry.isHidden(Q)).toBe(false);

    // The snapshot was consumed, so a later hide is not undone by replaying it.
    registry.setLifecycle(Q, 'hidden');
    registry.restorePriorLayout();
    expect(registry.isHidden(Q)).toBe(true);
  });
});
