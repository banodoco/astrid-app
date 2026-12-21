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

export interface LayoutUtteranceContext {
  /** The panel *"that"* / *"this"* resolves to, or null when focus is elsewhere. */
  readonly focusedPanelId: string | null;
  /** Every live panel id, in placement order. */
  readonly panelIds: readonly string[];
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

const FULL_SCREEN = /\bfull\s*-?\s*screen\b|\bfullscreen\b/;
const EXIT_FULL_SCREEN = /\b(?:exit|leave|stop|end|close|un-?)\s*(?:the\s*)?full\s*-?\s*screen\b|\bnot\s+full\s*-?\s*screen\b/;
const RESTORE_LAYOUT = /\b(?:prior|previous|last|original)\s+layout\b|\b(?:restore|revert|undo|reset|put)\b[^.]*\blayout\b|\blayout\b[^.]*\bback\b/;
const SIDE_BY_SIDE = /\bside\s*-?\s*by\s*-?\s*side\b|\bbeside\b|\bnext\s+to\b/;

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

  if (RESTORE_LAYOUT.test(normalized)) {
    return { kind: 'restore-prior-layout' };
  }

  if (EXIT_FULL_SCREEN.test(normalized)) {
    return { kind: 'exit-full-screen' };
  }

  if (FULL_SCREEN.test(normalized)) {
    // An explicit panel wins; "that"/"this" (no panel named) falls to focus.
    const panelId = mentionedPanels(normalized, ctx)[0] ?? focusOrDefault(ctx);
    return panelId ? { kind: 'full-screen', panelId } : null;
  }

  if (SIDE_BY_SIDE.test(normalized)) {
    // "A and B": the named panels if two are named, else the focused panel and
    // the next one — "two of them side by side" still has a concrete default.
    const named = mentionedPanels(normalized, ctx);
    const panelIds = named.length >= 2
      ? named.slice(0, 2)
      : [ctx.focusedPanelId, ...ctx.panelIds]
        .filter((id, index, all): id is string => id !== null && all.indexOf(id) === index)
        .slice(0, 2);
    return panelIds.length >= 2 ? { kind: 'side-by-side', panelIds } : null;
  }

  return null;
}
