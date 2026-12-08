import { describe, expect, it, vi } from 'vitest';
import { act, renderHook, waitFor } from '@testing-library/react';
import type { GenerationRow } from '@/domains/generation/types';

const { navigateMock } = vi.hoisted(() => ({
  navigateMock: vi.fn(),
}));

vi.mock('react-router-dom', async () => ({
  ...(await vi.importActual<typeof import('react-router-dom')>('react-router-dom')),
  useNavigate: () => navigateMock,
}));

const queue = vi.hoisted(() => ({ append: vi.fn(), notify: vi.fn(), log: vi.fn() }));
vi.mock('@/shared/lib/joinClips/pendingQueue', () => ({ appendPendingJoinClip: queue.append }));
vi.mock('@/shared/lib/joinClips/intentStore', () => ({ notifyJoinClipsIntent: queue.notify }));
vi.mock('@/shared/lib/errorHandling/runtimeError', () => ({ normalizeAndPresentError: queue.log }));
vi.mock('@/shared/lib/taskCreation', () => ({ generateUUID: () => 'entry-id' }));
import { useJoinClips } from '../useJoinClips';

describe('useJoinClips', () => {
  it('exports expected hook', () => {
    expect(useJoinClips).toBeDefined();
    expect(typeof useJoinClips).toBe('function');
    expect(useJoinClips.name).toBeDefined();
  });

  it('project documents: refuses success and notification before an acknowledged append', async () => {
    queue.append.mockReset().mockRejectedValue(new Error('S35-2c-B'));
    queue.notify.mockClear();
    const media = { id: 'media-a', location: 'https://example.com/video.mp4', thumbUrl: 'https://example.com/thumb.png' } as GenerationRow;
    const { result, rerender } = renderHook(({ selectedProjectId }: { selectedProjectId: string | null }) => useJoinClips({ media, isVideo: true, selectedProjectId }),
      { initialProps: { selectedProjectId: 'project-a' as string | null } });
    await act(async () => { await result.current.handleAddToJoin(); });
    await waitFor(() => expect(queue.log).toHaveBeenCalled());
    expect(queue.append).toHaveBeenCalledWith(expect.objectContaining({ entryId: 'entry-id', generationId: 'media-a', projectId: 'project-a', videoUrl: media.location, thumbnailUrl: media.thumbUrl }));
    expect(result.current.addToJoinSuccess).toBe(false);
    expect(queue.notify).not.toHaveBeenCalled();
    queue.append.mockClear();
    rerender({ selectedProjectId: null });
    await act(async () => { await result.current.handleAddToJoin(); });
    expect(queue.append).not.toHaveBeenCalled();
  });

  it('project documents: a simulated acknowledged append notifies the exact scope only afterward', async () => {
    queue.append.mockReset();
    queue.notify.mockClear();
    let finish!: (value: unknown) => void;
    queue.append.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
    const media = { id: 'media-a', location: 'https://example.com/video.mp4' } as GenerationRow;
    const { result } = renderHook(() => useJoinClips({ media, isVideo: true, selectedProjectId: 'project-a' }));
    act(() => { void result.current.handleAddToJoin(); });
    expect(queue.notify).not.toHaveBeenCalled();
    expect(result.current.addToJoinSuccess).toBe(false);
    const scope = { projectId: 'project-a', actorId: 'alice', realmId: 'realm-1' };
    await act(async () => finish(scope));
    expect(queue.notify).toHaveBeenCalledExactlyOnceWith(scope);
    expect(result.current.addToJoinSuccess).toBe(true);
  });
});
