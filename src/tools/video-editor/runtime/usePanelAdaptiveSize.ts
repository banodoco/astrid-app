/**
 * usePanelAdaptiveSize — the React binding of the RS1.2 adaptive size protocol
 * (Plan 24 `LW-2` §1.2).
 *
 * One host = one panel = one measured container, so this hook classifies the
 * panel it is called for and writes the result into the registry, where the
 * layout and the agent read it (`sizeClassOf`, `PanelSlotSnapshot.sizeClass`).
 * The shell-wide `condensed` boolean is only a hint: it is used while no box is
 * measurable, and a measured container always overrides it, so two panels in
 * differently sized containers classify independently.
 *
 * R1.3 — the class the hook returns IS the registry's, read through
 * `useSyncExternalStore`: this hook keeps no private copy. It used to hold the
 * class in local `useState` seeded once and refreshed only by its own observer,
 * so a class a layout operation had changed (`resizePanel`, a saved layout, a
 * Full Screen restore) was invisible here until something happened to resize the
 * element, and the panel then rendered chrome for a class the registry no longer
 * reported. Subscribing to the same entry the commands write is what keeps a
 * command-driven change and a measured one in agreement.
 */

import { useCallback, useEffect, useSyncExternalStore, type RefObject } from 'react';
import { measurePanelBox, panelSizeClassFromHint, type PanelSizeClass } from './panelAdaptiveSize.ts';
import { useOptionalPanelRegistry } from './PanelRegistryProvider.tsx';
import type { PanelSlotRegistryApi } from './panelSlotRegistry.ts';

const NOOP_SUBSCRIBE = () => () => {};

export function usePanelAdaptiveSize({ panelId, containerRef, registry, condensed = false }: {
  panelId: string;
  /** The panel's own container: the box that classifies this instance. */
  containerRef?: RefObject<HTMLDivElement | null> | null;
  /** The owning registry when the caller provides it; otherwise the context. */
  registry?: PanelSlotRegistryApi | null;
  /** The shell-wide hint, overridden by any real measurement. */
  condensed?: boolean;
}): PanelSizeClass {
  const contextRegistry = useOptionalPanelRegistry();
  const activeRegistry = registry ?? contextRegistry;
  const hint = panelSizeClassFromHint(condensed);
  // The one read of the panel's class: the registry is the single owner, and an
  // id it does not hold a panel for reports the hint, exactly as an
  // unmeasurable container does.
  const readSizeClass = useCallback((): PanelSizeClass => {
    if (!activeRegistry || !activeRegistry.has(panelId)) return hint;
    return activeRegistry.sizeClassOf(panelId);
  }, [activeRegistry, panelId, hint]);
  const sizeClass = useSyncExternalStore(
    activeRegistry ? activeRegistry.subscribe : NOOP_SUBSCRIBE,
    readSizeClass,
    readSizeClass,
  );

  useEffect(() => {
    if (!activeRegistry) return undefined;
    const classify = () => {
      const box = measurePanelBox(containerRef?.current ?? null);
      if (box) activeRegistry.measurePanelSize(panelId, box);
      else activeRegistry.setPanelSizeClass(panelId, hint);
    };
    classify();
    const element = containerRef?.current ?? null;
    if (typeof ResizeObserver !== 'function' || !element) return undefined;
    const observer = new ResizeObserver(classify);
    observer.observe(element);
    return () => observer.disconnect();
  }, [activeRegistry, panelId, containerRef, hint]);

  return sizeClass;
}
