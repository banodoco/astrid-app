/**
 * panelAdaptiveSize — RS1.2 focused proof (Plan 24 `LW-2` §1.2).
 *
 * The protocol classifies one panel's own measured container against that
 * definition's declared minimum and ideal numbers. There is no global
 * threshold: the same box classifies differently for two definitions, the
 * boundaries are inclusive exactly as documented, and an unmeasurable box is
 * reported as unmeasured instead of a phantom `below-minimum`.
 */

import { describe, expect, it } from 'vitest';
import {
  PANEL_SIZE_CLASSES,
  classifyPanelSize,
  measurePanelBox,
  panelSizeClassFromHint,
  type PanelSizeBox,
} from './panelAdaptiveSize';
import { ASTRID_PREVIEW_PLAYER, ASTRID_TIMELINE } from './panelSlotRegistry';

const preview = ASTRID_PREVIEW_PLAYER.constraints;
const timeline = ASTRID_TIMELINE.constraints;

function box(width: number, height: number): PanelSizeBox {
  return { width, height };
}

describe('classifyPanelSize', () => {
  it('classifies at, above and below the declared bounds (preview: 160x90 min, 480x270 ideal)', () => {
    // Below minimum on either axis, even when the other axis is generous.
    expect(classifyPanelSize(preview, box(159, 300))).toBe('below-minimum');
    expect(classifyPanelSize(preview, box(500, 89))).toBe('below-minimum');
    expect(classifyPanelSize(preview, box(0, 0))).toBe('below-minimum');
    // Exactly at the minimum, short of ideal: compact, inclusive of the bound.
    expect(classifyPanelSize(preview, box(preview.minWidth, preview.minHeight))).toBe('compact');
    expect(classifyPanelSize(preview, box(479, 270))).toBe('compact');
    expect(classifyPanelSize(preview, box(480, 269))).toBe('compact');
    // Exactly at ideal: expanded, inclusive of the bound.
    expect(classifyPanelSize(preview, box(preview.idealWidth, preview.idealHeight))).toBe('expanded');
    expect(classifyPanelSize(preview, box(1920, 1080))).toBe('expanded');
  });

  it('derives thresholds from the definition, so one box classifies per definition', () => {
    const shared = box(200, 100);
    // Comfortably inside the preview player's bounds, below the timeline's.
    expect(classifyPanelSize(preview, shared)).toBe('compact');
    expect(classifyPanelSize(timeline, shared)).toBe('below-minimum');
    // The timeline's ideal is wide and shallow: a tall narrow box stays compact.
    expect(classifyPanelSize(timeline, box(400, 800))).toBe('compact');
    expect(classifyPanelSize(timeline, box(960, 240))).toBe('expanded');
  });

  it('is total: every box lands in exactly one declared class', () => {
    const boxes = [box(0, 0), box(1, 10_000), box(10_000, 1), box(320, 120), box(960, 240)];
    for (const candidate of boxes) {
      expect(PANEL_SIZE_CLASSES).toContain(classifyPanelSize(timeline, candidate));
    }
    expect(PANEL_SIZE_CLASSES).toEqual(['below-minimum', 'compact', 'expanded']);
  });
});

describe('measurePanelBox', () => {
  it('reports no box without an element or without layout (jsdom reports 0x0)', () => {
    expect(measurePanelBox(null)).toBeNull();
    const collapsed = document.createElement('div');
    collapsed.getBoundingClientRect = () => new DOMRect(0, 0, 0, 0);
    expect(measurePanelBox(collapsed)).toBeNull();
  });

  it('reads the element border box', () => {
    const element = document.createElement('div');
    element.getBoundingClientRect = () => new DOMRect(12, 40, 640.5, 360);
    expect(measurePanelBox(element)).toEqual({ width: 640.5, height: 360 });
  });
});

describe('panelSizeClassFromHint', () => {
  it('maps the shell-wide hint to a class only while no box is measurable', () => {
    expect(panelSizeClassFromHint(true)).toBe('compact');
    expect(panelSizeClassFromHint(false)).toBe('expanded');
  });
});
