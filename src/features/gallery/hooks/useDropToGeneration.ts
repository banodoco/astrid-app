import { useCallback } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { toast } from '@/shared/components/ui/runtime/sonner';
import { normalizeAndPresentError } from '@/shared/lib/errorHandling/runtimeError';
import { useResolvedGalleryProject } from '@/app/runtime/useResolvedGalleryProject';
import { importFilesToGenerations } from '../lib/importFilesToGenerations';

export function useDropToGeneration(): (files: File[]) => Promise<void> {
  const queryClient = useQueryClient();
  const resolvedGalleryProject = useResolvedGalleryProject();
  const runtimeProjectId = resolvedGalleryProject.runtimeAuthority
    ? resolvedGalleryProject.projectId
    : null;

  return useCallback(async (files: File[]) => {
    if (!runtimeProjectId) {
      toast.error(resolvedGalleryProject.error?.message ?? 'Astrid Runtime project is not ready for media import.');
      return;
    }

    await importFilesToGenerations(files, {
      runtimeProjectId,
      queryClient,
      onProgress: (progress) => {
        if (progress.status !== 'failed') return;
        if (progress.reason === 'unsupported-type') {
          toast.error(`Unsupported file type: ${progress.file.name}`);
        } else {
          normalizeAndPresentError(progress.error, {
            context: 'useDropToGeneration',
            toastTitle: `Failed to add ${progress.file.name}`,
          });
        }
      },
    });
  }, [queryClient, resolvedGalleryProject, runtimeProjectId]);
}
