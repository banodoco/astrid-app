import { describe, expect, it } from 'vitest';
import { renderHook } from '@testing-library/react';
import {
  measurePanelDropRects,
  panelOrderAfterDrop,
  resolvePanelDropTarget,
  usePanelChromeDrag,
  type PanelDropRect,
} from './panelDragOperations.ts';
import type { LayoutOperations } from './layoutOperations.ts';

const rowOf = (ids: readonly string[]): readonly PanelDropRect[] => ids.map((panelId, index) => ({
  panelId,
  top: 0,
  left: index * 400,
  width: 400,
  height: 300,
}));

const columnOf = (ids: readonly string[]): readonly PanelDropRect[] => ids.map((panelId, index) => ({
  panelId,
  top: index * 300,
  left: 0,
  width: 400,
  height: 300,
}));

describe('resolvePanelDropTarget', () => {
  it('inserts a dragged panel before the sibling it was released over, in a row', () => {
    // Panels render [a, b, c]; dragging `a` onto `c`'s left half means "c then a".
    expect(resolvePanelDropTarget('a', rowOf(['a', 'b', 'c']), { x: 850, y: 150 }))
      .toEqual({ before: 'c' });
  });

  it('drops last when released past the final panel', () => {
    expect(resolvePanelDropTarget('a', rowOf(['a', 'b', 'c']), { x: 5_000, y: 150 }))
      .toEqual({ before: null });
  });

  it('is a no-op when the release leaves the panel where it already is', () => {
    // `b`'s own cell is where `b` already sits: no prior layout is recorded.
    expect(resolvePanelDropTarget('b', rowOf(['a', 'b', 'c']), { x: 600, y: 150 })).toBeNull();
  });

  it('reads a stacked column on the vertical axis', () => {
    // Same X for every panel; only Y separates them.
    expect(resolvePanelDropTarget('c', columnOf(['a', 'b', 'c']), { x: 200, y: 150 }))
      .toEqual({ before: 'a' });
    // Released below the last panel, `c` is already last: nothing to change.
    expect(resolvePanelDropTarget('c', columnOf(['a', 'b', 'c']), { x: 200, y: 900 })).toBeNull();
  });

  it('refuses a drag with nothing to reorder', () => {
    expect(resolvePanelDropTarget('only', rowOf(['only']), { x: 10, y: 10 })).toBeNull();
    expect(resolvePanelDropTarget('gone', rowOf(['a', 'b']), { x: 10, y: 10 })).toBeNull();
  });

  it('moves a three-panel row through the same operation, and nothing at rest', () => {
    const panels = rowOf(['a', 'b', 'c']);
    // Released left of `b`, `a` is already first: a no-op. Between `b` and `c`
    // it lands after `b`; past `c` it goes last.
    expect(panelOrderAfterDrop(['a', 'b', 'c'], 'a', 'c').join(',')).toBe('b,a,c');
    expect(panelOrderAfterDrop(['a', 'b', 'c'], 'a', null).join(',')).toBe('b,c,a');
    expect(resolvePanelDropTarget('a', panels, { x: 100, y: 100 })).toBeNull();
    expect(resolvePanelDropTarget('a', panels, { x: 900, y: 100 })).toEqual({ before: 'c' });
    expect(resolvePanelDropTarget('a', panels, { x: 5_000, y: 100 })).toEqual({ before: null });
  });
});

describe('measurePanelDropRects', () => {
  it('reads the rendered panel slots in document order and ignores the rest', () => {
    document.body.innerHTML = `
      <div data-panel-drop-id="preview:main"></div>
      <div data-panel-drop-id="timeline:main"></div>
      <div data-other="1"></div>
    `;
    expect(measurePanelDropRects(document).map((panel) => panel.panelId))
      .toEqual(['preview:main', 'timeline:main']);
    document.body.innerHTML = '';
  });
});

describe('usePanelChromeDrag', () => {
  it('runs the shared movePanel operation on release, and nothing without one', () => {
    document.body.innerHTML = `
      <div data-panel-drop-id="a"></div>
      <div data-panel-drop-id="b"></div>
    `;
    const calls: Array<{ panelId: string; before: string | null }> = [];
    const operations = {
      operationNames: [],
      movePanel: (panelId: string, target?: { before?: string | null }) => {
        calls.push({ panelId, before: target?.before ?? null });
      },
      resizePanel: () => {},
      showPanels: () => {},
      enterFullScreen: () => {},
      exitFullScreen: () => {},
      fullScreenPanelId: () => null,
      hasPendingRestore: () => false,
      restorePriorLayout: () => {},
      saveLayout: () => {},
      applySavedLayout: () => {},
      savedLayoutNames: () => [],
      run: () => {},
    } as unknown as LayoutOperations;

    const { result } = renderHook(() => usePanelChromeDrag('a', operations));
    result.current.onPointerDown({
      button: 0,
      preventDefault: () => {},
      stopPropagation: () => {},
    } as never);
    window.dispatchEvent(new PointerEvent('pointerup', { clientX: 5_000, clientY: 10 }));

    expect(calls).toEqual([{ panelId: 'a', before: null }]);

    const second = renderHook(() => usePanelChromeDrag('a', null));
    second.result.current.onPointerDown({ button: 0, preventDefault: () => {}, stopPropagation: () => {} } as never);
    window.dispatchEvent(new PointerEvent('pointerup', { clientX: 5_000, clientY: 10 }));
    expect(calls).toHaveLength(1);
    document.body.innerHTML = '';
  });
});
