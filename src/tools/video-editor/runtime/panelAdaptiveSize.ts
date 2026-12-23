/**
 * panelAdaptiveSize — the App-local adaptive size protocol (Plan 24 `LW-2`
 * §1.2; RS1.2 finding).
 *
 * RS1.1 records each definition's adaptation constraints on the contract; this
 * module is what consumes them. One panel instance is classified from ITS OWN
 * measured container, never from a shell-wide flag, so two instances of one
 * definition in differently sized containers classify independently and a panel
 * moved into a smaller slot re-classifies without changing its identity,
 * definition or local state.
 *
 * Classification rule — both thresholds are the definition's own declared
 * numbers, never a global constant:
 *
 *   - `below-minimum`: the container is narrower than `minWidth` OR shorter
 *     than `minHeight`. The panel keeps every control it owns; this class only
 *     records that the container cannot honour the component's minimum, so the
 *     surface may drop layout niceties, never the instance.
 *   - `expanded`: the container meets or exceeds `idealWidth` on BOTH axes.
 *   - `compact`: everything in between — at or above the minimum on both axes,
 *     but short of ideal on at least one.
 *
 * The rule is total and ordered (minimum is tested before ideal), so a
 * definition whose ideal is not above its minimum still classifies
 * consistently, and every box lands in exactly one class.
 */

import type { PanelAdaptationConstraints } from './panelComponentContract.ts';

/** The three size classes one panel instance can be in (RS1.2). */
export type PanelSizeClass = 'below-minimum' | 'compact' | 'expanded';

/** The three classes in ascending size order, for exhaustive iteration. */
export const PANEL_SIZE_CLASSES: readonly PanelSizeClass[] = Object.freeze([
  'below-minimum',
  'compact',
  'expanded',
]);

/** One measured container box, in CSS pixels. */
export interface PanelSizeBox {
  readonly width: number;
  readonly height: number;
}

/**
 * The class a panel reports before its own container has been measured: the
 * conservative middle class. It is a placeholder, not a classification — the
 * first measurement always replaces it.
 */
export const DEFAULT_PANEL_SIZE_CLASS: PanelSizeClass = 'compact';

/**
 * The class a shell-wide `condensed` hint maps to when no box is measurable
 * (a branch that renders without layout, e.g. a server render or jsdom). The
 * hint is an INPUT to the protocol: a measured container always wins over it,
 * so the shell boolean is never the only source of a panel's class.
 */
export function panelSizeClassFromHint(condensed: boolean): PanelSizeClass {
  return condensed ? 'compact' : 'expanded';
}

/** Classify one measured container against one definition's declared bounds. */
export function classifyPanelSize(
  constraints: PanelAdaptationConstraints,
  box: PanelSizeBox,
): PanelSizeClass {
  // R1.4 — a phantom allocation is never promoted. A non-finite or non-positive
  // box (NaN, ±Infinity, a zero/negative measurement) is not one the browser
  // produced, so it reports the conservative class: the panel keeps its instance
  // and controls and never claims `expanded` from a value with no real width.
  if (!Number.isFinite(box.width) || !Number.isFinite(box.height)
    || box.width <= 0 || box.height <= 0) {
    return 'below-minimum';
  }
  if (box.width < constraints.minWidth || box.height < constraints.minHeight) {
    return 'below-minimum';
  }
  if (box.width >= constraints.idealWidth && box.height >= constraints.idealHeight) {
    return 'expanded';
  }
  return 'compact';
}

/**
 * Read an element's border box, or `null` when there is no layout to read: no
 * element, or a box collapsed to zero on both axes (jsdom has no layout engine,
 * and a detached node reports `0x0`). A `null` box means "unmeasured", so the
 * caller falls back to its hint instead of classifying a phantom container as
 * `below-minimum`.
 */
export function measurePanelBox(element: Element | null): PanelSizeBox | null {
  if (!element) return null;
  const rect = element.getBoundingClientRect();
  if (rect.width === 0 && rect.height === 0) return null;
  return { width: rect.width, height: rect.height };
}
