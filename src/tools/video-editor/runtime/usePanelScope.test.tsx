// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { DataProvider } from '@/tools/video-editor/data/DataProvider.ts';
import { usePanelScope } from './usePanelScope.ts';

const providerWith = (getRecoverableIdentity?: DataProvider['getRecoverableIdentity']) =>
  ({ getRecoverableIdentity }) as unknown as DataProvider;

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => { resolve = res; reject = rej; });
  return { promise, resolve, reject };
}

describe('panel scope', () => {
  it('is the verified person and workspace with the open project, and unknown until then', async () => {
    const identity = deferred<{ actorId: string; realmId: string }>();
    const provider = providerWith(() => identity.promise);
    const { result } = renderHook(() => usePanelScope(provider, 'project-1'));
    expect(result.current).toBeUndefined();
    await act(async () => identity.resolve({ actorId: 'actor-1', realmId: 'realm-1' }));
    expect(result.current).toEqual({ person: 'actor-1', workspace: 'realm-1', project: 'project-1' });
  });

  it.each([
    ['no project is open', providerWith(async () => ({ actorId: 'a', realmId: 'r' })), null],
    ['the provider cannot verify an identity', providerWith(undefined), 'project-1'],
    ['the identity is incomplete', providerWith(async () => ({ actorId: '', realmId: 'r' })), 'project-1'],
    ['the identity check fails', providerWith(() => Promise.reject(new Error('fenced'))), 'project-1'],
  ])('stays unknown when %s', async (_reason, provider, projectId) => {
    const { result } = renderHook(() => usePanelScope(provider, projectId));
    await act(async () => undefined);
    expect(result.current).toBeUndefined();
  });

  it('never gives a project the identity that was verified for another', async () => {
    const late = deferred<{ actorId: string; realmId: string }>();
    const identity = vi.fn()
      .mockResolvedValueOnce({ actorId: 'actor-1', realmId: 'realm-1' })
      .mockReturnValueOnce(late.promise);
    const provider = providerWith(identity);
    const { result, rerender } = renderHook(({ project }) => usePanelScope(provider, project), { initialProps: { project: 'project-1' } });
    await act(async () => undefined);
    expect(result.current?.project).toBe('project-1');

    rerender({ project: 'project-2' });
    expect(result.current).toBeUndefined();
    await act(async () => late.resolve({ actorId: 'actor-2', realmId: 'realm-1' }));
    expect(result.current).toEqual({ person: 'actor-2', workspace: 'realm-1', project: 'project-2' });
  });

  it('ignores an answer that arrives after the project changed again', async () => {
    const slow = deferred<{ actorId: string; realmId: string }>();
    const identity = vi.fn()
      .mockReturnValueOnce(slow.promise)
      .mockResolvedValueOnce({ actorId: 'actor-1', realmId: 'realm-1' });
    const provider = providerWith(identity);
    const { result, rerender } = renderHook(({ project }) => usePanelScope(provider, project), { initialProps: { project: 'project-1' } });
    rerender({ project: 'project-2' });
    await act(async () => undefined);
    expect(result.current?.project).toBe('project-2');
    await act(async () => slow.resolve({ actorId: 'actor-9', realmId: 'realm-9' }));
    expect(result.current).toEqual({ person: 'actor-1', workspace: 'realm-1', project: 'project-2' });
  });
});
