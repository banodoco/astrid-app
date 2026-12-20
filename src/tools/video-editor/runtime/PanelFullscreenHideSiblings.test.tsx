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
