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
 * Nothing here unmounts a live panel: a move re-parents the one host node
 * (`movePanel` + `slotRef`), a resize only re-classifies the panel's own
 * container, and Full Screen hides siblings through the ordinary RS1.10 `hide`,
 * which keeps every instance, host node, frame and local draft.
 */

import type { PanelSizeBox } from './panelAdaptiveSize.ts';
import type { PanelSlotRegistryApi } from './panelSlotRegistry.ts';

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
  | 'restorePriorLayout';

export const LAYOUT_OPERATION_NAMES: readonly LayoutOperationName[] = Object.freeze([
  'movePanel',
  'resizePanel',
  'showPanels',
  'enterFullScreen',
  'exitFullScreen',
  'restorePriorLayout',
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
  | { readonly kind: 'restore-prior-layout' };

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
  /** One step, stackless: the arrangement in force before the last change. */
  restorePriorLayout(): void;
  /** The conversational entry point: a command drives the methods above. */
  run(command: LayoutCommand): void;
}

export function createLayoutOperations(registry: PanelSlotRegistryApi): LayoutOperations {
  // Full Screen is App-local state about the arrangement, not a panel-local
  // flag: `hidden` stays the only per-panel visibility fact (RS1.10).
  let fullScreen: string | null = null;

  function recordPriorLayout(): void {
    // A Full Screen call already owns the pending baseline, so a move or a
    // resize made while a panel is full screen must not overwrite the layout
    // its exit restores: one exit then reverses both, in one step.
    if (fullScreen === null) registry.capturePriorLayout();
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
    },

    exitFullScreen() {
      if (fullScreen === null) return;
      fullScreen = null;
      // Restores ONLY the siblings this call hid, to their captured visibility,
      // size and placement (RS1.12). A panel the user had already hidden stays
      // hidden, and an instance removed during Full Screen is not resurrected.
      registry.restorePriorLayout();
    },

    fullScreenPanelId: () => fullScreen,

    restorePriorLayout() {
      // Esc is App-local and stackless: one step, which also leaves Full Screen.
      // With no pending snapshot it is inert, so it never re-applies a layout
      // that is already gone.
      fullScreen = null;
      registry.restorePriorLayout();
    },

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
      }
    },
  };

  return operations;
}
