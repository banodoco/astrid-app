// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  getProjectSelectionFallbackId,
  getProjectSelectionSnapshot,
  initializeProjectSelectionStore,
  resetProjectSelectionStoreForTests,
  setProjectSelectionSnapshot,
} from '../projectSelectionStore';

describe('projectSelectionStore', () => {
  beforeEach(() => {
    resetProjectSelectionStoreForTests();
    window.history.replaceState({}, '', '/');
    vi.spyOn(Storage.prototype, 'getItem').mockReturnValue('stale-browser-project');
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => undefined);
    vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => undefined);
  });

  afterEach(() => {
    expect(Storage.prototype.getItem).not.toHaveBeenCalled();
    expect(Storage.prototype.setItem).not.toHaveBeenCalled();
    expect(Storage.prototype.removeItem).not.toHaveBeenCalled();
    vi.restoreAllMocks();
  });

  it('starts pending and exposes the validated Runtime selection published by the hook', () => {
    initializeProjectSelectionStore();
    expect(getProjectSelectionFallbackId()).toBeNull();

    // The hook accepts this Runtime identity only after its actor/realm and
    // accessible catalog checks; this store is just the non-React projection.
    const runtimeSelection = { project: { project_id: 'proj-from-runtime' } };
    setProjectSelectionSnapshot({ selectedProjectId: runtimeSelection.project.project_id });
    expect(getProjectSelectionFallbackId()).toBe('proj-from-runtime');
    expect(getProjectSelectionSnapshot()).toEqual({ selectedProjectId: 'proj-from-runtime' });
  });

  it('does not resurrect a stale choice after Runtime selection is cleared', () => {
    initializeProjectSelectionStore('proj-from-runtime');
    setProjectSelectionSnapshot({ selectedProjectId: null });
    expect(getProjectSelectionFallbackId()).toBeNull();
    initializeProjectSelectionStore();
    expect(getProjectSelectionFallbackId()).toBeNull();
  });

  it('uses canonical project URL authority over a different Runtime resume choice', () => {
    window.history.replaceState({}, '', '/tools/image-generation?project=project-a');
    initializeProjectSelectionStore();
    expect(getProjectSelectionFallbackId()).toBe('project-a');
    setProjectSelectionSnapshot({ selectedProjectId: 'runtime-resume-project' });
    expect(getProjectSelectionFallbackId()).toBe('project-a');
    expect(getProjectSelectionFallbackId()).not.toBe('stale-browser-project');
  });

  it('does not expose a Runtime resume choice when a timeline is explicit without its project', () => {
    window.history.replaceState({}, '', '/tools/travel-between-images?timeline=main');
    initializeProjectSelectionStore();
    expect(getProjectSelectionFallbackId()).toBeNull();
    setProjectSelectionSnapshot({ selectedProjectId: 'runtime-resume-project' });
    expect(getProjectSelectionFallbackId()).toBeNull();
  });

  it('tracks canonical URL navigation without reading or persisting a browser choice', () => {
    initializeProjectSelectionStore('runtime-resume-project');
    window.history.replaceState({}, '', '/tools/image-generation?project=first');
    expect(getProjectSelectionFallbackId()).toBe('first');
    window.history.replaceState({}, '', '/tools/image-generation?project=second');
    expect(getProjectSelectionFallbackId()).toBe('second');
    window.history.replaceState({}, '', '/tools/image-generation?project=');
    expect(getProjectSelectionFallbackId()).toBeNull();
  });

  it('keeps snapshots isolated and normalizes an empty Runtime projection to null', () => {
    initializeProjectSelectionStore('runtime-project');
    const snapshot = getProjectSelectionSnapshot();
    snapshot.selectedProjectId = 'caller-mutation';
    expect(getProjectSelectionFallbackId()).toBe('runtime-project');
    setProjectSelectionSnapshot({ selectedProjectId: '  ' });
    expect(getProjectSelectionFallbackId()).toBeNull();
  });
});
