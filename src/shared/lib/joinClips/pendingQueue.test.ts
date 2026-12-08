import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/integrations/runtime/generated';
import { sha256Hex } from '@/tools/video-editor/data/typed/timelineBundle';
import { acknowledgePendingJoinClips, appendPendingJoinClip, preparePendingJoinClipAppend, readPendingJoinClipDocument, samePendingJoinClipScope } from './pendingQueue';
import { notifyJoinClipsIntent, subscribeJoinClipsIntents, _clearJoinClipsIntentsForTesting } from './intentStore';
const runtime = vi.hoisted(() => ({ identity: vi.fn(), get: vi.fn(), create: vi.fn(), update: vi.fn() }));
vi.mock('@/integrations/runtime/client', () => ({
  AstridRuntimeClient: class {
    getRecoverableIdentity = runtime.identity;
    getDocument = runtime.get;
    createDocument = runtime.create;
    updateDocument = runtime.update;
  },
}));
vi.mock('@/tools/video-editor/data/typed/timelineBundle', async importOriginal => {
  const { createHash } = await import('node:crypto');
  return {
    ...await importOriginal<typeof import('@/tools/video-editor/data/typed/timelineBundle')>(),
    sha256Hex: async (value: string) => createHash('sha256').update(value).digest('hex'),
  };
});
const kind = 'join.pending-clips';
const identity = { actorId: 'alice', realmId: 'realm-1' };
const documents = new Map<string, unknown>();
async function seed(projectId: string, content: unknown, owner = identity) {
  const id = kind + ':' + await sha256Hex(JSON.stringify([owner.realmId, owner.actorId, projectId]));
  documents.set(id, { document_id: id, project_id: projectId, kind, version: 3, content });
  return id;
}
function resetRuntime() {
  documents.clear();
  runtime.identity.mockReset().mockResolvedValue(identity);
  runtime.get.mockReset().mockImplementation(async (_project: string, id: string) => {
    if (!documents.has(id)) throw new ApiError(404, 'not_found', 'document not found');
    return documents.get(id);
  });
  runtime.create.mockReset().mockImplementation(async (project: string, id: string, kind: string, content: unknown) => {
      if (documents.has(id)) throw new ApiError(409, 'conflict', 'document exists');
      const doc = { document_id: id, project_id: project, kind, version: 1, content };
      documents.set(id, doc);
      return { ...doc, receipt: { project_id: project } };
    });
  runtime.update.mockReset().mockImplementation(async (project: string, id: string, version: number, content: unknown) => {
      const previous = documents.get(id) as { project_id: string; version: number; kind: string } | undefined;
      if (!previous || previous.project_id !== project || previous.version !== version) {
        throw new ApiError(409, 'conflict', 'stale version');
      }
      const doc = { ...previous, version: version + 1, content };
      documents.set(id, doc);
      return { ...doc, receipt: { project_id: project } };
    });
}

const entry = { entryId: 'entry-a', projectId: 'project-a', generationId: 'gen-a', videoUrl: 'video.mp4', timestamp: 100 };

describe('project documents: pending join queue', () => {
  beforeEach(() => {
    resetRuntime();
    _clearJoinClipsIntentsForTesting();
  });

  it('prepares an actor-keyed append, deduplicates a generation, and writes with a versioned receipt', async () => {
    const ownId = await seed('project-a', [entry]);
    const otherId = await seed('project-a', [{ ...entry, entryId: 'bob-entry' }], { ...identity, actorId: 'bob' });
    const result = await preparePendingJoinClipAppend({ ...entry, entryId: 'another' });
    expect(result.duplicate).toBe(true);
    expect(result.entries).toEqual([entry]);
    expect(result.snapshot.document).toMatchObject({ document_id: ownId, version: 3 });
    expect(runtime.get).not.toHaveBeenCalledWith('project-a', otherId);
    const next = { ...entry, generationId: 'gen-b', entryId: 'entry-b' };
    const pending = await preparePendingJoinClipAppend(next);
    expect(pending.duplicate).toBe(false);
    expect(pending.entries).toEqual([entry, next]);
    await expect(appendPendingJoinClip(next)).resolves.toEqual({ projectId: 'project-a', ...identity });
    expect(runtime.create).not.toHaveBeenCalled();
    expect(runtime.update).toHaveBeenCalledExactlyOnceWith('project-a', ownId, 3, [entry, next], expect.any(String));
    expect(documents.get(ownId)).toMatchObject({ content: [entry, next], version: 4 });
    expect(documents.get(otherId)).toMatchObject({ version: 3 });
  });

  it('rejects a foreign response and changed owner; absence is not a write receipt', async () => {
    const id = await seed('project-b', [{ ...entry, projectId: 'project-b' }]);
    runtime.get.mockResolvedValueOnce(documents.get(id));
    await expect(readPendingJoinClipDocument('project-a')).rejects.toThrow('scope changed');
    runtime.identity.mockResolvedValueOnce(identity).mockResolvedValueOnce({ ...identity, actorId: 'bob' });
    await expect(readPendingJoinClipDocument('project-a')).rejects.toThrow('actor changed');
    expect((await readPendingJoinClipDocument('project-a')).document).toBeNull();
    expect(runtime.create).not.toHaveBeenCalled();
  });

  it('creates a missing queue and acknowledges only observed entries at their exact version', async () => {
    const scope = await appendPendingJoinClip(entry);
    expect(scope).toEqual({ projectId: 'project-a', ...identity });
    const snapshot = await readPendingJoinClipDocument('project-a');
    const id = snapshot.document!.document_id;
    expect(runtime.create).toHaveBeenCalledExactlyOnceWith('project-a', id, kind, [entry], expect.any(String));
    const next = { ...entry, entryId: 'entry-b', generationId: 'gen-b' };
    await appendPendingJoinClip(next);
    await expect(acknowledgePendingJoinClips(snapshot, [entry.entryId])).rejects.toThrow('stale version');
    expect(documents.get(id)).toMatchObject({ version: 2, content: [entry, next] });
    const fresh = await readPendingJoinClipDocument('project-a');
    await expect(acknowledgePendingJoinClips(fresh, ['foreign'])).rejects.toThrow('scope changed');
    runtime.identity.mockResolvedValueOnce({ ...identity, actorId: 'bob' });
    await expect(acknowledgePendingJoinClips(fresh, [entry.entryId])).rejects.toThrow('actor changed');
    expect(documents.get(id)).toMatchObject({ version: 2, content: [entry, next] });
    await expect(acknowledgePendingJoinClips(fresh, [entry.entryId])).resolves.toBeUndefined();
    expect(runtime.update).toHaveBeenLastCalledWith('project-a', id, 2, [next], expect.any(String));
    expect(documents.get(id)).toMatchObject({ version: 3, content: [next] });
  });

  it('does not report success without a committed receipt', async () => {
    const id = await seed('project-a', [entry]);
    runtime.update.mockResolvedValueOnce({ ...(documents.get(id) as object), version: 4 });
    await expect(appendPendingJoinClip({ ...entry, entryId: 'entry-b', generationId: 'gen-b' })).rejects.toThrow('not acknowledged');
    expect(documents.get(id)).toMatchObject({ version: 3, content: [entry] });
  });

  it('emits exact scoped notifications with no queue payload or consumption state', () => {
    const listener = vi.fn();
    const stop = subscribeJoinClipsIntents(listener);
    const scope = { projectId: 'project-a', ...identity };
    notifyJoinClipsIntent(scope);
    expect(listener).toHaveBeenCalledExactlyOnceWith(scope);
    expect(samePendingJoinClipScope(scope, { ...scope, actorId: 'bob' })).toBe(false);
    stop();
    notifyJoinClipsIntent(scope);
    expect(listener).toHaveBeenCalledTimes(1);
  });
});
