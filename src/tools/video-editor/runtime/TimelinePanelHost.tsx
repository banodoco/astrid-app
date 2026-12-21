/**
 * TimelinePanelHost — the shell-scope host for the complete timeline panel
 * (Plan 24 `RS1.9`).
 *
 * The timeline region is the whole panel: the save/conflict surfaces, the load
 * failure card, the error boundary and the canvas itself. Rendering it at each
 * layout branch's own position — as the shell did before — unmounted and
 * rebuilt the canvas on every desktop <-> condensed <-> touch switch, taking its
 * live store, its scroll position and its selection with it. Registry identity
 * is the identity of the complete panel, never of one branch's copy of it.
 *
 * This host's call site is outside every layout branch, so the shell — not a
 * layout branch — owns the portal (exactly as `PreviewPanelHost` does for a
 * player). The panel's single host node is moved between the branches by the
 * registry's `slotRef`/`placePanelNode` machinery, so the same React subtree
 * (and therefore the same canvas store) survives every layout switch.
 */

import { createPortal } from 'react-dom';
import type { ReactNode } from 'react';
import { PANEL_TIMELINE, type PanelSlotRegistryApi } from './panelSlotRegistry.ts';
import { usePanelSlotFrom } from './PanelRegistryProvider.tsx';

export function TimelinePanelHost({ registry, panelId = PANEL_TIMELINE, children }: {
  registry: PanelSlotRegistryApi | null;
  panelId?: string;
  children: ReactNode;
}): ReactNode {
  // Subscribing (not just reading) is what makes the portal follow the panel's
  // own lifecycle instead of one branch's mount: a slot attach moves the host,
  // a hide keeps it, and only `removed` ends the portal.
  const slot = usePanelSlotFrom(registry, panelId);
  const hostNode = registry?.hostNode(panelId) ?? null;
  if (!slot || slot.removed || !hostNode) {
    return null;
  }
  return createPortal(children, hostNode);
}
