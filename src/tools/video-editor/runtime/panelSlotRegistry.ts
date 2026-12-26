/**
 * panelSlotRegistry — the App-local, persistent mounted panel registry
 * (Plan 24 `LW-2`, owner amendment 3).
 *
 * A panel has exactly one DOM host node for its whole life. Layout operations
 * (moving between slots, resizing, Full Screen) re-parent that node through
 * `placePanelNode`; they never recreate the React subtree inside it, so a
 * mounted `<video>` keeps its decoders and an active gesture survives the move.
 *
 * The registry owns panel instances independently of the React tree that
 * arranges them, which is what makes a layout-branch change safe. It is
 * App-local (owner Move C): layouts are synchronous operations over these
 * nodes, not a revisioned document envelope, and carry no engine dependency.
 *
 * RS1.1 — the registry composes `panelComponentContract`: a panel is a
 * versioned definition plus an instance bound through one of that definition's
 * declared bindings, and the definition's identity, version, owner,
 * capabilities, bindings, adaptation constraints and extension points are
 * readable from the registry. Instance identity is the panel id, so a move, a
 * resize and Full Screen never change which instance a panel is.
 */

import type { RefCallback, RefObject } from 'react';
import type { PreviewHandle } from '@/tools/video-editor/components/PreviewPanel/RemotionPreview.tsx';
import {
  PANEL_COMPONENT_CONTRACT_VERSION,
  PanelContractError,
  createPanelComponentCatalog,
  type PanelComponentCatalog,
  type PanelComponentDefinition,
  type PanelInstance,
} from './panelComponentContract.ts';
import {
  DEFAULT_PANEL_SIZE_CLASS,
  classifyPanelSize,
  type PanelSizeBox,
  type PanelSizeClass,
} from './panelAdaptiveSize.ts';
import { placePanelNode } from './placePanelNode.ts';

/**
 * A panel's three states. Owner amendment 1 names the two *removal* states;
 * R1.21 adds the displayed default so the reported state and the `hidden` flag
 * can never disagree.
 *
 * `visible` — the live instance is displayed in its slot.
 * `hidden` — the live instance stays mounted in the registry's portal/slot and
 * keeps all its state (playback, selection, scroll, undo, gestures); the panel
 * is simply not displayed.
 * `removed` — the instance is destroyed and its state released.
 *
 * There is no "detached/remounted" state: a move, a resize or a Full Screen
 * never unmounts a live instance.
 */
export type PanelLifecycle = 'visible' | 'hidden' | 'removed';

/** One panel's persistent identity record. */
export interface PanelSlotSnapshot {
  readonly panelId: string;
  /** The panel's state; `lifecycle === 'hidden'` iff `hidden` is true (R1.21). */
  readonly lifecycle: PanelLifecycle;
  /** Stable for the entry's life; created on first access; never replaced. */
  readonly hostNode: HTMLDivElement | null;
  /** The layout mount point currently holding hostNode, if attached. */
  readonly slotNode: HTMLDivElement | null;
  /** True while hostNode is attached to a slot. */
  readonly mounted: boolean;
  /** True while the panel is alive but not displayed (`hidden` keeps the node). */
  readonly hidden: boolean;
  /**
   * RS1.2 — the panel's own adaptive size class, classified from its own
   * measured container against its definition's declared constraints. Read it
   * here instead of re-deriving it from a shell-wide flag.
   */
  readonly sizeClass: PanelSizeClass;
  /**
   * LW-3 — the panel's own box in force, in CSS pixels, as a resize operation
   * recorded it (R1.3). The size class alone cannot tell two widths in one
   * class apart, so this is what a layout renders and what
   * `capturePriorLayout`/`restorePriorLayout` round-trips; `null` means the
   * panel has no recorded box and the layout sizes it itself.
   */
  readonly sizeBox: PanelSizeBox | null;
}

/**
 * One stackless prior-layout snapshot (owner amendment 8; consumed by LW-3).
 * It carries everything a Full Screen exit must restore — the placement order
 * and each instance's own visibility and size class — so `restorePriorLayout`
 * never has to guess a default (RS1.12).
 */
export interface PanelLayoutSnapshot {
  readonly entries: readonly {
    panelId: string;
    lifecycle: PanelLifecycle;
    hidden: boolean;
    order: number;
    sizeClass: PanelSizeClass;
    /**
     * LW-3 — the pixel box in force at capture (R1.3). Two widths inside one
     * size class stay distinct here, so restoring the snapshot puts back the
     * width the artist had, not merely its class.
     */
    sizeBox: PanelSizeBox | null;
    /**
     * R1.2 — the layout mount point the panel's host node lived in when the
     * snapshot was taken. A move re-parents the live host into the drop
     * target's region and records that node here, so one Esc puts the panel
     * back where it came from without recreating its instance.
     */
    slotNode: HTMLDivElement | null;
  }[];
}

/**
 * How a panel is bound to its definition (RS1.1). `binding` defaults to the
 * panel id's namespace and, when no `componentId` is named, the definition is
 * the App component that declares that binding.
 */
export interface PanelRegistrationOptions {
  /** The declared binding this instance mounts through. */
  binding?: string;
  /** The definition to bind; naming one requires its `version` too. */
  componentId?: string;
  version?: number;
}

export interface PanelSlotRegistryApi {
  /**
   * Bind `panelId` to a versioned definition through one of its declared
   * bindings. A bare id binds through the App definition that declares the
   * id's namespace as a binding (`preview:main` → `preview`). An undeclared
   * binding or an unknown definition version is refused with a
   * `PanelContractError` rather than bound to an arbitrary component, and the
   * id stays the instance identity across every later placement change.
   */
  register(panelId: string, options?: PanelRegistrationOptions): PanelInstance;
  unregister(panelId: string): void; // teardown only; never a layout move
  panelIds(): readonly string[];
  has(panelId: string): boolean;
  /** Persistent per-panel player handles (replaces the store singleton, §2). */
  previewRef(panelId: string): RefObject<PreviewHandle>;
  playerContainerRef(panelId: string): RefObject<HTMLDivElement>;
  /** The panel's persistent host node, created on first call; null if destroyed. */
  hostNode(panelId: string): HTMLDivElement | null;
  /** React ref callback for the panel's layout slot; re-parents by DOM move. */
  slotRef(panelId: string): RefCallback<HTMLDivElement>;
  /**
   * `visible` while the panel is live and displayed, `hidden` while it is live
   * but not displayed, `removed` while it is not live (R1.21 — this answer and
   * the snapshot's `hidden` flag always agree).
   */
  lifecycleOf(panelId: string): PanelLifecycle;
  /** True while the panel is alive but not displayed. */
  isHidden(panelId: string): boolean;
  /**
   * Ordinary visibility (RS1.10): hide a live panel and show it again, in one
   * step and independently of `capturePriorLayout`/`restorePriorLayout`. Both
   * keep the instance, its host node and its current frame; only display is
   * suppressed. A destroyed panel is never resurrected by `show`.
   */
  hide(panelId: string): void;
  show(panelId: string): void;
  /**
   * LW-3 — placement: re-order a live panel, inserting it before `before` (or
   * last when `before` is null or names no live panel). Only placement changes:
   * the instance, its definition, its host node, its player handles and its
   * state are untouched, and `restorePriorLayout` returns the captured order.
   * A panel that is not live (never created, or removed) is never resurrected
   * by a move.
   */
  movePanel(panelId: string, options?: { before?: string | null }): void;
  /** `hidden` keeps hostNode attached; `removed` detaches it and drops the entry. */
  setLifecycle(panelId: string, lifecycle: PanelLifecycle): void;
  subscribe(listener: () => void): () => void;
  getSnapshot(): { readonly panels: readonly PanelSlotSnapshot[] };
  /**
   * R1.9 — capture the one-step prior layout. With `panelIds` the snapshot is
   * *operation-owned*: it covers exactly those live panels, so a Full Screen
   * exit restores only the siblings that call hid and a panel it never touched
   * keeps whatever the user did to it meanwhile. With none it captures the whole
   * arrangement, which is what a move, a resize and a saved layout need.
   */
  capturePriorLayout(panelIds?: readonly string[]): PanelLayoutSnapshot;
  restorePriorLayout(): void; // amendment 8: one step, stackless
  dispose(): void;
  /** Declare an App or pack component definition into the registry's catalog. */
  defineComponent(definition: PanelComponentDefinition): PanelComponentDefinition;
  /** Every definition the registry knows: the App's own plus any declared. */
  definitions(): readonly PanelComponentDefinition[];
  /** The versioned instance bound to `panelId`, or null while it is unbound. */
  instanceOf(panelId: string): PanelInstance | null;
  /** The definition `panelId` is bound to, or null while it is unbound. */
  definitionFor(panelId: string): PanelComponentDefinition | null;
  /**
   * The binding this instance is mounted through (`preview`, `timeline`, …), or
   * null while the id is unbound. RS1.6 — this is how a host tells a player
   * panel from any other surface: an entry another surface lazily created has no
   * instance and therefore no kind.
   */
  bindingOf(panelId: string): string | null;
  /** RS1.2 — the panel's current adaptive size class, readable at any time. */
  sizeClassOf(panelId: string): PanelSizeClass;
  /**
   * RS1.2 — classify `panelId`'s own container box against the constraints of
   * the definition it is bound to, record the class and return it. Independent
   * per instance: two panels with different boxes classify differently, and a
   * re-measure never changes the instance identity or the player handles. An
   * unmeasurable box (`null`) keeps the panel's current class.
   */
  measurePanelSize(panelId: string, box: PanelSizeBox | null): PanelSizeClass;
  /** RS1.2 — record a class the caller already classified (a shell hint). */
  setPanelSizeClass(panelId: string, sizeClass: PanelSizeClass): PanelSizeClass;
  /**
   * LW-3 — the panel's own box in force (R1.3), or `null` while the panel has
   * no recorded box and the layout sizes it itself.
   */
  sizeBoxOf(panelId: string): PanelSizeBox | null;
  /**
   * LW-3 — set the panel's own box: the real dimension a resize lands on
   * (R1.3). The panel is re-classified from that box (RS1.2), so a resize is
   * one operation — an agent command and a human drag both arrive here — and
   * the box, not only its class, is what `capturePriorLayout` records and
   * `restorePriorLayout` puts back. `null` clears it, so a panel that had no
   * recorded box is sized by the layout again.
   *
   * A box the browser could not have produced (non-finite or non-positive on
   * either axis, R1.4) is refused: the panel keeps the box it had rather than
   * being clamped to a phantom size.
   */
  setPanelSizeBox(panelId: string, box: PanelSizeBox | null): PanelSizeClass;
}

/** The main preview player's panel id. */
export const PANEL_PREVIEW_MAIN = 'preview:main';
/**
 * Plan 24 `LW-2`/`LW-4` — the App's *second* preview player.
 *
 * The default arrangement mounts one player. A layout request in the App's own
 * take vocabulary (*"put takes A and B side by side"*) mounts this one beside
 * it, through the same panel contract as the first (same definition, same
 * `preview` binding, its own instance and player handles), so side by side
 * means two live players rather than the main preview plus whichever panel
 * happens to sit first in the registry. It is created on demand, so an editor
 * that is never asked for two players shows exactly one.
 */
export const PANEL_PREVIEW_SIDE = 'preview:side';
/**
 * Plan 24 `LW-2`/`LW-4` — the preview players the App declares, in the order it
 * labels them (*"take A"*, *"take B"*). This is the editor's *vocabulary* of
 * players, not a list of live panels: the second one is mounted on demand, so a
 * request that names the App's takes resolves to both players whether or not
 * the second has been mounted yet.
 */
export const APP_PREVIEW_PANEL_IDS: readonly string[] = Object.freeze([
  PANEL_PREVIEW_MAIN,
  PANEL_PREVIEW_SIDE,
]);
/** The main timeline surface's panel id. */
export const PANEL_TIMELINE = 'timeline:main';
/** RS1.9 — the complete preview panel: frame, status strip and overlay editor. */
export const PANEL_PREVIEW_STAGE = 'stage:main';
/** RS1.9 — the preview's overlay row (navigation controls, timecode, Render). */
export const PANEL_PREVIEW_OVERLAY = 'overlay:main';
/** RS1.9 — the inspector surface (`PropertiesPanel`). */
export const PANEL_INSPECTOR = 'inspector:main';
/** Plan 24 `LW-4` — the second creative domain's panel: the Generation gallery. */
export const PANEL_GALLERY = 'gallery:main';

/**
 * The bindings the App declares for its panels. Panel ids are
 * `<binding>:<name>`, so the namespace of an id is the binding a bare
 * `register(panelId)` mounts it through.
 */
export const PANEL_BINDING_PREVIEW = 'preview';
export const PANEL_BINDING_TIMELINE = 'timeline';
export const PANEL_BINDING_STAGE = 'stage';
export const PANEL_BINDING_OVERLAY = 'overlay';
export const PANEL_BINDING_INSPECTOR = 'inspector';
export const PANEL_BINDING_GALLERY = 'gallery';

/**
 * The App's own panel components (owner "Move C"; Plan 24 `LW-2` §1.2). RS1.1
 * fixes the numbers: identity, version, owner, capabilities, supported
 * bindings, adaptation constraints and extension points. RS1.2 consumes the
 * constraints; both instances of one definition share it and keep their own
 * local state.
 */
export const ASTRID_PREVIEW_PLAYER: PanelComponentDefinition = {
  componentId: 'astrid.preview-player',
  version: 1,
  contractVersion: PANEL_COMPONENT_CONTRACT_VERSION,
  owner: 'Move C',
  capabilities: ['playback', 'scrub', 'fullscreen', 'focus'],
  bindings: [PANEL_BINDING_PREVIEW],
  constraints: { minWidth: 160, minHeight: 90, idealWidth: 480, idealHeight: 270 },
  extensionPoints: ['panel.overlay'],
};

/** The App's timeline component: scrubbing, selection and zoom over lanes. */
export const ASTRID_TIMELINE: PanelComponentDefinition = {
  componentId: 'astrid.timeline',
  version: 1,
  contractVersion: PANEL_COMPONENT_CONTRACT_VERSION,
  owner: 'Move C',
  capabilities: ['scrub', 'select', 'zoom'],
  bindings: [PANEL_BINDING_TIMELINE],
  constraints: { minWidth: 320, minHeight: 120, idealWidth: 960, idealHeight: 240 },
  extensionPoints: ['timeline.lane'],
};

/**
 * RS1.9 — the complete preview panel. Its own definition (not the player's),
 * because the panel is the frame, the status strip and the overlay editor that
 * surround the player; the player is one nested panel inside it. Registry
 * identity is the identity of this whole surface, so a layout switch moves it
 * instead of unmounting an overlay gesture in progress.
 */
export const ASTRID_PREVIEW_STAGE: PanelComponentDefinition = {
  componentId: 'astrid.preview-stage',
  version: 1,
  contractVersion: PANEL_COMPONENT_CONTRACT_VERSION,
  owner: 'Move C',
  capabilities: ['overlay-edit', 'gesture', 'status'],
  bindings: [PANEL_BINDING_STAGE],
  constraints: { minWidth: 160, minHeight: 90, idealWidth: 480, idealHeight: 270 },
  extensionPoints: ['panel.overlay'],
};

/** RS1.9 — the preview's overlay row, a sibling surface of the player. */
export const ASTRID_PREVIEW_OVERLAY: PanelComponentDefinition = {
  componentId: 'astrid.preview-overlay',
  version: 1,
  contractVersion: PANEL_COMPONENT_CONTRACT_VERSION,
  owner: 'Move C',
  capabilities: ['navigate', 'render', 'timecode'],
  bindings: [PANEL_BINDING_OVERLAY],
  constraints: { minWidth: 160, minHeight: 32, idealWidth: 480, idealHeight: 48 },
  extensionPoints: ['panel.overlay'],
};

/** RS1.9 — the inspector surface: selection, properties and in-progress edits. */
export const ASTRID_INSPECTOR: PanelComponentDefinition = {
  componentId: 'astrid.inspector',
  version: 1,
  contractVersion: PANEL_COMPONENT_CONTRACT_VERSION,
  owner: 'Move C',
  capabilities: ['inspect', 'select', 'edit'],
  bindings: [PANEL_BINDING_INSPECTOR],
  constraints: { minWidth: 240, minHeight: 160, idealWidth: 360, idealHeight: 600 },
  extensionPoints: ['inspector.section'],
};

/**
 * Plan 24 `LW-4` — the Generation gallery: the App's first *non-video* domain
 * view, declared as a versioned component definition so the editor can host it
 * beside the timeline and the player instead of only as the app shell's
 * floating bottom pane.
 *
 * It is bound through its own `gallery` binding (`gallery:main`), never the
 * `preview` one, so no host mistakes it for a player panel (RS1.6). Its
 * constraints describe the pane box the gallery draws into; the measurements
 * are the gallery's own, not a player's. The definition is declared into the
 * registry that hosts it (`defineComponent`) rather than into the App's base
 * video catalog, because the gallery's binding is editor-local: a registry that
 * hosts no gallery must not advertise one.
 */
export const ASTRID_GALLERY: PanelComponentDefinition = {
  componentId: 'astrid.generation-gallery',
  version: 1,
  contractVersion: PANEL_COMPONENT_CONTRACT_VERSION,
  owner: 'Move C',
  capabilities: ['browse', 'filter', 'add-to-timeline'],
  bindings: [PANEL_BINDING_GALLERY],
  constraints: { minWidth: 240, minHeight: 120, idealWidth: 640, idealHeight: 240 },
  extensionPoints: ['panel.overlay'],
};

/** Every definition the App declares before any pack adds one. */
export const APP_PANEL_COMPONENTS: readonly PanelComponentDefinition[] = Object.freeze([
  ASTRID_PREVIEW_PLAYER,
  ASTRID_TIMELINE,
  ASTRID_PREVIEW_STAGE,
  ASTRID_PREVIEW_OVERLAY,
  ASTRID_INSPECTOR,
]);

/** One live panel's record. Identity is the id; state lives here. */
interface PanelEntry {
  readonly panelId: string;
  instance: PanelInstance | null;
  hidden: boolean;
  sizeClass: PanelSizeClass;
  /** LW-3 — the panel's own recorded box, or null while the layout sizes it. */
  sizeBox: PanelSizeBox | null;
  hostNode: HTMLDivElement | null;
  slotNode: HTMLDivElement | null;
}

/**
 * The handles a caller holds for one panel id, created on first read and reused
 * for the id's whole life, so `previewRef`/`playerContainerRef` identity is the
 * instance's identity (RS1.11). `slotRef` is the exception: it is re-created
 * with each entry, because React re-attaches a ref only when its identity
 * changes — a panel that is removed and registered again must be hosted again.
 */
interface PanelHandles {
  readonly previewRef: RefObject<PreviewHandle>;
  readonly playerContainerRef: RefObject<HTMLDivElement>;
  slotRef: RefCallback<HTMLDivElement>;
}


/**
 * LW-3 — the box a resize may record, or `null` when the value is not one the
 * browser could have produced (R1.4): a non-finite or non-positive axis is not
 * a size, so it never becomes the dimension a layout renders.
 */
function recordableSizeBox(box: PanelSizeBox | null): PanelSizeBox | null {
  if (!box) return null;
  if (!Number.isFinite(box.width) || !Number.isFinite(box.height)) return null;
  if (box.width <= 0 || box.height <= 0) return null;
  return Object.freeze({ width: box.width, height: box.height });
}

function sameSizeBox(a: PanelSizeBox | null, b: PanelSizeBox | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return a.width === b.width && a.height === b.height;
}

function createHostNode(): HTMLDivElement | null {
  if (typeof document === 'undefined') {
    return null;
  }
  const host = document.createElement('div');
  host.style.display = 'contents';
  return host;
}

/**
 * The binding a panel id declares by its namespace: panel ids are
 * `<binding>:<name>` (`preview:main`, `timeline:main`), so a bare
 * `register(panelId)` binds through the App definition that declares that
 * namespace as a binding. The id itself stays the instance identity.
 */
function bindingForPanelId(panelId: string): string {
  const separator = panelId.indexOf(':');
  return separator > 0 ? panelId.slice(0, separator) : panelId;
}

/**
 * Bind one panel id to a definition version through a declared binding. The
 * catalog refuses an unknown definition version and an undeclared binding, so a
 * refused registration never becomes a live panel.
 */
function bindPanelInstance(
  catalog: PanelComponentCatalog,
  panelId: string,
  options: PanelRegistrationOptions | undefined,
): PanelInstance {
  const binding = options?.binding ?? bindingForPanelId(panelId);
  if (options?.componentId !== undefined) {
    if (options.version === undefined) {
      throw new PanelContractError(
        'invalid-definition',
        `panel '${panelId}' names component '${options.componentId}' without a version`,
      );
    }
    return catalog.registerInstance({
      panelId,
      componentId: options.componentId,
      version: options.version,
      binding,
    });
  }
  const definition = catalog.definitions().find((candidate) => candidate.bindings.includes(binding));
  if (!definition) {
    throw new PanelContractError(
      'unsupported-binding',
      `panel '${panelId}' binds through '${binding}', which no declared component supports`,
    );
  }
  return catalog.registerInstance({
    panelId,
    componentId: definition.componentId,
    version: definition.version,
    binding,
  });
}

export function createPanelSlotRegistry(): PanelSlotRegistryApi {
  const entries = new Map<string, PanelEntry>();
  // RS1.1 — the versioned definition/instance catalog this registry composes.
  // Declared per registry, so definitions and instances stay App-local (owner
  // Move C) and carry no engine or revisioned-document dependency.
  const catalog = createPanelComponentCatalog();
  for (const definition of APP_PANEL_COMPONENTS) catalog.defineComponent(definition);
  const listeners = new Set<() => void>();
  // RS1.3 — a removed (or unregistered) panel is a tombstone. Reads must not
  // recreate a live entry for it, or a render that merely asks for the removed
  // panel's handles would resurrect it. Only an explicit `register` clears it.
  // RS1.21 — a read of an id with no entry is inert in every respect: it hands
  // back the stable handles below and creates nothing, so neither
  // `usePanelSlotFrom` nor a shell reading a panel it does not have can invent a
  // phantom entry. A panel comes into existence from `register` or from a real
  // slot attach, never from a read.
  const removedIds = new Set<string>();
  const handles = new Map<string, PanelHandles>();
  let panels: { readonly panels: readonly PanelSlotSnapshot[] } | null = null;
  let priorLayout: PanelLayoutSnapshot | null = null;
  // RS1.12 — the live entries the pending snapshot was taken from, keyed by
  // panel id. A panel removed after the snapshot and re-registered under the
  // same id gets a NEW entry object, so comparing entry identity is how the
  // restore tells an original instance from its replacement: the replacement
  // keeps its own visibility instead of inheriting the captured one.
  let priorEntries: Map<string, PanelEntry> | null = null;
  // RS1.8 — a connected parking node for a host whose layout slot React is
  // about to remove. React detaches the old slot's ref and removes that slot
  // before it attaches the replacement, so a host left inside the old slot
  // rides it into a detached subtree; the next ref callback then finds a
  // disconnected host and can only `appendChild` it back, and a swap with no
  // replacement would strand the live player in a detached subtree.
  // Parked here the host (and the portal inside it) stays connected, and the
  // next slot re-parents it with a connected move. One node per registry,
  // attached to the document only while a host is parked.
  let holdingNode: HTMLDivElement | null = null;

  function ensureHoldingNode(): HTMLDivElement | null {
    if (typeof document === 'undefined') return null;
    if (!holdingNode) {
      holdingNode = document.createElement('div');
      // R1.22 — a parked host must stay connected (so its portal, its decoders
      // and a later connected move all survive) while contributing nothing to
      // the page. `display:contents` removed the wrapper box but left the parked
      // subtree rendered at the document level, i.e. visible and pointer-live at
      // `body`. `display:none` keeps the node — and everything inside it —
      // connected to the document while removing it from rendering and input;
      // `aria-hidden` also keeps it out of the accessibility tree.
      holdingNode.style.display = 'none';
      holdingNode.setAttribute('aria-hidden', 'true');
      holdingNode.dataset.panelHolding = 'true';
      document.body.appendChild(holdingNode);
    }
    return holdingNode;
  }

  function handlesFor(panelId: string): PanelHandles {
    let current = handles.get(panelId);
    if (!current) {
      current = {
        previewRef: { current: null },
        playerContainerRef: { current: null },
        // RS1.21 — a slot attach is the one read-side action that brings a
        // panel into existence, and React runs it in the commit phase, never
        // during render. Until then the ref is inert and creates no entry.
        slotRef: (node) => attachSlot(panelId, node),
      };
      handles.set(panelId, current);
    }
    return current;
  }

  function notify(): void {
    panels = null;
    for (const listener of listeners) {
      listener();
    }
  }

  // RS1.21 — the live entry for `panelId`, created if absent, WITHOUT notifying.
  // `register` binds its instance and materialises its host node before the one
  // notification, and `attachSlot` notifies once after creating the entry, so no
  // subscriber can observe a live entry whose instance is still null.
  function ensureEntry(panelId: string): PanelEntry | null {
    if (removedIds.has(panelId)) {
      return null;
    }
    let entry = entries.get(panelId);
    if (!entry) {
      entry = {
        panelId,
        instance: null,
        hidden: false,
        // RS1.2 — until this panel's own container is measured it reports the
        // conservative middle class; the first measurement always replaces it.
        sizeClass: DEFAULT_PANEL_SIZE_CLASS,
        // LW-3 — and until a resize records one, the panel has no box of its
        // own: the layout keeps sizing it, exactly as before R1.3.
        sizeBox: null,
        hostNode: null,
        slotNode: null,
      };
      entries.set(panelId, entry);
      // RS1.11 — a fresh entry gets a fresh ref callback, so React detaches the
      // old one and attaches the panel's mount point to this entry's host node.
      handlesFor(panelId).slotRef = (node) => attachSlot(panelId, node);
    }
    return entry;
  }

  // RS1.8/RS1.11 — the movement primitive's attach path: re-parent the host by
  // DOM move, park a host whose slot is leaving, and invalidate the cached
  // snapshot so subscribers re-read `slotNode` and `mounted` instead of keeping
  // a stale pre-attachment view.
  function attachSlot(panelId: string, node: HTMLDivElement | null): void {
    const existed = entries.has(panelId);
    const current = ensureEntry(panelId);
    // A tombstone is never resurrected, not even by a stale ref callback.
    if (!current) return;
    if (!existed) notify();
    const changed = current.slotNode !== node;
    current.slotNode = node;
    const host = current.hostNode;
    if (host) {
      if (node) {
        // Re-parent by DOM move: the node, its portal and its decoders survive
        // a connected move.
        placePanelNode(host, node);
        // RS1.8 — once no host is parked the holding node is no longer needed,
        // so a slot swap leaves no document-level remnant.
        if (holdingNode && holdingNode.childElementCount === 0) {
          holdingNode.remove();
          holdingNode = null;
        }
      } else {
        // RS1.8 — the old slot is leaving the DOM. Move the host out to the
        // connected holding node first so the player is never carried into a
        // detached subtree.
        const holding = ensureHoldingNode();
        if (holding) placePanelNode(host, holding);
      }
    }
    if (changed) notify();
  }

  // The snapshot object is cached and only replaced on a real change, so
  // `useSyncExternalStore` consumers compare by identity instead of re-rendering
  // on every call.
  function snapshotPanels(): { readonly panels: readonly PanelSlotSnapshot[] } {
    if (panels) return panels;
    panels = Object.freeze({
      panels: Object.freeze([...entries.values()].map<PanelSlotSnapshot>((entry) => Object.freeze({
        panelId: entry.panelId,
        // RS1.21 — derived from the one display flag, so a snapshot can never
        // report a displayed panel as `hidden` (or the reverse).
        lifecycle: entry.hidden ? 'hidden' : 'visible',
        hidden: entry.hidden,
        sizeClass: entry.sizeClass,
        sizeBox: entry.sizeBox,
        hostNode: entry.hostNode,
        slotNode: entry.slotNode,
        // R1.22 — `mounted` is truthful only while the panel really lives in
        // the rendered document. A slot React has detached (but not yet dropped)
        // is still `host.parentNode`, so parentage alone over-reports; require
        // the slot to be connected to the document.
        mounted: entry.hostNode !== null
          && entry.slotNode !== null
          && entry.hostNode.parentNode === entry.slotNode
          && entry.slotNode.isConnected,
      }))),
    });
    return panels;
  }

  return {
    register(panelId, options) {
      // Contract first: an undeclared binding or unknown version is refused
      // before the panel is made live, so a refused registration leaves the
      // registry (and any tombstone) exactly as it was.
      const instance = bindPanelInstance(catalog, panelId, options);
      removedIds.delete(panelId);
      const entry = ensureEntry(panelId);
      if (!entry) return instance;
      // R1.29 — a repeat registration is not a change. The catalog hands back
      // the instance the id is already bound to, the host node already exists
      // and its slot is already placed, so no field a snapshot exposes has
      // moved. Notifying anyway would re-render every subscriber, and a caller
      // that registers from an effect whose dependencies include a callback the
      // parent recreates per render (the shell's overlay seam, a StrictMode
      // double-invoke) would then never settle.
      const changed = entry.instance !== instance
        || entry.hostNode === null
        || (entry.slotNode !== null && entry.hostNode.parentNode !== entry.slotNode);
      // RS1.21 — bind the instance before notifying, so no subscriber can
      // observe a live panel whose instance is still null.
      entry.instance = instance;
      // RS1.21 — a registered panel is live: materialise its host node here, at
      // registration time, so every later host render only reads and can never
      // notify mid-render. A slot that arrived first (a layout that rendered
      // before the panel side asked) is attached to it now (RS1.11).
      if (!entry.hostNode) entry.hostNode = createHostNode();
      if (entry.hostNode && entry.slotNode && entry.hostNode.parentNode !== entry.slotNode) {
        placePanelNode(entry.hostNode, entry.slotNode);
      }
      if (changed) notify();
      return instance;
    },

    unregister(panelId) {
      const entry = entries.get(panelId);
      entry?.hostNode?.remove();
      entries.delete(panelId);
      removedIds.add(panelId);
      // RS1.20 — `removed` destroys the instance, so the catalog must drop it
      // too. Otherwise the id stays bound in the catalog and a later
      // re-registration of a different compatible definition or version under
      // that id throws `instance-id-conflict` forever.
      catalog.releaseInstance(panelId);
      notify();
    },

    panelIds: () => [...entries.keys()],

    has: (panelId) => entries.has(panelId),

    previewRef: (panelId) => handlesFor(panelId).previewRef,

    playerContainerRef: (panelId) => handlesFor(panelId).playerContainerRef,

    hostNode(panelId) {
      const entry = ensureEntry(panelId);
      if (!entry) return null;
      let changed = false;
      if (!entry.hostNode) {
        entry.hostNode = createHostNode();
        changed = true;
      }
      // RS1.11 — the slot may have arrived before the host existed, so attach
      // the new host to the recorded slot instead of leaving it detached.
      if (entry.hostNode && entry.slotNode && entry.hostNode.parentNode !== entry.slotNode) {
        placePanelNode(entry.hostNode, entry.slotNode);
        changed = true;
      }
      // RS1.21 — one notification, and only when something really changed, so a
      // no-op host read leaves the cached snapshot (and every subscriber) alone.
      if (changed) notify();
      return entry.hostNode;
    },

    slotRef: (panelId) => handlesFor(panelId).slotRef,

    // RS1.21 — one coherent answer derived from the display flag: a live panel
    // is `visible` unless its display is suppressed (`hidden`), and only an id
    // with no live entry is `removed`.
    lifecycleOf: (panelId) => {
      const entry = entries.get(panelId);
      if (!entry) return 'removed';
      return entry.hidden ? 'hidden' : 'visible';
    },

    isHidden: (panelId) => entries.get(panelId)?.hidden ?? false,

    hide(panelId) {
      const entry = entries.get(panelId);
      if (!entry || entry.hidden) return;
      entry.hidden = true;
      notify();
    },

    show(panelId) {
      const entry = entries.get(panelId);
      if (!entry || !entry.hidden) return;
      entry.hidden = false;
      notify();
    },

    movePanel(panelId, options) {
      const entry = entries.get(panelId);
      // A move is a placement change, never a lifecycle one: an id with no live
      // entry (a tombstone, or one never created) is left exactly as it is.
      if (!entry) return;
      const before = options?.before ?? null;
      if (before === panelId) return;
      const ordered: PanelEntry[] = [];
      for (const current of entries.values()) {
        if (current === entry) continue;
        if (before !== null && current.panelId === before) ordered.push(entry);
        ordered.push(current);
      }
      // `before` names no live panel: the moved panel goes last.
      if (!ordered.includes(entry)) ordered.push(entry);
      const currentOrder = [...entries.keys()];
      if (ordered.every((current, index) => currentOrder[index] === current.panelId)) return;
      entries.clear();
      for (const current of ordered) entries.set(current.panelId, current);
      notify();
    },

    setLifecycle(panelId, lifecycle) {
      const entry = entries.get(panelId);
      if (!entry) return;
      if (lifecycle === 'removed') {
        entry.hostNode?.remove();
        entries.delete(panelId);
        removedIds.add(panelId);
        // RS1.20 — `removed` destroys the instance, so the catalog releases the
        // binding too; the id can be bound again to a fresh instance.
        catalog.releaseInstance(panelId);
      } else {
        // `hidden` keeps the host node attached, so the player's frame, DOM and
        // in-flight state all survive; only its display is suppressed. `visible`
        // is the ordinary displayed state again (RS1.10).
        entry.hidden = lifecycle === 'hidden';
      }
      notify();
    },

    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },

    getSnapshot: snapshotPanels,

    capturePriorLayout(panelIds) {
      // Exactly one snapshot, never a stack: a second arrangement overwrites.
      // R1.9 — a scoped capture is the Full Screen operation's own set: only the
      // panels it is about to change are recorded, so its exit can restore them
      // and nothing else.
      const scoped = panelIds ? new Set(panelIds) : null;
      const captured = snapshotPanels().panels
        .map((panel, order) => ({ panel, order }))
        .filter(({ panel }) => scoped === null || scoped.has(panel.panelId));
      priorLayout = Object.freeze({
        entries: Object.freeze(captured.map(({ panel }, order) => Object.freeze({
          panelId: panel.panelId,
          lifecycle: panel.lifecycle,
          hidden: panel.hidden,
          order,
          sizeClass: panel.sizeClass,
          sizeBox: panel.sizeBox,
          // R1.2 — the placement in force, so a move is reversible in one step.
          slotNode: entries.get(panel.panelId)?.slotNode ?? null,
        }))),
      });
      priorEntries = new Map();
      for (const { panel } of captured) {
        const entry = entries.get(panel.panelId);
        if (entry) priorEntries.set(panel.panelId, entry);
      }
      return priorLayout;
    },

    restorePriorLayout() {
      const target = priorLayout;
      const originals = priorEntries;
      // One step, and one only: the snapshot is consumed here, so a repeated
      // exit is inert instead of re-applying a layout that is already gone.
      priorLayout = null;
      priorEntries = null;
      if (!target || !originals) return;
      // Visibility and size come back only for the original instances still
      // live: a panel removed after the snapshot is not resurrected, and a
      // replacement registered under the removed id keeps its own visibility
      // and size rather than inheriting the captured ones.
      for (const entry of target.entries) {
        const current = entries.get(entry.panelId);
        if (!current || originals.get(entry.panelId) !== current) continue;
        current.hidden = entry.hidden;
        current.sizeClass = entry.sizeClass;
        // R1.3 — the box comes back with the class: a resize that moved the
        // panel is reversed in the same one step, at the width it had.
        current.sizeBox = entry.sizeBox;
        // R1.2 — and so does the placement: a drag that re-parented the host
        // into another region is moved back into the mount point it came from,
        // so one Esc visibly reverses the move while the instance, its host
        // node and its local state stay exactly as they were. A mount point
        // React has since detached is not a home the panel can return to, so
        // the panel is then left where it is rather than parked off-page.
        if (entry.slotNode && entry.slotNode.isConnected) {
          attachSlot(entry.panelId, entry.slotNode);
        }
      }
      // Placement returns for the panels the snapshot covers: they go back to
      // their captured relative order, in the positions they now occupy, so a
      // panel the snapshot never named keeps its own place. R1.9 — a scoped
      // Full Screen capture covers only the siblings it hid, and those must not
      // shuffle past the panels that call never touched.
      const covered = new Set(target.entries.map((entry) => entry.panelId));
      const ordered = [...entries.values()];
      const positions: number[] = [];
      ordered.forEach((current, index) => {
        if (covered.has(current.panelId)) positions.push(index);
      });
      const restored: PanelEntry[] = [];
      for (const entry of target.entries) {
        const current = entries.get(entry.panelId);
        if (current) restored.push(current);
      }
      // `positions` and `restored` are the same set — covered ids that are still
      // live — read from the two sides, so they are the same length.
      positions.forEach((position, index) => {
        ordered[position] = restored[index];
      });
      entries.clear();
      for (const current of ordered) entries.set(current.panelId, current);
      notify();
    },

    defineComponent: (definition) => catalog.defineComponent(definition),

    definitions: () => catalog.definitions(),

    instanceOf: (panelId) => entries.get(panelId)?.instance ?? null,

    definitionFor: (panelId) => entries.get(panelId)?.instance?.definition ?? null,
    bindingOf: (panelId) => entries.get(panelId)?.instance?.binding ?? null,

    sizeClassOf: (panelId) => entries.get(panelId)?.sizeClass ?? DEFAULT_PANEL_SIZE_CLASS,

    measurePanelSize(panelId, box) {
      // A read: an id with no live entry is never created by a measurement.
      const entry = entries.get(panelId);
      if (!entry) return DEFAULT_PANEL_SIZE_CLASS;
      const constraints = entry.instance?.definition.constraints;
      if (!box || !constraints) return entry.sizeClass;
      const next = classifyPanelSize(constraints, box);
      if (next !== entry.sizeClass) {
        entry.sizeClass = next;
        notify();
      }
      return next;
    },

    setPanelSizeClass(panelId, sizeClass) {
      const entry = entries.get(panelId);
      if (!entry) return sizeClass;
      if (sizeClass !== entry.sizeClass) {
        entry.sizeClass = sizeClass;
        notify();
      }
      return sizeClass;
    },

    sizeBoxOf: (panelId) => entries.get(panelId)?.sizeBox ?? null,

    setPanelSizeBox(panelId, box) {
      // A read on an id with no live entry is inert, exactly as a measurement
      // is: a resize never brings a panel into existence.
      const entry = entries.get(panelId);
      if (!entry) return DEFAULT_PANEL_SIZE_CLASS;
      const next = box === null ? null : recordableSizeBox(box);
      // A box the browser could not have produced is a refusal (R1.4), not a
      // zero-sized panel: the panel keeps the box it already had.
      if (box !== null && next === null) return entry.sizeClass;
      if (!sameSizeBox(entry.sizeBox, next)) {
        entry.sizeBox = next;
        // RS1.2 — the class follows the box the panel was just given, so a
        // resize never records a box and a class that disagree.
        const constraints = entry.instance?.definition.constraints;
        if (next && constraints) entry.sizeClass = classifyPanelSize(constraints, next);
        notify();
      }
      return entry.sizeClass;
    },

    dispose() {
      for (const entry of entries.values()) {
        entry.hostNode?.remove();
        // RS1.20 — teardown releases each binding, so a disposed registry holds
        // no live instance the catalog would keep serving.
        catalog.releaseInstance(entry.panelId);
      }
      entries.clear();
      handles.clear();
      holdingNode?.remove();
      holdingNode = null;
      priorLayout = null;
      priorEntries = null;
      listeners.clear();
      panels = null;
    },
  };
}
