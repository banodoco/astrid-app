// @vitest-environment jsdom
/**
 * Plan 41 review R1.2 — a client render must not report success while the agent-tool containment boundary hides a crash.
 *
 * The editor contains a throwing admitted tool in `AgentToolBoundary`, which renders a fallback card and keeps the rest
 * of the timeline alive. That is right for the preview, but on the `renderMediaOnWeb` export path the fallback card is
 * baked into the frames — so a swallowed crash previously still produced `toast.success('Render complete')`. This test
 * mounts one real `AgentToolBoundary` as the composition, lets the boundary contain the crash, and asserts the export
 * fails truthfully (and that a clean composition still succeeds).
 */
import { createElement, type ComponentType, useEffect } from 'react';
import { act, render, waitFor } from '@testing-library/react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ResolvedTimelineConfig } from '@/tools/video-editor/types';
import { useClientRender, type ClientRenderExecutionResult } from './useClientRender';

/** Which build the composition mounts: a tool that throws while rendering, or one that renders cleanly. */
const tool = vi.hoisted(() => ({ crashing: true }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));

vi.mock('@/shared/components/ui/toast.tsx', () => ({ toast }));

// The render path hardcodes `TimelineRenderer` as the composition. Stand in a composition that mounts one real
// containment boundary, so the part under test — the render pass collecting a contained crash and failing the export —
// runs end to end without re-deriving the whole timeline renderer.
vi.mock('@/tools/video-editor/compositions/TimelineRenderer.tsx', async () => {
  // Dynamic import is forced here: `vi.mock` factories hoist above the module's imports, so the real boundary module
  // cannot be reached through a static binding.
  const { AgentToolBoundary } = await import('@/tools/video-editor/runtime/agentToolContainment.tsx');
  const CrashingTool = () => { throw new Error('authored tool crashed while rendering'); };
  const WorkingTool = () => null;
  return {
    TimelineRenderer: ({ config }: { config: ResolvedTimelineConfig }) => (
      <AgentToolBoundary
        toolRef={{ packId: 'project_pack', kind: 'effect', id: 'lighting-rig' }}
        revision={config.clips[0]?.elementRef?.revision ?? 'r1'}
        Component={tool.crashing ? CrashingTool : WorkingTool}
        componentProps={{} as never}
      />
    ),
  };
});

vi.mock('@remotion/web-renderer', () => ({
  canRenderMediaOnWeb: vi.fn(async () => ({ canRender: true, resolvedVideoCodec: 'h264', resolvedAudioCodec: null })),
  renderMediaOnWeb: vi.fn(async (options: { composition: { component: ComponentType<Record<string, unknown>> }; inputProps: Record<string, unknown> }) => {
    // The real renderer mounts the composition into the page; do the same here so a contained crash is observable.
    const container = document.createElement('div');
    document.body.appendChild(container);
    const root = createRoot(container);
    await act(async () => { root.render(createElement(options.composition.component, options.inputProps)); });
    await act(async () => { root.unmount(); });
    container.remove();
    return new Blob(['rendered-bytes'], { type: 'video/mp4' });
  }),
}));

const config: ResolvedTimelineConfig = {
  output: { resolution: '1920x1080', fps: 30, file: 'render.mp4' },
  tracks: [{ id: 'V1', kind: 'visual', label: 'V1' }],
  clips: [{
    id: 'clip-tool', clipType: 'lighting-rig', track: 'V1', at: 0, hold: 1, params: {},
    elementRef: { packId: 'project_pack', kind: 'effect', id: 'lighting-rig', revision: 'r2' },
  }],
  registry: {},
} as ResolvedTimelineConfig;

const metadata = { fps: 30, durationInFrames: 30, compositionWidth: 1920, compositionHeight: 1080 };

let run!: () => Promise<ClientRenderExecutionResult>;
const Harness = () => {
  const execute = useClientRender({
    resolvedConfig: config,
    metadata,
    setRenderStatus: () => {},
    setRenderProgress: () => {},
    setRenderLog: () => {},
    setRenderDirty: () => {},
    setRenderResult: () => {},
  });
  useEffect(() => { run = execute; }, [execute]);
  return null;
};

beforeEach(() => {
  tool.crashing = true;
  toast.success.mockReset();
  toast.error.mockReset();
  vi.stubGlobal('VideoEncoder', class {});
  Object.assign(URL, { createObjectURL: vi.fn(() => 'blob:mock'), revokeObjectURL: vi.fn() });
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('Plan 41 R1.2 — client render reports a contained agent-tool crash as a failed export', () => {
  it('fails the export instead of saving frames with the containment fallback', async () => {
    render(<Harness />);
    await waitFor(() => expect(run).toBeTypeOf('function'));

    const result = await run();

    expect(result.status).toBe('error');
    expect(result.message).toContain('lighting-rig@r2');
    expect(result.message).toContain('crashed while rendering');
    expect(toast.success).not.toHaveBeenCalled();
    expect(toast.error).toHaveBeenCalledWith('Render failed', { description: result.message });
  });

  it('still reports success when every admitted tool renders', async () => {
    tool.crashing = false;
    render(<Harness />);
    await waitFor(() => expect(run).toBeTypeOf('function'));

    const result = await run();

    expect(result.status).toBe('done');
    expect(toast.success).toHaveBeenCalledWith('Render complete');
    expect(toast.error).not.toHaveBeenCalled();
  });
});
