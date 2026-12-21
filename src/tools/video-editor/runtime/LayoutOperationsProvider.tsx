/**
 * LayoutOperationsProvider — the React surface over the `LW-3` layout operation
 * vocabulary, plus the one `Esc` binding every surface shares.
 *
 * The shell creates the panel registry and one operations instance over it; this
 * provider publishes that instance to the tree, so a keyboard chord, a drag
 * gesture and the agent's conversational request all reach the *same* vocabulary
 * rather than each re-deriving a layout model. The `Esc` binding is the single
 * stackless reverse (owner amendment 8): it restores the prior layout only while
 * there is one to restore, so it never fights the timeline's own `Esc` (clear
 * selection) when the layout is already at rest.
 */

import { createContext, useCallback, useContext, useEffect, useMemo, type ReactNode } from 'react';
import { usePanelIds } from './PanelRegistryProvider.tsx';
import { createLayoutOperations, type LayoutOperations } from './layoutOperations.ts';
import { parseLayoutUtterance } from './layoutUtterance.ts';
import type { PanelSlotRegistryApi } from './panelSlotRegistry.ts';
import { useTimelineStoreApiSafe } from '@/tools/video-editor/hooks/timelineStore.ts';

const LayoutOperationsContext = createContext<LayoutOperations | null>(null);

export function LayoutOperationsProvider({ registry, operations: provided, children }: {
  registry: PanelSlotRegistryApi;
  /** A caller that already owns the instance (the shell) may hand it in. */
  operations?: LayoutOperations;
  children: ReactNode;
}): ReactNode {
  const operations = useMemo(
    () => provided ?? createLayoutOperations(registry),
    [provided, registry],
  );
  return (
    <LayoutOperationsContext.Provider value={operations}>{children}</LayoutOperationsContext.Provider>
  );
}

export function useOptionalLayoutOperations(): LayoutOperations | null {
  return useContext(LayoutOperationsContext);
}

export function useLayoutOperations(): LayoutOperations {
  const operations = useContext(LayoutOperationsContext);
  if (!operations) {
    throw new Error('useLayoutOperations must be used inside a LayoutOperationsProvider.');
  }
  return operations;
}

/**
 * `Esc` reverses the last layout change — leaving Full Screen, or a
 * conversational rearrangement — in one step. It acts only when there is a
 * pending reverse, so the timeline's own `Esc` (clear selection) keeps working
 * once the layout is at rest. Mounted inside the provider.
 */
export function LayoutEscapeBinding(): null {
  const operations = useOptionalLayoutOperations();

  useEffect(() => {
    if (!operations) return undefined;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.key !== 'Escape') return;
      if (!operations.hasPendingRestore()) return;
      event.preventDefault();
      event.stopPropagation();
      operations.restorePriorLayout();
    };
    window.addEventListener('keydown', onKeyDown, { capture: true });
    return () => window.removeEventListener('keydown', onKeyDown, { capture: true });
  }, [operations]);

  return null;
}

/**
 * The production seam for the conversational surface: map a request like
 * *"show me that full screen"* to the operation vocabulary and run it. Returns
 * false when the text names no layout operation, so the caller's other handling
 * still runs. The focused panel comes from the timeline store, so *"that"*
 * resolves to whatever the creator is working in.
 */
export function useLayoutUtteranceDispatch(): (text: string) => boolean {
  const operations = useLayoutOperations();
  const panelIds = usePanelIds();
  const store = useTimelineStoreApiSafe();

  return useCallback((text: string) => {
    const focusedPanelId = store?.getState().focusedPanelId ?? null;
    const command = parseLayoutUtterance(text, { focusedPanelId, panelIds });
    if (!command) return false;
    operations.run(command);
    return true;
  }, [operations, panelIds, store]);
}
