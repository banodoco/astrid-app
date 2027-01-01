/**
 * Synchronous services owned by the installed app and embed providers.
 * Keep these imports together so the read-only Home host can share the
 * editor assembly without initializing the command, process or save stack.
 */
import { useAssetOperations } from '../hooks/useAssetOperations';
import { useClipEditing } from '../hooks/useClipEditing';
import { useClipResize } from '../hooks/useClipResize';
import { useExternalDrop } from '../hooks/useExternalDrop';
import { useTimelineTrackManagement } from '../hooks/useTimelineTrackManagement';
import { useProjectTranscriptHost } from '../hooks/useProjectTranscriptHost';
import { useRenderState } from '../hooks/useRenderState';
import { useTimelineSave } from '../hooks/useTimelineSave';
import type { TimelineAuthoringHooks } from '../runtime/timelineAuthoringHooks';

export const timelineAuthoring: TimelineAuthoringHooks = {
  useAssetOperations,
  useClipEditing,
  useClipResize,
  useExternalDrop,
  useTimelineTrackManagement,
  useTimelineSave,
  useRenderState,
  useProjectTranscriptHost,
};

export { createProposalRuntime, createProposalPersistenceBridge } from '../lib/proposal-runtime';
export { createAgentToolRegistry } from '../runtime/agentToolRegistry';
export { createAgentToolInvocationService } from '../runtime/agentToolInvocationService';
export { createClipTypeRegistrationService } from '../runtime/clipTypeRegistrationService';
export { createCommandRegistry } from '../runtime/commandRegistry';
export { createDataKindRegistrationService } from '../runtime/dataKindRegistrationService';
export { createEffectRegistrationService } from '../runtime/effectRegistrationService';
export { normalizeExtensionRuntime } from '../runtime/extensionSurface';
export { createExtensionContext } from '../runtime/extensionContextFactory';
export { createExtensionUiService } from '../runtime/extensionRenderSurface';
export { createLiveDataRegistry } from '../runtime/liveDataRegistry';
export { createLivePermissionService } from '../runtime/livePermissions';
export { createProcessManager } from '../runtime/processes/ProcessManager';
export { createShaderRegistrationService } from '../runtime/shaderRegistrationService';
export { createTransitionRegistrationService } from '../runtime/transitionRegistrationService';
