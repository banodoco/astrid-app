/**
 * R1.7 — the panel host applies the panel's own visibility (Plan 24 `R1.7`;
 * depends on RS1.9, RS1.10, RS1.12, LW-3).
 *
 * `PanelSlotHost` hosted a panel that the registry reported `hidden` and left
 * it on screen: the shell's four panels never honoured the registry's ordinary
 * visibility, so entering Full Screen hid them in the registry and changed
 * nothing a creator could see. `hidden` is a display fact — the instance, its
 * node, its frame and its local state all stay — and `removed` is the state
 * that ends the portal. These tests pin that, and the last block drives the
 * real Full Screen operation over the primitive so the two cannot drift apart.
 */

import { act, cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { createPanelSlotRegistry, type PanelSlotRegistryApi } from './panelSlotRegistry';
import { PanelSlotHost } from './PanelSlotHost';
import { createLayoutOperations } from './layoutOperations';

const P = 'preview:p';
const Q = 'preview:q';
const R = 'preview:r';

afterEach(() => {
  cleanup();
  document.body.innerHTML = '';
});

function hostOf(registry: PanelSlotRegistryApi, panelId: string): HTMLDivElement {
  const host = registry.hostNode(panelId);
  if (!host) throw new Error(`no host node for ${panelId}`);
  return host;
}

/** A panel with a piece of local state nobody may lose across a hide. */
function panelMarkup(): React.ReactNode {
  return (
    <div data-testid="panel">
      <input data-testid="draft" defaultValue="half-written" />
    </div>
  );
}

describe('PanelSlotHost applies the panel visibility the registry reports (R1.7)', () => {
  it('suppresses the display of a hidden panel and keeps its subtree mounted', () => {
    const registry = createPanelSlotRegistry();
    registry.register(P);
    const view = render(
      <PanelSlotHost registry={registry} panelId={P}>{panelMarkup()}</PanelSlotHost>,
    );

    const host = hostOf(registry, P);
    expect(host.querySelector('[data-testid="panel"]')).not.toBeNull();
    const mountedBefore = host.querySelector('[data-testid="draft"]');
    expect(host.style.display).not.toBe('none');

    act(() => registry.setLifecycle(P, 'hidden'));

    // Not displayed, still live: the same node, the same local state.
    expect(host.style.display).toBe('none');
    expect(host.querySelector('[data-testid="draft"]')).toBe(mountedBefore);
    expect((host.querySelector('[data-testid="draft"]') as HTMLInputElement).value).toBe('half-written');

    act(() => registry.setLifecycle(P, 'visible'));
    expect(host.style.display).not.toBe('none');
    expect(host.querySelector('[data-testid="draft"]')).toBe(mountedBefore);

    view.unmount();
  });

  it('ends the portal when the panel is removed', () => {
    const registry = createPanelSlotRegistry();
    registry.register(P);
    render(<PanelSlotHost registry={registry} panelId={P}>{panelMarkup()}</PanelSlotHost>);
    const host = hostOf(registry, P);
    expect(host.querySelector('[data-testid="panel"]')).not.toBeNull();

    act(() => registry.setLifecycle(P, 'removed'));
    expect(host.querySelector('[data-testid="panel"]')).toBeNull();
  });

  it('hosts nothing for an id the shell never registered', () => {
    const registry = createPanelSlotRegistry();
    render(<PanelSlotHost registry={registry} panelId={P}>{panelMarkup()}</PanelSlotHost>);
    expect(registry.has(P)).toBe(false);
    expect(document.querySelector('[data-testid="panel"]')).toBeNull();
  });
});

describe('Full Screen over real panels hides what it claims to hide (R1.7)', () => {
  it('hides every sibling on entry and restores exactly those it hid on exit', () => {
    const registry = createPanelSlotRegistry();
    for (const id of [P, Q, R]) registry.register(id);
    registry.setLifecycle(R, 'hidden'); // the user had already hidden R
    const hosts: Record<string, HTMLDivElement> = {
      [P]: hostOf(registry, P),
      [Q]: hostOf(registry, Q),
      [R]: hostOf(registry, R),
    };
    render(
      <>
        <PanelSlotHost registry={registry} panelId={P}>{panelMarkup()}</PanelSlotHost>
        <PanelSlotHost registry={registry} panelId={Q}>{panelMarkup()}</PanelSlotHost>
        <PanelSlotHost registry={registry} panelId={R}>{panelMarkup()}</PanelSlotHost>
      </>,
    );
    const operations = createLayoutOperations(registry);

    act(() => operations.enterFullScreen(P));
    expect(hosts[P].style.display).not.toBe('none');
    expect(hosts[Q].style.display).toBe('none');
    expect(hosts[R].style.display).toBe('none');

    act(() => operations.exitFullScreen());
    expect(hosts[P].style.display).not.toBe('none');
    expect(hosts[Q].style.display).not.toBe('none');
    // Only the siblings the call hid come back: R stays as the user left it.
    expect(hosts[R].style.display).toBe('none');
  });
});
