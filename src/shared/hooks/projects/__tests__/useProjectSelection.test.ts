import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { renderHook, act, waitFor, cleanup } from '@testing-library/react';
import { ApiError } from '@/integrations/runtime/generated';
import type { Project } from '@/types/project';

const runtime = vi.hoisted(() => ({
  getRecoverableIdentity: vi.fn(), currentProject: vi.fn(), selectProject: vi.fn(), clearProjectSelection: vi.fn(),
}));
vi.mock('@/integrations/runtime/client', async importOriginal => ({
  ...await importOriginal<typeof import('@/integrations/runtime/client')>(),
  AstridRuntimeClient: vi.fn(function () { return runtime; }),
}));
vi.mock('@/shared/lib/preloading', () => ({ preloadingService: { onProjectChange: vi.fn() } }));
vi.mock('@/shared/lib/errorHandling/runtimeError', () => ({ normalizeAndPresentError: vi.fn() }));

import { useProjectSelection } from '../useProjectSelection';
import { preloadingService } from '@/shared/lib/preloading';
import { normalizeAndPresentError } from '@/shared/lib/errorHandling/runtimeError';
import { getProjectSelectionFallbackId, resetProjectSelectionStoreForTests } from '@/shared/contexts/projectSelectionStore';

const project = (id: string): Project => ({ id, name: id, user_id: 'user-1' });
const savedSelection = (id: string, actorId = 'actor-1', realmId = 'realm-1') => ({
  actor_id: actorId, scope: 'workspace',
  project: { project_id: id, realm_id: realmId, archived: false }, updated_at: '2026-12-05T00:00:00Z',
});
function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

// The fake models only the established Runtime selection contract. Client tests
// separately exercise the authenticated wire route, 204 bytes and session fences.
describe('useProjectSelection', () => {
  let saved: ReturnType<typeof savedSelection> | null;
  let options: Parameters<typeof useProjectSelection>[0];
  let legacyPreferenceRead: ReturnType<typeof vi.fn>;
  let legacyPreferenceWrite: ReturnType<typeof vi.fn>;
  let localStorageMock: Record<string, string>;
  let completedResets: Set<string>;

  beforeEach(() => {
    vi.clearAllMocks();
    Object.values(runtime).forEach(mock => mock.mockReset());
    window.history.replaceState({}, '', '/');
    resetProjectSelectionStoreForTests();
    saved = null;
    completedResets = new Set();
    localStorageMock = { lastSelectedProjectId: 'stale-browser-project' };
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(key => localStorageMock[key] ?? null);
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation((key, value) => { localStorageMock[key] = value; });
    vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(key => { delete localStorageMock[key]; });
    legacyPreferenceRead = vi.fn(() => 'stale-preference-project');
    legacyPreferenceWrite = vi.fn();
    const userPreferences = Object.defineProperty({}, 'lastOpenedProjectId', {
      get: legacyPreferenceRead, set: legacyPreferenceWrite,
    });
    options = { userId: 'user-1', userPreferences, isLoadingPreferences: true, updateUserSettings: vi.fn().mockResolvedValue(undefined) };
    runtime.getRecoverableIdentity.mockResolvedValue({ actorId: 'actor-1', realmId: 'realm-1' });
    runtime.currentProject.mockImplementation(async () => {
      if (!saved) throw new ApiError(404, 'not_found', 'No project selected');
      return structuredClone(saved);
    });
    runtime.selectProject.mockImplementation(async (id: string) => { saved = savedSelection(id); return saved; });
    runtime.clearProjectSelection.mockImplementation(async (key: string) => {
      if (!completedResets.has(key)) { saved = null; completedResets.add(key); }
    });
  });

  afterEach(() => {
    cleanup();
    // Every normal selection scenario proves both retired sources are untouched,
    // including reset/delete/logout: retained legacy bytes are not an authority.
    expect(Storage.prototype.getItem).not.toHaveBeenCalledWith('lastSelectedProjectId');
    expect(Storage.prototype.setItem).not.toHaveBeenCalledWith('lastSelectedProjectId', expect.anything());
    expect(Storage.prototype.removeItem).not.toHaveBeenCalledWith('lastSelectedProjectId');
    expect(legacyPreferenceRead).not.toHaveBeenCalled();
    expect(legacyPreferenceWrite).not.toHaveBeenCalled();
    expect(options.updateUserSettings).not.toHaveBeenCalled();
    expect(localStorageMock.lastSelectedProjectId).toBe('stale-browser-project');
    vi.restoreAllMocks();
  });

  it('initializes pending with null and stays empty when Runtime and the catalog are empty', async () => {
    const { result } = renderHook(() => useProjectSelection(options));
    expect(result.current.selectedProjectId).toBeNull();
    act(() => result.current.handleProjectsLoaded([], false));
    await waitFor(() => expect(runtime.currentProject).toHaveBeenCalledOnce());
    expect(result.current.selectedProjectId).toBeNull();
    expect(runtime.selectProject).not.toHaveBeenCalled();
    expect(runtime.clearProjectSelection).not.toHaveBeenCalled();
  });

  it('selects a newly available project after an implicit empty-catalog restore in the same session', async () => {
    const { result } = renderHook(() => useProjectSelection(options));
    act(() => result.current.handleProjectsLoaded([], false));
    await waitFor(() => expect(runtime.currentProject).toHaveBeenCalledOnce());
    await act(async () => {
      await expect(runtime.currentProject.mock.results[0].value).rejects.toMatchObject({ status: 404, code: 'not_found' });
    });
    expect(result.current.selectedProjectId).toBeNull();
    expect(runtime.selectProject).not.toHaveBeenCalled();
    expect(runtime.clearProjectSelection).not.toHaveBeenCalled();

    act(() => result.current.handleProjectsLoaded([project('available')], false));
    expect(result.current.selectedProjectId).toBe('available');
    expect(getProjectSelectionFallbackId()).toBe('available');
    expect(preloadingService.onProjectChange).toHaveBeenLastCalledWith('available');
    await waitFor(() => expect(runtime.selectProject).toHaveBeenCalledWith('available', 'workspace'));
    expect(runtime.selectProject).toHaveBeenCalledOnce();
    expect(runtime.currentProject).toHaveBeenCalledOnce();
    expect(runtime.clearProjectSelection).not.toHaveBeenCalled();
  });

  it('reconsiders a later catalog after an automatic empty-catalog fallback without reopening a stale restore', async () => {
    const read = deferred<ReturnType<typeof savedSelection>>();
    runtime.currentProject.mockReturnValue(read.promise);
    const { result } = renderHook(() => useProjectSelection(options));
    await waitFor(() => expect(runtime.currentProject).toHaveBeenCalledOnce());
    act(() => result.current.setSelectedProjectId('previous'));
    await waitFor(() => expect(runtime.selectProject).toHaveBeenCalledWith('previous', 'workspace'));
    act(() => result.current.handleProjectsLoaded([], false));
    expect(result.current.selectedProjectId).toBeNull();
    await waitFor(() => expect(runtime.clearProjectSelection).toHaveBeenCalledOnce());
    await act(async () => read.resolve(savedSelection('obsolete')));
    expect(result.current.selectedProjectId).toBeNull();

    act(() => result.current.handleProjectsLoaded([project('available'), project('obsolete')], false));
    expect(result.current.selectedProjectId).toBe('available');
    expect(getProjectSelectionFallbackId()).toBe('available');
    await waitFor(() => expect(runtime.selectProject).toHaveBeenLastCalledWith('available', 'workspace'));
    expect(runtime.selectProject).toHaveBeenCalledTimes(2);
    expect(runtime.selectProject).not.toHaveBeenCalledWith('obsolete', expect.anything());
    expect(runtime.clearProjectSelection).toHaveBeenCalledOnce();
  });

  it('restores the saved Runtime project when an initially empty catalog later contains it', async () => {
    saved = savedSelection('saved');
    const { result } = renderHook(() => useProjectSelection(options));
    act(() => result.current.handleProjectsLoaded([], false));
    await waitFor(() => expect(runtime.currentProject).toHaveBeenCalledOnce());
    await act(async () => { await runtime.currentProject.mock.results[0].value; });
    expect(result.current.selectedProjectId).toBeNull();
    expect(runtime.selectProject).not.toHaveBeenCalled();
    expect(runtime.clearProjectSelection).not.toHaveBeenCalled();

    act(() => result.current.handleProjectsLoaded([project('first'), project('saved')], false));
    expect(result.current.selectedProjectId).toBe('saved');
    expect(getProjectSelectionFallbackId()).toBe('saved');
    expect(runtime.selectProject).not.toHaveBeenCalled();
    expect(runtime.clearProjectSelection).not.toHaveBeenCalled();
    expect(runtime.currentProject).toHaveBeenCalledOnce();
  });

  it('keeps an explicit reset after an empty restore when the same-session catalog becomes nonempty', async () => {
    const { result } = renderHook(() => useProjectSelection(options));
    act(() => result.current.handleProjectsLoaded([], false));
    await waitFor(() => expect(runtime.currentProject).toHaveBeenCalledOnce());
    await act(async () => {
      await expect(runtime.currentProject.mock.results[0].value).rejects.toMatchObject({ status: 404, code: 'not_found' });
    });
    act(() => result.current.setSelectedProjectId(null));
    await waitFor(() => expect(runtime.clearProjectSelection).toHaveBeenCalledOnce());

    act(() => {
      result.current.handleProjectsLoaded([project('available')], false);
      result.current.applyCrossDeviceSync([project('available')]);
    });
    expect(result.current.selectedProjectId).toBeNull();
    expect(getProjectSelectionFallbackId()).toBeNull();
    expect(runtime.selectProject).not.toHaveBeenCalled();
    expect(runtime.clearProjectSelection).toHaveBeenCalledOnce();
    expect(runtime.clearProjectSelection.mock.calls[0][0]).toEqual(expect.any(String));
    expect(runtime.currentProject).toHaveBeenCalledOnce();
  });

  it('restores the Runtime selection after catalog validation instead of resuming either legacy value', async () => {
    saved = savedSelection('project-from-runtime');
    const { result } = renderHook(() => useProjectSelection(options));
    await waitFor(() => expect(runtime.currentProject).toHaveBeenCalledOnce());
    expect(result.current.selectedProjectId).toBeNull();
    act(() => result.current.handleProjectsLoaded([project('first'), project('project-from-runtime')], false));
    await waitFor(() => expect(result.current.selectedProjectId).toBe('project-from-runtime'));
    expect(getProjectSelectionFallbackId()).toBe('project-from-runtime');
    expect(preloadingService.onProjectChange).toHaveBeenLastCalledWith('project-from-runtime');
    expect(runtime.selectProject).not.toHaveBeenCalled();
  });

  it('uses canonical project URL authority without consulting Runtime resume or stale browser storage', () => {
    window.history.replaceState({}, '', '/tools/travel-between-images?project=desert-plant-growth');
    const { result } = renderHook(() => useProjectSelection(options));
    act(() => {
      result.current.handleProjectsLoaded([project('another')], true);
      result.current.applyCrossDeviceSync([project('another')]);
      result.current.setSelectedProjectId('another');
    });
    expect(result.current.selectedProjectId).toBe('desert-plant-growth');
    expect(getProjectSelectionFallbackId()).toBe('desert-plant-growth');
    expect(runtime.currentProject).not.toHaveBeenCalled();
    expect(runtime.selectProject).not.toHaveBeenCalled();
    expect(runtime.clearProjectSelection).not.toHaveBeenCalled();
  });

  it('updates selection and fallback when canonical URL navigation changes project', () => {
    window.history.replaceState({}, '', '/tools/travel-between-images?project=first-project');
    const { result, rerender } = renderHook(() => useProjectSelection(options));
    expect(result.current.selectedProjectId).toBe('first-project');
    window.history.replaceState({}, '', '/tools/travel-between-images?project=second-project');
    rerender();
    expect(result.current.selectedProjectId).toBe('second-project');
    expect(getProjectSelectionFallbackId()).toBe('second-project');
    expect(runtime.currentProject).not.toHaveBeenCalled();
  });

  it.each(['/tools/travel-between-images?timeline=main', '/tools/image-generation?project=', '/tools/video-editor'])(
    'does not fill an explicitly incomplete document from resume: %s', path => {
      window.history.replaceState({}, '', path);
      const { result } = renderHook(() => useProjectSelection(options));
      act(() => result.current.handleProjectsLoaded([project('stale')], false));
      expect(result.current.selectedProjectId).toBeNull();
      expect(runtime.currentProject).not.toHaveBeenCalled();
      expect(runtime.selectProject).not.toHaveBeenCalled();
    },
  );

  it('clears local selection on logout/Runtime-null without clearing the durable Runtime choice', async () => {
    saved = savedSelection('cloud-project');
    const { result, rerender } = renderHook(({ userId }: { userId: string | null }) => useProjectSelection({ ...options, userId }), {
      initialProps: { userId: 'user-1' },
    });
    act(() => result.current.handleProjectsLoaded([project('cloud-project')], false));
    await waitFor(() => expect(result.current.selectedProjectId).toBe('cloud-project'));
    rerender({ userId: null });
    expect(result.current.selectedProjectId).toBeNull();
    expect(getProjectSelectionFallbackId()).toBeNull();
    expect(preloadingService.onProjectChange).toHaveBeenLastCalledWith(null);
    expect(saved?.project.project_id).toBe('cloud-project');
    expect(runtime.clearProjectSelection).not.toHaveBeenCalled();
    expect(runtime.selectProject).not.toHaveBeenCalled();
  });

  it('setSelectedProjectId updates the window and persists to Runtime for a fresh mount', async () => {
    const first = renderHook(() => useProjectSelection(options));
    act(() => first.result.current.setSelectedProjectId('new-project'));
    expect(first.result.current.selectedProjectId).toBe('new-project');
    expect(getProjectSelectionFallbackId()).toBe('new-project');
    await waitFor(() => expect(runtime.selectProject).toHaveBeenCalledWith('new-project', 'workspace'));
    first.unmount();
    const restored = renderHook(() => useProjectSelection(options));
    act(() => restored.result.current.handleProjectsLoaded([project('new-project')], false));
    await waitFor(() => expect(restored.result.current.selectedProjectId).toBe('new-project'));
    expect(runtime.selectProject).toHaveBeenCalledOnce();
  });

  it('setSelectedProjectId with null durably clears Runtime and cannot resurrect the old choice on remount', async () => {
    saved = savedSelection('old-project');
    const first = renderHook(() => useProjectSelection(options));
    act(() => first.result.current.setSelectedProjectId(null));
    expect(first.result.current.selectedProjectId).toBeNull();
    await waitFor(() => expect(runtime.clearProjectSelection).toHaveBeenCalledOnce());
    expect(runtime.clearProjectSelection.mock.calls[0][0]).toEqual(expect.any(String));
    expect(runtime.clearProjectSelection.mock.calls[0][0]).not.toBe('');
    expect(saved).toBeNull();
    const readsBeforeRemount = runtime.currentProject.mock.calls.length;
    first.unmount();
    const restored = renderHook(() => useProjectSelection(options));
    act(() => restored.result.current.handleProjectsLoaded([], false));
    await waitFor(() => expect(runtime.currentProject).toHaveBeenCalledTimes(readsBeforeRemount + 1));
    await act(async () => {
      await expect(runtime.currentProject.mock.results[readsBeforeRemount].value).rejects.toMatchObject({ status: 404, code: 'not_found' });
    });
    expect(restored.result.current.selectedProjectId).toBeNull();
    expect(getProjectSelectionFallbackId()).toBeNull();
  });

  it('handleProjectCreated selects and persists the new project', async () => {
    const { result } = renderHook(() => useProjectSelection(options));
    act(() => result.current.handleProjectCreated(project('new-proj')));
    expect(result.current.selectedProjectId).toBe('new-proj');
    await waitFor(() => expect(runtime.selectProject).toHaveBeenCalledWith('new-proj', 'workspace'));
    expect(saved?.project.project_id).toBe('new-proj');
  });

  it('handleProjectDeleted selects and persists the next available project', async () => {
    saved = savedSelection('deleted-project');
    const { result } = renderHook(() => useProjectSelection(options));
    act(() => result.current.handleProjectDeleted([project('remaining-proj')]));
    expect(result.current.selectedProjectId).toBe('remaining-proj');
    await waitFor(() => expect(runtime.selectProject).toHaveBeenCalledWith('remaining-proj', 'workspace'));
    expect(saved?.project.project_id).toBe('remaining-proj');
    expect(getProjectSelectionFallbackId()).toBe('remaining-proj');
  });

  it('handleProjectDeleted durably clears selection when no projects remain', async () => {
    saved = savedSelection('deleted-project');
    const { result } = renderHook(() => useProjectSelection(options));
    act(() => result.current.handleProjectDeleted([]));
    expect(result.current.selectedProjectId).toBeNull();
    await waitFor(() => expect(runtime.clearProjectSelection).toHaveBeenCalledOnce());
    expect(saved).toBeNull();
  });

  it('waits for the pending Runtime read before applying the first-project default', async () => {
    const read = deferred<ReturnType<typeof savedSelection>>();
    runtime.currentProject.mockReturnValue(read.promise);
    const { result } = renderHook(() => useProjectSelection(options));
    act(() => result.current.handleProjectsLoaded([project('first'), project('saved')], false));
    await waitFor(() => expect(runtime.currentProject).toHaveBeenCalled());
    expect(result.current.selectedProjectId).toBeNull();
    expect(runtime.selectProject).not.toHaveBeenCalled();
    await act(async () => read.resolve(savedSelection('saved')));
    expect(result.current.selectedProjectId).toBe('saved');
    expect(runtime.selectProject).not.toHaveBeenCalled();
  });

  it('uses the existing first-project default when Runtime reports no selection', async () => {
    const { result } = renderHook(() => useProjectSelection(options));
    act(() => result.current.handleProjectsLoaded([project('first'), project('second')], false));
    await waitFor(() => expect(result.current.selectedProjectId).toBe('first'));
    await waitFor(() => expect(runtime.selectProject).toHaveBeenCalledWith('first', 'workspace'));
  });

  it.each(['missing', 'archived'])('refuses a stale %s Runtime selection and selects an accessible default', async kind => {
    saved = savedSelection('stale');
    if (kind === 'archived') saved.project.archived = true;
    const { result } = renderHook(() => useProjectSelection(options));
    act(() => result.current.handleProjectsLoaded(kind === 'archived' ? [project('first'), project('stale')] : [project('first')], false));
    await waitFor(() => expect(result.current.selectedProjectId).toBe('first'));
    expect(runtime.selectProject).toHaveBeenCalledWith('first', 'workspace');
    expect(runtime.selectProject).not.toHaveBeenCalledWith('stale', expect.anything());
  });

  it.each(['actor', 'realm'])('refuses a Runtime selection from another %s', async kind => {
    saved = savedSelection('foreign', kind === 'actor' ? 'other-actor' : 'actor-1', kind === 'realm' ? 'other-realm' : 'realm-1');
    const { result } = renderHook(() => useProjectSelection(options));
    act(() => result.current.handleProjectsLoaded([project('foreign'), project('first')], false));
    await waitFor(() => expect(normalizeAndPresentError).toHaveBeenCalled());
    expect(result.current.selectedProjectId).toBeNull();
    expect(runtime.selectProject).not.toHaveBeenCalled();
    expect(runtime.clearProjectSelection).not.toHaveBeenCalled();
  });

  it.each([new ApiError(403, 'forbidden', 'Denied'), new TypeError('Network unavailable')])(
    'reports a failed restore without treating it as an absent choice: %s', async error => {
      runtime.currentProject.mockRejectedValue(error);
      const { result } = renderHook(() => useProjectSelection(options));
      act(() => result.current.handleProjectsLoaded([project('first')], false));
      await waitFor(() => expect(normalizeAndPresentError).toHaveBeenCalledWith(error, expect.anything()));
      expect(result.current.selectedProjectId).toBeNull();
      expect(runtime.selectProject).not.toHaveBeenCalled();
    },
  );

  it('selects a newly created default without waiting for an obsolete restore', async () => {
    const read = deferred<ReturnType<typeof savedSelection>>();
    runtime.currentProject.mockReturnValue(read.promise);
    const { result } = renderHook(() => useProjectSelection(options));
    await waitFor(() => expect(runtime.currentProject).toHaveBeenCalled());
    act(() => result.current.handleProjectsLoaded([project('new-default')], true));
    await act(async () => read.resolve(savedSelection('old')));
    expect(result.current.selectedProjectId).toBe('new-default');
    expect(runtime.selectProject).toHaveBeenCalledWith('new-default', 'workspace');
  });

  it.each(['chosen', null])('does not replace a newer window choice %s with a late restore or catalog sync', async choice => {
    const read = deferred<ReturnType<typeof savedSelection>>();
    runtime.currentProject.mockReturnValue(read.promise);
    const { result } = renderHook(() => useProjectSelection(options));
    await waitFor(() => expect(runtime.currentProject).toHaveBeenCalled());
    act(() => {
      result.current.setSelectedProjectId(choice);
      result.current.handleProjectsLoaded([project('old'), project('chosen')], false);
      result.current.applyCrossDeviceSync([project('old')]);
    });
    await act(async () => read.resolve(savedSelection('old')));
    expect(result.current.selectedProjectId).toBe(choice);
    expect(getProjectSelectionFallbackId()).toBe(choice);
  });

  it('ignores a late restore after URL navigation even before another render', async () => {
    const read = deferred<ReturnType<typeof savedSelection>>();
    runtime.currentProject.mockReturnValue(read.promise);
    const { result, rerender } = renderHook(() => useProjectSelection(options));
    act(() => result.current.handleProjectsLoaded([project('old')], false));
    await waitFor(() => expect(runtime.currentProject).toHaveBeenCalled());
    window.history.replaceState({}, '', '/tools/image-generation?project=url-project');
    await act(async () => read.resolve(savedSelection('old')));
    expect(getProjectSelectionFallbackId()).toBe('url-project');
    rerender();
    expect(result.current.selectedProjectId).toBe('url-project');
    expect(runtime.selectProject).not.toHaveBeenCalled();
    expect(runtime.clearProjectSelection).not.toHaveBeenCalled();
  });

  it('drops old-user reads and callbacks and waits for a new-user catalog', async () => {
    const read = deferred<ReturnType<typeof savedSelection>>();
    runtime.currentProject.mockReturnValueOnce(read.promise).mockResolvedValue(savedSelection('second', 'actor-2'));
    const { result, rerender } = renderHook(({ userId }) => useProjectSelection({ ...options, userId }), { initialProps: { userId: 'user-1' } });
    const oldLoaded = result.current.handleProjectsLoaded;
    await waitFor(() => expect(runtime.currentProject).toHaveBeenCalledTimes(1));
    runtime.getRecoverableIdentity.mockResolvedValue({ actorId: 'actor-2', realmId: 'realm-1' });
    rerender({ userId: 'user-2' });
    act(() => {
      oldLoaded([project('old'), project('second')], false);
      result.current.applyCrossDeviceSync([project('old'), project('second')]);
    });
    await waitFor(() => expect(runtime.currentProject).toHaveBeenCalledTimes(2));
    await act(async () => read.resolve(savedSelection('old')));
    expect(result.current.selectedProjectId).toBeNull();
    act(() => result.current.handleProjectsLoaded([project('second')], false));
    expect(result.current.selectedProjectId).toBe('second');
    expect(runtime.selectProject).not.toHaveBeenCalled();
    expect(runtime.clearProjectSelection).not.toHaveBeenCalled();
  });

  it('retains the active window choice when another window changes Runtime or emits legacy storage events', async () => {
    saved = savedSelection('first');
    const { result } = renderHook(() => useProjectSelection(options));
    act(() => result.current.handleProjectsLoaded([project('first'), project('second')], false));
    await waitFor(() => expect(result.current.selectedProjectId).toBe('first'));
    saved = savedSelection('second');
    act(() => {
      window.dispatchEvent(new StorageEvent('storage', { key: 'lastSelectedProjectId', newValue: 'stale-remote' }));
      result.current.applyCrossDeviceSync([project('second'), project('first')]);
      result.current.handleProjectsLoaded([project('second'), project('first')], false);
    });
    expect(result.current.selectedProjectId).toBe('first');
    expect(runtime.currentProject).toHaveBeenCalledOnce();
    expect(runtime.selectProject).not.toHaveBeenCalled();
  });

  it('reuses one reset key after an uncertain clear, preserving a newer other-window selection', async () => {
    const clear = runtime.clearProjectSelection.getMockImplementation()!;
    runtime.clearProjectSelection.mockImplementationOnce(async (key: string) => {
      await clear(key);
      saved = savedSelection('other-window');
      throw new TypeError('Response lost after commit');
    });
    const { result, rerender } = renderHook(() => useProjectSelection(options));
    act(() => result.current.setSelectedProjectId(null));
    rerender();
    await waitFor(() => expect(runtime.clearProjectSelection).toHaveBeenCalledTimes(2));
    const keys = runtime.clearProjectSelection.mock.calls.map(call => call[0]);
    expect(keys[0]).toEqual(expect.any(String));
    expect(keys[1]).toBe(keys[0]);
    expect(saved?.project.project_id).toBe('other-window');
    expect(result.current.selectedProjectId).toBeNull();
  });

  it('finishes reset retries before persisting a subsequent choice and allocates a new key only for a new reset', async () => {
    const firstClear = deferred<void>();
    runtime.clearProjectSelection.mockReturnValueOnce(firstClear.promise);
    const { result } = renderHook(() => useProjectSelection(options));
    act(() => { result.current.setSelectedProjectId(null); result.current.setSelectedProjectId('later'); });
    await waitFor(() => expect(runtime.clearProjectSelection).toHaveBeenCalledOnce());
    expect(result.current.selectedProjectId).toBe('later');
    expect(runtime.selectProject).not.toHaveBeenCalled();
    await act(async () => firstClear.reject(new TypeError('Uncertain response')));
    await waitFor(() => expect(runtime.selectProject).toHaveBeenCalledWith('later', 'workspace'));
    expect(saved?.project.project_id).toBe('later');
    act(() => result.current.setSelectedProjectId(null));
    await waitFor(() => expect(runtime.clearProjectSelection).toHaveBeenCalledTimes(3));
    const keys = runtime.clearProjectSelection.mock.calls.map(call => call[0]);
    expect(keys[0]).toBe(keys[1]);
    expect(keys[2]).not.toBe(keys[0]);
    expect(saved).toBeNull();
  });

  it('stops at expired-key 409 instead of issuing a new reset and reports the refusal', async () => {
    const error = new ApiError(409, 'idempotency_window_expired', 'Reset expired');
    runtime.clearProjectSelection.mockRejectedValue(error);
    const { result } = renderHook(() => useProjectSelection(options));
    act(() => result.current.setSelectedProjectId(null));
    await waitFor(() => expect(normalizeAndPresentError).toHaveBeenCalledWith(error, expect.anything()));
    expect(runtime.clearProjectSelection).toHaveBeenCalledOnce();
    expect(result.current.selectedProjectId).toBeNull();
  });

  it('bounds uncertain reset retries and reports failure with the same key on every attempt', async () => {
    const error = new TypeError('Unavailable');
    runtime.clearProjectSelection.mockRejectedValue(error);
    const { result } = renderHook(() => useProjectSelection(options));
    act(() => result.current.setSelectedProjectId(null));
    await waitFor(() => expect(normalizeAndPresentError).toHaveBeenCalledWith(error, expect.anything()));
    expect(runtime.clearProjectSelection).toHaveBeenCalledTimes(3);
    expect(new Set(runtime.clearProjectSelection.mock.calls.map(call => call[0])).size).toBe(1);
  });

  it('does not send queued writes or retry a reset after the user logs out', async () => {
    const firstClear = deferred<void>();
    runtime.clearProjectSelection.mockReturnValueOnce(firstClear.promise);
    const { result, rerender } = renderHook(({ userId }: { userId: string | null }) => useProjectSelection({ ...options, userId }), {
      initialProps: { userId: 'user-1' },
    });
    act(() => { result.current.setSelectedProjectId(null); result.current.setSelectedProjectId('queued'); });
    await waitFor(() => expect(runtime.clearProjectSelection).toHaveBeenCalledOnce());
    rerender({ userId: null });
    await act(async () => firstClear.reject(new TypeError('Connection closed')));
    expect(runtime.clearProjectSelection).toHaveBeenCalledOnce();
    expect(runtime.selectProject).not.toHaveBeenCalled();
    expect(result.current.selectedProjectId).toBeNull();
    expect(normalizeAndPresentError).not.toHaveBeenCalled();
  });
});
