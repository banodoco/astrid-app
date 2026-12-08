import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/integrations/runtime/generated';
import { sha256Hex } from '@/tools/video-editor/data/typed/timelineBundle';
import { useHiddenShots } from '../useHiddenShots';

const runtime = vi.hoisted(() => ({ identity: vi.fn(), get: vi.fn(), create: vi.fn(), update: vi.fn() }));
vi.mock('@/integrations/runtime/client', () => ({
  AstridRuntimeClient: class {
    getRecoverableIdentity = runtime.identity;
    getDocument = runtime.get;
    createDocument = runtime.create;
    updateDocument = runtime.update;
  },
}));
vi.mock('@/integrations/runtime/RuntimeConnectionProvider', () => ({ useRuntimeConnectionSafe: () => undefined }));
vi.mock('@/tools/video-editor/data/typed/timelineBundle', async importOriginal => {
  const { createHash } = await import('node:crypto');
  return {
    ...await importOriginal<typeof import('@/tools/video-editor/data/typed/timelineBundle')>(),
    sha256Hex: async (value: string) => createHash('sha256').update(value).digest('hex'),
  };
});
const kind = 'ui.hidden-shots';
const documents = new Map<string, unknown>();
const identity = { actorId: 'alice', realmId: 'realm-1' };
async function seed(project: string, content: unknown, owner = identity) {
  const id = kind + ':' + await sha256Hex(JSON.stringify([owner.realmId, owner.actorId, project]));
  documents.set(id, { document_id: id, project_id: project, kind, version: 1, content });
  return id;
}

describe('project documents: useHiddenShots', () => {
  beforeEach(() => {
    window.localStorage.clear();
    documents.clear();
    vi.resetAllMocks();
    runtime.identity.mockResolvedValue(identity);
    runtime.get.mockImplementation(async (_project: string, id: string) => {
      if (!documents.has(id)) throw new ApiError(404, 'not_found', 'document not found');
      return documents.get(id);
    });
  });

  it('hides a shot, leaves writes held, and keeps the returned API stable across noop rerenders', async () => {
    const { result, rerender } = renderHook(
      ({ projectId }: { projectId: string | undefined }) => useHiddenShots(projectId),
      { initialProps: { projectId: 'project-a' } },
    );
    const initialApi = result.current;
    act(() => result.current.hide('shot-1'));
    await waitFor(() => {
      expect(result.current.hiddenIds.has('shot-1')).toBe(true);
      expect(runtime.get).toHaveBeenCalled();
    });
    expect(runtime.create).not.toHaveBeenCalled();
    expect(runtime.update).not.toHaveBeenCalled();
    expect(documents.size).toBe(0);
    rerender({ projectId: 'project-a' });
    expect(result.current.isHidden('shot-1')).toBe(true);
    expect(result.current.hide).toBe(initialApi.hide);
    expect(result.current.unhide).toBe(initialApi.unhide);
    expect(result.current.toggle).toBe(initialApi.toggle);
  });

  it('unhides a restored shot and leaves the document intact while writes are held', async () => {
    const id = await seed('project-a', ['shot-1']);
    const { result } = renderHook(() => useHiddenShots('project-a'));
    await waitFor(() => expect(result.current.isHidden('shot-1')).toBe(true));
    act(() => result.current.unhide('shot-1'));
    await waitFor(() => {
      expect(result.current.isHidden('shot-1')).toBe(false);
      expect(result.current.hiddenIds.size).toBe(0);
    });
    expect(documents.get(id)).toMatchObject({ content: ['shot-1'], version: 1 });
    expect(runtime.update).not.toHaveBeenCalled();
  });

  it('keeps hidden ids isolated per project id', async () => {
    const a = await seed('project-a', ['shot-a']);
    const b = await seed('project-b', []);
    const { result, rerender } = renderHook(
      ({ projectId }: { projectId: string | undefined }) => useHiddenShots(projectId),
      { initialProps: { projectId: 'project-a' } },
    );
    await waitFor(() => expect(result.current.isHidden('shot-a')).toBe(true));
    act(() => result.current.hide('shot-a'));
    expect(runtime.get).toHaveBeenCalledWith('project-a', a);
    rerender({ projectId: 'project-b' });
    await waitFor(() => {
      expect(result.current.hiddenIds.size).toBe(0);
      expect(result.current.isHidden('shot-a')).toBe(false);
      expect(runtime.get).toHaveBeenCalledWith('project-b', b);
    });
    act(() => result.current.hide('shot-b'));
    await waitFor(() => expect(result.current.isHidden('shot-b')).toBe(true));
    expect(runtime.update).not.toHaveBeenCalled();
    rerender({ projectId: 'project-a' });
    await waitFor(() => {
      expect(result.current.isHidden('shot-a')).toBe(true);
      expect(result.current.isHidden('shot-b')).toBe(false);
    });
  });

  it('returns an empty set for absent or malformed document values and no-ops without a project id', async () => {
    await seed('broken-project', { invalid: true });
    const { result, rerender } = renderHook(
      ({ projectId }: { projectId: string | undefined }) => useHiddenShots(projectId),
      { initialProps: { projectId: 'missing-project' } },
    );
    await waitFor(() => expect(result.current.hiddenIds.size).toBe(0));
    rerender({ projectId: 'broken-project' });
    await waitFor(() => {
      expect(result.current.hiddenIds.size).toBe(0);
      expect(result.current.isHidden('shot-1')).toBe(false);
    });
    rerender({ projectId: undefined });
    act(() => {
      result.current.hide('shot-2');
      result.current.unhide('shot-2');
      result.current.toggle('shot-2');
    });
    expect(result.current.hiddenIds.size).toBe(0);
    expect(runtime.create).not.toHaveBeenCalled();
    expect(runtime.update).not.toHaveBeenCalled();
    expect(runtime.get.mock.calls.every(([project]) => !!project)).toBe(true);
  });

  it('ignores legacy storage, requests only the authenticated actor key, and drops late project reads', async () => {
    window.localStorage.setItem('astrid-hidden-shots:project-a', '["old"]');
    const foreign = await seed('project-a', ['foreign'], { ...identity, actorId: 'bob' });
    const alice = await seed('project-a', ['alice']);
    let finish!: (value: unknown) => void;
    runtime.get.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const { result, rerender } = renderHook(({ projectId }) => useHiddenShots(projectId),
      { initialProps: { projectId: 'project-a' } });
    await waitFor(() => expect(runtime.get).toHaveBeenCalledWith('project-a', alice));
    rerender({ projectId: 'project-b' });
    await act(async () => finish(documents.get(alice)));
    expect(result.current.hiddenIds.size).toBe(0);
    expect(runtime.get).not.toHaveBeenCalledWith('project-a', foreign);
    expect(window.localStorage.getItem('astrid-hidden-shots:project-a')).toBe('["old"]');
  });
});
