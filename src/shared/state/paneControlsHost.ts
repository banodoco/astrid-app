import { useSyncExternalStore } from 'react';

/**
 * Whether the page on screen hosts the app panes' entry points itself.
 *
 * The app's pane-control tabs (`PaneControlTab`: the Tasks/chat rail at the
 * right edge, the gallery pair at the bottom) float over whatever the page
 * draws. A page whose own layout carries those entry points (the video editor
 * on a phone, whose bottom bar opens chat and the gallery) acquires this while
 * it is mounted, and the floating tabs step aside. The page opens the panes
 * with the `openAgentComposer` and `openGenerationsPane` app events. While it
 * is hosted, every pane is transient on any device: it never locks or pushes the
 * page, it draws a backdrop, and a tap outside closes it (`useSlidingPane`,
 * `usePaneLockPolicyState`, `LayoutMainContent`).
 *
 * The gallery pane itself is a second, narrower flag on the same machinery
 * (`acquireGalleryPaneHost`, Plan 24 `LW-4`): while the video editor's registry
 * holds its gallery panel, the app shell's floating mount steps aside and the
 * gallery exists once, still driven by the one `panesStore`. The flag lives
 * exactly as long as that panel does — `removed` releases it, so the app's
 * floating mount comes back instead of the page being left without a gallery.
 */
type Listener = () => void;

interface HostedPaneFlag {
  /** The hosting page holds this; call the returned function to release it. */
  acquire(): () => void;
  /** Stable subscribe/snapshot pair for `useSyncExternalStore`. */
  readonly subscribe: (listener: Listener) => () => void;
  readonly getSnapshot: () => boolean;
}

function createHostedPaneFlag(): HostedPaneFlag {
  let count = 0;
  const listeners = new Set<Listener>();
  return {
    acquire() {
      count += 1;
      listeners.forEach((listener) => listener());
      let released = false;
      return () => {
        if (released) return;
        released = true;
        count = Math.max(0, count - 1);
        listeners.forEach((listener) => listener());
      };
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    getSnapshot: () => count > 0,
  };
}

const paneControlsHost = createHostedPaneFlag();
const galleryPaneHost = createHostedPaneFlag();

/** Marks the pane entry points as hosted by the page; call the returned function to release. */
export function acquirePaneControlsHost(): () => void {
  return paneControlsHost.acquire();
}

export function usePaneControlsHosted(): boolean {
  return useSyncExternalStore(paneControlsHost.subscribe, paneControlsHost.getSnapshot, paneControlsHost.getSnapshot);
}

/** Marks the gallery pane as hosted by the page; call the returned function to release. */
export function acquireGalleryPaneHost(): () => void {
  return galleryPaneHost.acquire();
}

export function useGalleryPaneHosted(): boolean {
  return useSyncExternalStore(galleryPaneHost.subscribe, galleryPaneHost.getSnapshot, galleryPaneHost.getSnapshot);
}
