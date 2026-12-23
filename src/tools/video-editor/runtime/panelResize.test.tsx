// @vitest-environment jsdom
/**
 * R1.3 — a resize moves the panel it names, and the panel's own box is what
 * round-trips.
 *
 * The card's failure: `resizePanel` called `measurePanelSize`, which changed no
 * container dimension, grid track or host box, so nothing the artist could see
 * moved; and because the layout snapshot stored only a size class, two widths in
 * one class were indistinguishable and could not be restored. `usePanelAdaptiveSize`
 * also kept its own copy of the class, so a class a command had changed was
 * invisible to the panel until something happened to resize the element.
 *
 * These tests are the focused proof at the three seams that carry the fix: the
 * registry records a real box and publishes it (`sizeBoxOf`, the snapshot, and
 * the `PanelLayoutSnapshot` round-trip), the layout renders that box as a real
 * grid track, and the hook reads the registry instead of a private copy.
 */

import { act, cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { PanelRegistryProvider } from '@/tools/video-editor/runtime/PanelRegistryProvider.tsx';
import { PanelSlotHost } from '@/tools/video-editor/runtime/PanelSlotHost.tsx';
import {
  PANEL_GALLERY,
  PANEL_PREVIEW_MAIN,
  PANEL_PREVIEW_STAGE,
  PANEL_TIMELINE,
  createPanelSlotRegistry,
  type PanelSlotRegistryApi,
} from '@/tools/video-editor/runtime/panelSlotRegistry.ts';
import { createLayoutOperations, type LayoutOperations } from '@/tools/video-editor/runtime/layoutOperations.ts';
import { usePanelAdaptiveSize } from '@/tools/video-editor/runtime/usePanelAdaptiveSize.ts';
import { measurePanelBox } from '@/tools/video-editor/runtime/panelAdaptiveSize.ts';
import { panelSplitRows } from '@/tools/video-editor/components/TimelineEditorShellCore.tsx';

afterEach(() => {
  cleanup();
  document.body.innerHTML = '';
});

function appendSlot(): HTMLDivElement {
  const slot = document.createElement('div');
  document.body.append(slot);
  return slot;
}

/** One live, slotted timeline panel plus the operations over its registry. */
function liveTimeline(): { registry: PanelSlotRegistryApi; operations: LayoutOperations } {
  const registry = createPanelSlotRegistry();
  registry.register(PANEL_TIMELINE);
  registry.slotRef(PANEL_TIMELINE)(appendSlot());
  return { registry, operations: createLayoutOperations(registry) };
}

describe('R1.3 resizePanel records a real box', () => {
  it('publishes the panel\'s own box, and the class follows that box', () => {
    const { registry, operations } = liveTimeline();
    // No recorded box yet: the layout still sizes the panel itself.
    expect(registry.sizeBoxOf(PANEL_TIMELINE)).toBeNull();

    operations.resizePanel(PANEL_TIMELINE, { width: 720, height: 260 });

    // The real dimension, readable by the layout that renders the panel …
    expect(registry.sizeBoxOf(PANEL_TIMELINE)).toEqual({ width: 720, height: 260 });
    expect(registry.getSnapshot().panels
      .find((panel) => panel.panelId === PANEL_TIMELINE)?.sizeBox)
      .toEqual({ width: 720, height: 260 });
    // … and the class derived from it (timeline: 320x120 minimum, 960x240 ideal).
    expect(registry.sizeClassOf(PANEL_TIMELINE)).toBe('compact');
  });

  it('refuses a box the browser could not have produced, keeping the panel\'s own box', () => {
    const { registry, operations } = liveTimeline();
    operations.resizePanel(PANEL_TIMELINE, { width: 640, height: 240 });

    operations.resizePanel(PANEL_TIMELINE, { width: Number.NaN, height: 300 });
    operations.resizePanel(PANEL_TIMELINE, { width: 0, height: 300 });

    // A phantom allocation is a refusal (R1.4), not a zero-sized panel.
    expect(registry.sizeBoxOf(PANEL_TIMELINE)).toEqual({ width: 640, height: 240 });
  });

  it('is inert for a panel that is not live, and never resurrects it', () => {
    const { registry, operations } = liveTimeline();
    operations.resizePanel(PANEL_GALLERY, { width: 640, height: 240 });

    expect(registry.has(PANEL_GALLERY)).toBe(false);
    expect(registry.sizeBoxOf(PANEL_GALLERY)).toBeNull();
  });
});

describe('R1.3 a layout snapshot carries the width, not only the class', () => {
  it('keeps two widths inside one size class apart across capture and restore', () => {
    const registry = createPanelSlotRegistry();
    registry.register(PANEL_PREVIEW_STAGE);
    const operations = createLayoutOperations(registry);

    // Both boxes classify as `expanded` (preview stage: 240x140 min, 640x360 ideal):
    // the class alone cannot tell them apart.
    operations.resizePanel(PANEL_PREVIEW_STAGE, { width: 700, height: 400 });
    expect(registry.sizeClassOf(PANEL_PREVIEW_STAGE)).toBe('expanded');
    const captured = registry.capturePriorLayout();
    expect(captured.entries[0].sizeBox).toEqual({ width: 700, height: 400 });

    operations.resizePanel(PANEL_PREVIEW_STAGE, { width: 1100, height: 700 });
    expect(registry.sizeBoxOf(PANEL_PREVIEW_STAGE)).toEqual({ width: 1100, height: 700 });
    expect(registry.sizeClassOf(PANEL_PREVIEW_STAGE)).toBe('expanded');

    operations.restorePriorLayout();

    // The captured width comes back — a class-only snapshot would report an
    // identical `expanded` for both and restore neither.
    expect(registry.sizeBoxOf(PANEL_PREVIEW_STAGE)).toEqual({ width: 700, height: 400 });
    expect(registry.sizeClassOf(PANEL_PREVIEW_STAGE)).toBe('expanded');
  });

  it('restores a panel that had no recorded box to being sized by the layout', () => {
    const { registry, operations } = liveTimeline();
    operations.resizePanel(PANEL_TIMELINE, { width: 900, height: 300 });

    operations.restorePriorLayout();

    expect(registry.sizeBoxOf(PANEL_TIMELINE)).toBeNull();
  });
});

describe('R1.3 the layout renders a recorded box as a real track', () => {
  it('gives the resized panel its own track, in each grid the shell builds', () => {
    // A recorded timeline box is the timeline's track, in both directions.
    expect(panelSplitRows(false, 'minmax(0,1fr) auto minmax(200px,36%)', null, 420))
      .toBe('minmax(0,1fr) auto 420px');
    expect(panelSplitRows(true, 'minmax(0,1fr) auto auto minmax(200px,36%)', 300, 420))
      .toBe('300px auto auto 420px');
    // A panel nobody resized keeps the divider's own template untouched.
    expect(panelSplitRows(false, 'minmax(0,1fr) auto 320px', null, null))
      .toBe('minmax(0,1fr) auto 320px');
  });

  it('measures the mounted panel\'s own box, so the recorded box is a real one', () => {
    const host = document.createElement('div');
    host.getBoundingClientRect = () => new DOMRect(0, 0, 420, 260);
    expect(measurePanelBox(host)).toEqual({ width: 420, height: 260 });
  });
});

describe('R1.3 usePanelAdaptiveSize reads the registry, not a private copy', () => {
  it('observes a class a command changed', () => {
    const registry = createPanelSlotRegistry();
    registry.register(PANEL_PREVIEW_MAIN);
    registry.slotRef(PANEL_PREVIEW_MAIN)(appendSlot());
    const operations = createLayoutOperations(registry);

    function Probe(): JSX.Element {
      const sizeClass = usePanelAdaptiveSize({ panelId: PANEL_PREVIEW_MAIN, registry });
      return <span data-testid="class">{sizeClass}</span>;
    }

    const { getByTestId } = render(
      <PanelRegistryProvider registry={registry}>
        <PanelSlotHost registry={registry} panelId={PANEL_PREVIEW_MAIN}>
          <Probe />
        </PanelSlotHost>
      </PanelRegistryProvider>,
    );
    // The shell-wide hint, while no box is measurable in jsdom.
    expect(getByTestId('class').textContent).toBe('expanded');

    act(() => {
      // A command, not a resize of the element: nothing observes the container
      // in jsdom, so a hook holding its own state would keep reporting the hint.
      operations.run({ kind: 'resize', panelId: PANEL_PREVIEW_MAIN, box: { width: 100, height: 40 } });
    });

    expect(registry.sizeClassOf(PANEL_PREVIEW_MAIN)).toBe('below-minimum');
    expect(getByTestId('class').textContent).toBe('below-minimum');

    act(() => {
      operations.restorePriorLayout();
    });
    expect(getByTestId('class').textContent).toBe('expanded');
  });

  it('reports the hint for a panel the registry does not hold', () => {
    const registry = createPanelSlotRegistry();
    function Probe(): JSX.Element {
      const sizeClass = usePanelAdaptiveSize({ panelId: PANEL_GALLERY, registry });
      return <span data-testid="class">{sizeClass}</span>;
    }
    const { getByTestId } = render(<Probe />);
    expect(getByTestId('class').textContent).toBe('expanded');
  });
});
