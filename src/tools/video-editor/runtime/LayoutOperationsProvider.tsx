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
import { createLayoutUtteranceToolRegistry, type LayoutUtteranceToolRegistry } from './layoutUtteranceTool.ts';
import type { PanelSlotRegistryApi } from './panelSlotRegistry.ts';
import { useTimelineStoreApiSafe } from '@/tools/video-editor/hooks/timelineStore.ts';

const LayoutOperationsContext = createContext<LayoutOperations | null>(null);
const LayoutUtteranceToolContext = createContext<LayoutUtteranceToolRegistry | null>(null);

export function LayoutOperationsProvider({ registry, operations: provided, children }: {
  registry: PanelSlotRegistryApi;
  /** A caller that already owns the instance (the shell) may hand it in. */
  operations?: LayoutOperations;
  children: ReactNode;
}): ReactNode {
  const store = useTimelineStoreApiSafe();
  const operations = useMemo(
    // Taking a panel Full Screen makes it the focused panel: a full-screened
    // player must stay audible (Plan 24 LW-4 auto-solo) and keep the editor's
    // whole-player keys, even when focus was left on a now-hidden sibling.
    () => provided ?? createLayoutOperations(registry, (panelId) => store?.getState().setFocusedPanelId(panelId)),
    [provided, registry, store],
  );
  // The agent-chat tool (Plan 24 LW-3): one App-local registry per provider, so
  // the conversational driver a chat invokes is the same vintage as the
  // operations a drag runs. `LayoutUtteranceToolBinding` registers the handler.
  const utteranceTool = useMemo(() => createLayoutUtteranceToolRegistry(), []);
  return (
    <LayoutOperationsContext.Provider value={operations}>
      <LayoutUtteranceToolContext.Provider value={utteranceTool}>{children}</LayoutUtteranceToolContext.Provider>
    </LayoutOperationsContext.Provider>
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
 * The agent chat's layout tool, or null outside a `LayoutOperationsProvider`.
 * A chat surface calls `dispatch(text)` and, on `true`, reports the layout move
 * it drove; on `false` the request is not a layout one and its own handling runs.
 */
export function useLayoutUtteranceTool(): LayoutUtteranceToolRegistry | null {
  return useContext(LayoutUtteranceToolContext);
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
 * The registration itself: expose the conversational driver as the App-local
 * agent-chat layout tool. Mounted once inside the provider, exactly like
 * {@link LayoutEscapeBinding}; it renders nothing and its disposer clears the
 * tool on unmount.
 */
export function LayoutUtteranceToolBinding(): null {
  const dispatch = useLayoutUtteranceDispatch();
  const tool = useLayoutUtteranceTool();

  useEffect(() => tool?.register(dispatch), [tool, dispatch]);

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
