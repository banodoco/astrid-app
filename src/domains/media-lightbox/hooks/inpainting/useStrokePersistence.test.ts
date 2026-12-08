import { act, renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { GenerationRow } from '@/domains/generation/types';
import { ApiError } from '@/integrations/runtime/generated';
import { sha256Hex } from '@/tools/video-editor/data/typed/timelineBundle';
import { useStrokePersistence } from './useStrokePersistence';
import type { BrushStroke } from './types';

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
const kind = 'media.stroke-draft';
const identity = { actorId: 'alice', realmId: 'realm-1' };
const documents = new Map<string, unknown>();
const stroke: BrushStroke = { id: 'stroke', points: [{ x: 1, y: 2 }], isErasing: false, brushSize: 17 };
const media = { id: 'media-a' } as GenerationRow;
type Props = { selectedProjectId: string | null; activeVariantId: string | null; media: GenerationRow };
const initial: Props = { selectedProjectId: 'project-a', activeVariantId: 'variant-a', media };
const hook = (props: Props) => useStrokePersistence({ ...props, isInpaintMode: true });
async function seed(project: string, variant: string | null, content: unknown, owner = identity, mediaId = media.id) {
  const id = kind + ':' + await sha256Hex(JSON.stringify([owner.realmId, owner.actorId, project, mediaId, variant]));
  documents.set(id, { document_id: id, project_id: project, kind, version: 1, content });
  return id;
}

describe('project documents: strokes', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    documents.clear();
    window.localStorage.clear();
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

  it('restores separate stroke arrays and brush size; persists local edits and clear with CAS', async () => {
    const id = await seed('project-a', 'variant-a', { inpaintStrokes: [stroke], annotationStrokes: [stroke], brushSize: 17 });
    const { result, unmount } = renderHook(hook, { initialProps: initial });
    await waitFor(() => expect(result.current.brushSize).toBe(17));
    expect(result.current.inpaintStrokes).toEqual([stroke]);
    expect(result.current.annotationStrokes).toEqual([stroke]);
    act(() => {
      result.current.setInpaintStrokes([]);
      result.current.setAnnotationStrokes(previous => [...previous, { ...stroke, id: 'another' }]);
      result.current.setBrushSize(22);
    });
    expect(result.current.inpaintStrokes).toEqual([]);
    expect(result.current.annotationStrokes).toHaveLength(2);
    expect(result.current.brushSize).toBe(22);
    await waitFor(() => expect(documents.get(id)).toMatchObject({
      version: 2, content: { inpaintStrokes: [], annotationStrokes: [stroke, { ...stroke, id: 'another' }], brushSize: 22 },
    }));
    expect(runtime.update).toHaveBeenCalledExactlyOnceWith('project-a', id, 1,
      { inpaintStrokes: [], annotationStrokes: [stroke, { ...stroke, id: 'another' }], brushSize: 22 }, expect.any(String));
    unmount();
    expect(runtime.get).toHaveBeenCalledWith('project-a', id);
    expect(runtime.create).not.toHaveBeenCalled();
  });

  it('isolates projects, actors, media and variants and does not read old stroke keys', async () => {
    window.localStorage.setItem('inpaint-data-media-a-variant-variant-a', JSON.stringify({ strokes: [stroke] }));
    const a = await seed('project-a', 'variant-a', { inpaintStrokes: [stroke], annotationStrokes: [], brushSize: 17 });
    const b = await seed('project-b', 'variant-a', { inpaintStrokes: [], annotationStrokes: [], brushSize: 31 });
    const variant = await seed('project-a', null, { inpaintStrokes: [], annotationStrokes: [], brushSize: 43 });
    const foreign = await seed('project-a', 'variant-a', { inpaintStrokes: [stroke], annotationStrokes: [], brushSize: 99 }, { ...identity, actorId: 'bob' });
    const { result, rerender } = renderHook(hook, { initialProps: initial });
    await waitFor(() => expect(result.current.brushSize).toBe(17));
    rerender({ ...initial, selectedProjectId: 'project-b' });
    await waitFor(() => expect(result.current.brushSize).toBe(31));
    expect(result.current.inpaintStrokes).toEqual([]);
    rerender({ ...initial, activeVariantId: null });
    await waitFor(() => expect(result.current.brushSize).toBe(43));
    rerender({ ...initial, media: { id: 'media-b' } as GenerationRow });
    await waitFor(() => expect(result.current.brushSize).toBe(20));
    expect(result.current.inpaintStrokes).toEqual([]);
    rerender({ ...initial, selectedProjectId: null });
    expect(result.current.inpaintStrokes).toEqual([]);
    expect(runtime.get.mock.calls.map(call => call[1])).toEqual(expect.arrayContaining([a, b, variant]));
    expect(runtime.get).not.toHaveBeenCalledWith('project-a', foreign);
    expect(runtime.get.mock.calls.every(([project]) => !!project)).toBe(true);
    expect(runtime.update).not.toHaveBeenCalled();
    expect(window.localStorage.getItem('inpaint-data-media-a-variant-variant-a')).not.toBeNull();
  });

  it('creates a scoped missing stroke draft and advances only on a receipt', async () => {
    const id = kind + ':' + await sha256Hex(JSON.stringify([identity.realmId, identity.actorId, 'project-a', media.id, 'variant-a']));
    const { result } = renderHook(hook, { initialProps: initial });
    await waitFor(() => expect(runtime.identity).toHaveBeenCalledTimes(2));
    await act(async () => {});
    act(() => result.current.setBrushSize(31));
    await waitFor(() => expect(documents.get(id)).toMatchObject({ version: 1, content: { brushSize: 31 } }));
    expect(runtime.create).toHaveBeenCalledExactlyOnceWith('project-a', id, kind,
      { inpaintStrokes: [], annotationStrokes: [], brushSize: 31 }, expect.any(String));
    act(() => result.current.setBrushSize(32));
    await waitFor(() => expect(documents.get(id)).toMatchObject({ version: 2, content: { brushSize: 32 } }));
    expect(runtime.update).toHaveBeenCalledExactlyOnceWith('project-a', id, 1,
      { inpaintStrokes: [], annotationStrokes: [], brushSize: 32 }, expect.any(String));
  });

  it('refuses actor retarget before the stroke write', async () => {
    const id = await seed('project-a', 'variant-a', { inpaintStrokes: [], annotationStrokes: [], brushSize: 17 });
    const { result } = renderHook(hook, { initialProps: initial });
    await waitFor(() => expect(result.current.brushSize).toBe(17));
    runtime.identity.mockResolvedValueOnce({ ...identity, actorId: 'bob' });
    act(() => result.current.setBrushSize(99));
    await waitFor(() => expect(runtime.identity).toHaveBeenCalledTimes(3));
    expect(runtime.update).not.toHaveBeenCalled();
    expect(documents.get(id)).toMatchObject({ version: 1, content: { brushSize: 17 } });
  });

  it('never applies an outstanding read to another project or overwrites a newer edit', async () => {
    const a = await seed('project-a', 'variant-a', { inpaintStrokes: [stroke], annotationStrokes: [], brushSize: 17 });
    let finish!: (value: unknown) => void;
    runtime.get.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const { result, rerender } = renderHook(hook, { initialProps: initial });
    await waitFor(() => expect(runtime.get).toHaveBeenCalledWith('project-a', a));
    rerender({ ...initial, selectedProjectId: 'project-b' });
    act(() => result.current.setBrushSize(55));
    await act(async () => finish(documents.get(a)));
    expect(result.current.brushSize).toBe(55);
    expect(result.current.inpaintStrokes).toEqual([]);
    expect(runtime.create).not.toHaveBeenCalled();
    expect(runtime.update).not.toHaveBeenCalled();
  });
});
