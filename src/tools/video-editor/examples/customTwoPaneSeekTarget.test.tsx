// @vitest-environment jsdom
/**
 * Plan 24 `R1.14` — the exported custom two-pane shell publishes its seek
 * target, so its timeline is not a silent no-op.
 *
 * `CustomTwoPaneVideoEditorExample` owns its own `PanelRegistryProvider`, but a
 * registry alone is not enough: the provider-scoped seek target
 * (`playablePanelId` + `focusedPreviewResolver`) is published by a bridge that
 * has to be mounted *inside* the registry. Without it the shell's
 * `TimelineEditor` ruler click and cursor drag resolve `null` and the mounted
 * player never seeks. This asserts the bridge is mounted and answers
 * `preview:main` — the same contract the real `TimelineEditorShellCore` gets.
 *
 * The shell's panels are stubbed (its layout is not the seam; the seek target
 * is), so only the registry + bridge assembly is exercised.
 */

import { render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Context } from 'react';

vi.mock('@/tools/video-editor/components/PreviewPanel/PreviewPanel.tsx', () => ({
  PreviewPanel: () => null,
}));

vi.mock('@/tools/video-editor/components/TimelineEditor/TimelineEditor.tsx', () => ({
  TimelineEditor: () => null,
}));

vi.mock('@/tools/video-editor/components/PropertiesPanel/PropertiesPanel.tsx', () => ({
  PropertiesPanel: () => null,
}));

vi.mock('@/tools/video-editor/components/PropertiesPanel/VideoEditorAssetPanelSurface.tsx', () => ({
  VideoEditorAssetPanelSurface: () => null,
}));

vi.mock('@/tools/video-editor/runtime/useVideoEditorRenderContext.ts', () => ({
  useVideoEditorSlotRenderers: () => ({}),
  useVideoEditorRenderContext: () => ({
    provider: {},
    timelineId: 'test-timeline',
    timelineName: 'Test Timeline',
    userId: 'user-1',
    data: {},
    ops: {},
    chrome: {},
    playback: {},
  }),
}));

vi.mock('@/integrations/runtime/RuntimeConnectionProvider.tsx', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/integrations/runtime/RuntimeConnectionProvider.tsx')>()),
  useRuntimeConnection: () => ({ isConnected: false, managedByPinokio: false }),
}));

vi.mock('@/shared/lib/typedEvents.ts', () => ({ dispatchAppEvent: vi.fn() }));

vi.mock('@/shared/state/selectionStore.ts', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/shared/state/selectionStore.ts')>()),
  editorReplaceTimelineSelection: vi.fn(),
  activateTimelineClipData: vi.fn(),
}));

const RuntimeContext = vi.hoisted(() => ({
  Ctx: null as unknown as Context<Record<string, unknown> | null>,
}));

vi.mock('@/tools/video-editor/contexts/VideoEditorRuntimeContext.tsx', async (importOriginal) => {
  const React = await import('react');
  const Ctx = React.createContext<Record<string, unknown> | null>(null);
  RuntimeContext.Ctx = Ctx;
  return {
    ...(await importOriginal<typeof import('@/tools/video-editor/contexts/VideoEditorRuntimeContext.tsx')>()),
    useOptionalVideoEditorRuntime: () => React.useContext(Ctx),
    useVideoEditorRuntime: () => {
      const value = React.useContext(Ctx);
      if (!value) throw new Error('useVideoEditorRuntime requires a runtime');
      return value;
    },
  };
});

// Imported after the mocks so the production modules pick them up.
import { CustomTwoPaneVideoEditorShell } from '@/tools/video-editor/examples/CustomTwoPaneVideoEditorExample.tsx';
import { createTimelineStore, TimelineStoreProvider } from '@/tools/video-editor/hooks/timelineStore.ts';
import { PANEL_PREVIEW_MAIN } from '@/tools/video-editor/runtime/panelSlotRegistry.ts';

afterEach(() => {
  document.body.innerHTML = '';
});

describe('R1.14 — the custom two-pane shell publishes its seek target', () => {
  it('mounts the seek bridge so its timeline has a focusedPreviewResolver', () => {
    const store = createTimelineStore();
    const initial = store.getState();
    initial.syncPlaybackSlice({ ...initial.playback, currentTime: 0 });

    render(
      <RuntimeContext.Ctx.Provider value={{ userId: 'user-1', timelineId: 'test-timeline' }}>
        <TimelineStoreProvider store={store}>
          <CustomTwoPaneVideoEditorShell />
        </TimelineStoreProvider>
      </RuntimeContext.Ctx.Provider>,
    );

    expect(store.getState().playablePanelId).toBe(PANEL_PREVIEW_MAIN);
    expect(store.getState().focusedPreviewResolver).toBeTypeOf('function');
  });
});
