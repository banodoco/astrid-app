/**
 * R1.21 — panel registration truth (Plan 24 `R1.21`; depends on RS1.1, RS1.3,
 * RS1.10, RS1.11, LW-4).
 *
 * A read is not a registration. Reading a panel id the shell never declared
 * creates nothing, notifies nobody and cannot manufacture a live unbound entry;
 * a panel exists because `register` bound it to a declared definition, and it is
 * hosted from that moment on. The state a panel publishes is coherent: `hidden`
 * is true exactly when the lifecycle says `hidden`, and an id with no live entry
 * is `removed`.
 */

import { act, cleanup, render } from '@testing-library/react';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import {
  ASTRID_GALLERY,
  ASTRID_PREVIEW_PLAYER,
  PANEL_BINDING_GALLERY,
  PANEL_BINDING_PREVIEW,
  PANEL_GALLERY,
  PANEL_PREVIEW_MAIN,
  PANEL_TIMELINE,
  createPanelSlotRegistry,
  type PanelSlotRegistryApi,
} from './panelSlotRegistry';
import { PanelSlotHost } from './PanelSlotHost';
import { usePanelSlotFrom } from './PanelRegistryProvider';

afterEach(() => {
  cleanup();
  document.body.innerHTML = '';
});

/** Register the gallery exactly as the production shell does. */
function registerGallery(registry: PanelSlotRegistryApi): void {
  registry.defineComponent(ASTRID_GALLERY);
  registry.register(PANEL_GALLERY, {
    componentId: ASTRID_GALLERY.componentId,
    version: ASTRID_GALLERY.version,
    binding: PANEL_BINDING_GALLERY,
  });
}

function countNotifications(registry: PanelSlotRegistryApi): () => number {
  let count = 0;
  registry.subscribe(() => {
    count += 1;
  });
  return () => count;
}

describe('R1.21 — a read never creates a phantom panel', () => {
  it('reads an undeclared id without creating an entry or notifying anyone', () => {
    const registry = createPanelSlotRegistry();
    const notifications = countNotifications(registry);
    // The three handles `usePanelSlotFrom` reads are inert: no entry, no
    // snapshot, no notification. Only a real slot attach or `register` makes a
    // panel exist.
    const previewRef = registry.previewRef(PANEL_GALLERY);
    const playerContainerRef = registry.playerContainerRef(PANEL_GALLERY);
    registry.slotRef(PANEL_GALLERY);
    expect(registry.panelIds()).toEqual([]);
    expect(registry.has(PANEL_GALLERY)).toBe(false);
    expect(registry.getSnapshot().panels).toEqual([]);
    expect(registry.lifecycleOf(PANEL_GALLERY)).toBe('removed');
    expect(registry.bindingOf(PANEL_GALLERY)).toBeNull();
    // A `hide`, a size hint or a measurement of a panel that does not exist is
    // equally inert.
    registry.hide(PANEL_GALLERY);
    registry.show(PANEL_GALLERY);
    registry.setPanelSizeClass(PANEL_GALLERY, 'compact');
    registry.measurePanelSize(PANEL_GALLERY, { width: 120, height: 90 });
    registry.setLifecycle(PANEL_GALLERY, 'removed');
    registry.movePanel(PANEL_GALLERY);
    expect(registry.has(PANEL_GALLERY)).toBe(false);
    expect(notifications()).toBe(0);

    // The panel that is later registered adopts the handles the read handed out,
    // so a handle's identity is the instance's identity for its whole life.
    registerGallery(registry);
    expect(registry.previewRef(PANEL_GALLERY)).toBe(previewRef);
    expect(registry.playerContainerRef(PANEL_GALLERY)).toBe(playerContainerRef);
  });

  it('publishes correct binding, display state and host on the first publication', () => {
    const registry = createPanelSlotRegistry();
    registry.previewRef(PANEL_GALLERY); // a prior read, before the panel existed
    registerGallery(registry);

    const published = registry.getSnapshot().panels;
    expect(published.map((panel) => panel.panelId)).toEqual([PANEL_GALLERY]);
    expect(published[0].lifecycle).toBe('visible');
    expect(published[0].hidden).toBe(false);
    expect(registry.bindingOf(PANEL_GALLERY)).toBe(PANEL_BINDING_GALLERY);
    expect(registry.definitionFor(PANEL_GALLERY)?.componentId).toBe(ASTRID_GALLERY.componentId);
    expect(registry.instanceOf(PANEL_GALLERY)).not.toBeNull();
    expect(registry.hostNode(PANEL_GALLERY)).not.toBeNull();
  });

  it('a subscriber registered before the first registration sees a bound panel, never an unbound one', () => {
    const registry = createPanelSlotRegistry();
    const seen: { lifecycle: string; bound: boolean }[] = [];
    registry.subscribe(() => {
      const entry = registry.getSnapshot().panels
        .find((panel) => panel.panelId === PANEL_PREVIEW_MAIN);
      seen.push({
        lifecycle: entry?.lifecycle ?? 'none',
        bound: registry.instanceOf(PANEL_PREVIEW_MAIN) !== null,
      });
    });

    registry.previewRef(PANEL_PREVIEW_MAIN); // the read that used to publish first
    registry.register(PANEL_PREVIEW_MAIN, {
      componentId: ASTRID_PREVIEW_PLAYER.componentId,
      version: ASTRID_PREVIEW_PLAYER.version,
      binding: PANEL_BINDING_PREVIEW,
    });

    expect(seen).toEqual([{ lifecycle: 'visible', bound: true }]);
  });
});

describe('R1.21 — published visibility is coherent', () => {
  it('reports hidden exactly when the lifecycle says hidden, and removed when not live', () => {
    const registry = createPanelSlotRegistry();
    registry.register(PANEL_PREVIEW_MAIN);
    registry.register(PANEL_TIMELINE);
    registry.hide(PANEL_TIMELINE);

    for (const panel of registry.getSnapshot().panels) {
      expect(panel.hidden).toBe(panel.lifecycle === 'hidden');
      expect(registry.lifecycleOf(panel.panelId)).toBe(panel.lifecycle);
      expect(registry.isHidden(panel.panelId)).toBe(panel.hidden);
    }
    expect(registry.lifecycleOf(PANEL_TIMELINE)).toBe('hidden');

    registry.show(PANEL_TIMELINE);
    expect(registry.lifecycleOf(PANEL_TIMELINE)).toBe('visible');
    expect(registry.isHidden(PANEL_TIMELINE)).toBe(false);

    // A size hint or a measurement never brings a panel into existence either.
    registry.setPanelSizeClass(PANEL_GALLERY, 'compact');
    registry.measurePanelSize(PANEL_GALLERY, { width: 100, height: 100 });
    expect(registry.has(PANEL_GALLERY)).toBe(false);

    registry.setLifecycle(PANEL_TIMELINE, 'removed');
    expect(registry.lifecycleOf(PANEL_TIMELINE)).toBe('removed');
  });
});

describe('R1.21 — a render reads, and a registration hosts immediately', () => {
  it('renders a panel host whose panel does not exist without notifying, then hosts it on registration', () => {
    const registry = createPanelSlotRegistry();
    const notifications = countNotifications(registry);
    let renders = 0;

    function Probe(): ReactNode {
      renders += 1;
      const slot = usePanelSlotFrom(registry, PANEL_GALLERY);
      return <span data-testid="probe" data-lifecycle={slot?.lifecycle} />;
    }

    const view = render(
      <>
        <Probe />
        <PanelSlotHost registry={registry} panelId={PANEL_GALLERY}>
          <span data-testid="gallery-body" />
        </PanelSlotHost>
      </>,
    );

    // The render only read: no entry, no notification, no portal.
    expect(renders).toBe(1);
    expect(notifications()).toBe(0);
    expect(registry.has(PANEL_GALLERY)).toBe(false);
    expect(view.queryByTestId('gallery-body')).toBeNull();

    act(() => {
      registerGallery(registry);
    });

    // Immediately reactive: the registration re-renders the host, which portals
    // the panel body into the host node `register` materialised.
    expect(renders).toBeGreaterThan(1);
    expect(view.getByTestId('probe').dataset.lifecycle).toBe('visible');
    const host = registry.hostNode(PANEL_GALLERY);
    expect(host?.querySelector('[data-testid="gallery-body"]')).not.toBeNull();
  });
});
