// @vitest-environment jsdom
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { sha256Hex } from '@/tools/video-editor/data/typed/timelineBundle';
import { CustomEffectEditor } from './CustomEffectEditor';

const mocks = vi.hoisted(() => ({
  runtime: { userId: 'local-user', project: { projectId: 'project-a' }, provider: {} },
  toast: vi.fn(), success: vi.fn(), publish: vi.fn(),
}));
vi.mock('@/tools/video-editor/contexts/VideoEditorRuntimeContext.tsx', () => ({ useVideoEditorRuntime: () => mocks.runtime }));
vi.mock('@/tools/video-editor/hooks/useEffects.ts', () => ({
  useEffects: () => ({ upsertEffect: { mutateAsync: mocks.publish, isPending: false } }),
}));
vi.mock('@/shared/components/ui/toast.tsx', () => ({ toast: Object.assign(mocks.toast, { success: mocks.success }) }));
vi.mock('@/tools/video-editor/data/typed/timelineBundle', async importOriginal => {
  const { createHash } = await import('node:crypto');
  return {
    ...await importOriginal<typeof import('@/tools/video-editor/data/typed/timelineBundle')>(),
    sha256Hex: async (value: string) => createHash('sha256').update(value).digest('hex'),
  };
});
const identity = { actorId: 'alice', realmId: 'realm-1' };
const kind = 'editor.effect-drafts';

describe('project documents: effect editor acknowledgement', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.publish.mockResolvedValue(undefined);
  });

  it('does not overwrite typed code with late hydration or claim held save/clear succeeded', async () => {
    const id = kind + ':' + await sha256Hex(JSON.stringify([identity.realmId, identity.actorId, 'project-a']));
    let finish!: (value: unknown) => void;
    const doc = { document_id: id, project_id: 'project-a', kind, version: 1, content: { effect: 'old draft' } };
    const get = vi.fn().mockImplementationOnce(() => new Promise(resolve => { finish = resolve; })).mockResolvedValue(doc);
    const create = vi.fn(), update = vi.fn().mockRejectedValue(new Error('write refused'));
    mocks.runtime.provider = { getRecoverableIdentity: vi.fn().mockResolvedValue(identity), documents: { get, create, update, onChange: () => () => {} } };
    const onApply = vi.fn();
    const { container } = render(<CustomEffectEditor category="continuous" initialSlug="effect" onApply={onApply} />);
    await waitFor(() => expect(get).toHaveBeenCalledWith(id));
    const code = container.querySelectorAll('textarea')[1];
    fireEvent.change(code, { target: { value: 'new typed code' } });
    await act(async () => finish({ document_id: id, project_id: 'project-a', kind, version: 1, content: { effect: 'old draft' } }));
    expect(code.value).toBe('new typed code');

    fireEvent.click(screen.getByText('Test Draft'));
    await waitFor(() => expect(mocks.toast).toHaveBeenCalledWith(expect.objectContaining({ title: 'Draft not saved' })));
    expect(mocks.success).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('Discard'));
    await waitFor(() => expect(mocks.toast).toHaveBeenCalledWith(expect.objectContaining({ title: 'Draft not cleared' })));
    expect(code.value).toBe('new typed code');

    fireEvent.click(screen.getByText('Save'));
    await waitFor(() => expect(onApply).toHaveBeenCalledWith('effect', 'continuous'));
    expect(mocks.publish).toHaveBeenCalledWith(expect.objectContaining({ slug: 'effect', code: 'new typed code' }));
    expect(mocks.toast).toHaveBeenCalledWith(expect.objectContaining({ title: 'Effect saved; draft not cleared' }));
    expect(create).not.toHaveBeenCalled();
    expect(update).toHaveBeenCalledTimes(3);
    expect(update).toHaveBeenNthCalledWith(1, id, { effect: 'new typed code' }, 1);
    expect(update).toHaveBeenNthCalledWith(2, id, {}, 1);
    expect(update).toHaveBeenNthCalledWith(3, id, {}, 1);
  });
});
