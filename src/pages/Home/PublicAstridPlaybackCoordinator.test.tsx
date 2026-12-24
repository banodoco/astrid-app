// @vitest-environment jsdom
import type { RefObject } from 'react';
import { render } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { PreviewHandle } from '@/tools/video-editor/components/PreviewPanel/RemotionPreview.tsx';
import { createTimelineStore, TimelineStoreProvider } from '@/tools/video-editor/hooks/timelineStore.ts';
import { PublicAstridPlaybackCoordinator } from './PublicAstridEditorParts';

/** The mount point's player ref; the coordinator only ever calls `pause`. */
function createPlayer() {
  const player = { pause: vi.fn(), play: vi.fn(), seek: vi.fn() };
  return { ref: { current: player } as unknown as RefObject<PreviewHandle>, player };
}

describe('public preview activity policy', () => {
  it('pauses on deactivation and Agent, keeps playback position, and never auto-resumes', () => {
    const { ref, player } = createPlayer();
    const view = render(<PublicAstridPlaybackCoordinator audience="app" active previewRef={ref} />);
    expect(player.pause).not.toHaveBeenCalled();
    view.rerender(<PublicAstridPlaybackCoordinator audience="app" active={false} previewRef={ref} />);
    expect(player.pause).toHaveBeenCalledTimes(1);
    view.rerender(<PublicAstridPlaybackCoordinator audience="app" active previewRef={ref} />);
    expect(player.pause).toHaveBeenCalledTimes(1);
    view.rerender(<PublicAstridPlaybackCoordinator audience="agent" active previewRef={ref} />);
    expect(player.pause).toHaveBeenCalledTimes(1);
    view.rerender(<PublicAstridPlaybackCoordinator audience="app" active previewRef={ref} />);
    expect(player.play).not.toHaveBeenCalled();
    expect(player.seek).not.toHaveBeenCalled();
  });

  it('pauses an editor that completes its import while Home is already retained', () => {
    const { ref, player } = createPlayer();
    render(<PublicAstridPlaybackCoordinator audience="app" active={false} previewRef={ref} />);
    expect(player.pause).toHaveBeenCalledTimes(1);
    expect(player.play).not.toHaveBeenCalled();
  });
  // RS1.5: the public surface owns its own player ref and publishes it as the
  // timeline seek target, so a ruler click reaches this player rather than an
  // empty ref captured above the surface.
  it('publishes the mounted player as the timeline seek target and clears it on unmount', () => {
    const { ref, player } = createPlayer();
    const store = createTimelineStore();
    const view = render(
      <TimelineStoreProvider store={store}>
        <PublicAstridPlaybackCoordinator audience="app" active previewRef={ref} />
      </TimelineStoreProvider>,
    );
    const resolve = store.getState().focusedPreviewResolver;
    expect(resolve).not.toBeNull();
    expect(resolve?.()).toBe(player);

    view.unmount();
    expect(store.getState().focusedPreviewResolver).toBeNull();
  });
});
