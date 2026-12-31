import { forwardRef, useCallback, useEffect, useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { Minimize2 } from 'lucide-react';
import { useOptionalVideoEditorRuntime } from '@/tools/video-editor/contexts/VideoEditorRuntimeContext.tsx';

export interface PanelFullscreenFrameProps {
  title: string;
  onExit: () => void;
  /** No title bar, over the whole window: above the editor's header, chat and pane handles. */
  bare?: boolean;
}

const FOCUSABLE = 'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),[tabindex]:not([tabindex="-1"])';

function focusInitial(body: HTMLElement): boolean {
  const target = body.querySelector<HTMLElement>('[data-autofocus]') ?? body.querySelector<HTMLElement>(FOCUSABLE);
  if (!target) return false;
  target.focus({ preventScroll: true });
  return true;
}

/**
 * A panel filling the editor shell when the host supplies one, with a document-level fallback for
 * standalone hosts (not the Fullscreen API). The host moves the panel's DOM node into the ref'd
 * body. Shell-scoped panels leave chat reachable; standalone panels are modal. Whoever opened it
 * returns focus to its own button on exit.
 *
 * `bare` is the other mode: no title bar, fixed over the whole window whatever the host, so it is
 * modal in the same way as the standalone one. The panel brings its own way out.
 */
export const PanelFullscreenFrame = forwardRef<HTMLDivElement, PanelFullscreenFrameProps>(function PanelFullscreenFrame(
  { title, onExit, bare = false },
  bodyRef,
) {
  const hostShellRoot = useOptionalVideoEditorRuntime()?.shellRootRef?.current ?? null;
  // Bare covers the window, so it behaves as the standalone frame does, wherever the host's shell is.
  const shellRoot = bare ? null : hostShellRoot;
  const frameRef = useRef<HTMLDivElement | null>(null);
  const innerBodyRef = useRef<HTMLDivElement | null>(null);
  const onExitRef = useRef(onExit);
  onExitRef.current = onExit;

  const setBodyRef = useCallback((node: HTMLDivElement | null) => {
    innerBodyRef.current = node;
    if (typeof bodyRef === 'function') bodyRef(node);
    else if (bodyRef) bodyRef.current = node;
  }, [bodyRef]);

  // Initial focus: the body is filled by the host, so keep watching until something focusable arrives.
  useEffect(() => {
    const body = innerBodyRef.current;
    if (!body) return undefined;
    if (focusInitial(body)) return undefined;
    const observer = new MutationObserver(() => {
      if (focusInitial(body)) observer.disconnect();
    });
    observer.observe(body, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, []);

  // Esc exits from the editor shell unless a panel consumed it; chat keeps its Escape.
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      const frame = frameRef.current;
      if (!frame) return;
      const target = event.target instanceof Node ? event.target : null;
      const inEditor = !shellRoot || target === null || target === document.body
        || target === document.documentElement || frame.contains(target) || shellRoot.contains(target);
      if (!inEditor) return;
      event.preventDefault();
      onExitRef.current();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [shellRoot]);

  // Tab wraps inside the frame when it owns the whole document. The shell-scoped frame leaves
  // the chat pane reachable.
  useEffect(() => {
    if (shellRoot) return undefined;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Tab' || event.defaultPrevented) return;
      const frame = frameRef.current;
      if (!frame) return;
      const items = Array.from(frame.querySelectorAll<HTMLElement>(FOCUSABLE)).filter((el) => el.offsetParent !== null || el === document.activeElement);
      if (items.length === 0) return;
      const first = items[0];
      const last = items[items.length - 1];
      const active = document.activeElement;
      if (!(active instanceof Node) || !frame.contains(active)) {
        event.preventDefault();
        first.focus();
      } else if (event.shiftKey && active === first) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && active === last) {
        event.preventDefault();
        first.focus();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [shellRoot]);

  // The page behind stays put while the frame is up.
  useLayoutEffect(() => {
    if (shellRoot) return undefined;
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { document.body.style.overflow = previous; };
  }, [shellRoot]);

  // The app's pane handles are fixed at z-[100016] (see shared/config/panes.ts); the frame stacks above them.
  const frame = (
    <div
      ref={frameRef}
      role="dialog"
      aria-modal={shellRoot ? 'false' : 'true'}
      aria-label={title}
      data-panel-fullscreen-frame
      data-panel-fullscreen-bare={bare ? '' : undefined}
      className={`${shellRoot ? 'absolute inset-y-0 left-0 right-3.5 z-50' : 'fixed inset-0 z-[100017]'} flex min-h-0 flex-col bg-background text-foreground`}
    >
      {bare ? null : (
        <div data-panel-fullscreen-titlebar className="flex h-9 shrink-0 select-none items-center gap-2 border-b border-border bg-muted/40 px-3">
          <span className="min-w-0 flex-1 truncate text-sm font-medium">{title}</span>
          <button
            type="button"
            aria-label="Back to sidebar"
            title="Back to sidebar (Esc)"
            onClick={onExit}
            className="inline-flex h-6 w-6 items-center justify-center rounded-sm opacity-70 hover:bg-accent hover:opacity-100 focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <Minimize2 className="h-4 w-4" />
          </button>
        </div>
      )}
      <div ref={setBodyRef} data-panel-fullscreen-body className="relative flex min-h-0 flex-1 flex-col overflow-hidden" />
    </div>
  );

  return createPortal(frame, shellRoot ?? document.body);
});
