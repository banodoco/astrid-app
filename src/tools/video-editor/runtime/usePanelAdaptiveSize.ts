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
 */

import { useEffect, useState, type RefObject } from 'react';
import { measurePanelBox, panelSizeClassFromHint, type PanelSizeClass } from './panelAdaptiveSize.ts';
import { useOptionalPanelRegistry } from './PanelRegistryProvider.tsx';
import type { PanelSlotRegistryApi } from './panelSlotRegistry.ts';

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
  const [sizeClass, setSizeClass] = useState<PanelSizeClass>(
    () => activeRegistry?.sizeClassOf(panelId) ?? hint,
  );

  useEffect(() => {
    if (!activeRegistry) {
      setSizeClass(hint);
      return undefined;
    }
    const classify = () => {
      const box = measurePanelBox(containerRef?.current ?? null);
      setSizeClass(box
        ? activeRegistry.measurePanelSize(panelId, box)
        : activeRegistry.setPanelSizeClass(panelId, hint));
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
