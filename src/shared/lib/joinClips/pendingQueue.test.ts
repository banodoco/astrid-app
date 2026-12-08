import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/integrations/runtime/generated';
import { sha256Hex } from '@/tools/video-editor/data/typed/timelineBundle';
import { appendPendingJoinClip, preparePendingJoinClipAppend, readPendingJoinClipDocument, samePendingJoinClipScope } from './pendingQueue';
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
  runtime.create.mockReset();
  runtime.update.mockReset();
}

const entry = { entryId: 'entry-a', projectId: 'project-a', generationId: 'gen-a', videoUrl: 'video.mp4', timestamp: 100 };

describe('project documents: pending join queue', () => {
  beforeEach(() => {
    resetRuntime();
    _clearJoinClipsIntentsForTesting();
  });

  it('prepares an actor-keyed append, deduplicates a generation, and refuses writes while held', async () => {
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
    await expect(appendPendingJoinClip(next)).rejects.toThrow('S35-2c-B');
    expect(runtime.create).not.toHaveBeenCalled();
    expect(runtime.update).not.toHaveBeenCalled();
    expect(documents.get(ownId)).toMatchObject({ content: [entry], version: 3 });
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
