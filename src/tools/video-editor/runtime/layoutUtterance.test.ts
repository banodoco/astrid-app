/**
 * Conversational request → layout operation vocabulary (Plan 24 `LW-3`).
 *
 * The witness phrasings must land on the same {@link LayoutCommand} the other
 * drivers run; an unmappable request returns `null` so the caller leaves the
 * layout alone rather than guessing.
 */

import { describe, expect, it } from 'vitest';
import {
  PANEL_INSPECTOR,
  PANEL_PREVIEW_MAIN,
  PANEL_TIMELINE,
} from './panelSlotRegistry.ts';
import { parseLayoutUtterance, type LayoutUtteranceContext } from './layoutUtterance.ts';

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

  it('gives a nameless side-by-side a concrete two-panel default', () => {
    expect(parseLayoutUtterance('put take A and B side by side', ctx))
      .toEqual({ kind: 'side-by-side', panelIds: [PANEL_PREVIEW_MAIN, PANEL_TIMELINE] });
  });

  it('maps the restore phrasings to the one-step reverse', () => {
    expect(parseLayoutUtterance('restore the prior layout', ctx)).toEqual({ kind: 'restore-prior-layout' });
    expect(parseLayoutUtterance('undo that layout', ctx)).toEqual({ kind: 'restore-prior-layout' });
    expect(parseLayoutUtterance('put the layout back', ctx)).toEqual({ kind: 'restore-prior-layout' });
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
  });
});
