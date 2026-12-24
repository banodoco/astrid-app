// @vitest-environment jsdom
/**
 * RS1.17 — the integrated production-provider lifecycle proof.
 *
 * The LW-2 focused proof (`previewPlayerSurfaceOwnership.test.tsx`,
 * `panelLifecycle.test.tsx`) drives the registry directly and swaps the surface
 * hook for a stub, so it only shows the primitives agree with themselves. This
 * suite mounts the **real** `PanelRegistryProvider` + `PreviewPanelHost` +
 * `useVideoEditorPreviewSurface` for two live panels and observes what the
 * review found unproven: two independent per-player mount/unmount lives, pause
 * on `hidden`, draft state retained across a move and a hide, and an integrated
 * removal through the provider that unmounts exactly one player and releases its
 * state — never a detached node inspected by hand.
 *
 * Only the leaf player is stubbed, at the media boundary (a real `<video>` and a
 * real imperative handle). Decoder, gesture and audio survival need a browser;
 * the card records those on the installed-browser run rather than treating DOM
 * identity as that proof.
 */

import type { ChangeEvent, Ref } from 'react';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const PANEL_SIDE = 'preview:side';

/** A real resolved config, so the real surface hook resolves a portal. */
const store = vi.hoisted(() => ({
  resolvedConfig: {
    output: { fps: 30, resolution: '1280x720' },
    clips: [{ id: 'clip-1', at: 0, from: 0, to: 1 }],
    registry: {},
  },
}));

vi.mock('@/tools/video-editor/hooks/timelineStore.ts', () => ({
  useTimelineDataSelector: (select: (value: unknown) => unknown) =>
    select({ resolvedConfig: store.resolvedConfig, data: { rows: [], meta: {} } }),
  useTimelineChromeSelector: (select: (value: unknown) => unknown) => select({ saveStatus: 'saved' }),
  useTimelinePlaybackSelector: (select: (value: unknown) => unknown) =>
    select({ currentTime: 0, onPreviewTimeUpdate: () => {} }),
  useTimelineStoreApiSafe: () => null,
  useSafeTimelineStoreValue: () => null,
}));

/**
 * The leaf player, stubbed at the media boundary only: a real `<video>` and a
 * real imperative handle, keyed by the panel's persistent `playerContainerRef`.
 * The registry, provider, host and surface hook above it are production modules.
 */
const player = vi.hoisted(() => ({
  ids: new WeakMap<object, string>(),
  mounts: {} as Record<string, number>,
  unmounts: {} as Record<string, number>,
  pauses: {} as Record<string, number>,
}));

vi.mock('@/tools/video-editor/components/PreviewPanel/RemotionPreview.tsx', async () => {
  // `vi.mock` factories are hoisted above imports, so this module cannot be a
  // static import; the specifier is fixed, not runtime-selected.
  const React = await import('react');
  const RemotionPreview = React.forwardRef(function RemotionPreview(
    props: { playerContainerRef?: { current: HTMLDivElement | null } },
    ref: Ref<unknown>,
  ) {
    const panelId = (props.playerContainerRef && player.ids.get(props.playerContainerRef)) ?? 'unknown';
    const [draft, setDraft] = React.useState('');
    const videoRef = React.useRef<HTMLVideoElement | null>(null);
    React.useEffect(() => {
      player.mounts[panelId] = (player.mounts[panelId] ?? 0) + 1;
      return () => {
        player.unmounts[panelId] = (player.unmounts[panelId] ?? 0) + 1;
      };
    }, [panelId]);
    React.useImperativeHandle(ref, () => ({
      seek: () => {},
      play: () => {},
      pause: () => {
        player.pauses[panelId] = (player.pauses[panelId] ?? 0) + 1;
        videoRef.current?.pause();
      },
      togglePlayPause: () => {},
      toggleFullscreen: () => {},
      getCurrentTime: () => 0,
      isPlaying: false,
    }), [panelId]);
    return React.createElement(
      'div',
      { 'data-player': panelId },
      React.createElement('video', { ref: videoRef, 'data-video': panelId }),
      React.createElement('input', {
        'data-draft': panelId,
        value: draft,
        onChange: (event: ChangeEvent<HTMLInputElement>) => setDraft(event.target.value),
      }),
    );
  });
  return { RemotionPreview };
});

// Imported after the mocks so the production modules pick them up.
import { PanelRegistryProvider } from '@/tools/video-editor/runtime/PanelRegistryProvider.tsx';
import { PreviewPanelHost } from '@/tools/video-editor/runtime/PreviewPanelHost.tsx';
import {
  PANEL_PREVIEW_MAIN,
  createPanelSlotRegistry,
  type PanelSlotRegistryApi,
} from '@/tools/video-editor/runtime/panelSlotRegistry.ts';

afterEach(() => {
  cleanup();
  document.body.innerHTML = '';
  player.mounts = {};
  player.unmounts = {};
  player.pauses = {};
});

function appendSlot(): HTMLDivElement {
  const slot = document.createElement('div');
  document.body.append(slot);
  return slot;
}

/** The two-panel production tree: one provider, two hosts, two live players. */
function TwoPanelEditor({ registry }: { registry: PanelSlotRegistryApi }) {
  return (
    <PanelRegistryProvider registry={registry}>
      <PreviewPanelHost panelId={PANEL_PREVIEW_MAIN} />
      <PreviewPanelHost panelId={PANEL_SIDE} />
    </PanelRegistryProvider>
  );
}

/** A mounted, visible two-panel editor: pre-attach the slots, then render. */
function mountTwoPanelEditor() {
  const registry = createPanelSlotRegistry();
  player.ids.set(registry.playerContainerRef(PANEL_PREVIEW_MAIN), PANEL_PREVIEW_MAIN);
  player.ids.set(registry.playerContainerRef(PANEL_SIDE), PANEL_SIDE);
  registry.slotRef(PANEL_PREVIEW_MAIN)(appendSlot());
  registry.slotRef(PANEL_SIDE)(appendSlot());
  const view = render(<TwoPanelEditor registry={registry} />);
  return { registry, view };
}

function playerNode(panelId: string): HTMLElement | null {
  return document.querySelector(`[data-player="${panelId}"]`);
}

function draftNode(panelId: string): HTMLInputElement | null {
  return document.querySelector(`[data-draft="${panelId}"]`);
}

describe('RS1.17 — two live players through the production provider', () => {
  it('mounts one independent player per panel, each in its own host node', () => {
    const { registry } = mountTwoPanelEditor();

    expect(player.mounts).toEqual({ [PANEL_PREVIEW_MAIN]: 1, [PANEL_SIDE]: 1 });
    const main = playerNode(PANEL_PREVIEW_MAIN)!;
    const side = playerNode(PANEL_SIDE)!;
    expect(main).toBeTruthy();
    expect(side).toBeTruthy();
    expect(main).not.toBe(side);
    // Each player renders inside its own registry host node, not a shared one.
    expect(registry.hostNode(PANEL_PREVIEW_MAIN)!.contains(main)).toBe(true);
    expect(registry.hostNode(PANEL_SIDE)!.contains(side)).toBe(true);
    expect(registry.hostNode(PANEL_PREVIEW_MAIN)).not.toBe(registry.hostNode(PANEL_SIDE));
  });

  it('a layout move of one panel re-parents its node and leaves the other untouched', () => {
    const { registry } = mountTwoPanelEditor();
    const main = playerNode(PANEL_PREVIEW_MAIN)!;
    const side = playerNode(PANEL_SIDE)!;

    const movedSlot = appendSlot();
    act(() => {
      registry.slotRef(PANEL_PREVIEW_MAIN)(movedSlot);
    });

    // Same DOM node, moved — no React remount of either player.
    expect(movedSlot.contains(main)).toBe(true);
    expect(playerNode(PANEL_PREVIEW_MAIN)).toBe(main);
    expect(playerNode(PANEL_SIDE)).toBe(side);
    expect(player.mounts).toEqual({ [PANEL_PREVIEW_MAIN]: 1, [PANEL_SIDE]: 1 });
    expect(player.unmounts).toEqual({});
  });

  it('retains each player\'s draft across a move and a hide, and pauses the hidden one', () => {
    const { registry } = mountTwoPanelEditor();
    const main = playerNode(PANEL_PREVIEW_MAIN)!;
    const mainDraft = draftNode(PANEL_PREVIEW_MAIN)!;
    const sideDraft = draftNode(PANEL_SIDE)!;

    fireEvent.change(mainDraft, { target: { value: 'takes A and B side by side' } });
    fireEvent.change(sideDraft, { target: { value: 'unrelated side draft' } });
    expect(draftNode(PANEL_PREVIEW_MAIN)!.value).toBe('takes A and B side by side');

    act(() => {
      registry.slotRef(PANEL_PREVIEW_MAIN)(appendSlot());
      registry.hide(PANEL_PREVIEW_MAIN);
    });

    // The same node, the same local state: the hide and the move kept the
    // mounted instance instead of destroying and rebuilding it.
    expect(playerNode(PANEL_PREVIEW_MAIN)).toBe(main);
    expect(draftNode(PANEL_PREVIEW_MAIN)!.value).toBe('takes A and B side by side');
    expect(registry.isHidden(PANEL_PREVIEW_MAIN)).toBe(true);
    // Amendment 7 — the hidden player is paused exactly once and mounts nothing new.
    expect(player.pauses[PANEL_PREVIEW_MAIN]).toBe(1);
    // The other player is untouched and never paused.
    expect(draftNode(PANEL_SIDE)!.value).toBe('unrelated side draft');
    expect(player.pauses[PANEL_SIDE]).toBeUndefined();
    expect(player.unmounts).toEqual({});

    // Showing again, in one step, keeps the same node and draft and mounts nothing.
    act(() => {
      registry.show(PANEL_PREVIEW_MAIN);
    });
    expect(registry.isHidden(PANEL_PREVIEW_MAIN)).toBe(false);
    expect(playerNode(PANEL_PREVIEW_MAIN)).toBe(main);
    expect(player.mounts).toEqual({ [PANEL_PREVIEW_MAIN]: 1, [PANEL_SIDE]: 1 });
  });

  it('an integrated removal unmounts exactly that player and drops its entry', () => {
    const { registry } = mountTwoPanelEditor();
    const side = playerNode(PANEL_SIDE)!;

    act(() => {
      registry.setLifecycle(PANEL_PREVIEW_MAIN, 'removed');
    });

    // The removed player is gone — a real unmount, not a detached node left behind.
    expect(player.unmounts[PANEL_PREVIEW_MAIN]).toBe(1);
    expect(playerNode(PANEL_PREVIEW_MAIN)).toBeNull();
    expect(registry.has(PANEL_PREVIEW_MAIN)).toBe(false);
    expect(registry.hostNode(PANEL_PREVIEW_MAIN)).toBeNull();

    // The sibling player is untouched, mounted and never unmounted.
    expect(playerNode(PANEL_SIDE)).toBe(side);
    expect(player.unmounts[PANEL_SIDE]).toBeUndefined();
    expect(player.mounts[PANEL_SIDE]).toBe(1);
  });

  it('a stale slot after removal never resurrects the player', () => {
    const { registry } = mountTwoPanelEditor();
    const staleSlot = appendSlot();

    act(() => {
      registry.setLifecycle(PANEL_PREVIEW_MAIN, 'removed');
    });
    act(() => {
      registry.slotRef(PANEL_PREVIEW_MAIN)(staleSlot);
    });

    expect(playerNode(PANEL_PREVIEW_MAIN)).toBeNull();
    expect(registry.has(PANEL_PREVIEW_MAIN)).toBe(false);
    expect(player.unmounts[PANEL_PREVIEW_MAIN]).toBe(1);
  });

  it('a fresh registration after removal brings a new, single player instance', () => {
    const { registry } = mountTwoPanelEditor();

    act(() => {
      registry.setLifecycle(PANEL_PREVIEW_MAIN, 'removed');
    });
    act(() => {
      registry.register(PANEL_PREVIEW_MAIN);
      // A replacement instance owns a fresh per-panel handle object.
      player.ids.set(registry.playerContainerRef(PANEL_PREVIEW_MAIN), PANEL_PREVIEW_MAIN);
      registry.hostNode(PANEL_PREVIEW_MAIN);
      registry.slotRef(PANEL_PREVIEW_MAIN)(appendSlot());
    });

    expect(playerNode(PANEL_PREVIEW_MAIN)).toBeTruthy();
    // One mount on the replacement, one unmount on the destroyed original.
    expect(player.mounts[PANEL_PREVIEW_MAIN]).toBe(2);
    expect(player.unmounts[PANEL_PREVIEW_MAIN]).toBe(1);
    expect(registry.has(PANEL_PREVIEW_MAIN)).toBe(true);
  });
});
