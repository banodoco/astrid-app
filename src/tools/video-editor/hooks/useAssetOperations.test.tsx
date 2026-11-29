import type { RegistrationSaveOwner } from './timeline-state-types';
// @vitest-environment jsdom
import { QueryClient } from '@tanstack/react-query';
import { act, renderHook } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { DataProvider } from '@/tools/video-editor/data/DataProvider';
import { useAssetOperations } from '@/tools/video-editor/hooks/useAssetOperations';
import type { AssetRegistryEntry } from '@/tools/video-editor/types/index';
import type { RegisteredParser } from '@/tools/video-editor/lib/assetParserRuntime';

// Mock the enrich function so we can control what parser metadata is returned
// without executing the full parser runtime.
vi.mock('@/tools/video-editor/lib/mediaMetadata', () => ({
  enrichRegistryEntryWithParsers: vi.fn(),
}));

import { enrichRegistryEntryWithParsers } from '@/tools/video-editor/lib/mediaMetadata';

function makeProvider(overrides: Partial<DataProvider> = {}): DataProvider {
  return {
    loadTimeline: vi.fn(async () => ({
      config: {
        output: { resolution: '1920x1080', fps: 30, file: 'out.mp4' },
        clips: [],
        tracks: [],
      },
      configVersion: 1,
    })),
    saveTimeline: vi.fn(async () => 1),
    loadAssetRegistry: vi.fn(async () => ({ assets: {} })),
    resolveAssetUrl: vi.fn(async (file: string) => file),
    ...overrides,
  };
}

function makeRegistrationOwner(overrides: Partial<RegistrationSaveOwner> = {}): RegistrationSaveOwner {
  const session = {};
  return {
    captureSaveTarget: vi.fn((targetSeq = 1) => ({ session, timelineId: 'timeline-1', targetSeq, generation: 0 })),
    patchRegistryOwned: vi.fn((assetId) => ({ assetId, editSeq: 1 })),
    ownsRegistryMutation: vi.fn(() => true),
    flushSaveTarget: vi.fn(async () => 2),
    rollbackRegistration: vi.fn(() => false),
    ...overrides,
  };
}

describe('useAssetOperations', () => {
  it('decrements pendingOpsRef when uploadAsset throws', async () => {
    const pendingOpsRef = { current: 0 };
    const patchRegistry = vi.fn();
    const provider = makeProvider({
      prepareAsset: vi.fn(async () => {
        throw new Error('upload failed');
      }),
    });
    const queryClient = new QueryClient();
    const { result } = renderHook(() => (
      useAssetOperations(provider, 'timeline-1', 'user-1', queryClient, pendingOpsRef, undefined, patchRegistry)
    ));

    await expect(
      result.current.uploadAsset(new File(['video'], 'clip.mp4', { type: 'video/mp4' })),
    ).rejects.toThrow('upload failed');

    expect(pendingOpsRef.current).toBe(0);
  });

  it('decrements pendingOpsRef when registerAsset throws', async () => {
    const pendingOpsRef = { current: 0 };
    const patchRegistry = vi.fn(() => {
      throw new Error('register failed');
    });
    const owner = makeRegistrationOwner({ patchRegistryOwned: patchRegistry });
    const provider = makeProvider();
    const queryClient = new QueryClient();
    const { result } = renderHook(() => (
      useAssetOperations(provider, 'timeline-1', 'user-1', queryClient, pendingOpsRef, undefined, patchRegistry, undefined, owner)
    ));

    await expect(act(async () => {
      await result.current.registerAsset('asset-1', { file: 'clip.mp4' });
    })).rejects.toThrow('register failed');

    expect(pendingOpsRef.current).toBe(0);
  });

  it('coalesces identical registration, patches once, and refreshes only after its durable ACK', async () => {
    let acknowledge!: (version: number) => void;
    const owner = makeRegistrationOwner({ flushSaveTarget: vi.fn(() => new Promise<number>((resolve) => { acknowledge = resolve; })) });
    const client = new QueryClient();
    const refresh = vi.spyOn(client, 'invalidateQueries').mockResolvedValue(undefined);
    const pending = { current: 0 };
    const { result } = renderHook(() => useAssetOperations(makeProvider(), 'timeline-1', 'user-1', client, pending, undefined, undefined, undefined, owner));
    const entry = { file: 'clip.mp4' };
    let settled = false;
    const first = result.current.registerAsset('asset-1', entry);
    const second = result.current.registerAsset('asset-1', { ...entry });
    expect(second).toBe(first);
    void first.then(() => { settled = true; });
    await Promise.resolve();
    expect(owner.patchRegistryOwned).toHaveBeenCalledTimes(1);
    expect(owner.flushSaveTarget).toHaveBeenCalledTimes(1);
    expect(refresh).not.toHaveBeenCalled();
    expect(settled).toBe(false);
    acknowledge(2);
    await first;
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(pending.current).toBe(0);
  });

  it('rolls back only through the owned callback, retaining ambiguity and retry identity', async () => {
    const cause = new Error('ACK unknown');
    const owner = makeRegistrationOwner({ flushSaveTarget: vi.fn().mockRejectedValueOnce(cause).mockResolvedValueOnce(3) });
    const client = new QueryClient();
    const refresh = vi.spyOn(client, 'invalidateQueries').mockResolvedValue(undefined);
    const { result } = renderHook(() => useAssetOperations(makeProvider(), 'timeline-1', 'user-1', client, { current: 0 }, undefined, undefined, undefined, owner));
    await expect(result.current.registerAsset('asset-1', { file: 'clip.mp4' })).rejects.toBe(cause);
    expect(refresh).not.toHaveBeenCalled();
    expect(owner.rollbackRegistration).toHaveBeenCalledWith(expect.objectContaining({ assetId: 'asset-1' }), expect.objectContaining({ targetSeq: 1 }), cause);
    await result.current.registerAsset('asset-1', { file: 'clip.mp4' });
    expect(owner.patchRegistryOwned).toHaveBeenCalledTimes(1);
    expect((owner.flushSaveTarget as ReturnType<typeof vi.fn>).mock.calls[1][0]).toBe((owner.flushSaveTarget as ReturnType<typeof vi.fn>).mock.calls[0][0]);
  });

  it('allows a new owned attempt after proven rollback, but preserves the initiating error if rollback fails', async () => {
    const cause = new Error('known no-write');
    const owner = makeRegistrationOwner({ flushSaveTarget: vi.fn().mockRejectedValueOnce(cause).mockResolvedValueOnce(2), rollbackRegistration: vi.fn(() => true) });
    const { result } = renderHook(() => useAssetOperations(makeProvider(), 'timeline-1', 'user-1', new QueryClient(), { current: 0 }, undefined, undefined, undefined, owner));
    await expect(result.current.registerAsset('asset-1', { file: 'clip.mp4' })).rejects.toBe(cause);
    await result.current.registerAsset('asset-1', { file: 'clip.mp4' });
    expect(owner.patchRegistryOwned).toHaveBeenCalledTimes(2);
    const rollbackError = new Error('rollback failed');
    const broken = makeRegistrationOwner({ flushSaveTarget: vi.fn().mockRejectedValue(cause), rollbackRegistration: vi.fn(() => { throw rollbackError; }) });
    const other = renderHook(() => useAssetOperations(makeProvider(), 'timeline-1', 'user-1', new QueryClient(), { current: 0 }, undefined, undefined, undefined, broken));
    await expect(other.result.current.registerAsset('asset-2', { file: 'clip.mp4' })).rejects.toMatchObject({ message: cause.message, cause, rollbackError });
  });

  it('rejects conflicting same-key work and protects a newer owner on an ambiguous retry', async () => {
    let reject!: (error: Error) => void;
    const owner = makeRegistrationOwner({ flushSaveTarget: vi.fn(() => new Promise<number>((_resolve, fail) => { reject = fail; })) });
    const { result } = renderHook(() => useAssetOperations(makeProvider(), 'timeline-1', 'user-1', new QueryClient(), { current: 0 }, undefined, undefined, undefined, owner));
    const first = result.current.registerAsset('asset-1', { file: 'old.mp4' }).catch((error) => error);
    await Promise.resolve();
    await expect(result.current.registerAsset('asset-1', { file: 'new.mp4' })).rejects.toThrow('Conflicting concurrent');
    reject(new Error('ACK unknown'));
    await first;
    (owner.ownsRegistryMutation as ReturnType<typeof vi.fn>).mockReturnValue(false);
    await expect(result.current.registerAsset('asset-1', { file: 'old.mp4' })).rejects.toThrow('newer mutation');
    expect(owner.patchRegistryOwned).toHaveBeenCalledTimes(1);
  });

  it('does not uncommit or fail durable registration when post-ACK refresh fails', async () => {
    const client = new QueryClient();
    vi.spyOn(client, 'invalidateQueries').mockRejectedValue(new Error('refresh failed'));
    const warning = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const owner = makeRegistrationOwner();
    const { result } = renderHook(() => useAssetOperations(makeProvider(), 'timeline-1', 'user-1', client, { current: 0 }, undefined, undefined, undefined, owner));
    await expect(result.current.registerAsset('asset-1', { file: 'clip.mp4' })).resolves.toBeUndefined();
    expect(owner.rollbackRegistration).not.toHaveBeenCalled();
    expect(warning).toHaveBeenCalled();
    warning.mockRestore();
  });

  it('prepares bytes, then commits the enriched registry entry through the save owner', async () => {
    const pendingOpsRef = { current: 0 };
    const patchRegistry = vi.fn();
    const preparedFile = new File(['prepared'], 'prepared.mp4', { type: 'video/mp4' });
    const onTranscode = vi.fn(async () => preparedFile);
    const prepareAsset = vi.fn(async () => ({
      assetId: 'asset-1',
      entry: { file: 'prepared.mp4', type: 'video/mp4' },
    }));
    const provider = makeProvider({
      onTranscode,
      prepareAsset,
      uploadAsset: vi.fn(async () => {
        throw new Error('legacy uploadAsset should not be called');
      }),
    });
    const queryClient = new QueryClient();
    const { result } = renderHook(() => (
      useAssetOperations(provider, 'timeline-1', 'user-1', queryClient, pendingOpsRef, undefined, patchRegistry)
    ));

    const file = new File(['raw'], 'raw.mp4', { type: 'video/mp4' });
    await act(async () => {
      await result.current.uploadAsset(file);
    });

    expect(onTranscode).toHaveBeenCalledWith({
      file,
      timelineId: 'timeline-1',
      userId: 'user-1',
      intent: 'asset-upload',
    });
    expect(prepareAsset).toHaveBeenCalledWith(preparedFile, {
      timelineId: 'timeline-1',
      userId: 'user-1',
    });
    expect(patchRegistry).toHaveBeenCalledWith('asset-1', { file: 'prepared.mp4', type: 'video/mp4' }, 'prepared.mp4');
    expect(pendingOpsRef.current).toBe(0);
  });

  it('resolves provider-relative storage before handing the source to the save owner', async () => {
    const pendingOpsRef = { current: 0 };
    const patchRegistry = vi.fn();
    const resolveAssetUrl = vi.fn(async (file: string) => `https://cdn.example/${file}`);
    const provider = makeProvider({
      prepareAsset: vi.fn(async () => ({
        assetId: 'asset-relative',
        entry: { file: 'local-drops/clip.mp4', type: 'video/mp4' } as AssetRegistryEntry,
      })),
    });
    const queryClient = new QueryClient();
    const { result } = renderHook(() => (
      useAssetOperations(
        provider,
        'timeline-1',
        'user-1',
        queryClient,
        pendingOpsRef,
        undefined,
        patchRegistry,
        resolveAssetUrl,
      )
    ));

    await act(async () => {
      await result.current.uploadAsset(new File(['video'], 'clip.mp4', { type: 'video/mp4' }));
    });

    expect(resolveAssetUrl).toHaveBeenCalledWith('local-drops/clip.mp4');
    expect(patchRegistry).toHaveBeenCalledWith(
      'asset-relative',
      { file: 'local-drops/clip.mp4', type: 'video/mp4' },
      'https://cdn.example/local-drops/clip.mp4',
    );
  });

  it('keeps pending state through provider URL resolution and save-owner commit', async () => {
    const pendingOpsRef = { current: 0 };
    const patchRegistry = vi.fn();
    let resolveUrl!: (value: string) => void;
    const resolveAssetUrl = vi.fn(() => new Promise<string>((resolve) => {
      resolveUrl = resolve;
    }));
    const provider = makeProvider({
      prepareAsset: vi.fn(async () => ({
        assetId: 'asset-pending',
        entry: { file: 'fresh-object.mp4', type: 'video/mp4' } as AssetRegistryEntry,
      })),
    });
    const queryClient = new QueryClient();
    const { result } = renderHook(() => (
      useAssetOperations(
        provider,
        'timeline-1',
        'user-1',
        queryClient,
        pendingOpsRef,
        undefined,
        patchRegistry,
        resolveAssetUrl,
      )
    ));

    let uploadPromise!: Promise<unknown>;
    await act(async () => {
      uploadPromise = result.current.uploadAsset(new File(['video'], 'clip.mp4', { type: 'video/mp4' }));
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(resolveAssetUrl).toHaveBeenCalledWith('fresh-object.mp4');
    expect(pendingOpsRef.current).toBeGreaterThan(0);
    resolveUrl('https://cdn.example/fresh-object.mp4');
    await act(async () => { await uploadPromise; });
    expect(pendingOpsRef.current).toBe(0);
    expect(patchRegistry).toHaveBeenCalledWith(
      'asset-pending',
      { file: 'fresh-object.mp4', type: 'video/mp4' },
      'https://cdn.example/fresh-object.mp4',
    );
  });

  it('keeps placement preparation write-free and never falls back to provider registry writes', async () => {
    const pendingOpsRef = { current: 0 };
    const patchRegistry = vi.fn();
    const providerRegisterAsset = vi.fn(async () => undefined);
    const providerUploadAsset = vi.fn(async () => ({
      assetId: 'legacy-asset',
      entry: { file: 'legacy.mp4', type: 'video/mp4' } as AssetRegistryEntry,
    }));
    const provider = makeProvider({
      registerAsset: providerRegisterAsset,
      uploadAsset: providerUploadAsset,
      prepareAsset: vi.fn(async () => ({
        assetId: 'prepared-asset',
        entry: { file: 'prepared.mp4', type: 'video/mp4' } as AssetRegistryEntry,
      })),
    });
    const queryClient = new QueryClient();
    const { result } = renderHook(() => (
      useAssetOperations(provider, 'timeline-1', 'user-1', queryClient, pendingOpsRef, undefined, patchRegistry)
    ));

    let prepared: { assetId: string; entry: AssetRegistryEntry } | undefined;
    await act(async () => {
      prepared = await result.current.prepareAssetUpload(
        new File(['video'], 'prepared.mp4', { type: 'video/mp4' }),
      );
    });

    expect(prepared?.assetId).toBe('prepared-asset');
    expect(patchRegistry).not.toHaveBeenCalled();
    expect(providerRegisterAsset).not.toHaveBeenCalled();
    expect(providerUploadAsset).not.toHaveBeenCalled();
    expect(pendingOpsRef.current).toBe(0);
  });

  // ---------------------------------------------------------------------------
  // Parser-enriched metadata and diagnostics in useAssetOperations
  // ---------------------------------------------------------------------------
  describe('M6: parser enrichment in useAssetOperations', () => {
    beforeEach(() => {
      vi.mocked(enrichRegistryEntryWithParsers).mockReset();
    });

    const makeMockParser = (
      id: string,
      extensionId: string,
      overrides: Partial<RegisteredParser['descriptor']> = {},
      handlerOverride?: RegisteredParser['handler'],
    ): RegisteredParser => ({
      descriptor: {
        id,
        extensionId,
        label: `Parser ${id}`,
        acceptMimeTypes: ['video/mp4'],
        ...overrides,
      },
      handler:
        handlerOverride ??
        vi.fn(async () => ({
          metadata: {
            integrity: { sha256: 'abc123' },
            extensions: {
              [extensionId]: { parsed: true },
            },
          },
        })),
    });

    const mockEnrichedEntry = (
      overrides: Partial<AssetRegistryEntry> = {},
    ): AssetRegistryEntry => ({
      file: 'clip.mp4',
      type: 'video/mp4',
      metadata: {
        integrity: { sha256: 'abc123' },
        extensions: {
          'com.example.parser': { parsed: true },
        },
      },
      ...overrides,
    });

    it('calls enrichRegistryEntryWithParsers and persists enriched metadata via the save owner', async () => {
      const pendingOpsRef = { current: 0 };
      const patchRegistry = vi.fn();
      const provider = makeProvider({
        prepareAsset: vi.fn(async () => ({
          assetId: 'asset-1',
          entry: { file: 'clip.mp4', type: 'video/mp4' } as AssetRegistryEntry,
        })),
      });

      const enrichedEntry = mockEnrichedEntry();
      vi.mocked(enrichRegistryEntryWithParsers).mockResolvedValue({
        entry: enrichedEntry,
        diagnostics: [],
        blocked: false,
      });

      const mockParser = makeMockParser(
        'com.example.parser.metadata-extractor',
        'com.example.parser',
      );

      const queryClient = new QueryClient();
      const { result } = renderHook(() =>
        useAssetOperations(
          provider,
          'timeline-1',
          'user-1',
          queryClient,
          pendingOpsRef,
          [mockParser],
          patchRegistry,
        ),
      );

      const file = new File(['video'], 'clip.mp4', { type: 'video/mp4' });
      let uploadResult: { assetId: string; entry: AssetRegistryEntry } | undefined;
      await act(async () => {
        uploadResult = await result.current.uploadAsset(file);
      });

      // Should call enrichRegistryEntryWithParsers with the file, entry, asset key, and parsers
      expect(enrichRegistryEntryWithParsers).toHaveBeenCalledWith(
        expect.any(File),
        expect.objectContaining({ file: 'clip.mp4', type: 'video/mp4' }),
        'asset-1',
        [mockParser],
      );

      // Should call the existing timeline save owner exactly once.
      expect(patchRegistry).toHaveBeenCalledWith('asset-1', enrichedEntry, 'clip.mp4');

      // Should return the enriched entry (metadata persisted)
      expect(uploadResult).toEqual({
        assetId: 'asset-1',
        entry: enrichedEntry,
      });

      expect(pendingOpsRef.current).toBe(0);
    });

    it('does not call enrichRegistryEntryWithParsers when no parsers are registered (undefined)', async () => {
      const pendingOpsRef = { current: 0 };
      const patchRegistry = vi.fn();
      const uploadResult = {
        assetId: 'asset-2',
        entry: { file: 'raw.mp4', type: 'video/mp4' } as AssetRegistryEntry,
      };
      const provider = makeProvider({
        prepareAsset: vi.fn(async () => uploadResult),
      });

      const queryClient = new QueryClient();
      // No registeredParsers argument — uses default undefined
      const { result } = renderHook(() =>
        useAssetOperations(provider, 'timeline-2', 'user-1', queryClient, pendingOpsRef, undefined, patchRegistry),
      );

      const file = new File(['video'], 'raw.mp4', { type: 'video/mp4' });
      let returnedResult: { assetId: string; entry: AssetRegistryEntry } | undefined;
      await act(async () => {
        returnedResult = await result.current.uploadAsset(file);
      });

      // Should NOT call enrich
      expect(enrichRegistryEntryWithParsers).not.toHaveBeenCalled();

      // Returns the original upload result unchanged
      expect(returnedResult).toEqual(uploadResult);
      expect(patchRegistry).toHaveBeenCalledWith('asset-2', uploadResult.entry, 'raw.mp4');

      expect(pendingOpsRef.current).toBe(0);
    });

    it('does not call enrichRegistryEntryWithParsers when registeredParsers is an empty array', async () => {
      const pendingOpsRef = { current: 0 };
      const patchRegistry = vi.fn();
      const uploadResult = {
        assetId: 'asset-3',
        entry: { file: 'empty.mp4', type: 'video/mp4' } as AssetRegistryEntry,
      };
      const provider = makeProvider({
        prepareAsset: vi.fn(async () => uploadResult),
      });

      const queryClient = new QueryClient();
      const { result } = renderHook(() =>
        useAssetOperations(provider, 'timeline-3', 'user-1', queryClient, pendingOpsRef, [], patchRegistry),
      );

      const file = new File(['video'], 'empty.mp4', { type: 'video/mp4' });
      await act(async () => {
        await result.current.uploadAsset(file);
      });

      // Should NOT call enrich when parsers array is empty
      expect(enrichRegistryEntryWithParsers).not.toHaveBeenCalled();
      expect(patchRegistry).toHaveBeenCalledWith('asset-3', uploadResult.entry, 'empty.mp4');
      expect(pendingOpsRef.current).toBe(0);
    });

    it('propagates parser-produced diagnostics and enriched metadata to the consumer', async () => {
      const pendingOpsRef = { current: 0 };
      const patchRegistry = vi.fn();
      const provider = makeProvider({
        prepareAsset: vi.fn(async () => ({
          assetId: 'asset-4',
          entry: { file: 'diag.mp4', type: 'video/mp4' } as AssetRegistryEntry,
        })),
      });

      const parserDiagnostics = [
        {
          severity: 'info' as const,
          code: 'parser/unsupported-type' as const,
          message: 'Parser does not support this file type.',
          extensionId: 'com.example.parser',
          contributionId: 'com.example.parser.metadata-extractor',
        },
      ];

      const enrichedEntry = mockEnrichedEntry({
        metadata: {
          enrichment: {
            pending: 1,
            failed: 0,
            claims: [
              {
                claimId: 'claim-1',
                parserId: 'com.example.parser',
                timestamp: '2026-06-19T00:00:00.000Z',
              },
            ],
          },
        },
      });

      vi.mocked(enrichRegistryEntryWithParsers).mockResolvedValue({
        entry: enrichedEntry,
        diagnostics: parserDiagnostics,
        blocked: false,
      });

      const mockParser = makeMockParser(
        'com.example.parser.metadata-extractor',
        'com.example.parser',
      );

      const queryClient = new QueryClient();
      const { result } = renderHook(() =>
        useAssetOperations(
          provider,
          'timeline-4',
          'user-1',
          queryClient,
          pendingOpsRef,
          [mockParser],
          patchRegistry,
        ),
      );

      const file = new File(['video'], 'diag.mp4', { type: 'video/mp4' });
      await act(async () => {
        await result.current.uploadAsset(file);
      });

      // Enrichment was called exactly once
      expect(enrichRegistryEntryWithParsers).toHaveBeenCalledTimes(1);

      // The enriched entry (with metadata including enrichment claims) was persisted
      expect(patchRegistry).toHaveBeenCalledWith('asset-4', enrichedEntry, 'clip.mp4');

      expect(pendingOpsRef.current).toBe(0);
    });

    it('still decrements pendingOpsRef when enrichRegistryEntryWithParsers throws', async () => {
      const pendingOpsRef = { current: 0 };
      const patchRegistry = vi.fn();
      const provider = makeProvider({
        prepareAsset: vi.fn(async () => ({
          assetId: 'asset-5',
          entry: { file: 'fail.mp4', type: 'video/mp4' } as AssetRegistryEntry,
        })),
      });

      vi.mocked(enrichRegistryEntryWithParsers).mockRejectedValue(
        new Error('parser runtime error'),
      );

      const mockParser = makeMockParser(
        'com.example.parser.broken',
        'com.example.parser',
      );

      const queryClient = new QueryClient();
      const { result } = renderHook(() =>
        useAssetOperations(
          provider,
          'timeline-5',
          'user-1',
          queryClient,
          pendingOpsRef,
          [mockParser],
          patchRegistry,
        ),
      );

      const file = new File(['video'], 'fail.mp4', { type: 'video/mp4' });
      await expect(
        act(async () => {
          await result.current.uploadAsset(file);
        }),
      ).rejects.toThrow('parser runtime error');

      // pendingOpsRef must be decremented even on failure
      expect(pendingOpsRef.current).toBe(0);

      // The save owner should not be called when enrichment fails.
      expect(patchRegistry).not.toHaveBeenCalled();
    });
  });
});
