import { render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PublicAstridInitialSelection } from './PublicAstridEditorParts.tsx';

const mocks = vi.hoisted(() => ({
  data: { resolvedConfig: { clips: [{ id: 'clip-1' }] } as { clips: { id: string }[] } | null, selectedClipId: null as string | null },
  selectClip: vi.fn(),
  userSelect: vi.fn(),
}));

vi.mock('@/tools/video-editor/hooks/timelineStore.ts', () => ({
  useTimelineDataSelector: (select: (data: typeof mocks.data) => unknown) => select(mocks.data),
  useTimelineStoreApi: () => ({ getState: () => ({ ops: { selectClip: mocks.selectClip } }) }),
}));
vi.mock('@/shared/state/selectionStore.ts', () => ({ userSelectTimelineClip: mocks.userSelect }));
vi.mock('@/tools/video-editor/components/PreviewPanel/RemotionPreview.tsx', () => ({ RemotionPreview: () => null }));
vi.mock('@/tools/video-editor/components/TimelineEditor/TimelineEditorCoreBody.tsx', () => ({ TimelineEditorCoreBody: () => null }));
vi.mock('./publicAstridExample.tsx', () => ({ usePublicAstridExample: () => ({}) }));

describe('PublicAstridInitialSelection', () => {
  afterEach(() => {
    mocks.selectClip.mockReset();
    mocks.userSelect.mockReset();
    mocks.data = { resolvedConfig: { clips: [{ id: 'clip-1' }] }, selectedClipId: null };
  });

  it('selects the first clip through the editor-owned op, with no click, so the inspector (and the Effects callout target) is populated', async () => {
    render(<PublicAstridInitialSelection />);
    await Promise.resolve();
    expect(mocks.selectClip).toHaveBeenCalledWith('clip-1');
    expect(mocks.userSelect).not.toHaveBeenCalled();
  });

  it('cancels the queued selection on unmount or a newer user choice', async () => {
    const view = render(<PublicAstridInitialSelection />);
    mocks.data = { resolvedConfig: { clips: [{ id: 'clip-1' }, { id: 'clip-2' }] }, selectedClipId: 'clip-2' };
    view.rerender(<PublicAstridInitialSelection />);
    await Promise.resolve();
    expect(mocks.selectClip).not.toHaveBeenCalled();

    mocks.data.selectedClipId = null;
    view.rerender(<PublicAstridInitialSelection />);
    view.unmount();
    await Promise.resolve();
    expect(mocks.selectClip).not.toHaveBeenCalled();
  });

  it('keeps a valid selection and selects a real clip when the journey replaces the movie', async () => {
    mocks.data = { resolvedConfig: { clips: [{ id: 'clip-1' }, { id: 'clip-2' }] }, selectedClipId: 'clip-2' };
    const view = render(<PublicAstridInitialSelection />);
    await new Promise(resolve => requestAnimationFrame(() => resolve(null)));
    expect(mocks.selectClip).not.toHaveBeenCalled();

    mocks.data = { resolvedConfig: { clips: [{ id: 'lake-01' }] }, selectedClipId: 'clip-2' };
    view.rerender(<PublicAstridInitialSelection />);
    await vi.waitFor(() => expect(mocks.selectClip).toHaveBeenCalledWith('lake-01'));
  });
});
