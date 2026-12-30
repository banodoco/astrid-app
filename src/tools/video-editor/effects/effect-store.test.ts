import { describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/integrations/runtime/generated';
import { sha256Hex } from '@/tools/video-editor/data/typed/timelineBundle';
import type { DataProvider } from '@/tools/video-editor/data/DataProvider';
import { loadDraftEffects, saveDraftEffect, deleteDraftEffect, promoteDraftToTimeline } from './effect-store';

vi.mock('@/tools/video-editor/data/typed/timelineBundle', async importOriginal => {
  const { createHash } = await import('node:crypto');
  return {
    ...await importOriginal<typeof import('@/tools/video-editor/data/typed/timelineBundle')>(),
    sha256Hex: async (value: string) => createHash('sha256').update(value).digest('hex'),
  };
});
const kind = 'editor.effect-drafts';
const identity = { actorId: 'alice', realmId: 'realm-1' };
function fixture() {
  const get = vi.fn();
  const create = vi.fn();
  const update = vi.fn();
  const getRecoverableIdentity = vi.fn().mockResolvedValue(identity);
  const provider = { documents: { get, create, update }, getRecoverableIdentity } as unknown as DataProvider;
  return { scope: { projectId: 'project-a', provider }, get, create, update, getRecoverableIdentity };
}
async function document(projectId: string, content: unknown, owner = identity) {
  const id = kind + ':' + await sha256Hex(JSON.stringify([owner.realmId, owner.actorId, projectId]));
  return { document_id: id, project_id: projectId, kind, version: 3, content };
}
describe('project documents: effect drafts', () => {
  it('loads only the exact authenticated project/actor draft map and filters malformed entries', async () => {
    const f = fixture();
    const doc = await document('project-a', { effect: 'export default 1', malformed: 7 });
    f.get.mockResolvedValue(doc);
    expect(await loadDraftEffects(f.scope)).toEqual({ effect: 'export default 1' });
    expect(f.get).toHaveBeenCalledWith(doc.document_id);
    f.get.mockResolvedValue(await document('project-a', { foreign: 'code' }, { ...identity, actorId: 'bob' }));
    await expect(loadDraftEffects(f.scope)).rejects.toThrow('scope changed');
    f.get.mockResolvedValue(await document('project-b', { foreign: 'code' }));
    await expect(loadDraftEffects(f.scope)).rejects.toThrow('scope changed');
    f.get.mockResolvedValue(doc);
    f.getRecoverableIdentity.mockResolvedValueOnce(identity).mockResolvedValueOnce({ ...identity, actorId: 'bob' });
    await expect(loadDraftEffects(f.scope)).rejects.toThrow('scope changed');
  });

  it('refuses writes on read failure and distinguishes absence from read failure', async () => {
    const f = fixture();
    f.get.mockRejectedValue(new ApiError(404, 'not_found', 'missing'));
    expect(await loadDraftEffects(f.scope)).toEqual({});
    f.get.mockRejectedValue(new Error('offline'));
    await expect(loadDraftEffects(f.scope)).rejects.toThrow('offline');
    expect(await loadDraftEffects({ ...f.scope, projectId: null })).toEqual({});
    await expect(saveDraftEffect(f.scope, 'effect', 'code')).rejects.toThrow('offline');
    await expect(deleteDraftEffect(f.scope, 'effect')).rejects.toThrow('offline');
    expect(f.create).not.toHaveBeenCalled();
    expect(f.update).not.toHaveBeenCalled();
  });

  it('preserves publication ordering and reports an unacknowledged private clear', async () => {
    const f = fixture();
    const doc = await document('project-a', { effect: 'code' });
    f.get.mockResolvedValue(doc);
    f.update.mockRejectedValue(new Error('stale version'));
    const publish = vi.fn().mockResolvedValue(undefined);
    await expect(promoteDraftToTimeline(f.scope, 'effect', publish, 'continuous')).rejects.toThrow('stale version');
    expect(publish).toHaveBeenCalledExactlyOnceWith({ name: 'effect', code: 'code', category: 'continuous' });
    publish.mockRejectedValueOnce(new Error('publication refused'));
    await expect(promoteDraftToTimeline(f.scope, 'effect', publish)).rejects.toThrow('publication refused');
    expect(f.create).not.toHaveBeenCalled();
    expect(f.update).toHaveBeenCalledExactlyOnceWith(doc.document_id, {}, 3);
    expect(publish.mock.invocationCallOrder[0]).toBeLessThan(f.update.mock.invocationCallOrder[0]);
  });

  it('creates, updates and clears the authenticated draft map only on versioned receipts', async () => {
    const f = fixture();
    const doc = await document('project-a', { effect: 'code' });
    const receipt = { project_id: 'project-a' };
    f.get.mockRejectedValueOnce(new ApiError(404, 'not_found', 'missing'));
    f.create.mockResolvedValue({ ...doc, version: 1, receipt });
    await expect(saveDraftEffect(f.scope, 'effect', 'code')).resolves.toBeUndefined();
    expect(f.create).toHaveBeenCalledExactlyOnceWith(kind, { effect: 'code' }, doc.document_id);
    f.get.mockResolvedValue({ ...doc, version: 1 });
    f.update.mockResolvedValueOnce({ ...doc, version: 2, content: { effect: 'code', second: 'two' }, receipt });
    await expect(saveDraftEffect(f.scope, 'second', 'two')).resolves.toBeUndefined();
    expect(f.update).toHaveBeenNthCalledWith(1, doc.document_id, { effect: 'code', second: 'two' }, 1);
    f.get.mockResolvedValue({ ...doc, version: 2, content: { effect: 'code', second: 'two' } });
    f.update.mockResolvedValueOnce({ ...doc, version: 3, content: { second: 'two' }, receipt });
    await expect(deleteDraftEffect(f.scope, 'effect')).resolves.toBeUndefined();
    expect(f.update).toHaveBeenNthCalledWith(2, doc.document_id, { second: 'two' }, 2);
    f.update.mockResolvedValueOnce({ ...doc, version: 3 });
    await expect(deleteDraftEffect(f.scope, 'effect')).rejects.toThrow('not acknowledged');
  });

  it('does not write a foreign or retargeted draft', async () => {
    const f = fixture();
    const doc = await document('project-a', { effect: 'code' });
    f.get.mockResolvedValueOnce(await document('project-b', { effect: 'code' }));
    await expect(saveDraftEffect(f.scope, 'effect', 'next')).rejects.toThrow('scope changed');
    f.get.mockResolvedValue(doc);
    f.getRecoverableIdentity.mockResolvedValueOnce(identity).mockResolvedValueOnce(identity)
      .mockResolvedValueOnce({ ...identity, actorId: 'bob' });
    await expect(saveDraftEffect(f.scope, 'effect', 'next')).rejects.toThrow('scope changed');
    expect(f.update).not.toHaveBeenCalled();
    expect(f.create).not.toHaveBeenCalled();
  });
});
