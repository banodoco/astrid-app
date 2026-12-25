// @vitest-environment jsdom
/**
 * LW-3 — the layout operation vocabulary over the App-local panel registry.
 *
 * The card's focused proof: a real timeline/player/inspector keep their live
 * instance, DOM and edits across a move, a resize and a Full Screen, and
 * "show me that full screen" / "put takes A and B side by side" run exactly the
 * operations a human drag runs — one vocabulary (`layoutOperations`), never a
 * second layout model.
 *
 * The first two suites mount the **real** `PanelRegistryProvider` +
 * `PreviewPanelHost` + `useVideoEditorPreviewSurface` with two live panels, the
 * same production tree `panelLifecycleProductionProvider.test.tsx` (RS1.17)
 * mounts; only the leaf player is stubbed at the media boundary. The last suite
 * compares the conversational dispatch with the direct methods call for call.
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
 * The leaf player, stubbed at the media boundary only: a real `<video>`, a real
 * imperative handle and a real local draft, all keyed by the panel's persistent
 * `playerContainerRef`. Everything above it is production code.
 */
const player = vi.hoisted(() => ({
  ids: new WeakMap<object, string>(),
  mounts: {} as Record<string, number>,
  unmounts: {} as Record<string, number>,
  pauses: {} as Record<string, number>,
}));

vi.mock('@/tools/video-editor/components/PreviewPanel/RemotionPreview.tsx', async () => {
  // `vi.mock` factories are hoisted above imports, so React cannot be a static
  // import here; the specifier is fixed, not runtime-selected.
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
  LAYOUT_OPERATION_NAMES,
  createLayoutOperations,
  type LayoutOperations,
} from '@/tools/video-editor/runtime/layoutOperations.ts';
import {
  PANEL_PREVIEW_MAIN,
  PANEL_TIMELINE,
  createPanelSlotRegistry,
  type PanelSlotRegistryApi,
  type PanelSlotSnapshot,
} from '@/tools/video-editor/runtime/panelSlotRegistry.ts';

afterEach(() => {
  cleanup();
  document.body.innerHTML = '';
  vi.restoreAllMocks();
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

/** A mounted, visible two-panel editor: registered, slotted, then rendered. */
function mountTwoPanelEditor(): {
  registry: PanelSlotRegistryApi;
  operations: LayoutOperations;
} {
  const registry = createPanelSlotRegistry();
  registry.register(PANEL_PREVIEW_MAIN);
  registry.register(PANEL_SIDE);
  player.ids.set(registry.playerContainerRef(PANEL_PREVIEW_MAIN), PANEL_PREVIEW_MAIN);
  player.ids.set(registry.playerContainerRef(PANEL_SIDE), PANEL_SIDE);
  registry.slotRef(PANEL_PREVIEW_MAIN)(appendSlot());
  registry.slotRef(PANEL_SIDE)(appendSlot());
  render(<TwoPanelEditor registry={registry} />);
  return { registry, operations: createLayoutOperations(registry) };
}

function playerNode(panelId: string): HTMLElement | null {
  return document.querySelector(`[data-player="${panelId}"]`);
}

function draftNode(panelId: string): HTMLInputElement | null {
  return document.querySelector(`[data-draft="${panelId}"]`);
}

/** The observable layout: order, visibility and size class, per panel. */
function layoutOf(registry: PanelSlotRegistryApi): readonly string[] {
  return registry.getSnapshot().panels.map(
    (panel: PanelSlotSnapshot) => `${panel.panelId}|${panel.hidden ? 'hidden' : 'visible'}|${panel.sizeClass}`,
  );
}

describe('LW-3 move — the same live instance, re-parented', () => {
  it('keeps the instance, its DOM node and its state, and reverses in one step', () => {
    const { registry, operations } = mountTwoPanelEditor();
    const mainInstance = registry.instanceOf(PANEL_PREVIEW_MAIN);
    const sideInstance = registry.instanceOf(PANEL_SIDE);
    const main = playerNode(PANEL_PREVIEW_MAIN)!;
    const side = playerNode(PANEL_SIDE)!;
    fireEvent.change(draftNode(PANEL_PREVIEW_MAIN)!, { target: { value: 'takes A and B side by side' } });
    expect(mainInstance).toBeTruthy();

    const movedSlot = appendSlot();
    act(() => {
      operations.movePanel(PANEL_SIDE, { before: PANEL_PREVIEW_MAIN, slot: movedSlot });
    });

    // Placement changed …
    expect(registry.panelIds()).toEqual([PANEL_SIDE, PANEL_PREVIEW_MAIN]);
    // … by moving the one host node: same player DOM, same local state, no remount.
    expect(movedSlot.contains(side)).toBe(true);
    expect(playerNode(PANEL_SIDE)).toBe(side);
    expect(playerNode(PANEL_PREVIEW_MAIN)).toBe(main);
    expect(draftNode(PANEL_PREVIEW_MAIN)!.value).toBe('takes A and B side by side');
    expect(registry.instanceOf(PANEL_SIDE)).toBe(sideInstance);
    expect(registry.instanceOf(PANEL_PREVIEW_MAIN)).toBe(mainInstance);
    expect(player.mounts).toEqual({ [PANEL_PREVIEW_MAIN]: 1, [PANEL_SIDE]: 1 });
    expect(player.unmounts).toEqual({});

    // The move is reversible in one step, and the reverse is not a remount either.
    act(() => {
      operations.restorePriorLayout();
    });
    expect(registry.panelIds()).toEqual([PANEL_PREVIEW_MAIN, PANEL_SIDE]);
    expect(playerNode(PANEL_PREVIEW_MAIN)).toBe(main);
    expect(playerNode(PANEL_SIDE)).toBe(side);
    expect(draftNode(PANEL_PREVIEW_MAIN)!.value).toBe('takes A and B side by side');
    expect(player.mounts).toEqual({ [PANEL_PREVIEW_MAIN]: 1, [PANEL_SIDE]: 1 });
    expect(player.unmounts).toEqual({});
  });

  it('never resurrects a removed instance', () => {
    const { registry, operations } = mountTwoPanelEditor();

    act(() => {
      registry.setLifecycle(PANEL_SIDE, 'removed');
    });
    act(() => {
      operations.movePanel(PANEL_SIDE, { before: PANEL_PREVIEW_MAIN });
    });

    expect(registry.has(PANEL_SIDE)).toBe(false);
    expect(registry.panelIds()).toEqual([PANEL_PREVIEW_MAIN]);
    expect(player.unmounts[PANEL_SIDE]).toBe(1);
  });
});

describe('LW-3 resize — the same live instance, re-classified', () => {
  it('re-classifies from the panel\'s own container and reverses in one step', () => {
    const { registry, operations } = mountTwoPanelEditor();
    const sideInstance = registry.instanceOf(PANEL_SIDE);
    const side = playerNode(PANEL_SIDE)!;
    fireEvent.change(draftNode(PANEL_SIDE)!, { target: { value: 'unrelated side draft' } });
    const before = registry.sizeClassOf(PANEL_SIDE);

    act(() => {
      operations.resizePanel(PANEL_SIDE, { width: 100, height: 40 });
    });

    expect(registry.sizeClassOf(PANEL_SIDE)).toBe('below-minimum');
    // A resize is not a hide: the panel and its player are untouched.
    expect(registry.isHidden(PANEL_SIDE)).toBe(false);
    expect(playerNode(PANEL_SIDE)).toBe(side);
    expect(draftNode(PANEL_SIDE)!.value).toBe('unrelated side draft');
    expect(registry.instanceOf(PANEL_SIDE)).toBe(sideInstance);
    expect(player.unmounts).toEqual({});

    act(() => {
      operations.restorePriorLayout();
    });
    expect(registry.sizeClassOf(PANEL_SIDE)).toBe(before);
    expect(playerNode(PANEL_SIDE)).toBe(side);
    expect(player.unmounts).toEqual({});
  });
});

describe('LW-3 Full Screen — hide every sibling, restore only what it hid', () => {
  it('hides every sibling without unmounting it, and the exit restores exactly those', () => {
    const { registry, operations } = mountTwoPanelEditor();
    const side = playerNode(PANEL_SIDE)!;
    // A panel another surface owns (no player, never rendered here) is a sibling
    // too: Full Screen hides every sibling, not only the ones this tree renders.
    act(() => {
      registry.hostNode(PANEL_TIMELINE);
    });

    act(() => {
      operations.enterFullScreen(PANEL_PREVIEW_MAIN);
    });

    expect(operations.fullScreenPanelId()).toBe(PANEL_PREVIEW_MAIN);
    expect(registry.isHidden(PANEL_PREVIEW_MAIN)).toBe(false);
    expect(registry.isHidden(PANEL_SIDE)).toBe(true);
    expect(registry.isHidden(PANEL_TIMELINE)).toBe(true);
    // `hidden` keeps the live instance and its DOM: only display is suppressed.
    expect(playerNode(PANEL_SIDE)).toBe(side);
    expect(player.mounts).toEqual({ [PANEL_PREVIEW_MAIN]: 1, [PANEL_SIDE]: 1 });
    expect(player.unmounts).toEqual({});
    // Amendment 7: the sibling that went out of view is the one paused, once.
    expect(player.pauses[PANEL_SIDE]).toBe(1);
    expect(player.pauses[PANEL_PREVIEW_MAIN]).toBeUndefined();

    act(() => {
      operations.exitFullScreen();
    });

    expect(operations.fullScreenPanelId()).toBeNull();
    expect(registry.isHidden(PANEL_SIDE)).toBe(false);
    expect(registry.isHidden(PANEL_TIMELINE)).toBe(false);
    expect(playerNode(PANEL_SIDE)).toBe(side);
    expect(player.unmounts).toEqual({});
  });

  it('leaves a panel the user had hidden hidden, and never resurrects a removed one', () => {
    const { registry, operations } = mountTwoPanelEditor();

    // The user hid the sibling before Full Screen ever ran.
    act(() => {
      registry.hide(PANEL_SIDE);
    });
    act(() => {
      operations.enterFullScreen(PANEL_PREVIEW_MAIN);
    });
    act(() => {
      operations.exitFullScreen();
    });
    expect(registry.isHidden(PANEL_SIDE)).toBe(true);
    expect(registry.isHidden(PANEL_PREVIEW_MAIN)).toBe(false);

    // The sibling is removed while the panel is full screen.
    act(() => {
      operations.enterFullScreen(PANEL_PREVIEW_MAIN);
    });
    act(() => {
      registry.setLifecycle(PANEL_SIDE, 'removed');
    });
    expect(player.unmounts[PANEL_SIDE]).toBe(1);
    act(() => {
      operations.exitFullScreen();
    });
    expect(registry.has(PANEL_SIDE)).toBe(false);
    expect(playerNode(PANEL_SIDE)).toBeNull();
    expect(registry.isHidden(PANEL_PREVIEW_MAIN)).toBe(false);
    expect(playerNode(PANEL_PREVIEW_MAIN)).toBeTruthy();
  });

  it('switching the target leaves the first panel instead of stacking a baseline', () => {
    const { registry, operations } = mountTwoPanelEditor();

    act(() => {
      operations.enterFullScreen(PANEL_PREVIEW_MAIN);
    });
    act(() => {
      operations.enterFullScreen(PANEL_SIDE);
    });
    expect(operations.fullScreenPanelId()).toBe(PANEL_SIDE);
    expect(registry.isHidden(PANEL_PREVIEW_MAIN)).toBe(true);
    expect(registry.isHidden(PANEL_SIDE)).toBe(false);

    act(() => {
      operations.exitFullScreen();
    });
    // The baseline restored is the one in force before the first call, not a
    // capture taken while the other panel was already full screen.
    expect(registry.isHidden(PANEL_PREVIEW_MAIN)).toBe(false);
    expect(registry.isHidden(PANEL_SIDE)).toBe(false);
  });
});

describe('LW-3 restore prior layout — App-local, one step, stackless', () => {
  it('is inert when nothing changed', () => {
    const { registry, operations } = mountTwoPanelEditor();
    const before = layoutOf(registry);

    act(() => {
      operations.restorePriorLayout();
    });

    expect(layoutOf(registry)).toEqual(before);
    expect(registry.panelIds()).toEqual([PANEL_PREVIEW_MAIN, PANEL_SIDE]);
    expect(operations.fullScreenPanelId()).toBeNull();
  });

  it('is one step: a later change is not undone by replaying it', () => {
    const { registry, operations } = mountTwoPanelEditor();

    act(() => {
      operations.enterFullScreen(PANEL_PREVIEW_MAIN);
    });
    act(() => {
      operations.restorePriorLayout(); // Esc, which also leaves Full Screen.
    });
    expect(operations.fullScreenPanelId()).toBeNull();
    expect(registry.isHidden(PANEL_SIDE)).toBe(false);

    act(() => {
      registry.hide(PANEL_SIDE);
    });
    act(() => {
      operations.restorePriorLayout();
    });
    // The snapshot was consumed by the first restore, so it cannot undo this.
    expect(registry.isHidden(PANEL_SIDE)).toBe(true);
  });
});

/**
 * Record every registry primitive an operation reaches for, so the
 * conversational dispatch can be compared with the direct methods call for call.
 */
function recordingRegistry(calls: string[]): PanelSlotRegistryApi {
  const registry = createPanelSlotRegistry();
  return new Proxy(registry, {
    get(target, property, receiver) {
      const value = Reflect.get(target, property, receiver) as unknown;
      if (typeof value !== 'function') return value;
      return (...args: unknown[]) => {
        const first = typeof args[0] === 'string' ? `:${args[0]}` : '';
        calls.push(`${String(property)}${first}`);
        return (value as (...innerArgs: unknown[]) => unknown).apply(target, args);
      };
    },
  });
}

describe('LW-3 conversational commands run the operations a human drag runs', () => {
  it('exposes the whole vocabulary, and "show me that full screen" is the drag path', () => {
    const dragCalls: string[] = [];
    const dragRegistry = recordingRegistry(dragCalls);
    dragRegistry.register(PANEL_PREVIEW_MAIN);
    dragRegistry.register(PANEL_SIDE);
    const drag = createLayoutOperations(dragRegistry);

    const talkCalls: string[] = [];
    const talkRegistry = recordingRegistry(talkCalls);
    talkRegistry.register(PANEL_PREVIEW_MAIN);
    talkRegistry.register(PANEL_SIDE);
    const talk = createLayoutOperations(talkRegistry);

    // The human drag path.
    drag.enterFullScreen(PANEL_PREVIEW_MAIN);
    drag.exitFullScreen();
    // The conversational path.
    talk.run({ kind: 'full-screen', panelId: PANEL_PREVIEW_MAIN });
    talk.run({ kind: 'exit-full-screen' });

    expect(talkCalls).toEqual(dragCalls);
    expect(layoutOf(talkRegistry)).toEqual(layoutOf(dragRegistry));
    expect(dragCalls).toContain('capturePriorLayout');
    expect(dragCalls).toContain(`hide:${PANEL_SIDE}`);
    expect(dragCalls).toContain('restorePriorLayout');
    expect(LAYOUT_OPERATION_NAMES).toContain('enterFullScreen');
  });

  it('"put takes A and B side by side" leaves Full Screen and shows both', () => {
    const { registry, operations } = mountTwoPanelEditor();

    act(() => {
      operations.run({ kind: 'full-screen', panelId: PANEL_PREVIEW_MAIN });
    });
    expect(registry.isHidden(PANEL_SIDE)).toBe(true);

    act(() => {
      operations.run({ kind: 'side-by-side', panelIds: [PANEL_PREVIEW_MAIN, PANEL_SIDE] });
    });

    expect(operations.fullScreenPanelId()).toBeNull();
    expect(registry.isHidden(PANEL_PREVIEW_MAIN)).toBe(false);
    expect(registry.isHidden(PANEL_SIDE)).toBe(false);
    expect(playerNode(PANEL_PREVIEW_MAIN)).toBeTruthy();
    expect(player.unmounts).toEqual({});

    const talkCalls: string[] = [];
    const talkRegistry = recordingRegistry(talkCalls);
    talkRegistry.register(PANEL_PREVIEW_MAIN);
    talkRegistry.register(PANEL_SIDE);
    const talk = createLayoutOperations(talkRegistry);
    talk.run({ kind: 'side-by-side', panelIds: [PANEL_PREVIEW_MAIN, PANEL_SIDE] });

    const dragCalls: string[] = [];
    const dragRegistry = recordingRegistry(dragCalls);
    dragRegistry.register(PANEL_PREVIEW_MAIN);
    dragRegistry.register(PANEL_SIDE);
    const drag = createLayoutOperations(dragRegistry);
    drag.showPanels([PANEL_PREVIEW_MAIN, PANEL_SIDE]);

    expect(talkCalls).toEqual(dragCalls);
    expect(layoutOf(talkRegistry)).toEqual(layoutOf(dragRegistry));
  });

  it('the move and resize commands are the same operations as the drag paths', () => {
    const talkCalls: string[] = [];
    const talkRegistry = recordingRegistry(talkCalls);
    talkRegistry.register(PANEL_PREVIEW_MAIN);
    talkRegistry.register(PANEL_SIDE);
    const talk = createLayoutOperations(talkRegistry);

    const dragCalls: string[] = [];
    const dragRegistry = recordingRegistry(dragCalls);
    dragRegistry.register(PANEL_PREVIEW_MAIN);
    dragRegistry.register(PANEL_SIDE);
    const drag = createLayoutOperations(dragRegistry);

    talk.run({ kind: 'move', panelId: PANEL_SIDE, before: PANEL_PREVIEW_MAIN });
    talk.run({ kind: 'resize', panelId: PANEL_SIDE, box: { width: 900, height: 700 } });
    drag.movePanel(PANEL_SIDE, { before: PANEL_PREVIEW_MAIN });
    drag.resizePanel(PANEL_SIDE, { width: 900, height: 700 });

    expect(talkCalls).toEqual(dragCalls);
    expect(layoutOf(talkRegistry)).toEqual(layoutOf(dragRegistry));
    expect(talkRegistry.panelIds()).toEqual([PANEL_SIDE, PANEL_PREVIEW_MAIN]);
    expect(talkRegistry.sizeClassOf(PANEL_SIDE)).toBe('expanded');
  });
});

describe('Full Screen focuses the panel it shows (LW-4 auto-solo seam)', () => {
  it('notifies onFocusPanel when a panel is taken Full Screen, directly and through the vocabulary', () => {
    const registry = createPanelSlotRegistry();
    registry.register(PANEL_PREVIEW_MAIN);
    registry.register(PANEL_SIDE);
    const focused: string[] = [];
    const operations = createLayoutOperations(registry, (panelId) => focused.push(panelId));

    operations.enterFullScreen(PANEL_SIDE);
    expect(focused).toEqual([PANEL_SIDE]);

    operations.exitFullScreen();
    operations.run({ kind: 'full-screen', panelId: PANEL_PREVIEW_MAIN });
    expect(focused).toEqual([PANEL_SIDE, PANEL_PREVIEW_MAIN]);
  });
});

describe('LW-3 saved layouts — the same vocabulary, and Full Screen', () => {
  it('applying a named layout leaves Full Screen, restores visibility and stays truthful (R1.6)', () => {
    const { registry, operations } = mountTwoPanelEditor();

    operations.saveLayout('review'); // both panels visible: the named layout
    act(() => {
      operations.enterFullScreen(PANEL_PREVIEW_MAIN);
    });
    expect(operations.fullScreenPanelId()).toBe(PANEL_PREVIEW_MAIN);
    expect(registry.isHidden(PANEL_SIDE)).toBe(true);

    act(() => {
      operations.applySavedLayout('review');
    });

    // The saved visibility wins, and no full-screen panel is reported after.
    expect(operations.fullScreenPanelId()).toBeNull();
    expect(registry.isHidden(PANEL_PREVIEW_MAIN)).toBe(false);
    expect(registry.isHidden(PANEL_SIDE)).toBe(false);
  });
});
