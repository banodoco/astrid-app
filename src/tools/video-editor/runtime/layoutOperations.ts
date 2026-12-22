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

import type { PanelSizeBox } from './panelAdaptiveSize.ts';
import type { PanelSlotRegistryApi } from './panelSlotRegistry.ts';
import { createSavedLayouts } from './savedLayouts.ts';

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
  readonly slot?: HTMLElement | null;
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
  /** Re-classify a live panel from its own container box; keeps its instance. */
  resizePanel(panelId: string, box: PanelSizeBox): void;
  /** "put takes A and B side by side": leave Full Screen, then show them. */
  showPanels(panelIds: readonly string[]): void;
  /** Hide every sibling of `panelId`; exiting restores only what this hid. */
  enterFullScreen(panelId: string): void;
  exitFullScreen(): void;
  /** The panel currently shown Full Screen, or null when none is. */
  fullScreenPanelId(): string | null;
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
  /** Re-apply a named arrangement in one step (reversible via `restorePriorLayout`). */
  applySavedLayout(name: string): void;
  /** Every saved-layout name, in first-saved order. */
  savedLayoutNames(): readonly string[];
  /** The conversational entry point: a command drives the methods above. */
  run(command: LayoutCommand): void;
}

/**
 * `onFocusPanel` (Plan 24 `LW-4`) is notified when a panel is taken Full Screen:
 * the panel the artist is now working in becomes the focused panel, so a
 * full-screened player stays audible and keeps the editor's whole-player keys.
 */
export function createLayoutOperations(registry: PanelSlotRegistryApi, onFocusPanel?: (panelId: string) => void): LayoutOperations {
  // Full Screen is App-local state about the arrangement, not a panel-local
  // flag: `hidden` stays the only per-panel visibility fact (RS1.10).
  let fullScreen: string | null = null;
  // Whether the registry holds a prior-layout snapshot this session recorded and
  // has not yet consumed — the other half of what Esc can reverse.
  let pending = false;
  const savedLayouts = createSavedLayouts(registry);

  function recordPriorLayout(): void {
    // A Full Screen call already owns the pending baseline, so a move or a
    // resize made while a panel is full screen must not overwrite the layout
    // its exit restores: one exit then reverses both, in one step.
    if (fullScreen === null) {
      registry.capturePriorLayout();
      pending = true;
    }
  }

  const operations: LayoutOperations = {
    operationNames: LAYOUT_OPERATION_NAMES,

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
      // The panel's own definition classifies the box (RS1.2), exactly as a
      // resize observed by the panel's ResizeObserver does.
      registry.measurePanelSize(panelId, box);
    },

    showPanels(panelIds) {
      // "side by side" means a visible sibling, so leaving Full Screen is part
      // of the command rather than something the caller has to remember.
      operations.exitFullScreen();
      recordPriorLayout();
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
      recordPriorLayout();
      for (const id of registry.panelIds()) {
        if (id !== panelId) registry.hide(id);
      }
      fullScreen = panelId;
      onFocusPanel?.(panelId);
    },

    exitFullScreen() {
      if (fullScreen === null) return;
      fullScreen = null;
      pending = false;
      // Restores ONLY the siblings this call hid, to their captured visibility,
      // size and placement (RS1.12). A panel the user had already hidden stays
      // hidden, and an instance removed during Full Screen is not resurrected.
      registry.restorePriorLayout();
    },

    fullScreenPanelId: () => fullScreen,

    hasPendingRestore: () => fullScreen !== null || pending,

    restorePriorLayout() {
      // Esc is App-local and stackless: one step, which also leaves Full Screen.
      // With no pending snapshot it is inert, so it never re-applies a layout
      // that is already gone.
      fullScreen = null;
      pending = false;
      registry.restorePriorLayout();
    },

    saveLayout(name) {
      // Saving reads the current arrangement; it does not change the layout, so
      // it never records a prior layout (Esc must keep reversing the last move).
      savedLayouts.save(name);
    },

    applySavedLayout(name) {
      if (!savedLayouts.has(name)) return;
      // R1.6 — a named layout is visibility-explicit: applying one takes over
      // the arrangement, so it leaves Full Screen rather than keep reporting a
      // full-screen panel whose siblings the saved visibility just contradicted.
      // The arrangement in force before the apply is the one step `Esc`
      // reverses, so the apply stays reversible in one step.
      fullScreen = null;
      pending = false;
      recordPriorLayout();
      savedLayouts.apply(name);
    },

    savedLayoutNames: () => savedLayouts.names(),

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
