/**
 * layoutUtterance — the conversational surface's mapping onto the layout
 * *operation vocabulary* (Plan 24 `LW-3`).
 *
 * A creator asks in plain language (*"show me that full screen"*, *"put takes A
 * and B side by side"*, *"restore the prior layout"*). This module turns that
 * request into exactly one {@link LayoutCommand} — the same union a human drag
 * and a keyboard chord drive — so there is one vocabulary and never a second
 * layout model re-derived per surface (owner amendment 4). It resolves a panel
 * reference against the App's own panel ids and their everyday names, falling
 * back to the focused panel for *"that"* / *"this"*; a request it cannot map
 * returns `null` so the caller leaves the layout untouched instead of guessing.
 *
 * The import of {@link LayoutCommand} is type-only: this module never re-runs an
 * operation, it only names one.
 */

import {
  PANEL_INSPECTOR,
  PANEL_PREVIEW_MAIN,
  PANEL_PREVIEW_OVERLAY,
  PANEL_PREVIEW_STAGE,
  PANEL_TIMELINE,
} from './panelSlotRegistry.ts';
import type { LayoutCommand } from './layoutOperations.ts';

/**
 * Whether the operation vocabulary may run this command right now (R1.11): a
 * target command must name live panels and the two reverse commands must have a
 * reverse pending. Anything else is not this driver's to run, so the caller
 * reports "unhandled" instead of a false success.
 */
export function isEligibleLayoutCommand(
  command: LayoutCommand,
  panelIds: readonly string[],
  hasPendingRestore: () => boolean,
): boolean {
  switch (command.kind) {
    case 'full-screen':
      return panelIds.includes(command.panelId);
    case 'side-by-side':
      return command.panelIds.length >= 2
        && new Set(command.panelIds).size === command.panelIds.length
        && command.panelIds.every((id) => panelIds.includes(id));
    case 'restore-prior-layout':
    case 'exit-full-screen':
      return hasPendingRestore();
    default:
      // The conversational surface never produces move/resize/save/apply.
      return false;
  }
}

export interface LayoutUtteranceContext {
  /** The panel *"that"* / *"this"* resolves to, or null when focus is elsewhere. */
  readonly focusedPanelId: string | null;
  /** Every live panel id, in placement order. */
  readonly panelIds: readonly string[];
  /**
   * LW-2/LW-4 — the preview players the App declares, in the order it labels
   * them (*"take A"*, *"take B"*), whether or not the editor has mounted the
   * second one yet. A request in the App's take vocabulary names these players:
   * the editor mounts the second on demand, so resolving from the *live* ids
   * alone would put the main preview beside whichever panel happens to sit
   * first in the registry instead of beside its own second player.
   */
  readonly takePanelIds?: readonly string[];
}

/** Everyday words a creator uses for the App's own panels. */
const PANEL_ALIASES: Record<string, string> = {
  timeline: PANEL_TIMELINE,
  inspector: PANEL_INSPECTOR,
  properties: PANEL_INSPECTOR,
  preview: PANEL_PREVIEW_MAIN,
  player: PANEL_PREVIEW_MAIN,
  video: PANEL_PREVIEW_MAIN,
  stage: PANEL_PREVIEW_STAGE,
  overlay: PANEL_PREVIEW_OVERLAY,
};

/**
 * A negated request ("don't full screen that", "never restore the layout") is
 * not an operation this vocabulary owns, so it returns `null` rather than being
 * read as its opposite. The bare word "not" is deliberately absent: *"not full
 * screen"* is the exit case below, not a refusal.
 */
const NEGATED_REQUEST = /\b(?:do(?:es)?\s+n(?:o|'|\u2019)?t|don'?t|didn'?t|never|won'?t|can'?t|cannot|no\s+thanks)\b/;
const DEICTIC = /\b(?:that|this|it)\b/;

const FULL_SCREEN = /\bfull\s*-?\s*screen\b|\bfullscreen\b/;
const EXIT_FULL_SCREEN = /\b(?:exit|leave|stop|end|close|un-?)\s*(?:the\s*)?full\s*-?\s*screen\b|\bnot\s+full\s*-?\s*screen\b/;
const RESTORE_LAYOUT = /\b(?:prior|previous|last|original)\s+layout\b|\b(?:restore|revert|undo|reset|put)\b[^.]*\blayout\b|\blayout\b[^.]*\bback\b/;
const SIDE_BY_SIDE = /\bside\s*-?\s*by\s*-?\s*side\b|\bbeside\b|\bnext\s+to\b/;
/** The App's own word for its preview players: *"take A"*, *"takes A and B"*. */
const TAKES = /\btakes?\b/;

function resolvePanel(word: string, ctx: LayoutUtteranceContext): string | null {
  const token = word.replace(/^["'`]+|["'`]+$/g, '').toLowerCase();
  if (!token) return null;
  if (ctx.panelIds.includes(token)) return token;
  const alias = PANEL_ALIASES[token];
  return alias && ctx.panelIds.includes(alias) ? alias : null;
}

/** Panels named by the request, in the order they are mentioned, de-duplicated. */
function mentionedPanels(text: string, ctx: LayoutUtteranceContext): string[] {
  const found: string[] = [];
  for (const word of text.split(/[^a-z0-9:_-]+/)) {
    const panelId = resolvePanel(word, ctx);
    if (panelId && !found.includes(panelId)) found.push(panelId);
  }
  return found;
}

/**
 * Whether the request named a panel the editor is not currently showing — an
 * everyday alias ("timeline", "inspector") or a panel id ("preview:main"). Such
 * a request names an explicit target; R1.11 forbids substituting focus or the
 * first preview for it, so the caller declines rather than acting on the wrong
 * panel.
 */
function namesUnavailablePanel(text: string, ctx: LayoutUtteranceContext): boolean {
  return text.split(/[^a-z0-9:_-]+/).some((word) => {
    const token = word.replace(/^["'`]+|["'`]+$/g, '').toLowerCase();
    if (!token || ctx.panelIds.includes(token)) return false;
    const alias = PANEL_ALIASES[token];
    if (alias) return !ctx.panelIds.includes(alias);
    return token.includes(':');
  });
}

/**
 * The panel a bare *"that"* / Full Screen resolves to: the focused panel when it
 * is live, else the first preview panel — never an id the request did not name
 * or the editor is not showing.
 */
function focusOrDefault(ctx: LayoutUtteranceContext): string | null {
  if (ctx.focusedPanelId && ctx.panelIds.includes(ctx.focusedPanelId)) return ctx.focusedPanelId;
  return ctx.panelIds.find((id) => id.startsWith('preview:')) ?? null;
}

/**
 * Map a conversational request to one layout command, or `null` when the text
 * names no operation this vocabulary owns (so the caller leaves the layout as
 * it is rather than inventing one).
 */
export function parseLayoutUtterance(
  text: string,
  ctx: LayoutUtteranceContext,
): LayoutCommand | null {
  const normalized = text.trim().toLowerCase();
  if (!normalized) return null;
  // A refusal is not a mapping: decline it so the caller leaves the layout alone.
  if (NEGATED_REQUEST.test(normalized)) return null;

  if (RESTORE_LAYOUT.test(normalized)) {
    return { kind: 'restore-prior-layout' };
  }

  if (EXIT_FULL_SCREEN.test(normalized)) {
    return { kind: 'exit-full-screen' };
  }

  if (FULL_SCREEN.test(normalized)) {
    // An explicitly named live panel wins; a request that names one the editor
    // is not showing is declined rather than redirected to another panel.
    const named = mentionedPanels(normalized, ctx)[0];
    if (named) return { kind: 'full-screen', panelId: named };
    if (namesUnavailablePanel(normalized, ctx)) return null;
    // No panel named: "that"/"this" (or a bare request) falls to focus.
    const panelId = focusOrDefault(ctx);
    return panelId ? { kind: 'full-screen', panelId } : null;
  }

  if (SIDE_BY_SIDE.test(normalized)) {
    // Both sides must be named: an explicit panel alias/id, or *"that"* / *"this"*
    // resolving to a live focused panel, or the App's own take vocabulary. A
    // request that names fewer than two panels is left to the caller rather than
    // guessed from registry order — the vocabulary never invents a panel the
    // creator did not ask for.
    const named = mentionedPanels(normalized, ctx);
    // LW-2/LW-4 — *"put takes A and B side by side"* names the App's two preview
    // players, in the App's own order. They are resolved from the declared takes,
    // not from whichever ids are live, because the editor mounts the second
    // player on demand: from the live ids alone this request would land on the
    // main preview beside the panel that happens to sit first in the registry.
    const takes = TAKES.test(normalized) ? ctx.takePanelIds ?? [] : [];
    const focused = DEICTIC.test(normalized)
      && ctx.focusedPanelId !== null
      && ctx.panelIds.includes(ctx.focusedPanelId)
      ? ctx.focusedPanelId
      : null;
    const panelIds = [...new Set([...named, ...takes, ...(focused ? [focused] : [])])];
    return panelIds.length >= 2 ? { kind: 'side-by-side', panelIds: panelIds.slice(0, 2) } : null;
  }

  return null;
}
