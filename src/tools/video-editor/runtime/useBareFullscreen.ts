import { useCallback, useEffect, useRef, useState } from 'react';

/**
 * The bare full screen a panel can ask for: the whole window, no title bar, and the browser's own
 * full screen on top so its bars go too.
 *
 * Which panel is bare and where it came from is kept here; which panel is full screen at all stays
 * with whoever owns the full-screen key, so ordinary full screen is exactly what it was. The
 * browser's full screen is a request, never a requirement: when it is refused the window is still
 * covered. When it ends by any route the browser has (Escape, its own control) bare ends with it,
 * back to where it began. Nothing here touches a panel's own state, so whatever the panel was
 * doing, a take under way included, carries on.
 */
export interface BareState {
  readonly key: string;
  /** What bare returns to when it ends. */
  readonly from: 'sidebar' | 'fullscreen';
}

export interface BareFullscreen {
  /** The panel that is bare now, or null. */
  readonly bareKey: string | null;
  /** Go bare. Runs the browser's request first, so call it straight from the click. */
  readonly enterBare: (key: string, from: BareState['from']) => void;
  /** Leave bare for where it began; the browser's full screen is closed too. */
  readonly leaveBare: () => void;
  /** Drop bare without returning anywhere, for a caller that is moving to something else. */
  readonly dropBare: () => void;
}

export function useBareFullscreen(activeKey: string | null, setKey: (key: string | null) => void): BareFullscreen {
  const [bare, setBare] = useState<BareState | null>(null);
  const bareRef = useRef<BareState | null>(null);
  const setKeyRef = useRef(setKey);
  setKeyRef.current = setKey;
  /** True once the browser's full screen is up because this asked for it. */
  const native = useRef(false);
  /** True once the owner of the full-screen key has shown the panel that asked, so a slower owner is not mistaken for a refusal. */
  const shown = useRef(false);

  const exitNative = useCallback(() => {
    native.current = false;
    if (typeof document.exitFullscreen === 'function' && document.fullscreenElement) {
      void Promise.resolve(document.exitFullscreen()).catch(() => undefined);
    }
  }, []);

  const set = useCallback((next: BareState | null) => {
    bareRef.current = next;
    shown.current = false;
    setBare(next);
  }, []);

  const dropBare = useCallback(() => {
    if (bareRef.current === null) return;
    set(null);
    exitNative();
  }, [set, exitNative]);

  const leaveBare = useCallback(() => {
    const current = bareRef.current;
    if (current === null) return;
    set(null);
    exitNative();
    if (current.from === 'sidebar') setKeyRef.current(null);
  }, [set, exitNative]);

  const enterBare = useCallback(
    (key: string, from: BareState['from']) => {
      // Before anything else, and not after an await: the browser grants its full screen only to
      // the click that is still being handled.
      const root = document.documentElement;
      if (!document.fullscreenElement && typeof root.requestFullscreen === 'function') {
        try {
          void Promise.resolve(root.requestFullscreen()).then(
            () => {
              // Left again before the browser answered: give it back.
              if (bareRef.current === null) exitNative();
              else native.current = true;
            },
            () => undefined,
          );
        } catch {
          // Refused outright: the window is still covered.
        }
      }
      set({ key, from });
    },
    [set, exitNative],
  );

  const bareKey = bare === null ? null : bare.key;

  // Bare belongs to the panel that asked and ends with its full screen, however that ends.
  useEffect(() => {
    if (bareKey === null) return;
    if (bareKey === activeKey) shown.current = true;
    else if (shown.current) dropBare();
  }, [bareKey, activeKey, dropBare]);

  // The browser's own way out of full screen is the way out of bare.
  useEffect(() => {
    if (bareKey === null) return undefined;
    const onChange = (): void => {
      if (document.fullscreenElement) {
        native.current = true;
      } else if (native.current) {
        native.current = false;
        leaveBare();
      }
    };
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, [bareKey, leaveBare]);

  useEffect(() => () => {
    if (bareRef.current !== null) exitNative();
  }, [exitNative]);

  return {
    bareKey: bareKey !== null && bareKey === activeKey ? bareKey : null,
    enterBare,
    leaveBare,
    dropBare,
  };
}
