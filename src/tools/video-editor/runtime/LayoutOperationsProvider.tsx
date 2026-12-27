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

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { Button } from '@/shared/components/ui/button.tsx';
import { cn } from '@/shared/components/ui/contracts/cn.ts';
import { Input } from '@/shared/components/ui/input.tsx';
import { Popover, PopoverContent, PopoverTrigger } from '@/shared/components/ui/popover.tsx';
import { usePanelIds } from './PanelRegistryProvider.tsx';
import { createLayoutOperations, type LayoutOperations } from './layoutOperations.ts';
import type { SavedLayoutStorage } from './savedLayouts.ts';
import { isEligibleLayoutCommand, parseLayoutUtterance } from './layoutUtterance.ts';
import { createLayoutUtteranceToolRegistry, type LayoutUtteranceToolRegistry } from './layoutUtteranceTool.ts';
import type { PanelSlotRegistryApi } from './panelSlotRegistry.ts';
import { useOptionalAgentChatRegistry } from '@/shared/contexts/AgentChatContext.tsx';
import { useTimelineStoreApiSafe, useSafeTimelineStoreValue } from '@/tools/video-editor/hooks/timelineStore.ts';
import { useOptionalVideoEditorRuntime } from '@/tools/video-editor/contexts/VideoEditorRuntimeContext.tsx';
import { isEditorKeyboardEvent } from '@/tools/video-editor/hooks/useKeyboardShortcuts.ts';
import { isEditableTarget } from '@/tools/video-editor/lib/coordinate-utils.ts';
import { PREVIEW_FULLSCREEN_ATTRIBUTE } from '@/tools/video-editor/components/PreviewPanel/usePreviewFullscreen.ts';

const LayoutOperationsContext = createContext<LayoutOperations | null>(null);
const LayoutUtteranceToolContext = createContext<LayoutUtteranceToolRegistry | null>(null);
/**
 * LW-2/LW-4 — the preview players the shell hosts, in the App's own order
 * (*"take A"*, *"take B"*). The default arrangement mounts one; the second is
 * mounted on demand by the same panel factory the layout operations use, so the
 * conversational driver resolves a takes request against this declaration rather
 * than against the panels that happen to be live already.
 */
const EMPTY_TAKE_PANEL_IDS: readonly string[] = Object.freeze([]);
const LayoutTakePanelIdsContext = createContext<readonly string[]>(EMPTY_TAKE_PANEL_IDS);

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

export function LayoutOperationsProvider({ registry, operations: provided, savedLayoutsStorage, savedLayoutsScope, takePanelIds = EMPTY_TAKE_PANEL_IDS, children }: {
  registry: PanelSlotRegistryApi;
  /** A caller that already owns the instance (the shell) may hand it in. */
  operations?: LayoutOperations;
  /**
   * LW-2/LW-4 — the preview players this editor hosts, in the App's order. The
   * shell that declares a second player passes it here, so *"put takes A and B
   * side by side"* reaches both players (mounting the second through the panel
   * factory) instead of only the ones already live. Omitted, the editor has no
   * take vocabulary and such a request stays unclaimed.
   */
  takePanelIds?: readonly string[];
  /**
   * R1.5 — the durable App-local store the named layouts this provider's
   * operations save are written to, and read back from on mount, so a shell
   * remount in the same workspace reopens them. The shell passes its own
   * `localStorage`; omitting it keeps the layouts in memory for the session.
   */
  savedLayoutsStorage?: SavedLayoutStorage | null;
  /** R1.5 — the workspace/editor those saved layouts belong to. */
  savedLayoutsScope?: string | null;
  children: ReactNode;
}): ReactNode {
  const store = useTimelineStoreApiSafe();
  useTimelineViewFocusMirror();
  const operations = useMemo(
    // Taking a panel Full Screen makes it the focused panel: a full-screened
    // player must stay audible (Plan 24 LW-4 auto-solo) and keep the editor's
    // whole-player keys, even when focus was left on a now-hidden sibling.
    () => provided ?? createLayoutOperations(
      registry,
      (panelId) => store?.getState().setFocusedPanelId(panelId),
      { savedLayoutsStorage, savedLayoutsScope },
    ),
    [provided, registry, store, savedLayoutsStorage, savedLayoutsScope],
  );
  // The agent-chat tool (Plan 24 LW-3): one App-local registry per provider, so
  // the conversational driver a chat invokes is the same vintage as the
  // operations a drag runs. `LayoutUtteranceToolBinding` registers the handler.
  const utteranceTool = useMemo(() => createLayoutUtteranceToolRegistry(), []);
  return (
    <LayoutOperationsContext.Provider value={operations}>
      <LayoutTakePanelIdsContext.Provider value={takePanelIds}>
        <LayoutUtteranceToolContext.Provider value={utteranceTool}>{children}</LayoutUtteranceToolContext.Provider>
      </LayoutTakePanelIdsContext.Provider>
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
 * R1.5 — the production surface for named saved layouts: the one control that
 * saves the arrangement of real panels the creator is looking at under a name and
 * applies it back. It drives the same `LayoutOperations` the drag, the keys and
 * the agent chat drive, so a name saved here is the map `savedLayouts.ts`
 * persists. The list is read from those operations — and therefore from
 * App-local storage — whenever the surface opens, so a layout saved before the
 * editor was destroyed is listed and applicable after the provider remounts. A
 * saved representation this build refuses says why, with the reason the
 * compatibility check recorded, instead of silently doing nothing.
 */
export function SavedLayoutsControl({ className }: { className?: string }): ReactNode {
  const operations = useLayoutOperations();
  const [names, setNames] = useState<readonly string[]>(() => operations.savedLayoutNames());
  const [draft, setDraft] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [open, setOpen] = useState(false);

  const refresh = useCallback(() => setNames([...operations.savedLayoutNames()]), [operations]);
  useEffect(() => {
    if (open) refresh();
  }, [open, refresh]);

  const name = draft.trim();
  const saveCurrent = useCallback(() => {
    if (!name) return;
    operations.saveLayout(name);
    setDraft('');
    setNotice(`Saved “${name}”.`);
    refresh();
  }, [name, operations, refresh]);
  const applyNamed = useCallback((saved: string) => {
    const applied = operations.applySavedLayout(saved);
    setNotice(applied
      ? `Applied “${saved}”.`
      : operations.savedLayoutRefusal()?.detail ?? `Could not apply “${saved}”.`);
    refresh();
  }, [operations, refresh]);

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className={cn('h-7 shrink-0 px-2 text-xs', className)}
          title="Saved layouts"
        >
          Layouts
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-64 space-y-1.5 p-2" data-testid="video-editor-saved-layouts">
        <div className="text-[11px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">
          Saved layouts
        </div>
        {names.length === 0 ? (
          <p className="text-xs text-muted-foreground">Nothing saved yet. Name this arrangement below.</p>
        ) : names.map((saved) => (
          <div key={saved} className="flex items-center justify-between gap-1">
            <span className="min-w-0 truncate text-xs text-foreground">{saved}</span>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-6 shrink-0 px-2 text-xs"
              onClick={() => applyNamed(saved)}
            >
              Apply
            </Button>
          </div>
        ))}
        <div className="flex items-center gap-1 border-t border-border/60 pt-1.5">
          <Input
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                saveCurrent();
              }
            }}
            placeholder="Layout name"
            aria-label="Layout name"
            className="h-7 text-xs"
          />
          <Button
            type="button"
            size="sm"
            className="h-7 shrink-0 px-2 text-xs"
            disabled={name.length === 0}
            onClick={saveCurrent}
          >
            Save
          </Button>
        </div>
        {notice && (
          <p role="status" className="text-[11px] text-muted-foreground" data-testid="video-editor-saved-layouts-notice">
            {notice}
          </p>
        )}
      </PopoverContent>
    </Popover>
  );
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
  // The chat lives in another subtree (the tasks pane), so the same tool is also
  // published to the app-level bridge `AgentChat` reads: a chat turn dispatches
  // through this very registry, and a turn that claims no layout move leaves the
  // ordinary send path untouched. In-tree surfaces keep using the local tool.
  const agentChatRegistry = useOptionalAgentChatRegistry();

  useEffect(() => tool?.register(dispatch), [tool, dispatch]);
  useEffect(() => {
    if (!agentChatRegistry || !tool) return;
    return agentChatRegistry.publishLayoutUtteranceTool(tool);
  }, [agentChatRegistry, tool]);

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
  const takePanelIds = useContext(LayoutTakePanelIdsContext);
  const store = useTimelineStoreApiSafe();

  return useCallback((text: string) => {
    // A gesture in flight owns the pointer (a ruler scrub, an overlay or a panel
    // drag — the same editor-data signal R1.18's `Esc` guard reads): running a
    // layout command now would fight the creator's hand, so the request is
    // declined and the layout left untouched.
    if ((store?.getState().data?.gestureOwner ?? 'none') !== 'none') return false;
    const focusedPanelId = store?.getState().focusedPanelId ?? null;
    const command = parseLayoutUtterance(text, { focusedPanelId, panelIds, takePanelIds });
    if (!command) return false;
    // Only an eligible command runs: a target must name panels this editor can
    // show and a reverse must have one pending (R1.11), so an utterance over a
    // missing take or a stale layout reports "unhandled" instead of a false
    // success. LW-2/LW-4 — the App's declared takes count as showable even
    // before they are mounted: the command mounts the second player itself
    // through the same panel factory, so eligibility is read from the ids the
    // editor can show, not only from the ones it holds already.
    const showableIds = takePanelIds.length === 0
      ? panelIds
      : [...panelIds, ...takePanelIds.filter((id) => !panelIds.includes(id))];
    if (!isEligibleLayoutCommand(command, showableIds, () => operations.hasPendingRestore())) return false;
    operations.run(command);
    return true;
  }, [operations, panelIds, store]);
}
