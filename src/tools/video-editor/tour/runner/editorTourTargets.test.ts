import { describe, expect, it } from 'vitest';
import { cardHidden, editorTourTargets, phoneExplainerPosition } from './EditorTourRunner';

describe('editorTourTargets', () => {
  it('spotlights the act’s new row with the preview on land', () => {
    expect(editorTourTargets(2, 'land')).toEqual(['[data-editor-tour-track="tour-stills"]', '[data-editor-tour="preview"]']);
    expect(editorTourTargets(1, 'compose')).toEqual(['[data-editor-tour="chat-composer"]']);
  });

  it('lights the whole Generations pane on gallery, on every device', () => {
    for (const device of ['desktop', 'tablet', 'phone'] as const) {
      expect(editorTourTargets(2, 'gallery', device)).toEqual(['[data-editor-tour="generations-pane"]']);
    }
  });

  it('lights only the act’s actions on respond, on every device', () => {
    for (const device of ['desktop', 'tablet', 'phone'] as const) {
      expect(editorTourTargets(1, 'respond', device)).toEqual(['[data-editor-tour="chat-actions"]']);
    }
  });

  it('lights nothing on the welcome, finale and feedback cards, which sit in the middle', () => {
    for (const beat of ['welcome', 'finale', 'feedback'] as const) expect(editorTourTargets(3, beat, 'phone')).toEqual([]);
  });
});

describe('phoneExplainerPosition', () => {
  it('follows the bottom of the highlighted result, regardless of target order', () => {
    const preview = { x: 7, y: 148, width: 376, height: 217 };
    const row = { x: 7, y: 449, width: 359, height: 48 };
    expect(phoneExplainerPosition([row, preview])).toEqual({ left: 12, top: 505 });
    expect(phoneExplainerPosition([preview, row])).toEqual({ left: 12, top: 505 });
    expect(phoneExplainerPosition([preview])).toEqual({ left: 12, top: 373 });
  });

  it('sits under the Generations pane on the second half of step 2', () => {
    expect(phoneExplainerPosition([{ x: 0, y: 361, width: 390, height: 325 }])).toEqual({ left: 12, top: 694 });
  });
});

describe('cardHidden', () => {
  it('shows no card on touch while the reply comes in (desktop keeps its quiet card), nor on any device while a result plays alone', () => {
    expect(cardHidden('phone', 'working')).toBe(true);
    expect(cardHidden('tablet', 'working')).toBe(true);
    expect(cardHidden('desktop', 'working')).toBe(false);
    for (const device of ['desktop', 'tablet', 'phone'] as const) expect(cardHidden(device, 'watch')).toBe(true);
    expect(cardHidden('phone', undefined)).toBe(false);
  });
});
