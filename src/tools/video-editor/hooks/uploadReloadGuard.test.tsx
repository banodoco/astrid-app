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
import { handleFileDrop, type ParkedDrop } from '../lib/external-drop-utils';
import type { TimelineData } from '../lib/timeline-data';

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

type DropArgs = Parameters<typeof handleFileDrop>[0];
type Generation = Awaited<ReturnType<DropArgs['uploadImageGeneration']>>;

function timelineDrop(files: File[], overrides: Partial<DropArgs> = {}) {
  const dataRef = { current: {
    head: { projectId: 'project', timelineId: 'timeline' },
    tracks: [{ id: 'V1', kind: 'visual', label: 'Visual' }],
    rows: [{ id: 'V1', actions: [] }],
    registry: { assets: {} },
    config: { clips: [] },
    meta: {},
  } as unknown as TimelineData };
  const pendingOpsRef = { current: 0 };
  const parked: ParkedDrop[] = [];
  const dropAsset = vi.fn<DropArgs['dropAsset']>(() => true);
  const onDropSettled = vi.fn();
  const args: DropArgs = {
    files, dataRef, pendingOpsRef,
    dropPosition: { time: 2, trackId: 'V1', isNewTrack: false } as DropArgs['dropPosition'],
    insertAtTop: false, selectedTrackId: null,
    applyEdit: vi.fn(),
    invalidateAssetRegistry: vi.fn(async () => undefined),
    resolveAssetUrl: vi.fn(async (file: string) => file),
    registerGenerationAsset: vi.fn(),
    prepareGenerationAsset: vi.fn<NonNullable<DropArgs['prepareGenerationAsset']>>(() => ({
      assetKey: 'asset', mediaType: 'image', durationSeconds: null,
      entry: { file: 'clip.png' }, source: 'registered',
    })),
    uploadImageGeneration: vi.fn(),
    uploadVideoGeneration: vi.fn(),
    dropAsset, onDropParked: drop => parked.push(drop), onDropSettled,
    onAssetDropError: vi.fn(),
    ...overrides,
  };
  return { args, pendingOpsRef, parked, dropAsset, onDropSettled, run: () => handleFileDrop(args) };
}

const imageFile = (name: string) => new File(['image'], name, { type: 'image/png' });
const generation: Generation = {
  generationId: 'generation', variantType: 'image', imageUrl: 'https://example.com/clip.png',
  metadata: { content_type: 'image/png', original_filename: 'clip.png' },
};

describe('detached local timeline drop custody', () => {
  beforeEach(resetDraftReloadGuardsForTest);
  afterEach(resetDraftReloadGuardsForTest);

  it('outlives dispatch, holds during placement and until both attempts settle, and re-arms on parked retry', async () => {
    const first = deferred<Generation>();
    const second = deferred<Generation>();
    const retry = deferred<Generation>();
    const s = timelineDrop([imageFile('first.png'), imageFile('second.png')], {
      uploadImageGeneration: vi.fn().mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise).mockReturnValueOnce(retry.promise),
    });
    s.dropAsset.mockImplementation(() => {
      expect(browserWarns(), 'placement still owns the upload').toBe(true);
      return true;
    });

    const dispatch = s.run();
    expect(browserWarns()).toBe(true);
    await expect(dispatch).resolves.toBe(true);
    expect(s.pendingOpsRef.current).toBe(2);
    await expectHeld();

    first.resolve(generation);
    await waitFor(() => expect(s.pendingOpsRef.current).toBe(1));
    expect(s.dropAsset).toHaveBeenCalledOnce();
    await expectHeld();

    second.reject(new Error('terminal upload failure'));
    await waitFor(() => expect(s.pendingOpsRef.current).toBe(0));
    expect(s.parked).toHaveLength(1);
    expect(s.parked[0].reason).toBe('terminal upload failure');
    expect(browserWarns()).toBe(false);
    expect((await flushDraftsBeforeReload('update'))()).toBe(true);

    const retried = s.parked[0].tryAgain();
    expect(browserWarns()).toBe(true);
    await expectHeld();
    retry.resolve(generation);
    await retried;
    expect(s.dropAsset).toHaveBeenCalledTimes(2);
    expect(s.onDropSettled).toHaveBeenCalledWith(s.parked[0].id);
    expect(browserWarns()).toBe(false);
    expect((await flushDraftsBeforeReload('reload'))()).toBe(true);
  });

  it('guards queued files before the first direct preparation and releases early refusal', async () => {
    type Prepared = Awaited<ReturnType<NonNullable<DropArgs['prepareAssetUpload']>>>;
    const first = deferred<Prepared>();
    const locator = deferred<string>();
    const refused = imageFile('unsupported.png');
    const s = timelineDrop([new File(['audio'], 'first.mp3', { type: 'audio/mpeg' }), refused], {
      directAssetUploadAllFiles: true,
      mediaImportForImageVideo: false,
      prepareAssetUpload: vi.fn(() => first.promise),
      resolveAssetUrl: vi.fn(() => locator.promise),
    });
    s.dropAsset.mockImplementation(() => {
      expect(browserWarns()).toBe(true);
      return true;
    });
    const dispatch = s.run();
    await expectHeld();
    expect(s.args.prepareAssetUpload).toHaveBeenCalledOnce();
    // The second file has not started or been refused yet, but owns custody.
    await expect(flushDraftsBeforeReload('update')).rejects.toThrow('Timeline upload unsupported.png');
    expect(s.args.onAssetDropError).not.toHaveBeenCalled();
    first.resolve({ assetId: 'audio', entry: { file: 'first.mp3', type: 'audio/mpeg' } });
    await waitFor(() => expect(s.args.resolveAssetUrl).toHaveBeenCalledOnce());
    await expectHeld();
    locator.resolve('https://example.com/first.mp3');
    await dispatch;
    expect(s.dropAsset).toHaveBeenCalledOnce();
    expect(s.args.onAssetDropError).toHaveBeenCalledWith(expect.objectContaining({
      message: 'This editor backend does not support Runtime image/video imports',
    }));
    expect(s.args.uploadImageGeneration).not.toHaveBeenCalled();
    expect(browserWarns()).toBe(false);
    expect((await flushDraftsBeforeReload('reload'))()).toBe(true);
  });

  it('releases unstarted queued files on an exceptional exit without releasing the detached attempt', async () => {
    const active = deferred<Generation>();
    const s = timelineDrop([imageFile('active.png'), imageFile('throws.png'), imageFile('unstarted.png')], {
      uploadImageGeneration: vi.fn(() => active.promise),
      applyEdit: vi.fn().mockImplementationOnce(() => {}).mockImplementationOnce(() => {
        throw new Error('unexpected setup failure');
      }),
    });
    // First skeleton creation and the second skeleton creation are synchronous.
    // Force the second file setup to throw, while the first detached attempt runs.
    await expect(s.run()).rejects.toThrow('unexpected setup failure');
    expect(s.args.uploadImageGeneration).toHaveBeenCalledOnce();
    await expectHeld();
    await expect(flushDraftsBeforeReload('reload')).rejects.toThrow(/^Timeline upload active\.png: Upload in progress[^;]*$/);
    active.resolve(generation);
    await waitFor(() => expect(s.pendingOpsRef.current).toBe(0));
    expect(browserWarns()).toBe(false);
    expect((await flushDraftsBeforeReload('update'))()).toBe(true);
  });
});
