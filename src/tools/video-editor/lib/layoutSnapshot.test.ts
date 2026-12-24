/**
 * One-step, stackless, App-local layout snapshot (Plan 24 `LW-2` §8.2 file 4;
 * owner amendment 8 + Move C).
 *
 * Full Screen and a tool rollback each reverse in one step, so the registry
 * keeps exactly one prior-layout snapshot — never a stack — and it stays an
 * App-local plain object with no document envelope, revision or engine import.
 */

import { describe, expect, it } from 'vitest';
import {
  PANEL_PREVIEW_MAIN,
  PANEL_TIMELINE,
  createPanelSlotRegistry,
} from '@/tools/video-editor/runtime/panelSlotRegistry';

describe('panel layout snapshot', () => {
  it('captures and restores the prior layout in one step', () => {
    const registry = createPanelSlotRegistry();
    registry.register(PANEL_PREVIEW_MAIN);
    registry.register(PANEL_TIMELINE);

    const prior = registry.capturePriorLayout();
    expect(prior.entries.map((entry) => entry.panelId)).toEqual([PANEL_PREVIEW_MAIN, PANEL_TIMELINE]);
    expect(prior.entries.map((entry) => entry.order)).toEqual([0, 1]);

    // Full Screen hides the siblings.
    registry.setLifecycle(PANEL_TIMELINE, 'hidden');
    expect(registry.isHidden(PANEL_TIMELINE)).toBe(true);

    registry.restorePriorLayout();
    expect(registry.isHidden(PANEL_TIMELINE)).toBe(false);
    expect(registry.lifecycleOf(PANEL_TIMELINE)).toBe('visible');
  });

  it('keeps exactly one snapshot; a second capture overwrites, never stacks', () => {
    const registry = createPanelSlotRegistry();
    registry.register(PANEL_PREVIEW_MAIN);

    registry.capturePriorLayout(); // snapshot A: visible
    registry.setLifecycle(PANEL_PREVIEW_MAIN, 'hidden');
    registry.capturePriorLayout(); // snapshot B: hidden — overwrites A

    registry.restorePriorLayout();
    // B wins: the panel comes back hidden, not visible, so A did not stack.
    expect(registry.isHidden(PANEL_PREVIEW_MAIN)).toBe(true);
  });

  it('does not resurrect a panel removed after the snapshot', () => {
    const registry = createPanelSlotRegistry();
    registry.register(PANEL_PREVIEW_MAIN);
    registry.register(PANEL_TIMELINE);
    registry.capturePriorLayout();
    registry.setLifecycle(PANEL_TIMELINE, 'removed');

    registry.restorePriorLayout();
    expect(registry.has(PANEL_TIMELINE)).toBe(false);
    expect(registry.has(PANEL_PREVIEW_MAIN)).toBe(true);
  });

  it('is a plain App-local snapshot: one frozen entries field, no envelope', () => {
    const registry = createPanelSlotRegistry();
    registry.register(PANEL_PREVIEW_MAIN);
    const snapshot = registry.capturePriorLayout();
    expect(Object.keys(snapshot)).toEqual(['entries']);
    expect(Object.isFrozen(snapshot)).toBe(true);
    expect(Object.isFrozen(snapshot.entries)).toBe(true);
  });

  it('restoring before any capture is a no-op', () => {
    const registry = createPanelSlotRegistry();
    registry.register(PANEL_PREVIEW_MAIN);
    expect(() => registry.restorePriorLayout()).not.toThrow();
    expect(registry.has(PANEL_PREVIEW_MAIN)).toBe(true);
  });
});
