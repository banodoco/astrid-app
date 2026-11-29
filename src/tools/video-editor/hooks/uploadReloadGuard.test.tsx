// @vitest-environment jsdom
import { QueryClient } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  flushDraftsBeforeReload,
  resetDraftReloadGuardsForTest,
} from '@/shared/lib/updates/draftSafeReload';
import type { AssetResolver } from '../data/AssetResolver';
import { useAssetOperations } from './useAssetOperations';

function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: Error) => void;
  const promise = new Promise<T>((yes, no) => { resolve = yes; reject = no; });
  return { promise, resolve, reject };
}

function browserWarns(): boolean {
  const event = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(event);
  return event.defaultPrevented;
}

async function expectHeld() {
  expect(browserWarns()).toBe(true);
  await expect(flushDraftsBeforeReload('update')).rejects.toThrow('Upload in progress');
  await expect(flushDraftsBeforeReload('reload')).rejects.toThrow('Upload in progress');
}

describe('upload operation reload custody', () => {
  beforeEach(resetDraftReloadGuardsForTest);
  afterEach(resetDraftReloadGuardsForTest);

  it('registers synchronously and survives unmount through upload and placement resolution', async () => {
    const prepared = deferred<{ assetId: string; entry: { file: string } }>();
    const locator = deferred<string>();
    const prepareAsset = vi.fn(() => prepared.promise);
    const resolveAssetUrl = vi.fn(() => locator.promise);
    const provider: AssetResolver = { prepareAsset, resolveAssetUrl };
    const patch = vi.fn();
    const pending = { current: 0 };
    const client = new QueryClient();
    const { result, unmount } = renderHook(() =>
      useAssetOperations(provider, 'timeline', 'user', client, pending, undefined, patch, resolveAssetUrl));
    const work = result.current.uploadAsset(new File(['clip'], 'clip.mp4', { type: 'video/mp4' }));
    expect(browserWarns()).toBe(true);
    unmount();
    await expectHeld();
    prepared.resolve({ assetId: 'asset', entry: { file: 'clip.mp4' } });
    await waitFor(() => expect(resolveAssetUrl).toHaveBeenCalledOnce());
    await expectHeld();
    expect(patch).not.toHaveBeenCalled();
    locator.resolve('https://example.com/clip.mp4');
    await work;
    expect(patch).toHaveBeenCalledWith('asset', { file: 'clip.mp4' }, 'https://example.com/clip.mp4');
    expect(pending.current).toBe(0);
    expect(browserWarns()).toBe(false);
    expect((await flushDraftsBeforeReload('reload'))()).toBe(true);
  });

  it('keeps overlapping preparations guarded until the final failure and re-arms on retry', async () => {
    type Prepared = { assetId: string; entry: { file: string } };
    const first = deferred<Prepared>();
    const second = deferred<Prepared>();
    const retry = deferred<Prepared>();
    const provider: AssetResolver = {
      prepareAsset: vi.fn().mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise).mockReturnValueOnce(retry.promise),
      resolveAssetUrl: (file) => file,
    };
    const pending = { current: 0 };
    const client = new QueryClient();
    const { result } = renderHook(() => useAssetOperations(provider, 'timeline', 'user', client, pending));
    const file = new File(['clip'], 'clip.mp4', { type: 'video/mp4' });
    const one = result.current.prepareAssetUpload(file);
    const two = result.current.prepareAssetUpload(file);
    const failed = expect(two).rejects.toThrow('upload failed');
    await expectHeld();
    first.resolve({ assetId: 'asset', entry: { file: 'clip.mp4' } });
    await one;
    await expectHeld();
    second.reject(new Error('upload failed'));
    await failed;
    expect(browserWarns()).toBe(false);
    expect((await flushDraftsBeforeReload('update'))()).toBe(true);

    const again = result.current.prepareAssetUpload(file);
    await expectHeld();
    retry.resolve({ assetId: 'asset', entry: { file: 'clip.mp4' } });
    await again;
    expect(pending.current).toBe(0);
    expect(browserWarns()).toBe(false);
  });
});
