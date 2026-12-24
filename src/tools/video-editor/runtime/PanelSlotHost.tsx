/**
 * PanelSlotHost — the shell-scope host for one complete panel (Plan 24
 * `RS1.9`).
 *
 * A panel is the whole surface the artist works on: the timeline region, the
 * preview frame with its overlay editor, the preview's overlay row, the
 * inspector. Rendering any of them at each layout branch's own position
 * unmounted and rebuilt them on every desktop <-> condensed <-> touch switch,
 * taking live stores, scroll positions, inspector drafts and overlay gestures
 * with them. Registry identity is the identity of the complete panel, never of
 * one branch's copy of it.
 *
 * This host's call site is outside every layout branch, so the shell — not a
 * layout branch — owns the portal (exactly as `PreviewPanelHost` does for a
 * player). The panel's single host node is moved between the branches by the
 * registry's `slotRef`/`placePanelNode` machinery (RS1.8 parking included), so
 * the same React subtree survives every layout switch. There is no second
 * movement primitive: every panel moves through the registry's own node.
 */

import { createPortal } from 'react-dom';
import { useLayoutEffect, type ReactNode } from 'react';
import { PANEL_TIMELINE, type PanelSlotRegistryApi } from './panelSlotRegistry.ts';
import { usePanelSlotFrom } from './PanelRegistryProvider.tsx';

/** The host node's own display value (see `createHostNode`): the node is a
 *  transparent box, so it never adds a layout box of its own. */
const HOST_DISPLAY = 'contents';

export function PanelSlotHost({ registry, panelId = PANEL_TIMELINE, children }: {
  registry: PanelSlotRegistryApi | null;
  panelId?: string;
  children: ReactNode;
}): ReactNode {
  // Subscribing (not just reading) is what makes the portal follow the panel's
  // own lifecycle instead of one branch's mount: a slot attach moves the host,
  // a hide keeps it, and only `removed` ends the portal.
  const slot = usePanelSlotFrom(registry, panelId);
  // R1.21 — a host is not a registrar: it hosts a panel that exists and reads
  // the node `register` materialised. Hosting an id the shell never declared
  // must not bring a panel into existence.
  const hostNode = registry?.has(panelId) ? registry.hostNode(panelId) : null;
  // R1.7 — a panel's `hidden` state is a display fact, not an unmount. Until
  // this host applied it, entering Full Screen hid four panels in the registry
  // and left every one of them on screen. Suppressing the host node's own
  // display keeps the instance, its frame, its gestures and its drafts exactly
  // as they were (the portal stays mounted) and stops only the display, which
  // is what `hidden` means; `removed` is the state that ends the portal.
  const hidden = slot?.hidden === true;
  useLayoutEffect(() => {
    if (!hostNode) return undefined;
    hostNode.style.display = hidden ? 'none' : HOST_DISPLAY;
    return () => {
      hostNode.style.display = HOST_DISPLAY;
    };
  }, [hostNode, hidden]);
  if (!slot || slot.removed || !hostNode) {
    return null;
  }
  return createPortal(children, hostNode);
}
