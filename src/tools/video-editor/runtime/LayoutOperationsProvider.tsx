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
 *
 * It also owns the SDK's focus mirror (R1.23): the panel the artist is working
 * in is the timeline store's, and `ctx.creative.timelineView` is told about it
 * here — once per editor, through the one writer — so the SDK store never keeps
 * a second focus that a layout operation or a canvas focus could disagree with.
 */

import { createContext, useCallback, useContext, useEffect, useMemo, type ReactNode } from 'react';
import { usePanelIds } from './PanelRegistryProvider.tsx';
import { createLayoutOperations, type LayoutOperations } from './layoutOperations.ts';
import { isEligibleLayoutCommand, parseLayoutUtterance } from './layoutUtterance.ts';
import { createLayoutUtteranceToolRegistry, type LayoutUtteranceToolRegistry } from './layoutUtteranceTool.ts';
import type { PanelSlotRegistryApi } from './panelSlotRegistry.ts';
import { useTimelineStoreApiSafe, useSafeTimelineStoreValue } from '@/tools/video-editor/hooks/timelineStore.ts';
import { useOptionalVideoEditorRuntime } from '@/tools/video-editor/contexts/VideoEditorRuntimeContext.tsx';
import { isEditorKeyboardEvent } from '@/tools/video-editor/hooks/useKeyboardShortcuts.ts';
import { isEditableTarget } from '@/tools/video-editor/lib/coordinate-utils.ts';
import { PREVIEW_FULLSCREEN_ATTRIBUTE } from '@/tools/video-editor/components/PreviewPanel/usePreviewFullscreen.ts';

const LayoutOperationsContext = createContext<LayoutOperations | null>(null);
const LayoutUtteranceToolContext = createContext<LayoutUtteranceToolRegistry | null>(null);

/**
 * R1.23 — the SDK timeline view's ONE focus authority.
 *
 * The panel the artist is working in is owned by the timeline store: a real
 * pointer-down or focus inside a player, a layout operation taking a panel Full
 * Screen, and the shell clearing a removed panel all write it. The SDK's
 * `ctx.creative.timelineView` must report that same focus, so this is the only
 * production writer of `focusSurface` — the store keeps no focus opinion of its
 * own and the two can no longer disagree.
 */
function useTimelineViewFocusMirror(): void {
  const viewStore = useOptionalVideoEditorRuntime()?.timelineViewStore;
  const focusedPanelId = useSafeTimelineStoreValue((state) => state.focusedPanelId) ?? null;

  useEffect(() => {
    viewStore?.focusSurface(focusedPanelId);
  }, [viewStore, focusedPanelId]);
}

export function LayoutOperationsProvider({ registry, operations: provided, children }: {
  registry: PanelSlotRegistryApi;
  /** A caller that already owns the instance (the shell) may hand it in. */
  operations?: LayoutOperations;
  children: ReactNode;
}): ReactNode {
  const store = useTimelineStoreApiSafe();
  useTimelineViewFocusMirror();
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
 *
 * R1.18 — the binding is scoped to ITS OWN editor. RS1.9 mounted one binding
 * per shell, so an unscoped window capture let one editor's pending layout
 * consume `Esc` meant for another editor (or for an in-progress edit). It now
 * acts only for a key pressed inside this shell, and stands aside for an
 * editable control, an open dialog / full-screen player, and a gesture in
 * flight — the surfaces whose own `Esc` must run first.
 */
export function LayoutEscapeBinding(): null {
  const operations = useOptionalLayoutOperations();
  const runtime = useOptionalVideoEditorRuntime();
  const store = useTimelineStoreApiSafe();

  useEffect(() => {
    if (!operations) return undefined;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || event.key !== 'Escape') return;
      // Shell ownership: a second mounted editor (or a chat surface) must not
      // spend this editor's pending reverse, and this one must not reach into
      // another shell. Mirrors the shell's own shortcut ownership rule.
      if (runtime?.shellRootRef && !isEditorKeyboardEvent(event, runtime.shellRootRef.current)) return;
      // An in-progress edit owns `Esc`: a draft field, a text input or an open
      // autocomplete dismisses first.
      if (isEditableTarget(event.target)) return;
      // A modal dialog or a full-screen player is the top layer: its `Esc`
      // closes it and never reaches the layout underneath.
      if (document.querySelector(`[data-panel-fullscreen-frame], [${PREVIEW_FULLSCREEN_ATTRIBUTE}], [role="dialog"], [role="alertdialog"]`)) return;
      // A gesture in flight (a ruler scrub, an overlay or panel drag) owns the
      // pointer; reversing the layout now would fight it. `gestureOwner` is the
      // interaction-state field on the editor-data slice, not a store top-level.
      if ((store?.getState().data?.gestureOwner ?? 'none') !== 'none') return;
      if (!operations.hasPendingRestore()) return;
      event.preventDefault();
      event.stopPropagation();
      operations.restorePriorLayout();
    };
    window.addEventListener('keydown', onKeyDown, { capture: true });
    return () => window.removeEventListener('keydown', onKeyDown, { capture: true });
  }, [operations, runtime, store]);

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
    // A gesture in flight owns the pointer (a ruler scrub, an overlay or a panel
    // drag — the same editor-data signal R1.18's `Esc` guard reads): running a
    // layout command now would fight the creator's hand, so the request is
    // declined and the layout left untouched.
    if ((store?.getState().data?.gestureOwner ?? 'none') !== 'none') return false;
    const focusedPanelId = store?.getState().focusedPanelId ?? null;
    const command = parseLayoutUtterance(text, { focusedPanelId, panelIds });
    if (!command) return false;
    // Only an eligible command runs: a target must name live panels and a
    // reverse must have one pending (R1.11), so an utterance over a missing take
    // or a stale layout reports "unhandled" instead of a false success.
    if (!isEligibleLayoutCommand(command, panelIds, () => operations.hasPendingRestore())) return false;
    operations.run(command);
    return true;
  }, [operations, panelIds, store]);
}
