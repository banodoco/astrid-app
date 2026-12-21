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

/** One live panel's rendered box, in the order the layout renders them. */
export interface PanelDropRect {
  readonly panelId: string;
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
 */
export function measurePanelDropRects(root: ParentNode = document): readonly PanelDropRect[] {
  return Array.from(root.querySelectorAll<HTMLElement>('[data-panel-drop-id]'))
    .map((node) => {
      const rect = node.getBoundingClientRect();
      return {
        panelId: node.dataset.panelDropId ?? '',
        top: rect.top,
        left: rect.left,
        width: rect.width,
        height: rect.height,
      };
    })
    .filter((panel) => panel.panelId !== '');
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
    event.preventDefault();
    event.stopPropagation();
    setDragging(true);

    // Function declarations so the release handler and the cancel handler share
    // one teardown regardless of which fires first.
    function endDrag() {
      window.removeEventListener('pointerup', onUp, true);
      window.removeEventListener('pointercancel', onCancel, true);
      endGesture.current = null;
      setDragging(false);
    }
    function onUp(upEvent: PointerEvent) {
      endDrag();
      const target = resolvePanelDropTarget(panelId, measurePanelDropRects(), {
        x: upEvent.clientX,
        y: upEvent.clientY,
      });
      if (target) operations.movePanel(panelId, { before: target.before });
    }
    function onCancel() {
      endDrag();
    }

    window.addEventListener('pointerup', onUp, true);
    window.addEventListener('pointercancel', onCancel, true);
    endGesture.current = endDrag;
  }, [operations, panelId]);

  return { dragging, onPointerDown };
}
