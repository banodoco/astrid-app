// @vitest-environment jsdom
import type { RefObject } from 'react';
import { render } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { PreviewHandle } from '@/tools/video-editor/components/PreviewPanel/RemotionPreview.tsx';
import { PublicAstridPlaybackCoordinator } from './PublicAstridEditorParts';

vi.mock('@/tools/video-editor/components/PreviewPanel/RemotionPreview.tsx', () => ({ RemotionPreview: () => null }));
vi.mock('@/tools/video-editor/components/TimelineEditor/TimelineEditorCoreBody.tsx', () => ({ TimelineEditorCoreBody: () => null }));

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
});
