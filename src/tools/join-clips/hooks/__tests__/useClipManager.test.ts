import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, act, waitFor } from '@testing-library/react';

// Mock external dependencies
vi.mock('@/shared/components/ui/runtime/sonner', () => ({
  toast: Object.assign(vi.fn(), {
    error: vi.fn(),
    success: vi.fn(),
    warning: vi.fn(),
    info: vi.fn(),
  }),
}));

vi.mock('@/shared/lib/errorHandling/runtimeError', () => ({
  normalizeAndPresentError: vi.fn(),
}));

vi.mock('@/shared/lib/operationResult', () => ({
  toOperationResultError: vi.fn((r: unknown) => r),
}));

vi.mock('@/shared/lib/joinClips/intentStore', () => ({
  subscribeJoinClipsIntents: vi.fn().mockReturnValue(() => {}),
}));
const scope = vi.hoisted(() => ({ resolve: vi.fn() }));
vi.mock('@/shared/lib/joinClips/pendingQueue', () => ({
  resolvePendingJoinClipScope: scope.resolve,
  samePendingJoinClipScope: (a: { projectId: string; actorId: string; realmId: string }, b: { projectId: string; actorId: string; realmId: string }) =>
    a.projectId === b.projectId && a.actorId === b.actorId && a.realmId === b.realmId,
}));

// Mock dnd-kit (these hooks require DOM context)
vi.mock('@dnd-kit/core', () => ({
  useSensor: vi.fn().mockReturnValue({}),
  useSensors: vi.fn().mockReturnValue([]),
  MouseSensor: {},
  TouchSensor: {},
  KeyboardSensor: {},
}));

vi.mock('@dnd-kit/sortable', () => ({
  sortableKeyboardCoordinates: vi.fn(),
  arrayMove: (arr: unknown[], from: number, to: number) => {
    const result = [...arr];
    const [removed] = result.splice(from, 1);
    result.splice(to, 0, removed);
    return result;
  },
}));

// Mock the clip manager service
const mockGetCachedClipsCount = vi.fn().mockReturnValue(0);
const mockSetCachedClipsCount = vi.fn();
const mockPreloadPosterImages = vi.fn().mockResolvedValue([]);
const mockConsumePendingJoinClips = vi.fn().mockResolvedValue({
  ok: true,
  value: [],
  policy: 'best_effort',
  recoverable: false,
});
const mockApplyPendingClipActions = vi.fn((prev: unknown[]) => prev);
const mockBuildInitialClipsFromSettings = vi.fn().mockReturnValue({
  clips: [],
  transitionPrompts: [],
  posterUrlsToPreload: [],
});
const mockPadClipsWithEmptySlots = vi.fn((clips: unknown[]) => clips);
const mockCreateEmptyClip = vi.fn().mockImplementation(() => ({
  id: `empty-${Math.random().toString(36).slice(2)}`,
  url: '',
  loaded: false,
  playing: false,
}));
const mockBuildClipsToSave = vi.fn().mockReturnValue([]);
const mockBuildPromptsToSave = vi.fn().mockReturnValue([]);
const mockGetClipsNeedingDuration = vi.fn().mockReturnValue([]);
const mockLoadClipDuration = vi.fn();
const mockNormalizeClipSlots = vi.fn().mockReturnValue(null);
const mockReorderClipsAndPrompts = vi.fn();
const mockClearClipVideo = vi.fn();

vi.mock('../../lib/clipManagerService', () => ({
  getCachedClipsCount: (...args: unknown[]) => mockGetCachedClipsCount(...args),
  setCachedClipsCount: (...args: unknown[]) => mockSetCachedClipsCount(...args),
  preloadPosterImages: (...args: unknown[]) => mockPreloadPosterImages(...args),
  tryConsumePendingJoinClips: (...args: unknown[]) => mockConsumePendingJoinClips(...args),
  applyPendingClipActions: (...args: unknown[]) => mockApplyPendingClipActions(...args),
  buildInitialClipsFromSettings: (...args: unknown[]) => mockBuildInitialClipsFromSettings(...args),
  padClipsWithEmptySlots: (...args: unknown[]) => mockPadClipsWithEmptySlots(...args),
  createEmptyClip: (...args: unknown[]) => mockCreateEmptyClip(...args),
  buildClipsToSave: (...args: unknown[]) => mockBuildClipsToSave(...args),
  buildPromptsToSave: (...args: unknown[]) => mockBuildPromptsToSave(...args),
  getClipsNeedingDuration: (...args: unknown[]) => mockGetClipsNeedingDuration(...args),
  tryLoadClipDuration: (...args: unknown[]) => mockLoadClipDuration(...args),
  normalizeClipSlots: (...args: unknown[]) => mockNormalizeClipSlots(...args),
  reorderClipsAndPrompts: (...args: unknown[]) => mockReorderClipsAndPrompts(...args),
  clearClipVideo: (...args: unknown[]) => mockClearClipVideo(...args),
}));

import { useClipManager } from '../useClipManager';

function createDefaultParams() {
  return {
    selectedProjectId: 'proj-1',
    joinSettings: {
      settings: {
        clips: [],
        transitionPrompts: [],
      },
      updateField: vi.fn(),
      updateFields: vi.fn(),
    } as unknown,
    settingsLoaded: true,
    loopFirstClip: false,
  };
}

describe('useClipManager', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    scope.resolve.mockResolvedValue({ projectId: 'proj-1', actorId: 'alice', realmId: 'realm-1' });
    mockConsumePendingJoinClips.mockResolvedValue({ ok: true, value: [], policy: 'best_effort', recoverable: false });
    // Reset createEmptyClip to provide unique IDs
    let counter = 0;
    mockCreateEmptyClip.mockImplementation(() => ({
      id: `empty-${counter++}`,
      url: '',
      loaded: false,
      playing: false,
    }));
  });

  it('returns initial state with empty clips', () => {
    const { result } = renderHook(() => useClipManager(createDefaultParams()));

    // Initial state from the hook
    expect(result.current.clips).toBeDefined();
    expect(result.current.transitionPrompts).toEqual([]);
    expect(result.current.lightboxClip).toBeNull();
    expect(result.current.isLoadingPersistedMedia).toBe(false);
  });

  it('initializes clips from settings when settingsLoaded', async () => {
    const initialClips = [
      { id: 'c1', url: 'https://example.com/v1.mp4', loaded: false, playing: false },
    ];
    mockBuildInitialClipsFromSettings.mockReturnValue({
      clips: initialClips,
      transitionPrompts: [],
      posterUrlsToPreload: [],
    });
    mockPadClipsWithEmptySlots.mockReturnValue([
      ...initialClips,
      { id: 'empty-0', url: '', loaded: false, playing: false },
    ]);

    const params = createDefaultParams();

    renderHook(() => useClipManager(params));

    await waitFor(() => {
      expect(mockBuildInitialClipsFromSettings).toHaveBeenCalledWith(params.joinSettings.settings);
    });
  });

  it('creates 2 empty clips when no initial clips from settings', async () => {
    mockBuildInitialClipsFromSettings.mockReturnValue({
      clips: [],
      transitionPrompts: [],
      posterUrlsToPreload: [],
    });

    renderHook(() => useClipManager(createDefaultParams()));

    await waitFor(() => {
      expect(mockCreateEmptyClip).toHaveBeenCalled();
    });
  });

  it('consumes pending join clips when settings are loaded', async () => {
    mockConsumePendingJoinClips.mockResolvedValue({
      ok: true,
      value: [
        {
          type: 'fill' as const,
          clip: { id: 'pending-1', url: 'https://example.com/pending.mp4', loaded: false, playing: false },
        },
      ],
      policy: 'best_effort',
      recoverable: false,
    });

    renderHook(() => useClipManager(createDefaultParams()));

    await waitFor(() => {
      expect(mockConsumePendingJoinClips).toHaveBeenCalledWith({ projectId: 'proj-1' });
    });
  });

  it('project documents: cannot apply a prepared batch before a Runtime acknowledgement', async () => {
    const acknowledge = vi.fn().mockRejectedValue(new Error('S35-2c-B'));
    mockConsumePendingJoinClips.mockResolvedValue({
      ok: true,
      value: [{ type: 'deferred_insert', clip: { id: 'pending-1', url: 'video.mp4', loaded: false, playing: false } }],
      acknowledgement: { scope: { projectId: 'proj-1', actorId: 'alice', realmId: 'realm-1' }, acknowledge },
    });
    renderHook(() => useClipManager(createDefaultParams()));
    await waitFor(() => expect(acknowledge).toHaveBeenCalled());
    expect(mockApplyPendingClipActions).not.toHaveBeenCalled();
  });

  it('project documents: simulated Runtime receipt must precede application of the current batch', async () => {
    let finish!: () => void;
    const acknowledge = vi.fn().mockImplementation(() => new Promise<void>(resolve => { finish = resolve; }));
    const actions = [{ type: 'deferred_insert', clip: { id: 'pending-1', url: 'video.mp4', loaded: false, playing: false } }];
    mockConsumePendingJoinClips.mockResolvedValue({
      ok: true, value: actions,
      acknowledgement: { scope: { projectId: 'proj-1', actorId: 'alice', realmId: 'realm-1' }, acknowledge },
    });
    renderHook(() => useClipManager(createDefaultParams()));
    await waitFor(() => expect(acknowledge).toHaveBeenCalledTimes(1));
    expect(mockApplyPendingClipActions).not.toHaveBeenCalled();
    await act(async () => finish());
    await waitFor(() => expect(mockApplyPendingClipActions).toHaveBeenCalledWith(expect.any(Array), actions));
  });

  it('project documents: does not acknowledge another actor’s prepared batch', async () => {
    const acknowledge = vi.fn();
    mockConsumePendingJoinClips.mockResolvedValue({
      ok: true, value: [],
      acknowledgement: { scope: { projectId: 'proj-1', actorId: 'bob', realmId: 'realm-1' }, acknowledge },
    });
    renderHook(() => useClipManager(createDefaultParams()));
    await waitFor(() => expect(scope.resolve).toHaveBeenCalledWith('proj-1'));
    expect(acknowledge).not.toHaveBeenCalled();
    expect(mockApplyPendingClipActions).not.toHaveBeenCalled();
  });

  it('handleRemoveClip does not remove when only 2 clips', () => {
    const { result } = renderHook(() => useClipManager(createDefaultParams()));

    // Set up clips with exactly 2
    act(() => {
      result.current.setClips([
        { id: 'c1', url: 'url1', loaded: false, playing: false },
        { id: 'c2', url: 'url2', loaded: false, playing: false },
      ]);
    });

    act(() => {
      result.current.handleRemoveClip('c1');
    });

    // Should still have 2 clips (minimum enforced)
    expect(result.current.clips).toHaveLength(2);
  });

  it('handleRemoveClip removes clip when more than 2', () => {
    const { result } = renderHook(() => useClipManager(createDefaultParams()));

    act(() => {
      result.current.setClips([
        { id: 'c1', url: 'url1', loaded: false, playing: false },
        { id: 'c2', url: 'url2', loaded: false, playing: false },
        { id: 'c3', url: 'url3', loaded: false, playing: false },
      ]);
    });

    act(() => {
      result.current.handleRemoveClip('c2');
    });

    expect(result.current.clips).toHaveLength(2);
    expect(result.current.clips.find(c => c.id === 'c2')).toBeUndefined();
  });

  it('handlePromptChange adds new transition prompt', () => {
    const { result } = renderHook(() => useClipManager(createDefaultParams()));

    act(() => {
      result.current.handlePromptChange('c2', 'smooth transition');
    });

    expect(result.current.transitionPrompts).toContainEqual({
      id: 'c2',
      prompt: 'smooth transition',
    });
  });

  it('handlePromptChange updates existing transition prompt', () => {
    const { result } = renderHook(() => useClipManager(createDefaultParams()));

    act(() => {
      result.current.handlePromptChange('c2', 'first prompt');
    });

    act(() => {
      result.current.handlePromptChange('c2', 'updated prompt');
    });

    const prompts = result.current.transitionPrompts.filter(p => p.id === 'c2');
    expect(prompts).toHaveLength(1);
    expect(prompts[0].prompt).toBe('updated prompt');
  });

  it('setLightboxClip opens and closes lightbox', () => {
    const { result } = renderHook(() => useClipManager(createDefaultParams()));

    const clip = { id: 'c1', url: 'url1', loaded: false, playing: false };
    act(() => {
      result.current.setLightboxClip(clip);
    });

    expect(result.current.lightboxClip).toEqual(clip);

    act(() => {
      result.current.setLightboxClip(null);
    });

    expect(result.current.lightboxClip).toBeNull();
  });

  it('does not initialize clips before settingsLoaded', () => {
    const params = createDefaultParams();
    params.settingsLoaded = false;

    renderHook(() => useClipManager(params));

    expect(mockBuildInitialClipsFromSettings).not.toHaveBeenCalled();
  });

  it('does not initialize clips without selectedProjectId', () => {
    const params = createDefaultParams();
    params.selectedProjectId = null;

    renderHook(() => useClipManager(params));

    expect(mockBuildInitialClipsFromSettings).not.toHaveBeenCalled();
  });

  it('preloads poster images when initial clips have poster URLs', async () => {
    const initialClips = [
      { id: 'c1', url: 'https://example.com/v1.mp4', posterUrl: 'poster1.jpg', loaded: false, playing: false },
    ];
    mockBuildInitialClipsFromSettings.mockReturnValue({
      clips: initialClips,
      transitionPrompts: [],
      posterUrlsToPreload: ['poster1.jpg'],
    });
    mockPadClipsWithEmptySlots.mockReturnValue(initialClips);

    renderHook(() => useClipManager(createDefaultParams()));

    await waitFor(() => {
      expect(mockPreloadPosterImages).toHaveBeenCalledWith(
        ['poster1.jpg'],
        expect.any(Set),
      );
    });
  });

  it('resets state when project changes', () => {
    const params = createDefaultParams();
    const { rerender } = renderHook(
      ({ p }) => useClipManager(p),
      { initialProps: { p: params } },
    );

    const newParams = {
      ...params,
      selectedProjectId: 'proj-2',
    };

    rerender({ p: newParams });

    // After project change, the hook resets state.
    // The exact behavior depends on internal effects, but we verify
    // getCachedClipsCount is called with the new project
    expect(mockGetCachedClipsCount).toHaveBeenCalledWith('proj-2');
  });

});
