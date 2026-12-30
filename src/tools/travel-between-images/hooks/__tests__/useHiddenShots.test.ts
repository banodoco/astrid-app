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
    runtime.create.mockImplementation(async (project: string, id: string, kind: string, content: unknown) => {
      if (documents.has(id)) throw new ApiError(409, 'conflict', 'document exists');
      const doc = { document_id: id, project_id: project, kind, version: 1, content };
      documents.set(id, doc);
      return { ...doc, receipt: { project_id: project } };
    });
    runtime.update.mockImplementation(async (project: string, id: string, version: number, content: unknown) => {
      const previous = documents.get(id) as { project_id: string; version: number; kind: string } | undefined;
      if (!previous || previous.project_id !== project || previous.version !== version) {
        throw new ApiError(409, 'conflict', 'stale version');
      }
      const doc = { ...previous, version: version + 1, content };
      documents.set(id, doc);
      return { ...doc, receipt: { project_id: project } };
    });
  });

  it('hides and creates a shot document, and keeps the returned API stable across noop rerenders', async () => {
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
    const id = kind + ':' + await sha256Hex(JSON.stringify([identity.realmId, identity.actorId, 'project-a']));
    await waitFor(() => expect(documents.get(id)).toMatchObject({ version: 1, content: ['shot-1'] }));
    expect(runtime.create).toHaveBeenCalledExactlyOnceWith('project-a', id, kind, ['shot-1'], expect.any(String));
    expect(runtime.update).not.toHaveBeenCalled();
    expect(documents.size).toBe(1);
    rerender({ projectId: 'project-a' });
    expect(result.current.isHidden('shot-1')).toBe(true);
    expect(result.current.hide).toBe(initialApi.hide);
    expect(result.current.unhide).toBe(initialApi.unhide);
    expect(result.current.toggle).toBe(initialApi.toggle);
  });

  it('unhides a restored shot with a versioned update', async () => {
    const id = await seed('project-a', ['shot-1']);
    const { result } = renderHook(() => useHiddenShots('project-a'));
    await waitFor(() => expect(result.current.isHidden('shot-1')).toBe(true));
    act(() => result.current.unhide('shot-1'));
    await waitFor(() => {
      expect(result.current.isHidden('shot-1')).toBe(false);
      expect(result.current.hiddenIds.size).toBe(0);
    });
    await waitFor(() => expect(documents.get(id)).toMatchObject({ content: [], version: 2 }));
    expect(runtime.update).toHaveBeenCalledExactlyOnceWith('project-a', id, 1, [], expect.any(String));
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
    await waitFor(() => expect(documents.get(b)).toMatchObject({ content: ['shot-b'], version: 2 }));
    expect(runtime.update).toHaveBeenCalledExactlyOnceWith('project-b', b, 1, ['shot-b'], expect.any(String));
    rerender({ projectId: 'project-a' });
    await waitFor(() => {
      expect(result.current.isHidden('shot-a')).toBe(true);
      expect(result.current.isHidden('shot-b')).toBe(false);
    });
  });

  it('does not retarget a verified draft to a different actor or retry a stale write', async () => {
    const id = await seed('project-a', ['shot-1']);
    const { result } = renderHook(() => useHiddenShots('project-a'));
    await waitFor(() => expect(result.current.isHidden('shot-1')).toBe(true));
    runtime.identity.mockResolvedValueOnce({ ...identity, actorId: 'bob' });
    act(() => result.current.hide('shot-2'));
    await waitFor(() => expect(runtime.identity).toHaveBeenCalledTimes(3));
    expect(runtime.update).not.toHaveBeenCalled();
    expect(documents.get(id)).toMatchObject({ content: ['shot-1'], version: 1 });
  });

  it('does not advance or retry a stale version', async () => {
    const id = await seed('project-a', ['shot-1']);
    const { result } = renderHook(() => useHiddenShots('project-a'));
    await waitFor(() => expect(result.current.isHidden('shot-1')).toBe(true));
    documents.set(id, { ...(documents.get(id) as object), version: 2, content: ['other-edit'] });
    act(() => result.current.hide('shot-2'));
    await waitFor(() => expect(runtime.update).toHaveBeenCalledExactlyOnceWith('project-a', id, 1, ['shot-1', 'shot-2'], expect.any(String)));
    act(() => result.current.hide('shot-3'));
    expect(documents.get(id)).toMatchObject({ version: 2, content: ['other-edit'] });
    expect(runtime.update).toHaveBeenCalledTimes(1);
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
