/**
 * Conversational request → layout operation vocabulary (Plan 24 `LW-3`).
 *
 * The witness phrasings must land on the same {@link LayoutCommand} the other
 * drivers run; an unmappable request returns `null` so the caller leaves the
 * layout alone rather than guessing. R1.11: a request that names fewer than two
 * live panels, or one that is negated, is not mapped; and {@link
 * isEligibleLayoutCommand} refuses a target the editor is not showing.
 */

import { describe, expect, it } from 'vitest';
import {
  PANEL_INSPECTOR,
  PANEL_PREVIEW_MAIN,
  PANEL_TIMELINE,
} from './panelSlotRegistry.ts';
import { isEligibleLayoutCommand, parseLayoutUtterance, type LayoutUtteranceContext } from './layoutUtterance.ts';

const ctx: LayoutUtteranceContext = {
  focusedPanelId: PANEL_PREVIEW_MAIN,
  panelIds: [PANEL_PREVIEW_MAIN, PANEL_TIMELINE, PANEL_INSPECTOR],
};

describe('parseLayoutUtterance', () => {
  it('resolves "show me that full screen" to Full Screen on the focused panel', () => {
    expect(parseLayoutUtterance('show me that full screen', ctx))
      .toEqual({ kind: 'full-screen', panelId: PANEL_PREVIEW_MAIN });
    expect(parseLayoutUtterance('fullscreen that', ctx))
      .toEqual({ kind: 'full-screen', panelId: PANEL_PREVIEW_MAIN });
  });

  it('honours an explicitly named panel over focus', () => {
    expect(parseLayoutUtterance('full screen the timeline', ctx))
      .toEqual({ kind: 'full-screen', panelId: PANEL_TIMELINE });
  });

  it('maps exit/leave full screen, ordered before the enter case', () => {
    expect(parseLayoutUtterance('exit full screen', ctx)).toEqual({ kind: 'exit-full-screen' });
    expect(parseLayoutUtterance('leave full screen', ctx)).toEqual({ kind: 'exit-full-screen' });
  });

  it('maps "put the timeline and inspector side by side" to both named panels', () => {
    expect(parseLayoutUtterance('put the timeline and inspector side by side', ctx))
      .toEqual({ kind: 'side-by-side', panelIds: [PANEL_TIMELINE, PANEL_INSPECTOR] });
  });

  it('resolves "that" to the focused panel beside a named one', () => {
    expect(parseLayoutUtterance('put that and the timeline side by side', ctx))
      .toEqual({ kind: 'side-by-side', panelIds: [PANEL_TIMELINE, PANEL_PREVIEW_MAIN] });
  });

  it('refuses a side-by-side that names fewer than two live panels', () => {
    // R1.11: "take A and B" names no live panel — the vocabulary must not guess
    // the first two registry ids instead.
    expect(parseLayoutUtterance('put take A and B side by side', ctx)).toBeNull();
  });

  it('maps the restore phrasings to the one-step reverse', () => {
    expect(parseLayoutUtterance('restore the prior layout', ctx)).toEqual({ kind: 'restore-prior-layout' });
    expect(parseLayoutUtterance('undo that layout', ctx)).toEqual({ kind: 'restore-prior-layout' });
    expect(parseLayoutUtterance('put the layout back', ctx)).toEqual({ kind: 'restore-prior-layout' });
  });

  it('declines a negated request instead of reading it as its opposite', () => {
    expect(parseLayoutUtterance("don't show me that full screen", ctx)).toBeNull();
    expect(parseLayoutUtterance('never restore the layout', ctx)).toBeNull();
    expect(parseLayoutUtterance('do not put the timeline and inspector side by side', ctx)).toBeNull();
  });

  it('returns null for text that names no layout operation', () => {
    expect(parseLayoutUtterance('cut here', ctx)).toBeNull();
    expect(parseLayoutUtterance('   ', ctx)).toBeNull();
    expect(parseLayoutUtterance('delete the selected clip', ctx)).toBeNull();
  });

  it('never names a panel that is not live', () => {
    const onlyPreview: LayoutUtteranceContext = {
      focusedPanelId: PANEL_PREVIEW_MAIN,
      panelIds: [PANEL_PREVIEW_MAIN],
    };
    // No second panel to put beside it: an unmappable request stays inert.
    expect(parseLayoutUtterance('put them side by side', onlyPreview)).toBeNull();
    // R1.11: an explicit target the editor is not showing is declined, never
    // redirected to another panel.
    expect(parseLayoutUtterance('full screen the timeline', onlyPreview)).toBeNull();
    // A deictic request with no live panel named still resolves to focus.
    expect(parseLayoutUtterance('full screen that', onlyPreview)).toEqual({ kind: 'full-screen', panelId: PANEL_PREVIEW_MAIN });
  });
});

describe('isEligibleLayoutCommand', () => {
  const live = [PANEL_PREVIEW_MAIN, PANEL_TIMELINE];

  it('runs a target command only when the panel is live', () => {
    expect(isEligibleLayoutCommand({ kind: 'full-screen', panelId: PANEL_TIMELINE }, live, () => false)).toBe(true);
    expect(isEligibleLayoutCommand({ kind: 'full-screen', panelId: PANEL_INSPECTOR }, live, () => false)).toBe(false);
  });

  it('requires two distinct live panels for a side-by-side', () => {
    expect(isEligibleLayoutCommand({ kind: 'side-by-side', panelIds: [PANEL_TIMELINE, PANEL_PREVIEW_MAIN] }, live, () => false)).toBe(true);
    expect(isEligibleLayoutCommand({ kind: 'side-by-side', panelIds: [PANEL_TIMELINE, PANEL_INSPECTOR] }, live, () => false)).toBe(false);
    expect(isEligibleLayoutCommand({ kind: 'side-by-side', panelIds: [PANEL_TIMELINE, PANEL_TIMELINE] }, live, () => false)).toBe(false);
  });

  it('runs a reverse only while one is pending', () => {
    expect(isEligibleLayoutCommand({ kind: 'exit-full-screen' }, live, () => false)).toBe(false);
    expect(isEligibleLayoutCommand({ kind: 'exit-full-screen' }, live, () => true)).toBe(true);
    expect(isEligibleLayoutCommand({ kind: 'restore-prior-layout' }, live, () => false)).toBe(false);
    expect(isEligibleLayoutCommand({ kind: 'restore-prior-layout' }, live, () => true)).toBe(true);
  });

  it('never runs a command the conversational surface does not produce', () => {
    expect(isEligibleLayoutCommand({ kind: 'move', panelId: PANEL_TIMELINE }, live, () => true)).toBe(false);
    expect(isEligibleLayoutCommand({ kind: 'save-layout', name: 'x' }, live, () => true)).toBe(false);
  });

  it('does not ask for a pending reverse unless the command is a reverse', () => {
    const hasPendingRestore = () => { throw new Error('eligibility read the reverse state for a target command'); };
    expect(isEligibleLayoutCommand({ kind: 'full-screen', panelId: PANEL_PREVIEW_MAIN }, live, hasPendingRestore)).toBe(true);
  });
});
