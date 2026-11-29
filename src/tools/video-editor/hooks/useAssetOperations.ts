import { registerPendingUpload } from '@/shared/lib/updates/draftSafeReload';
import { canonicalJsonStringify } from '../data/typed/timelineBundle.ts';
import type { OwnedRegistryMutation } from './useTimelineCommit.ts';
import type { TimelineSaveTarget } from './useTimelinePersistence.ts';
import type { QueryClient } from '@tanstack/react-query';
import { useCallback, useRef, type MutableRefObject } from 'react';
import { assetRegistryQueryKey } from '@/tools/video-editor/hooks/useTimeline.ts';
import {
  prepareAssetWithResolver,
  transcodeAssetWithResolver,
  type AssetResolver,
} from '@/tools/video-editor/data/AssetResolver.ts';
import type { AssetRegistryEntry } from '@/tools/video-editor/types/index.ts';
import type { TimelinePatchRegistry, RegistrationSaveOwner } from '@/tools/video-editor/hooks/timeline-state-types.ts';
import { getAssetImmediateSource } from '@/tools/video-editor/lib/asset-registry.ts';
import type { RegisteredParser } from '../lib/assetParserRuntime';
import { enrichRegistryEntryWithParsers } from '../lib/mediaMetadata';

export function useAssetOperations(
  provider: AssetResolver,
  timelineId: string,
  userId: string | null,
  queryClient: QueryClient,
  pendingOpsRef: MutableRefObject<number>,
  registeredParsers?: readonly RegisteredParser[],
  patchRegistry?: TimelinePatchRegistry,
  resolveAssetUrl?: (file: string) => Promise<string>,
  registrationOwner?: RegistrationSaveOwner,
) {
  const prepareUpload = useCallback(async (file: File) => {
    pendingOpsRef.current += 1;
    try {
      const preparedFile = await transcodeAssetWithResolver(provider, {
        file,
        timelineId,
        userId: userId!,
        intent: 'asset-upload',
      });

      const result = await prepareAssetWithResolver(provider, {
        file: preparedFile,
        options: { timelineId, userId: userId! },
      });

      // If parsers are registered, enrich the entry after upload
      if (registeredParsers && registeredParsers.length > 0) {
        const enriched = await enrichRegistryEntryWithParsers(
          preparedFile,
          result.entry,
          result.assetId,
          registeredParsers,
        );
        return { assetId: result.assetId, entry: enriched.entry };
      }

      return result;
    } finally {
      pendingOpsRef.current -= 1;
    }
  }, [pendingOpsRef, provider, timelineId, userId, registeredParsers]);

  const commitRegistryEntry = useCallback(async (assetId: string, entry: AssetRegistryEntry) => {
    if (!patchRegistry) {
      throw new Error('The mounted timeline save owner is unavailable for asset registration');
    }

    const sourceReference = getAssetImmediateSource(entry);
    const source = sourceReference && resolveAssetUrl
      ? await resolveAssetUrl(sourceReference)
      : sourceReference;
    patchRegistry(assetId, entry, source);
  }, [patchRegistry, resolveAssetUrl]);

  const uploadAsset = useCallback(async (file: File) => {
    const release = registerPendingUpload(`Upload ${file.name}`);
    pendingOpsRef.current += 1;
    try {
      const result = await prepareUpload(file);
      await commitRegistryEntry(result.assetId, result.entry);
      return result;
    } finally {
      pendingOpsRef.current -= 1;
      release();
    }
  }, [commitRegistryEntry, pendingOpsRef, prepareUpload]);

  const prepareAssetUpload = useCallback(async (file: File) => {
    const release = registerPendingUpload(`Prepare upload ${file.name}`);
    try {
      return await prepareUpload(file);
    } finally {
      release();
    }
  }, [prepareUpload]);

  const registrationsRef = useRef(new WeakMap<object, Map<number, Map<string, {
    signature: string;
    entry: AssetRegistryEntry;
    receipt?: OwnedRegistryMutation;
    target?: TimelineSaveTarget;
    promise?: Promise<void>;
    acknowledged?: boolean;
  }>>>());
  const registerAsset = useCallback((assetId: string, entry: AssetRegistryEntry, sourceUrl?: string): Promise<void> => {
    if (!registrationOwner) {
      return Promise.reject(new Error('The mounted timeline durable registration owner is unavailable'));
    }
    let initialTarget: TimelineSaveTarget;
    try { initialTarget = registrationOwner.captureSaveTarget(); }
    catch (error) { return Promise.reject(error); }
    let generations = registrationsRef.current.get(initialTarget.session);
    if (!generations) {
      generations = new Map();
      registrationsRef.current.set(initialTarget.session, generations);
    }
    let registrations = generations.get(initialTarget.generation);
    if (!registrations) {
      registrations = new Map();
      generations.set(initialTarget.generation, registrations);
    }
    const signature = canonicalJsonStringify({ entry, sourceUrl: sourceUrl ?? null });
    let registration = registrations.get(assetId);
    if (registration?.acknowledged && registration.signature !== signature) {
      registrations.delete(assetId);
      registration = undefined;
    }
    if (registration && registration.signature !== signature) {
      return Promise.reject(new Error(`Conflicting concurrent asset registration for '${assetId}'`));
    }
    if (registration?.promise) return registration.promise;
    if (registration?.acknowledged) return Promise.resolve();
    if (registration?.receipt && !registrationOwner.ownsRegistryMutation(registration.receipt)) {
      return Promise.reject(new Error(`A newer mutation owns asset '${assetId}'`));
    }
    registration ??= { signature, entry: structuredClone(entry) };
    registrations.set(assetId, registration);
    const currentRegistration = registration;
    pendingOpsRef.current += 1;
    const promise = (async () => {
      try {
        if (!currentRegistration.receipt) {
          const reference = sourceUrl ?? getAssetImmediateSource(currentRegistration.entry);
          const source = reference && resolveAssetUrl ? await resolveAssetUrl(reference) : reference;
          // Resolver work can outlive the editor. Check the original opaque
          // session before the sole optimistic mutation, not only afterward.
          const currentTarget = registrationOwner.captureSaveTarget();
          if (currentTarget.session !== initialTarget.session || currentTarget.generation !== initialTarget.generation) {
            throw new Error('Timeline session replaced before asset registration mutation');
          }
          const receipt = registrationOwner.patchRegistryOwned(assetId, currentRegistration.entry, source);
          currentRegistration.receipt = receipt;
          currentRegistration.target = registrationOwner.captureSaveTarget(receipt.editSeq);
        }
        await registrationOwner.flushSaveTarget(currentRegistration.target!);
        currentRegistration.acknowledged = true;
        try { await queryClient.invalidateQueries({ queryKey: assetRegistryQueryKey(timelineId) }); }
        catch (refreshError) { console.warn('[AssetRegistration] durable registration refresh failed', { assetId, refreshError }); }
      } catch (error) {
        const receipt = currentRegistration.receipt;
        if (!receipt) registrations!.delete(assetId);
        else if (!currentRegistration.acknowledged) {
          try {
            if (registrationOwner.rollbackRegistration(receipt, currentRegistration.target!, error)) {
              registrations!.delete(assetId);
            }
          } catch (rollbackError) {
            throw Object.assign(new Error(error instanceof Error ? error.message : 'Asset registration failed'), {
              cause: error, rollbackError,
            });
          }
        }
        // Ambiguity retains the same receipt/entry/identity for reconciliation;
        // retry awaits its original target, without another optimistic patch.
        throw error;
      } finally {
        pendingOpsRef.current -= 1;
      }
    })();
    currentRegistration.promise = promise;
    void promise.finally(() => { if (currentRegistration.promise === promise) currentRegistration.promise = undefined; }).catch(() => {});
    return promise;
  }, [registrationOwner, pendingOpsRef, queryClient, resolveAssetUrl, timelineId]);

  const invalidateAssetRegistry = useCallback(async () => {
    await queryClient.invalidateQueries({ queryKey: assetRegistryQueryKey(timelineId) });
  }, [queryClient, timelineId]);

  return {
    uploadAsset,
    prepareAssetUpload,
    registerAsset,
    invalidateAssetRegistry,
  };
}
