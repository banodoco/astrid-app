/**
 * Panel lifecycle — `visible` displayed, `hidden` (live instance kept) and
 * `removed` (instance destroyed); owner amendment 1 names the two removal
 * states, R1.21 adds the displayed default so the published state and the
 * `hidden` flag always agree (Plan 24 `LW-2` §3; §8.2 file 2).
 *
 * There is no detached/remounted state: a move, a resize, a Full Screen or a
 * dock switch re-parents the one host node, so a mounted player and its state
 * survive.
 */

import { useEffect, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { defineExtension, type AstridExtension } from '@astrid/editor-sdk';
import { ExtensionPanelHost, getPanelKey } from './ExtensionPanelHost';
import { createExtensionLifecycleHost } from './extensionLifecycle';
import { createExtensionContext } from './extensionContextFactory';
import { createPendingWorkRegistry } from './pendingWorkRegistry';
import type { VideoEditorPanelDescriptor } from './extensionSurface';
import {
  PANEL_PREVIEW_MAIN,
  PANEL_TIMELINE,
  createPanelSlotRegistry,
  type PanelLifecycle,
} from './panelSlotRegistry';

afterEach(() => {
  cleanup();
  document.body.innerHTML = '';
});

/** Compile-time proof that the lifecycle union has exactly these three members. */
const LIFECYCLE_MEMBERS = { visible: true, hidden: true, removed: true } as const satisfies Record<PanelLifecycle, true>;

function appendSlot(): HTMLDivElement {
  const slot = document.createElement('div');
  document.body.append(slot);
  return slot;
}

describe('panel lifecycle — hidden vs removed', () => {
  it('exposes exactly three lifecycle members', () => {
    expect(Object.keys(LIFECYCLE_MEMBERS).sort()).toEqual(['hidden', 'removed', 'visible']);
  });

  it('hidden keeps the host node attached and the entry live', () => {
    const registry = createPanelSlotRegistry();
    registry.register(PANEL_PREVIEW_MAIN);
    const host = registry.hostNode(PANEL_PREVIEW_MAIN)!;
    const slot = appendSlot();
    registry.slotRef(PANEL_PREVIEW_MAIN)(slot);
    expect(host.isConnected).toBe(true);

    registry.setLifecycle(PANEL_PREVIEW_MAIN, 'hidden');
    expect(registry.lifecycleOf(PANEL_PREVIEW_MAIN)).toBe('hidden');
    expect(registry.isHidden(PANEL_PREVIEW_MAIN)).toBe(true);
    expect(host.isConnected).toBe(true);
    expect(host.parentNode).toBe(slot);
    expect(registry.has(PANEL_PREVIEW_MAIN)).toBe(true);
  });

  it('removed detaches the host node and drops the entry', () => {
    const registry = createPanelSlotRegistry();
    registry.register(PANEL_PREVIEW_MAIN);
    const host = registry.hostNode(PANEL_PREVIEW_MAIN)!;
    registry.slotRef(PANEL_PREVIEW_MAIN)(appendSlot());
    registry.setLifecycle(PANEL_PREVIEW_MAIN, 'removed');
    expect(host.isConnected).toBe(false);
    expect(registry.has(PANEL_PREVIEW_MAIN)).toBe(false);
    expect(registry.lifecycleOf(PANEL_PREVIEW_MAIN)).toBe('removed');
    expect(registry.panelIds()).not.toContain(PANEL_PREVIEW_MAIN);
  });

  it('a stale slot ref after removal does not resurrect the panel', () => {
    const registry = createPanelSlotRegistry();
    registry.register(PANEL_PREVIEW_MAIN);
    const host = registry.hostNode(PANEL_PREVIEW_MAIN)!;
    const slot = appendSlot();
    const ref = registry.slotRef(PANEL_PREVIEW_MAIN);
    ref(slot);
    registry.setLifecycle(PANEL_PREVIEW_MAIN, 'removed');
    ref(slot);
    expect(slot.contains(host)).toBe(false);
    expect(registry.has(PANEL_PREVIEW_MAIN)).toBe(false);
  });

  it('keeps one instance across a move, a hide and a dock switch', () => {
    const registry = createPanelSlotRegistry();
    registry.register(PANEL_PREVIEW_MAIN);
    const host = registry.hostNode(PANEL_PREVIEW_MAIN)!;
    const dock = appendSlot();
    const compact = appendSlot();
    const ref = registry.slotRef(PANEL_PREVIEW_MAIN);
    ref(dock);
    ref(compact);
    registry.setLifecycle(PANEL_PREVIEW_MAIN, 'hidden');
    registry.slotRef(PANEL_PREVIEW_MAIN)(dock);
    expect(registry.hostNode(PANEL_PREVIEW_MAIN)).toBe(host);
    expect(dock.contains(host)).toBe(true);
    expect(compact.contains(host)).toBe(false);
  });

  it('entry count equals the live-instance count', () => {
    const registry = createPanelSlotRegistry();
    expect(registry.panelIds()).toHaveLength(0);
    registry.register(PANEL_PREVIEW_MAIN);
    registry.register(PANEL_TIMELINE);
    expect(registry.panelIds()).toHaveLength(2);
    registry.setLifecycle(PANEL_TIMELINE, 'removed');
    expect(registry.panelIds()).toEqual([PANEL_PREVIEW_MAIN]);
  });
});

describe('panel lifecycle — the mounted portal subtree', () => {
  it('a re-parent of the host preserves the mounted subtree (same DOM node, one mount)', () => {
    const registry = createPanelSlotRegistry();
    registry.register(PANEL_PREVIEW_MAIN);
    const host = registry.hostNode(PANEL_PREVIEW_MAIN)!;
    const counts = { mounts: 0, unmounts: 0 };

    function Content(): ReactNode {
      useEffect(() => {
        counts.mounts += 1;
        return () => {
          counts.unmounts += 1;
        };
      }, []);
      return <div data-testid="content" />;
    }

    render(createPortal(<Content />, host));
    const content = host.querySelector('[data-testid="content"]')!;
    const from = appendSlot();
    const to = appendSlot();

    registry.slotRef(PANEL_PREVIEW_MAIN)(from);
    expect(from.contains(content)).toBe(true);

    registry.slotRef(PANEL_PREVIEW_MAIN)(to);
    expect(to.contains(content)).toBe(true);
    expect(host.querySelector('[data-testid="content"]')).toBe(content);
    expect(counts).toEqual({ mounts: 1, unmounts: 0 });
  });

  it('hiding then showing does not remount the portal subtree', () => {
    const registry = createPanelSlotRegistry();
    registry.register(PANEL_PREVIEW_MAIN);
    const host = registry.hostNode(PANEL_PREVIEW_MAIN)!;
    registry.slotRef(PANEL_PREVIEW_MAIN)(appendSlot());
    const counts = { mounts: 0, unmounts: 0 };

    function Content(): ReactNode {
      useEffect(() => {
        counts.mounts += 1;
        return () => {
          counts.unmounts += 1;
        };
      }, []);
      return <div data-testid="content" />;
    }

    render(createPortal(<Content />, host));

    // Hide …
    registry.setLifecycle(PANEL_PREVIEW_MAIN, 'hidden');
    expect(registry.isHidden(PANEL_PREVIEW_MAIN)).toBe(true);
    expect(counts).toEqual({ mounts: 1, unmounts: 0 });
    expect(host.isConnected).toBe(true);

    // … then actually show it again (RS1.10): one step, same node, no remount.
    registry.show(PANEL_PREVIEW_MAIN);
    expect(registry.isHidden(PANEL_PREVIEW_MAIN)).toBe(false);
    expect(registry.lifecycleOf(PANEL_PREVIEW_MAIN)).toBe('visible');
    expect(registry.hostNode(PANEL_PREVIEW_MAIN)).toBe(host);
    expect(host.isConnected).toBe(true);
    expect(counts).toEqual({ mounts: 1, unmounts: 0 });
  });
});

describe('panel lifecycle — work in progress', () => {
  function Recording({ registry }: { registry: ReturnType<typeof createPendingWorkRegistry> }): ReactNode {
    useEffect(() => registry.begin('recorder', { status: 'Recording', stop: () => {} }), [registry]);
    return <div data-testid="recording" />;
  }

  it('stays registered with the panel hidden, and ends with the panel when its extension goes away', () => {
    const registry = createPendingWorkRegistry();
    const panel: VideoEditorPanelDescriptor = {
      id: 'recorder', extensionId: 'recorder', placement: 'asset-panel', render: () => <Recording registry={registry} />,
    };
    const key = getPanelKey(panel);
    const view = render(<ExtensionPanelHost panels={[panel]} visiblePanelKeys={new Set([key])} />);
    expect(registry.snapshot().work.map((item) => item.status)).toEqual(['Recording']);

    view.rerender(<ExtensionPanelHost panels={[panel]} visiblePanelKeys={new Set()} />);
    expect(view.container.querySelector('[data-testid="recording"]')).not.toBeNull();
    expect(registry.snapshot().work).toHaveLength(1);

    view.rerender(<ExtensionPanelHost panels={[]} visiblePanelKeys={new Set()} />);
    expect(registry.snapshot().work).toEqual([]);
  });

  it('keeps the registration through the extension\'s own cleanup, then ends it', () => {
    const registry = createPendingWorkRegistry();
    const lifecycle = createExtensionLifecycleHost();
    lifecycle.onLifecycleDisposed((extensionId) => registry.clear(extensionId));
    const seenByCleanup: number[] = [];
    const recorder = defineExtension({
      manifest: { id: 'recorder', version: '1.0.0', label: 'Recorder' } as never,
      activate: (ctx) => {
        ctx.creative.pendingWork.begin({ status: 'Recording', stop: () => {} });
        return { dispose: () => { seenByCleanup.push(registry.snapshot().work.length); } };
      },
    });
    const makeContext = (extension: AstridExtension) => createExtensionContext(extension, {
      pendingWork: {
        report: () => {},
        begin: (work) => registry.begin('recorder', work),
      },
    });
    lifecycle.synchronize([recorder], makeContext);
    expect(registry.snapshot().work).toHaveLength(1);

    lifecycle.synchronize([], makeContext);
    expect(seenByCleanup).toEqual([1]);
    expect(registry.snapshot().work).toEqual([]);
  });
});
