/**
 * PanelRegistryProvider — the React surface over the App-local panel slot
 * registry (Plan 24 `LW-2`).
 *
 * The registry owns panel instances; this module is only how React reads it.
 * A panel side asks for its mount point and its live lifecycle, and gets the
 * per-panel player handles of §2, without any component in between owning the
 * host node.
 */

import {
  createContext,
  useContext,
  useMemo,
  useSyncExternalStore,
  type ReactNode,
  type RefCallback,
  type RefObject,
} from 'react';
import type { PreviewHandle } from '@/tools/video-editor/components/PreviewPanel/RemotionPreview.tsx';
import { useOwnedResourceDisposal } from '@/tools/video-editor/hooks/useOwnedResourceDisposal.ts';
import type {
  PanelLifecycle,
  PanelSlotRegistryApi,
  PanelSlotSnapshot,
} from './panelSlotRegistry';

const PanelRegistryContext = createContext<PanelSlotRegistryApi | null>(null);

const NOOP_SUBSCRIBE = () => () => {};
const EMPTY_SNAPSHOT: { readonly panels: readonly PanelSlotSnapshot[] } = Object.freeze({
  panels: Object.freeze([]),
});
const emptySnapshot = () => EMPTY_SNAPSHOT;

export function PanelRegistryProvider({ registry, children }: {
  registry: PanelSlotRegistryApi;
  children: ReactNode;
}): ReactNode {
  // R1.22 — the provider owns the registry for its subtree, so a final unmount
  // (the shell's, or the example's) releases every host node, the parked
  // holding node and the catalog bindings instead of leaking them into
  // `document.body`. The shared hook defers terminal disposal past StrictMode's
  // setup/cleanup replay, so a replayed mount is not torn down underneath.
  useOwnedResourceDisposal(registry, (owned) => owned.dispose());
  return <PanelRegistryContext.Provider value={registry}>{children}</PanelRegistryContext.Provider>;
}

export function useOptionalPanelRegistry(): PanelSlotRegistryApi | null {
  return useContext(PanelRegistryContext);
}

export function usePanelRegistry(): PanelSlotRegistryApi {
  const registry = useContext(PanelRegistryContext);
  if (!registry) {
    throw new Error('usePanelRegistry must be used inside a PanelRegistryProvider.');
  }
  return registry;
}

/** Every registered panel id, in registration order. Re-renders on change. */
export function usePanelIds(): readonly string[] {
  const registry = usePanelRegistry();
  return usePanelIdsFrom(registry);
}

/**
 * The registered panel ids against a registry the caller owns. The shell
 * creates the registry itself, so it cannot read it through its own provider
 * context; this is how its `panelIds.map(<PreviewPanelHost>)` stays reactive
 * when a panel is registered or unregistered later (Plan 24 LW-2 §1.4).
 */
export function usePanelIdsFrom(registry: PanelSlotRegistryApi | null): readonly string[] {
  const snapshot = useSyncExternalStore(
    registry ? registry.subscribe : NOOP_SUBSCRIBE,
    registry ? registry.getSnapshot : emptySnapshot,
    registry ? registry.getSnapshot : emptySnapshot,
  );
  return useMemo(() => snapshot.panels.map((panel) => panel.panelId), [snapshot]);
}

/**
 * The same read, against a registry the caller owns. A caller with no registry
 * reads an empty list rather than throwing, so a surface that may render
 * without a provider can still subscribe (Plan 24 `R1.15`).
 */
export function usePanelSnapshotsFrom(
  registry: PanelSlotRegistryApi | null,
): readonly PanelSlotSnapshot[] {
  return useSyncExternalStore(
    registry ? registry.subscribe : NOOP_SUBSCRIBE,
    registry ? registry.getSnapshot : emptySnapshot,
    registry ? registry.getSnapshot : emptySnapshot,
  ).panels;
}

/** The registry snapshot, for callers that need more than the ids. */
export function usePanelSnapshots(): readonly PanelSlotSnapshot[] {
  return usePanelSnapshotsFrom(usePanelRegistry());
}

/** Persistent per-panel player handles (Plan 24 `LW-2` §2). */
export function usePanelPlayerHandles(panelId: string): {
  previewRef: RefObject<PreviewHandle>;
  playerContainerRef: RefObject<HTMLDivElement>;
} {
  const registry = usePanelRegistry();
  return {
    previewRef: registry.previewRef(panelId),
    playerContainerRef: registry.playerContainerRef(panelId),
  };
}

export interface PanelSlotHandle {
  slotRef: RefCallback<HTMLDivElement>;
  lifecycle: PanelLifecycle;
  hidden: boolean;
  removed: boolean;
  previewRef: RefObject<PreviewHandle>;
  playerContainerRef: RefObject<HTMLDivElement>;
}

/**
 * Panel side: its mount point plus its live lifecycle. The mount point is a ref
 * callback, so a layout change re-parents the panel's host node instead of
 * remounting it, and the returned handles are the same objects for the panel's
 * whole life.
 *
 * Returns `null` when no registry is mounted, so a standalone surface (the
 * public page, the demo controller, the second-domain preview) can render the
 * reading surface without one.
 */
export function useOptionalPanelSlot(panelId: string): PanelSlotHandle | null {
  return usePanelSlotFrom(useContext(PanelRegistryContext), panelId);
}

/**
 * The same read, against a registry the caller owns. The shell creates the
 * registry itself, so it cannot read it through its own provider context; this
 * is how it still gets registry-backed handles.
 */
export function usePanelSlotFrom(
  registry: PanelSlotRegistryApi | null,
  panelId: string,
): PanelSlotHandle | null {
  const snapshot = useSyncExternalStore(
    registry ? registry.subscribe : NOOP_SUBSCRIBE,
    registry ? registry.getSnapshot : emptySnapshot,
    registry ? registry.getSnapshot : emptySnapshot,
  );
  if (!registry) {
    return null;
  }
  const entry = snapshot.panels.find((panel) => panel.panelId === panelId);
  // RS1.3 — an id with no snapshot entry is not "hidden"; the registry knows
  // whether it was removed, and an unknown id reads as `removed` so a read can
  // never resurrect a panel the artist already closed.
  const lifecycle = entry?.lifecycle ?? registry.lifecycleOf(panelId);
  return {
    slotRef: registry.slotRef(panelId),
    lifecycle,
    hidden: entry?.hidden ?? false,
    removed: lifecycle === 'removed',
    previewRef: registry.previewRef(panelId),
    playerContainerRef: registry.playerContainerRef(panelId),
  };
}

export function usePanelSlot(panelId: string): PanelSlotHandle {
  const slot = useOptionalPanelSlot(panelId);
  if (!slot) {
    throw new Error('usePanelSlot must be used inside a PanelRegistryProvider.');
  }
  return slot;
}
