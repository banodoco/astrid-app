/**
 * layoutOperations — the App-local layout *operation vocabulary* (Plan 24 `LW-3`).
 *
 * One vocabulary, three drivers. A human drag, a Full Screen command and a
 * conversational request ("show me that full screen", "put takes A and B side by
 * side") all run the typed operations below, so no surface re-derives a second
 * layout model and no surface invents its own Full Screen. The registry keeps
 * the placement order, visibility, size class and the one-step prior layout
 * (RS1.12); this module is what decides which of those primitives one operation
 * means.
 *
 * Reversibility is the registry's single stackless snapshot, not a second undo
 * stack (owner amendment 8): an operation that changes the layout records the
 * prior layout first, and `restorePriorLayout` — Esc, "restore prior layout" —
 * puts placement, visibility and sizes back in one step. While a panel is Full
 * Screen the call's own baseline is the pending one, so its exit is what
 * reverses the arrangement that preceded it.
 *
 * A creator can also *name* an arrangement (`saveLayout`) and come back to it
 * (`applySavedLayout`). That is a separate App-local map (see `savedLayouts.ts`),
 * not a second prior-layout slot, so a save never clobbers the `Esc` baseline.
 *
 * Nothing here unmounts a live panel: a move re-parents the one host node
 * (`movePanel` + `slotRef`), a resize only re-classifies the panel's own
 * container, and Full Screen hides siblings through the ordinary RS1.10 `hide`,
 * which keeps every instance, host node, frame and local draft.
 */

import { useSyncExternalStore } from 'react';
import type { PanelSizeBox } from './panelAdaptiveSize.ts';
import type { PanelSlotRegistryApi } from './panelSlotRegistry.ts';
import {
  createSavedLayouts,
  type SavedLayoutRefusal,
  type SavedLayoutStorage,
} from './savedLayouts.ts';

/**
 * R1.5 — how the App wires the durable side of named layouts: the store they
 * persist into, and the workspace/editor they belong to. Passing nothing keeps
 * the map in memory for the session, which is what a standalone reading surface
 * (and a unit test) wants.
 */
export interface LayoutOperationsOptions {
  readonly savedLayoutsStorage?: SavedLayoutStorage | null;
  readonly savedLayoutsScope?: string | null;
  /**
   * LW-2/LW-4 — the App's own panel factory. A layout operation that names a
   * panel the editor does not hold yet — the second preview player of *"put
   * takes A and B side by side"* — asks here, and the shell mounts it through
   * the registry (created hidden), so the operation really places two live
   * players instead of only showing the ids it already had. Returns whether the
   * editor can now show that panel. A shell with no second player simply omits
   * it, and the operation stays what it was: show the panels that exist.
   */
  readonly ensurePanel?: (panelId: string) => boolean;
}

/**
 * Every operation the vocabulary exposes. A surface (keyboard, drag, agent
 * tool) maps its own gesture onto exactly these names.
 */
export type LayoutOperationName =
  | 'movePanel'
  | 'resizePanel'
  | 'showPanels'
  | 'enterFullScreen'
  | 'exitFullScreen'
  | 'restorePriorLayout'
  | 'saveLayout'
  | 'applySavedLayout';

export const LAYOUT_OPERATION_NAMES: readonly LayoutOperationName[] = Object.freeze([
  'movePanel',
  'resizePanel',
  'showPanels',
  'enterFullScreen',
  'exitFullScreen',
  'restorePriorLayout',
  'saveLayout',
  'applySavedLayout',
]);

/** Where a move puts the panel: its position, and optionally its mount point. */
export interface PanelMoveTarget {
  /** Insert the panel immediately before this live panel; null/omitted = last. */
  readonly before?: string | null;
  /**
   * The layout mount point to re-parent the live host node into. Omitted for a
   * pure re-order, where the layout renders the new order itself.
   */
  readonly slot?: HTMLDivElement | null;
}

/**
 * The conversational surface's command union. It is the same vocabulary as the
 * methods — `run` dispatches onto them, it does not re-implement them — so an
 * agent command and a human drag are the same operation.
 */
export type LayoutCommand =
  | { readonly kind: 'move'; readonly panelId: string; readonly before?: string | null }
  | { readonly kind: 'resize'; readonly panelId: string; readonly box: PanelSizeBox }
  | { readonly kind: 'side-by-side'; readonly panelIds: readonly string[] }
  | { readonly kind: 'full-screen'; readonly panelId: string }
  | { readonly kind: 'exit-full-screen' }
  | { readonly kind: 'restore-prior-layout' }
  | { readonly kind: 'save-layout'; readonly name: string }
  | { readonly kind: 'apply-layout'; readonly name: string };

export interface LayoutOperations {
  /** The vocabulary, for a surface that enumerates what it may drive. */
  readonly operationNames: readonly LayoutOperationName[];
  /** Re-order a live panel, optionally re-parenting it, keeping its instance. */
  movePanel(panelId: string, target?: PanelMoveTarget): void;
  /**
   * Resize a live panel to `box`: the panel's own box becomes that real
   * dimension, and its adaptive size class is re-derived from it (RS1.2). The
   * instance, its host node and its local state are untouched.
   */
  resizePanel(panelId: string, box: PanelSizeBox): void;
  /** "put takes A and B side by side": leave Full Screen, then show them. */
  showPanels(panelIds: readonly string[]): void;
  /** Hide every sibling of `panelId`; exiting restores only what this hid. */
  enterFullScreen(panelId: string): void;
  exitFullScreen(): void;
  /** The panel currently shown Full Screen, or null when none is. */
  fullScreenPanelId(): string | null;
  /**
   * R2.1 — subscribe to that fact changing. A surface that renders *from* the
   * answer — the shell's workspace, the full-screened panel's own card — reads
   * it here instead of inferring it from the panels' visibility, so what it
   * draws and what `fullScreenPanelId()` reports are one fact and cannot
   * disagree. The listener runs on the change itself, including the one
   * `restorePriorLayout` and an applied named layout make.
   */
  subscribeFullScreen(listener: () => void): () => void;
  /**
   * True while there is an arrangement `restorePriorLayout` can still reverse —
   * a panel in Full Screen, or an un-consumed prior-layout snapshot. Surfaces
   * bind Esc to it so the one-step reverse runs only when it would do something.
   */
  hasPendingRestore(): boolean;
  /** One step, stackless: the arrangement in force before the last change. */
  restorePriorLayout(): void;
  /** Capture the current arrangement under `name`, readable by `savedLayoutNames`. */
  saveLayout(name: string): void;
  /**
   * Re-apply a named arrangement in one step (reversible via
   * `restorePriorLayout`). False — and inert — for an unknown name and for a
   * saved representation this registry cannot honestly reproduce (R1.5): a
   * format version it does not write, or a panel-definition binding that no
   * longer matches, refuses with `savedLayoutRefusal()` recording why.
   */
  applySavedLayout(name: string): boolean;
  /** Why the last `applySavedLayout` was refused, or null after one applied. */
  savedLayoutRefusal(): SavedLayoutRefusal | null;
  /** Every saved-layout name, in first-saved order. */
  savedLayoutNames(): readonly string[];
  /** The conversational entry point: a command drives the methods above. */
  run(command: LayoutCommand): void;
}

/**
 * R2.1 — the surface a Full Screen of `panelId` shows, read from the registry's
 * own placement: the target, the live panels whose own node *contains* the
 * target (the preview stage framing both players, the dock framing the
 * inspector) and the live panels the target contains (the players framed by a
 * stage the artist took Full Screen). Hiding either side is what blanked the
 * workspace: the target's frame went out of view with the "siblings", and so did
 * a stage's own content.
 *
 * Nesting is a DOM fact — precisely the question "would hiding this blank the
 * target?" — so a panel moved into another region is read from where it really
 * is, and a panel with no node (a registry that never placed one) is neither
 * anyone's frame nor anyone's content, which keeps a DOM-less registry on the
 * original hide-every-other-panel behaviour.
 */
function fullScreenSurface(registry: PanelSlotRegistryApi, panelId: string): {
  /** Everything the surface shows: the panels outside it are the hidden ones. */
  readonly panels: ReadonlySet<string>;
  /** The target and the panels framing it: showing a surface shows its frames. */
  readonly frames: ReadonlySet<string>;
} {
  const panels = registry.getSnapshot().panels;
  const target = panels.find((panel) => panel.panelId === panelId)?.hostNode ?? null;
  const surface = new Set<string>([panelId]);
  const frames = new Set<string>([panelId]);
  if (!target) return { panels: surface, frames };
  for (const panel of panels) {
    if (panel.panelId === panelId || !panel.hostNode) continue;
    if (panel.hostNode.contains(target)) {
      surface.add(panel.panelId);
      frames.add(panel.panelId);
    } else if (target.contains(panel.hostNode)) {
      surface.add(panel.panelId);
    }
  }
  return { panels: surface, frames };
}

/**
 * `onFocusPanel` (Plan 24 `LW-4`) is notified when a panel is taken Full Screen:
 * the panel the artist is now working in becomes the focused panel, so a
 * full-screened player stays audible and keeps the editor's whole-player keys.
 */
export function createLayoutOperations(
  registry: PanelSlotRegistryApi,
  onFocusPanel?: (panelId: string) => void,
  options?: LayoutOperationsOptions,
): LayoutOperations {
  // Full Screen is App-local state about the arrangement, not a panel-local
  // flag: `hidden` stays the only per-panel visibility fact (RS1.10).
  let fullScreen: string | null = null;
  // R2.1 — the surfaces that render *from* the Full Screen fact re-read it here
  // rather than inferring it from panel visibility.
  const fullScreenListeners = new Set<() => void>();
  // Whether the registry holds a prior-layout snapshot this session recorded and
  // has not yet consumed — the other half of what Esc can reverse.
  let pending = false;
  // R1.9 — the Full Screen panel the pending baseline was taken with. Recording
  // it is what lets one Esc put a panel back Full Screen when the arrangement it
  // reverses *was* a Full Screen (a side-by-side issued from one), and it can
  // never disagree with the visibility that same restore puts back.
  let priorFullScreen: string | null = null;
  const savedLayouts = createSavedLayouts(registry, {
    storage: options?.savedLayoutsStorage ?? null,
    scopeKey: options?.savedLayoutsScope ?? null,
  });

  /** Record the arrangement in force as the one step Esc reverses. */
  function captureBaseline(scope?: readonly string[]): void {
    registry.capturePriorLayout(scope);
    priorFullScreen = fullScreen;
    pending = true;
  }

  /** Say the Full Screen fact once: one write, one notification per change. */
  function setFullScreen(next: string | null): void {
    if (fullScreen === next) return;
    fullScreen = next;
    for (const listener of fullScreenListeners) listener();
  }

  /** Consume that baseline: the captured visibility, placement and Full Screen. */
  function applyBaseline(): void {
    registry.restorePriorLayout();
    setFullScreen(priorFullScreen);
    priorFullScreen = null;
    pending = false;
  }

  function recordPriorLayout(): void {
    // A Full Screen call already owns the pending baseline, so a move or a
    // resize made while a panel is full screen must not overwrite the layout
    // its exit restores: one exit then reverses both, in one step.
    if (fullScreen === null) captureBaseline();
  }

  const operations: LayoutOperations = {
    operationNames: LAYOUT_OPERATION_NAMES,

    subscribeFullScreen(listener) {
      fullScreenListeners.add(listener);
      return () => {
        fullScreenListeners.delete(listener);
      };
    },

    movePanel(panelId, target) {
      // A move never resurrects: an id with no live panel is left alone.
      if (!registry.has(panelId)) return;
      recordPriorLayout();
      registry.movePanel(panelId, { before: target?.before ?? null });
      const slot = target?.slot ?? null;
      if (slot) registry.slotRef(panelId)(slot);
    },

    resizePanel(panelId, box) {
      if (!registry.has(panelId)) return;
      recordPriorLayout();
      // R1.3 — the box is a real dimension, not only a classification: the
      // registry records it as the panel's own box (and re-classifies the panel
      // from it, RS1.2), and the layout renders it as the panel's track or box.
      // One vocabulary, so the agent's "make the timeline taller" and a drag on
      // the panel's own edge are the same operation — and `restorePriorLayout`
      // puts back the box, not just its class.
      registry.setPanelSizeBox(panelId, box);
    },

    showPanels(panelIds) {
      // LW-2/LW-4 — a request may name the App's second player before the
      // default arrangement has mounted it. The shell's own factory creates it
      // here, and it is created *hidden*, so this happens before the baseline is
      // taken: the one step `Esc` reverses covers the created panel, and the
      // creator's prior arrangement is what comes back. Showing then places the
      // two players the request named.
      for (const panelId of panelIds) {
        if (!registry.has(panelId)) options?.ensurePanel?.(panelId);
      }
      // R1.9 — the arrangement in force *before* this command is the one Esc
      // reverses, and when the artist is in Full Screen that arrangement is the
      // Full Screen itself. So the baseline is captured first, and leaving Full
      // Screen then clears only the state: one Esc puts back exactly what was on
      // screen when the request arrived.
      captureBaseline();
      setFullScreen(null);
      for (const panelId of panelIds) {
        if (registry.has(panelId)) registry.show(panelId);
      }
    },

    enterFullScreen(panelId) {
      if (!registry.has(panelId)) return;
      if (fullScreen === panelId) return;
      // Entering a second panel leaves the first, so a new call never captures a
      // baseline taken while another panel was already full screen.
      if (fullScreen !== null) operations.exitFullScreen();
      // R2.1 — the surface is the target *with* its own frame and its own
      // content, not the target id alone. The preview stage that hosts both
      // players is not a sibling of the player the artist took Full Screen, and
      // a player a Full Screened stage contains is not one either: hiding
      // either one took the artist's surface off the screen while
      // `fullScreenPanelId()` kept reporting it and the transport keys kept
      // reaching it.
      const surface = fullScreenSurface(registry, panelId);
      // R1.9 — the baseline is *operation-owned*: exactly the panels whose
      // visibility this call changes. A sibling the user had already hidden is
      // not one of them, and a panel they change while Full Screen runs keeps
      // that change. A frame of the surface joins the set only while it was
      // hidden, since showing it is itself a change this call has to reverse.
      const changed = registry.panelIds().filter((id) => (
        surface.panels.has(id)
          ? surface.frames.has(id) && registry.isHidden(id)
          : !registry.isHidden(id)
      ));
      captureBaseline(changed);
      for (const id of registry.panelIds()) {
        if (!surface.panels.has(id)) registry.hide(id);
      }
      // Amendment 1 — the panel taken Full Screen is shown, including one the
      // user had hidden first, and so is the frame around it: a surface inside a
      // hidden stage is not shown at all. A panel *inside* the target keeps the
      // visibility the artist gave it — Full Screen is not a request to reveal
      // what they had put away.
      for (const id of surface.frames) registry.show(id);
      setFullScreen(panelId);
      onFocusPanel?.(panelId);
    },

    exitFullScreen() {
      if (fullScreen === null) return;
      // Restores ONLY the siblings this call hid, to their captured visibility,
      // size and placement (RS1.12, R1.9). A panel the user had already hidden
      // or changed while Full Screen ran keeps that change, and an instance
      // removed during Full Screen is not resurrected.
      applyBaseline();
    },

    fullScreenPanelId: () => fullScreen,

    hasPendingRestore: () => fullScreen !== null || pending,

    restorePriorLayout() {
      // Esc is App-local and stackless: one step. With no pending snapshot it is
      // inert, so it never re-applies a layout that is already gone — and it
      // cannot silently drop the Full Screen a previous restore put back.
      if (!pending) return;
      applyBaseline();
    },

    saveLayout(name) {
      // Saving reads the current arrangement; it does not change the layout, so
      // it never records a prior layout (Esc must keep reversing the last move).
      savedLayouts.save(name);
    },

    applySavedLayout(name) {
      // R1.5 — the compatibility check runs first: a saved representation this
      // registry cannot honestly reproduce is refused (with the reason recorded)
      // before anything moves — the arrangement, the Full Screen state and the
      // one step `Esc` reverses all stay exactly as they were.
      if (savedLayouts.refusalFor(name)) return false;
      // R1.6 — a named layout is visibility-explicit: applying one takes over
      // the arrangement, so it leaves Full Screen rather than keep reporting a
      // full-screen panel whose siblings the saved visibility just contradicted.
      // The arrangement in force before the apply is the one step `Esc`
      // reverses, so the apply stays reversible in one step.
      setFullScreen(null);
      pending = false;
      recordPriorLayout();
      return savedLayouts.apply(name);
    },

    savedLayoutNames: () => savedLayouts.names(),

    savedLayoutRefusal: () => savedLayouts.lastRefusal(),

    run(command) {
      switch (command.kind) {
        case 'move':
          operations.movePanel(command.panelId, { before: command.before ?? null });
          break;
        case 'resize':
          operations.resizePanel(command.panelId, command.box);
          break;
        case 'side-by-side':
          operations.showPanels(command.panelIds);
          break;
        case 'full-screen':
          operations.enterFullScreen(command.panelId);
          break;
        case 'exit-full-screen':
          operations.exitFullScreen();
          break;
        case 'restore-prior-layout':
          operations.restorePriorLayout();
          break;
        case 'save-layout':
          operations.saveLayout(command.name);
          break;
        case 'apply-layout':
          operations.applySavedLayout(command.name);
          break;
      }
    },
  };

  return operations;
}

/**
 * R2.1 — what a surface with no operations above it renders from: a standalone
 * reading surface is never Full Screen. One frozen pair, so the subscription
 * `useSyncExternalStore` holds keeps its identity across renders.
 */
const NO_FULL_SCREEN_OPERATIONS = Object.freeze({
  subscribeFullScreen: () => () => {},
  fullScreenPanelId: (): string | null => null,
});

/**
 * R2.1 — the Full Screen fact as a React surface reads it: the panel currently
 * Full Screen, or null, re-rendering whenever it changes. The shell's workspace
 * and the full-screened panel's own card both render from this one answer, so
 * the arrangement on screen and `fullScreenPanelId()` cannot disagree, and an
 * operation that leaves Full Screen (Esc, a side-by-side request, an applied
 * named layout) redraws the workspace in the same commit that reports it.
 */
export function useFullScreenPanelId(operations: LayoutOperations | null): string | null {
  const { subscribeFullScreen, fullScreenPanelId } = operations ?? NO_FULL_SCREEN_OPERATIONS;
  return useSyncExternalStore(subscribeFullScreen, fullScreenPanelId, fullScreenPanelId);
}
