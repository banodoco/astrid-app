/**
 * layoutUtteranceTool — the App-local agent-chat *tool* over the `LW-3` layout
 * vocabulary (Plan 24 `LW-3`).
 *
 * The vocabulary already names its drivers: a human drag, a Full Screen command
 * and a conversational request. The first two are reachable from the shell; this
 * module is the missing *registration* the agent chat needs — a provider-scoped
 * registry whose one handler is {@link useLayoutUtteranceDispatch}, so an agent
 * turn like *"show me that full screen"* reaches the same `movePanel` /
 * `enterFullScreen` a drag does, never a second layout model.
 *
 * It is deliberately App-local (owner Move C, 19 Dec 2026): a layout order is an
 * App-local fact about the mounted editor, so it never travels through the Plan
 * 100 revisioned document envelope that element operations use, and it carries
 * zero Release 20 dependency. This module imports no React and no editor
 * internals, so the registration is provable without a browser.
 */

/** A surface that can answer a plain-language layout request. */
export type LayoutUtteranceHandler = (text: string) => boolean;

export interface LayoutUtteranceToolRegistry {
  /**
   * Register the one conversational handler. Returns its disposer; a later
   * registration replaces the earlier one (the last mounted editor wins, exactly
   * as the palette bridge keeps the latest closures).
   */
  register(handler: LayoutUtteranceHandler): () => void;
  /**
   * The agent chat's entry point: run the registered handler and report whether
   * it claimed the request. `false` (no handler, or a request the vocabulary
   * does not own) leaves the caller's other handling in place.
   */
  dispatch(text: string): boolean;
}

export function createLayoutUtteranceToolRegistry(): LayoutUtteranceToolRegistry {
  let handler: LayoutUtteranceHandler | null = null;
  return {
    // A later mount replaces an earlier one, and its own disposer clears only
    // itself — a stale editor that unmounts late never unregisters its successor.
    register(next) {
      handler = next;
      return () => {
        if (handler === next) handler = null;
      };
    },
    dispatch(text) {
      return handler ? handler(text) : false;
    },
  };
}
