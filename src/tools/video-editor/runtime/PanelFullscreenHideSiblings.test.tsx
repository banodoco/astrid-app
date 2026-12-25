/**
 * Full Screen hide-siblings primitive (Plan 24 `LW-2` §8.2 file 3).
 *
 * `LW-2` lands the registry primitive (`setLifecycle` + one-step
 * `capturePriorLayout`/`restorePriorLayout`) so nothing re-derives a second
 * full-screen mode. These tests pin that primitive, and the RS1.12 block below
 * drives the real `LW-3` operation (`createLayoutOperations`) over it instead of
 * a test-local copy, so the operation and the primitive cannot drift apart.
 */

import { describe, expect, it } from 'vitest';
import { createLayoutOperations } from './layoutOperations';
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
    const operations = createLayoutOperations(registry);

    operations.enterFullScreen(P);
    expect(registry.isHidden(P)).toBe(false);
    expect(registry.isHidden(Q)).toBe(true);

    // The hidden sibling re-measures; switching targets must restore it first.
    registry.setPanelSizeClass(Q, 'below-minimum');
    operations.enterFullScreen(Q);
    expect(registry.isHidden(P)).toBe(true);
    expect(registry.isHidden(Q)).toBe(false);
    expect(registry.sizeClassOf(Q)).toBe('compact');

    // A sibling is removed and replaced under its old id while Q is full screen.
    registry.setLifecycle(R, 'removed');
    registry.register(R);

    operations.exitFullScreen();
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

/**
 * R1.9 — the Full Screen call owns exactly the panels whose visibility it
 * changes: its exit restores those and nothing else, and a conversational
 * arrangement issued from Full Screen is reversed by one Esc back to the Full
 * Screen that was in force when the request arrived.
 */
describe('the full screen call owns only the panels it changed (R1.9)', () => {
  /** P, Q visible with their own sizes; R hidden by the user, not by Full Screen. */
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

  it('leaves a sibling the user reveals during Full Screen revealed', () => {
    const registry = sizedRegistry();
    const operations = createLayoutOperations(registry);

    operations.enterFullScreen(P);
    expect(registry.isHidden(Q)).toBe(true);
    expect(registry.isHidden(R)).toBe(true);

    // A surface Full Screen does not own reveals the sibling it found hidden.
    registry.show(R);

    operations.exitFullScreen();
    expect(registry.isHidden(Q)).toBe(false); // the sibling this call hid
    expect(registry.isHidden(R)).toBe(false); // never one of them: not re-hidden
    expect(registry.isHidden(P)).toBe(false);
  });

  it('shows a target the user had hidden first, and hides it again on exit', () => {
    const registry = sizedRegistry();
    const operations = createLayoutOperations(registry);

    registry.setLifecycle(P, 'hidden');
    operations.enterFullScreen(P);

    expect(registry.isHidden(P)).toBe(false); // Full Screen shows the panel it selects
    expect(registry.isHidden(Q)).toBe(true);

    operations.exitFullScreen();
    expect(registry.isHidden(P)).toBe(true); // the state the user left it in
    expect(registry.isHidden(Q)).toBe(false);
  });

  it('reverses a side-by-side issued from Full Screen in one Esc, back to the Full Screen', () => {
    const registry = sizedRegistry();
    const operations = createLayoutOperations(registry);

    operations.enterFullScreen(P);
    operations.showPanels([P, Q]);
    expect(operations.fullScreenPanelId()).toBeNull();
    expect(registry.isHidden(Q)).toBe(false);

    operations.restorePriorLayout(); // one Esc
    expect(operations.fullScreenPanelId()).toBe(P);
    expect(registry.isHidden(P)).toBe(false);
    expect(registry.isHidden(Q)).toBe(true); // the arrangement in force before the command
    expect(registry.isHidden(R)).toBe(true); // untouched throughout
  });

  it('keeps the placement of a panel the scoped capture never named', () => {
    const registry = createPanelSlotRegistry();
    registry.register(P);
    registry.register(Q);
    registry.register(R);
    // R was hidden before Full Screen, so Full Screen never owns its visibility.
    registry.setLifecycle(R, 'hidden');
    const operations = createLayoutOperations(registry);
    expect(registry.panelIds()).toEqual([P, Q, R]);

    operations.enterFullScreen(P);
    operations.exitFullScreen();

    // The capture covered Q alone; Q returns to its own position instead of
    // being moved in front of the panels the capture never named.
    expect(registry.panelIds()).toEqual([P, Q, R]);
  });
});
