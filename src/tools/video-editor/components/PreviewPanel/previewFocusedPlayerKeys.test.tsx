/**
 * Per-player focus seam (Plan 24 `LW-2` §2; §8.2 file 7).
 *
 * Whole-player commands (`Space` / `F` / `←/→`) and agent utterances like
 * *"fullscreen that"* must resolve to the panel the artist is working in, never
 * to whichever player happened to mount first. With two or more live players a
 * single store `previewRef` would silently address the wrong one, so the handle
 * resolves through the App-local panel registry instead.
 *
 * LW-2 lands the seam: the focused panel id reaches the agent `editorContext`,
 * and the focused handle resolves to that panel's own refs. LW-4 completes the
 * runtime key routing and auto-solo proof.
 */

import type { ReactNode } from 'react';
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import {
  PANEL_PREVIEW_MAIN,
  createPanelSlotRegistry,
  type PanelSlotRegistryApi,
} from '@/tools/video-editor/runtime/panelSlotRegistry';
import { PanelRegistryProvider } from '@/tools/video-editor/runtime/PanelRegistryProvider';
import { TimelineStoreProvider, createTimelineStore } from '@/tools/video-editor/hooks/timelineStore';
import { useFocusedPreviewHandle, type FocusedPreviewHandle } from '@/tools/video-editor/hooks/useFocusedPreviewHandle';
import { buildAstridAgentContextSnapshot } from '@/tools/video-editor/runtime/astridAgentContext';

const PANEL_SIDE = 'preview:side';

afterEach(() => {
  cleanup();
  document.body.innerHTML = '';
});

/** A mounted store whose playback slice names the focused panel. */
function focusedStore(focusedPanelId: string | null) {
  return createTimelineStore({
    playback: {
      currentTime: 0,
      focusedPanelId,
      onPreviewTimeUpdate: () => {},
      formatTime: (time) => String(time),
    },
  });
}

function twoPanelRegistry(): PanelSlotRegistryApi {
  const registry = createPanelSlotRegistry();
  registry.register(PANEL_PREVIEW_MAIN);
  registry.register(PANEL_SIDE);
  return registry;
}

function Probe({
  onValue,
}: {
  onValue: (value: FocusedPreviewHandle | null) => void;
}): ReactNode {
  onValue(useFocusedPreviewHandle());
  return null;
}

function resolveHandle({
  registry,
  focusedPanelId,
}: {
  registry: PanelSlotRegistryApi | null;
  focusedPanelId: string | null;
}): FocusedPreviewHandle | null {
  let captured: FocusedPreviewHandle | null = null;
  render(
    <TimelineStoreProvider store={focusedStore(focusedPanelId)}>
      {registry
        ? (
          <PanelRegistryProvider registry={registry}>
            <Probe onValue={(value) => { captured = value; }} />
          </PanelRegistryProvider>
        )
        : <Probe onValue={(value) => { captured = value; }} />}
    </TimelineStoreProvider>,
  );
  return captured;
}

describe('focused preview handle', () => {
  it('resolves whole-player commands to the focused panel, not the first-mounted one', () => {
    const registry = twoPanelRegistry();
    const handle = resolveHandle({ registry, focusedPanelId: PANEL_SIDE });

    expect(handle?.panelId).toBe(PANEL_SIDE);
    expect(handle?.previewRef).toBe(registry.previewRef(PANEL_SIDE));
    expect(handle?.playerContainerRef).toBe(registry.playerContainerRef(PANEL_SIDE));
    // The other live panel keeps its own handle; it is not the one addressed.
    expect(handle?.previewRef).not.toBe(registry.previewRef(PANEL_PREVIEW_MAIN));
  });

  it('gives two live players independent, stable handles', () => {
    const registry = twoPanelRegistry();
    const first = registry.previewRef(PANEL_SIDE);
    expect(first).not.toBe(registry.previewRef(PANEL_PREVIEW_MAIN));
    // Reads are stable for the panel's whole life — never a fresh ref per call.
    expect(registry.previewRef(PANEL_SIDE)).toBe(first);
    expect(registry.playerContainerRef(PANEL_SIDE)).toBe(registry.playerContainerRef(PANEL_SIDE));
  });

  it('returns null when no panel holds focus', () => {
    const handle = resolveHandle({ registry: twoPanelRegistry(), focusedPanelId: null });
    expect(handle).toBeNull();
  });

  it('returns null when no registry is mounted (standalone surface)', () => {
    const handle = resolveHandle({ registry: null, focusedPanelId: PANEL_SIDE });
    expect(handle).toBeNull();
  });
});

describe('agent editor context focus handoff', () => {
  it('carries the focused panel id into the agent context', () => {
    const snapshot = buildAstridAgentContextSnapshot({
      tool: 'video-editor',
      projectId: 'project-1',
      projectSlug: 'p',
      timelineId: 'timeline-1',
      timelineName: null,
      focusedPanelId: PANEL_SIDE,
    });
    expect(snapshot.editor.focused_panel_id).toBe(PANEL_SIDE);
  });

  it('reports null focus rather than inventing a panel', () => {
    const snapshot = buildAstridAgentContextSnapshot({
      tool: 'video-editor',
      projectId: 'project-1',
      projectSlug: 'p',
      timelineId: 'timeline-1',
      timelineName: null,
    });
    expect(snapshot.editor.focused_panel_id).toBeNull();
  });
});
