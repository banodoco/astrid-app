import type {
  RenderMaterialStatus,
  RenderMaterialStatusDetail,
  RenderMaterialStatusState,
} from '@astrid/editor-sdk';

/** The per-clip preview states the Stage reports for one saved clip, as CR-5's copy dispatch names them. */
export type ClipCopyPreviewState =
  | 'unavailable'
  /** Nothing is saved or admitted for the clip yet, so the stage offers the render action. */
  | 'never-rendered'
  | 'checking'
  | 'in-progress'
  | 'current'
  | 'out-of-date'
  /** The copy is current but this browser can only show the middle still the ruling kept as CR-5's fallback. */
  | 'preview-fallback'
  | 'failed';

/**
 * One saved clip's preview copy in the material-status vocabulary the editor already renders, so the
 * stage shows the copy render with `PendingMaterialPlaceholder` instead of a second badge style.
 * `materialRefId` is the clip: the copy is that clip's own rendered preview, not a separate material.
 * `current` returns null — a copy that still matches the saved identity needs no badge.
 */
export function clipCopyPreviewStatus(
  clipId: string,
  state: ClipCopyPreviewState,
  message?: string | null,
): RenderMaterialStatus | null {
  const status = (
    materialState: RenderMaterialStatusState,
    detail?: RenderMaterialStatusDetail,
  ): RenderMaterialStatus => ({
    materialRefId: clipId,
    state: materialState,
    ...(message ? { message } : {}),
    ...(detail ? { detail } : {}),
  });
  switch (state) {
    case 'unavailable':
    case 'never-rendered':
    case 'checking': return status('pending', { phase: 'queued' });
    case 'in-progress': return status('pending', { phase: 'active' });
    case 'preview-fallback': return status('stale', { quality: 'route-incompatible' });
    case 'out-of-date': return status('stale', { quality: 'weaker-provenance' });
    case 'failed': return status('failed');
    case 'current': return null;
  }
}
