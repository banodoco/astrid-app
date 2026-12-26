/**
 * panelDragOperations — the human drag driver for the `LW-3` layout operation
 * vocabulary.
 *
 * Plan 24 `LW-3` promises one vocabulary with three drivers: a human drag, a
 * Full Screen command and a conversational request. The command and the
 * utterance already run `LayoutCommand`s; this module is the missing *third*
 * driver, and it deliberately produces the operation a conversation produces —
 * a drag resolves to `{ before }` and calls `movePanel`, it never re-orders the
 * DOM itself.
 *
 * The geometry is a pure function so the drag's meaning is provable without a
 * browser: `resolvePanelDropTarget` takes the live panels in rendered order plus
 * the pointer, picks the axis the layout actually runs along (a horizontal row
 * drops on X, a stacked column on Y) and returns the panel the dragged one
 * belongs before — or `null` when the drop changes nothing, so a jittery or
 * no-op drag never records a prior layout.
 *
 * Nothing here unmounts or re-creates a panel: the operation it calls re-parents
 * and re-orders the one live host node, keeping the instance, its player and its
 * local draft (RS1.8/RS1.12).
 */

import { useCallback, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import type { LayoutOperations } from './layoutOperations.ts';

/**
 * The DOM node that scopes a drag to its own editor instance (`R1.27`). Every
 * shell root carries it (`TimelineEditorShellCore` line 1236), so a page with
 * two editors resolves each drag against its own panels, never its neighbour's.
 */
const EDITOR_ROOT_SELECTOR = '[data-video-editor-instance]';

/** A pointer event's id, tolerating hosts that omit it (`R1.27`). */
function pointerIdOf(event: { readonly pointerId?: number }): number {
  return typeof event.pointerId === 'number' ? event.pointerId : 0;
}

/** One live panel's rendered box, in the order the layout renders them. */
export interface PanelDropRect {
  readonly panelId: string;
  /**
   * R1.2 — the rendered node itself. A release over this box means "put the
   * dragged panel here", so the driver hands this node to `movePanel` as the
   * destination mount point rather than only a place in the order.
   */
  readonly node: HTMLDivElement;
  readonly top: number;
  readonly left: number;
  readonly width: number;
  readonly height: number;
}

/** Where a drag puts the panel: an insertion point in the rendered order. */
export interface PanelDropTarget {
  /** Insert before this live panel; `null` = last. */
  readonly before: string | null;
}

/** The panel order a resolved target would produce, for a caller that checks it. */
export function panelOrderAfterDrop(
  order: readonly string[],
  panelId: string,
  before: string | null,
): readonly string[] {
  const others = order.filter((id) => id !== panelId);
  const index = before === null ? others.length : others.indexOf(before);
  if (index < 0) return [...order];
  return [...others.slice(0, index), panelId, ...others.slice(index)];
}

/**
 * Resolve a pointer position to the insertion point it means, or `null` when the
 * drop would not move the panel. `panels` MUST be in rendered order.
 *
 * The drop axis is the one the layout actually runs along — the axis with the
 * greater spread of panel centres — so a stacked column drops on Y even though
 * its panels share an X range.
 */
export function resolvePanelDropTarget(
  panelId: string,
  panels: readonly PanelDropRect[],
  pointer: { readonly x: number; readonly y: number },
): PanelDropTarget | null {
  if (panels.length < 2) return null;
  if (!panels.some((panel) => panel.panelId === panelId)) return null;

  const xs = panels.map((panel) => panel.left + panel.width / 2);
  const ys = panels.map((panel) => panel.top + panel.height / 2);
  const horizontal = Math.max(...xs) - Math.min(...xs) >= Math.max(...ys) - Math.min(...ys);
  const pointerCoordinate = horizontal ? pointer.x : pointer.y;
  // The insertion index among the panels the drag is not carrying: the count of
  // their centres the pointer has passed.
  const others = panels.filter((panel) => panel.panelId !== panelId);
  const passed = others.filter(
    (panel) => (horizontal ? panel.left + panel.width / 2 : panel.top + panel.height / 2) < pointerCoordinate,
  ).length;
  const before = passed >= others.length ? null : others[passed].panelId;

  const order = panels.map((panel) => panel.panelId);
  const index = order.indexOf(panelId);
  const resting = panelOrderAfterDrop(order, panelId, order[index + 1] ?? null);
  const next = panelOrderAfterDrop(order, panelId, before);
  return resting.every((id, position) => id === next[position]) ? null : { before };
}

/**
 * Read the live panel boxes straight from the rendered panel slots, in render
 * order. A panel that has not mounted (or was removed) is simply absent.
 *
 * `R1.27` — a hidden panel keeps its slot mounted but is not a drop target: the
 * artist cannot drop onto what the layout is not showing, and a hidden box must
 * not skew the axis or the insertion point the drag reads.
 */
export function measurePanelDropRects(root: ParentNode = document): readonly PanelDropRect[] {
  return Array.from(root.querySelectorAll<HTMLDivElement>('[data-panel-drop-id]'))
    .filter((node) => node.closest('[hidden]') === null)
    .map((node) => {
      const rect = node.getBoundingClientRect();
      return {
        panelId: node.dataset.panelDropId ?? '',
        node,
        top: rect.top,
        left: rect.left,
        width: rect.width,
        height: rect.height,
      };
    })
    .filter((panel) => panel.panelId !== '');
}

/**
 * The rendered box a release lands on: the one under the pointer, or the
 * nearest panel by centre distance when it lands in a gap (`R1.2`). The
 * dragged panel's own box is never its own destination. Returns `null` when the
 * editor holds no other panel to move into.
 */
export function resolvePanelDropSlot(
  panelId: string,
  panels: readonly PanelDropRect[],
  pointer: { readonly x: number; readonly y: number },
): PanelDropRect | null {
  const others = panels.filter((panel) => panel.panelId !== panelId);
  if (others.length === 0) return null;
  const inside = others.find((panel) => pointer.x >= panel.left && pointer.x <= panel.left + panel.width
    && pointer.y >= panel.top && pointer.y <= panel.top + panel.height);
  if (inside) return inside;
  let best: PanelDropRect | null = null;
  let bestDistance = Number.POSITIVE_INFINITY;
  for (const panel of others) {
    const dx = panel.left + panel.width / 2 - pointer.x;
    const dy = panel.top + panel.height / 2 - pointer.y;
    const distance = dx * dx + dy * dy;
    if (distance < bestDistance) {
      bestDistance = distance;
      best = panel;
    }
  }
  return best;
}

/**
 * The drag driver. Returns the props a panel's chrome handle binds: a pointer
 * down starts a drag, and the release runs `movePanel` through the shared
 * operation vocabulary, so a drag and an utterance cannot diverge.
 */
export function usePanelChromeDrag(
  panelId: string,
  operations: LayoutOperations | null,
): {
  readonly dragging: boolean;
  readonly onPointerDown: (event: ReactPointerEvent<HTMLElement>) => void;
} {
  const [dragging, setDragging] = useState(false);
  // The live gesture's listeners are removed by the same closure that added
  // them, so a panel unmounted mid-drag never leaves a window listener behind.
  const endGesture = useRef<(() => void) | null>(null);

  useEffect(() => () => {
    endGesture.current?.();
    endGesture.current = null;
  }, []);

  const onPointerDown = useCallback((event: ReactPointerEvent<HTMLElement>) => {
    if (!operations || event.button !== 0) return;
    const ops = operations;
    event.preventDefault();
    event.stopPropagation();

    // `R1.27` — one pointer owns the gesture and one editor owns its geometry.
    // A second finger (a different `pointerId`) and a release over another
    // editor instance must never finish this drag or order against its boxes.
    const pointerId = pointerIdOf(event);
    const handle = event.currentTarget;
    const root: ParentNode = handle?.closest?.(EDITOR_ROOT_SELECTOR) ?? document;
    setDragging(true);

    // Function declarations so the release handler, the cancel handler and the
    // lost-capture handler share one teardown regardless of which fires first.
    function endDrag() {
      window.removeEventListener('pointerup', onUp, true);
      window.removeEventListener('pointercancel', onCancel, true);
      window.removeEventListener('lostpointercapture', onLostCapture, true);
      if (handle && typeof handle.releasePointerCapture === 'function') {
        handle.releasePointerCapture(pointerId);
      }
      endGesture.current = null;
      setDragging(false);
    }
    function onUp(upEvent: PointerEvent) {
      if (pointerIdOf(upEvent) !== pointerId) return;
      endDrag();
      const rects = measurePanelDropRects(root);
      const pointer = { x: upEvent.clientX, y: upEvent.clientY };
      const target = resolvePanelDropTarget(panelId, rects, pointer);
      if (target) {
        // R1.2 — the release names the region it landed on, so the panel really
        // leaves its own box for the target's (`movePanel` re-parents the live
        // host there) and a later `restorePriorLayout` puts it back in one step.
        const slot = resolvePanelDropSlot(panelId, rects, pointer);
        ops.movePanel(panelId, { before: target.before, slot: slot?.node ?? null });
      }
    }
    function onCancel(cancelEvent: PointerEvent) {
      if (pointerIdOf(cancelEvent) !== pointerId) return;
      endDrag();
    }
    function onLostCapture(lostEvent: PointerEvent) {
      if (pointerIdOf(lostEvent) !== pointerId) return;
      endDrag();
    }

    // Capture the pointer so release, cancel and lost-capture arrive even after
    // the artist drags past the editor's own bounds (hosts without capture fall
    // back to the window listeners below).
    if (handle && typeof handle.setPointerCapture === 'function') handle.setPointerCapture(pointerId);

    window.addEventListener('pointerup', onUp, true);
    window.addEventListener('pointercancel', onCancel, true);
    window.addEventListener('lostpointercapture', onLostCapture, true);
    endGesture.current = endDrag;
  }, [operations, panelId]);

  return { dragging, onPointerDown };
}
