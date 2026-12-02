import type { QueryClient } from '@tanstack/react-query';
import { RuntimeDataProvider } from '@/integrations/runtime/dataProvider';
import { assertRuntimeMediaImportSize } from '@/tools/video-editor/data/AssetResolver';
import { extractVideoMetadata } from '@/shared/lib/media/videoMetadata';
import { unifiedGenerationQueryKeys } from '@/shared/lib/queryKeys/unified';

type FileImportIdentity = {
  file: File;
  /** Position in this batch, including repeated files or names. */
  index: number;
};

export type FileImportResult = FileImportIdentity & (
  | {
      status: 'done';
      generationId: string;
      variantId: string;
      url: string;
      mediaType: string;
    }
  | {
      status: 'failed';
      reason: 'unsupported-type' | 'import-failed';
      error: unknown;
    }
);

export type FileImportProgress =
  | (FileImportIdentity & { status: 'pending' })
  | FileImportResult;

export interface ImportFilesToGenerationsOptions {
  /** Canonical Runtime project ID, resolved by the caller (never a route slug). */
  runtimeProjectId: string;
  queryClient: Pick<QueryClient, 'invalidateQueries'>;
  onProgress?: (progress: FileImportProgress) => void;
}

// One limit for this shared gallery/chat path, not two slots per invocation.
// A released slot is handed directly to the oldest waiter before another
// invocation can claim it.
const MAX_ACTIVE_IMPORTS = 2;
let activeImports = 0;
const waitingImports: Array<() => void> = [];

async function withImportSlot<T>(importFile: () => Promise<T>): Promise<T> {
  if (activeImports < MAX_ACTIVE_IMPORTS) {
    activeImports += 1;
  } else {
    await new Promise<void>((resolve) => waitingImports.push(resolve));
  }

  try {
    return await importFile();
  } finally {
    const next = waitingImports.shift();
    if (next) {
      next();
    } else {
      activeImports -= 1;
    }
  }
}

/** Import original Files through Runtime's streamed, recoverable catalog seam.
 * Results stay in input order; progress settles each file as it finishes.
 */
export async function importFilesToGenerations(
  files: readonly File[],
  { runtimeProjectId, queryClient, onProgress }: ImportFilesToGenerationsOptions,
): Promise<FileImportResult[]> {
  let provider: RuntimeDataProvider | undefined;

  const reportProgress = (progress: FileImportProgress): void => {
    try {
      onProgress?.(progress);
    } catch (error) {
      // A UI observer must not turn a settled import into a failed import
      // or prevent the other files from settling.
      console.error('Media import progress callback failed', error);
    }
  };

  const results = await Promise.all(files.map(async (file, index): Promise<FileImportResult> => {
    const identity = { file, index };
    reportProgress({ ...identity, status: 'pending' });

    let result: FileImportResult;
    if (!file.type.startsWith('image/') && !file.type.startsWith('video/')) {
      result = {
        ...identity,
        status: 'failed',
        reason: 'unsupported-type',
        error: new Error(`Unsupported file type: ${file.name}`),
      };
    } else {
      try {
        assertRuntimeMediaImportSize(file);
        if (!runtimeProjectId) {
          throw new Error('Astrid Runtime project is not ready for media import.');
        }

        result = await withImportSlot(async () => {
          let durationSeconds: number | undefined;
          if (file.type.startsWith('video/')) {
            const metadata = await extractVideoMetadata(file);
            durationSeconds = metadata.duration_seconds;
            if (!Number.isFinite(durationSeconds) || durationSeconds <= 0) {
              throw new Error('The video has no readable duration');
            }
          }
          provider ??= new RuntimeDataProvider({ projectId: runtimeProjectId });
          const mediaImport = await provider.prepareMediaImport(file, {
            filename: file.name,
            mediaType: file.type,
            ...(durationSeconds === undefined ? {} : { durationSeconds }),
          });
          if (mediaImport.provider !== 'runtime' || mediaImport.project !== runtimeProjectId) {
            throw new Error('Runtime media import identity does not match the selected project');
          }
          const { file: url, type: mediaType } = mediaImport.entry;
          if (!url || !mediaType) {
            throw new Error('Workspace Runtime returned an incomplete media import descriptor');
          }
          return {
            ...identity,
            status: 'done',
            generationId: mediaImport.generationId,
            variantId: mediaImport.variantId,
            url,
            mediaType,
          };
        });
      } catch (error) {
        result = { ...identity, status: 'failed', reason: 'import-failed', error };
      }
    }

    reportProgress(result);
    return result;
  }));

  if (results.some((result) => result.status === 'done')) {
    await queryClient.invalidateQueries({
      queryKey: ['runtime', ...unifiedGenerationQueryKeys.projectPrefix(runtimeProjectId)],
    });
  }

  return results;
}
