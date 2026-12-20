/**
 * panelSlotRegistry — the App-local, persistent mounted panel registry
 * (Plan 24 `LW-2`, owner amendment 3).
 *
 * A panel has exactly one DOM host node for its whole life. Layout operations
 * (moving between slots, resizing, Full Screen) re-parent that node through
 * `placePanelNode`; they never recreate the React subtree inside it, so a
 * mounted `<video>` keeps its decoders and an active gesture survives the move.
 *
 * The registry owns panel instances independently of the React tree that
 * arranges them, which is what makes a layout-branch change safe. It is
 * App-local (owner Move C): layouts are synchronous operations over these
 * nodes, not a revisioned document envelope, and carry no engine dependency.
 */

import type { RefCallback, RefObject } from 'react';
import type { PreviewHandle } from '@/tools/video-editor/components/PreviewPanel/RemotionPreview.tsx';

/**
 * The only two panel lifecycle values (owner amendment 1).
 *
 * `hidden` — the live instance stays mounted in the registry's portal/slot and
 * keeps all its state (playback, selection, scroll, undo, gestures); the panel
 * is simply not displayed.
 * `removed` — the instance is destroyed and its state released.
 *
 * There is no third "detached/remounted" state: a move, a resize or a Full
 * Screen never unmounts a live instance.
 */
export type PanelLifecycle = 'hidden' | 'removed';

/** One panel's persistent identity record. */
export interface PanelSlotSnapshot {
  readonly panelId: string;
  readonly lifecycle: PanelLifecycle;
  /** Stable for the entry's life; created on first access; never replaced. */
  readonly hostNode: HTMLDivElement | null;
  /** The layout mount point currently holding hostNode, if attached. */
  readonly slotNode: HTMLDivElement | null;
  /** True while hostNode is attached to a slot. */
  readonly mounted: boolean;
  /** True while the panel is alive but not displayed (`hidden` keeps the node). */
  readonly hidden: boolean;
}

/** One stackless prior-layout snapshot (owner amendment 8; consumed by LW-3). */
export interface PanelLayoutSnapshot {
  readonly entries: readonly {
    panelId: string;
    lifecycle: PanelLifecycle;
    hidden: boolean;
    order: number;
  }[];
}

export interface PanelSlotRegistryApi {
  register(panelId: string, options?: { role?: string }): void;
  unregister(panelId: string): void; // teardown only; never a layout move
  panelIds(): readonly string[];
  has(panelId: string): boolean;
  /** Persistent per-panel player handles (replaces the store singleton, §2). */
  previewRef(panelId: string): RefObject<PreviewHandle>;
  playerContainerRef(panelId: string): RefObject<HTMLDivElement>;
  /** The panel's persistent host node (`display:contents`), created on first call. */
  hostNode(panelId: string): HTMLDivElement | null;
  /** React ref callback for the panel's layout slot; re-parents by DOM move. */
  slotRef(panelId: string): RefCallback<HTMLDivElement>;
  lifecycleOf(panelId: string): PanelLifecycle;
  /** True while the panel is alive but not displayed. */
  isHidden(panelId: string): boolean;
  /** `hidden` keeps hostNode attached; `removed` detaches it and drops the entry. */
  setLifecycle(panelId: string, lifecycle: PanelLifecycle): void;
  subscribe(listener: () => void): () => void;
  getSnapshot(): { readonly panels: readonly PanelSlotSnapshot[] };
  capturePriorLayout(): PanelLayoutSnapshot;
  restorePriorLayout(): void; // amendment 8: one step, stackless
  dispose(): void;
}

/** The main preview player's panel id. */
export const PANEL_PREVIEW_MAIN = 'preview:main';
/** The main timeline surface's panel id. */
export const PANEL_TIMELINE = 'timeline:main';

type MoveBeforeParent = Node & { moveBefore?: (node: Node, child: Node | null) => void };

/**
 * Put a panel's node last in `parent` without recreating it. `Element.moveBefore`
 * (Chromium) keeps iframes, focus and scroll running; elsewhere `appendChild`
 * detaches and reattaches, so an iframe reloads once. React state is unaffected
 * either way because the node is only a portal container.
 */
export function placePanelNode(node: Node, parent: Node): void {
  if (node.parentNode === parent && node === parent.lastChild) return;
  const target = parent as MoveBeforeParent;
  if (typeof target.moveBefore === 'function' && node.isConnected && parent.isConnected) {
    try {
      target.moveBefore(node, null);
      return;
    } catch {
      // Cross-document or disconnected moves throw; fall through to a plain move.
    }
  }
  parent.appendChild(node);
}

interface PanelEntry {
  readonly panelId: string;
  role?: string;
  lifecycle: PanelLifecycle;
  hidden: boolean;
  hostNode: HTMLDivElement | null;
  slotNode: HTMLDivElement | null;
  readonly previewRef: RefObject<PreviewHandle>;
  readonly playerContainerRef: RefObject<HTMLDivElement>;
  readonly slotRef: RefCallback<HTMLDivElement>;
}


function createHostNode(): HTMLDivElement | null {
  if (typeof document === 'undefined') {
    return null;
  }
  const host = document.createElement('div');
  host.style.display = 'contents';
  return host;
}

export function createPanelSlotRegistry(): PanelSlotRegistryApi {
  const entries = new Map<string, PanelEntry>();
  const listeners = new Set<() => void>();
  // RS1.3 — a removed (or unregistered) panel is a tombstone. Reads must not
  // recreate a live entry for it, or a render that merely asks for the removed
  // panel's handles would resurrect it. Only an explicit `register` clears it.
  // A never-registered id still lazily creates an entry (the layout can render
  // before a panel side asks), so tombstones and their inert handles are
  // tracked separately.
  const removedIds = new Set<string>();
  const detached = new Map<string, {
    previewRef: RefObject<PreviewHandle>;
    playerContainerRef: RefObject<HTMLDivElement>;
    slotRef: RefCallback<HTMLDivElement>;
  }>();
  let panels: { readonly panels: readonly PanelSlotSnapshot[] } | null = null;
  let priorLayout: PanelLayoutSnapshot | null = null;

  function detachedHandles(panelId: string) {
    let handles = detached.get(panelId);
    if (!handles) {
      handles = {
        previewRef: { current: null },
        playerContainerRef: { current: null },
        slotRef: () => {},
      };
      detached.set(panelId, handles);
    }
    return handles;
  }

  function notify(): void {
    panels = null;
    for (const listener of listeners) {
      listener();
    }
  }

  function ensure(panelId: string, role?: string): PanelEntry | null {
    if (removedIds.has(panelId)) {
      return null;
    }
    let entry = entries.get(panelId);
    if (!entry) {
      entry = {
        panelId,
        role,
        lifecycle: 'hidden',
        hidden: false,
        hostNode: null,
        slotNode: null,
        previewRef: { current: null },
        playerContainerRef: { current: null },
        slotRef: (node) => {
          const current = entries.get(panelId);
          if (!current) return;
          // RS1.11 — a slot attach/move/detach is a real state change, so the
          // cached snapshot is invalidated and subscribers re-read `slotNode`
          // and `mounted` instead of keeping a stale pre-attachment view.
          const changed = current.slotNode !== node;
          current.slotNode = node;
          if (node && current.lifecycle !== 'removed') {
            const host = current.hostNode;
            // Re-parent by DOM move: the node, its portal and its decoders survive.
            if (host) placePanelNode(host, node);
          }
          if (changed) notify();
        },
      };
      entries.set(panelId, entry);
      notify();
    } else if (role !== undefined) {
      entry.role = role;
    }
    return entry;
  }

  // The snapshot object is cached and only replaced on a real change, so
  // `useSyncExternalStore` consumers compare by identity instead of re-rendering
  // on every call.
  function snapshotPanels(): { readonly panels: readonly PanelSlotSnapshot[] } {
    if (panels) return panels;
    panels = Object.freeze({
      panels: Object.freeze([...entries.values()].map<PanelSlotSnapshot>((entry) => Object.freeze({
        panelId: entry.panelId,
        lifecycle: entry.lifecycle,
        hidden: entry.hidden,
        hostNode: entry.hostNode,
        slotNode: entry.slotNode,
        mounted: entry.hostNode !== null
          && entry.slotNode !== null
          && entry.hostNode.parentNode === entry.slotNode,
      }))),
    });
    return panels;
  }

  return {
    register(panelId, options) {
      removedIds.delete(panelId);
      ensure(panelId, options?.role);
    },

    unregister(panelId) {
      const entry = entries.get(panelId);
      entry?.hostNode?.remove();
      entries.delete(panelId);
      removedIds.add(panelId);
      notify();
    },

    panelIds: () => [...entries.keys()],

    has: (panelId) => entries.has(panelId),

    previewRef(panelId) {
      return ensure(panelId)?.previewRef ?? detachedHandles(panelId).previewRef;
    },

    playerContainerRef(panelId) {
      return ensure(panelId)?.playerContainerRef ?? detachedHandles(panelId).playerContainerRef;
    },

    hostNode(panelId) {
      const entry = ensure(panelId);
      if (!entry) return null;
      let changed = false;
      if (!entry.hostNode) {
        entry.hostNode = createHostNode();
        changed = true;
      }
      // RS1.11 — the slot may have arrived before the host existed, so attach
      // the new host to the recorded slot instead of leaving it detached.
      if (entry.hostNode && entry.slotNode && entry.lifecycle !== 'removed'
          && entry.hostNode.parentNode !== entry.slotNode) {
        placePanelNode(entry.hostNode, entry.slotNode);
        changed = true;
      }
      if (changed) notify();
      return entry.hostNode;
    },

    slotRef: (panelId) => ensure(panelId)?.slotRef ?? detachedHandles(panelId).slotRef,

    // An unregistered panel is not live: its only remaining lifecycle value is
    // `removed`.
    lifecycleOf: (panelId) => entries.get(panelId)?.lifecycle ?? 'removed',

    isHidden: (panelId) => entries.get(panelId)?.hidden ?? false,

    setLifecycle(panelId, lifecycle) {
      const entry = entries.get(panelId);
      if (!entry) return;
      if (lifecycle === 'removed') {
        entry.lifecycle = 'removed';
        entry.hostNode?.remove();
        entries.delete(panelId);
        removedIds.add(panelId);
      } else {
        // `hidden` keeps the host node attached, so the player's frame, DOM and
        // in-flight state all survive; only its display is suppressed.
        entry.lifecycle = 'hidden';
        entry.hidden = true;
      }
      notify();
    },

    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },

    getSnapshot: snapshotPanels,

    capturePriorLayout() {
      // Exactly one snapshot, never a stack: a second arrangement overwrites.
      priorLayout = Object.freeze({
        entries: Object.freeze(snapshotPanels().panels.map((panel, order) => Object.freeze({
          panelId: panel.panelId,
          lifecycle: panel.lifecycle,
          hidden: panel.hidden,
          order,
        }))),
      });
      return priorLayout;
    },

    restorePriorLayout() {
      const target = priorLayout;
      if (!target) return;
      // One step, in place: hidden panels come back to their prior visibility,
      // and panels removed since the snapshot are not resurrected.
      for (const entry of target.entries) {
        const current = entries.get(entry.panelId);
        if (!current) continue;
        current.hidden = entry.hidden;
        current.lifecycle = 'hidden';
      }
      notify();
    },

    dispose() {
      for (const entry of entries.values()) {
        entry.hostNode?.remove();
      }
      entries.clear();
      removedIds.clear();
      detached.clear();
      priorLayout = null;
      listeners.clear();
      panels = null;
    },
  };
}
