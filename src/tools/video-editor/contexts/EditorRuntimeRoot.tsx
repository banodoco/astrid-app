import { requireAstridElementHost, type AstridElementHost } from '@/tools/video-editor/runtime/astrid-element-host.ts';
import type { TimelineEditability } from '@/tools/video-editor/lib/timeline-editability.ts';
import type { TimelineData } from '@/tools/video-editor/lib/timeline-data.ts';
import type { TimelineHostServiceHooks } from '@/tools/video-editor/runtime/timelineHostServiceHooks.ts';
/**
 * Internal host-only provider wiring for the embed/browser host.
 * Not part of the supported public SDK surface.
 *
 * Runtime assembly (registries, extension lifecycle, proposal runtime,
 * process manager, diagnostics) is shared with VideoEditorProvider via
 * contexts/editorRuntimeAssembly.tsx; this file owns only the embed
 * specifics: injected or standalone host ports, the live permission service, the settings
 * notification registry and snapshot preload, and the fail-closed
 * extension-persistence initialization lifecycle.
 */
import { VIDEO_EDITOR_SCOPED_SERVICES_CONTRACT, assertVideoEditorScope, videoEditorScopeKey, type VideoEditorScopedServices } from '../browser/scopedServices.ts';
import type { VideoEditorRuntimeContent } from './VideoEditorProvider.tsx';
import type { SaveStatus } from '../hooks/useTimelinePersistence.ts';
import { useOwnedResourceDisposal } from '@/tools/video-editor/hooks/useOwnedResourceDisposal';

import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useLayoutEffect } from 'react';
import { createProposalPersistenceBridge, type ProposalPersistenceProvider } from '@/tools/video-editor/lib/proposal-runtime.ts';
import { useEffectRegistry } from '@/tools/video-editor/hooks/useEffectRegistry.ts';
import { type VideoEditorEffectCatalog } from '@/tools/video-editor/hooks/useEffectResources.ts';
import { type VideoEditorSequenceComponentCatalog } from '@/tools/video-editor/hooks/useSequenceResources.ts';
import type { DataProvider, ExtensionPersistenceService } from '@/tools/video-editor/data/DataProvider.ts';
import {
  VideoEditorRuntimeProvider,
  useVideoEditorRuntime,
  type VideoEditorRuntimeContextValue,
} from '@/tools/video-editor/contexts/VideoEditorRuntimeContext.tsx';
import {
  EditorRuntimeScaffold,
  useEditorRuntimeAssembly,
  useEditorRuntimeSync,
  type EditorRuntimeAssembly,
  type ExtensionContextFactory,
} from '@/tools/video-editor/contexts/editorRuntimeAssembly.tsx';
import type { PackageStateInventoryEntry } from '@/tools/video-editor/runtime/extensionSurface.ts';
import type { AstridExtension } from '@astrid/editor-sdk';
import type {
  VideoEditorAuthHost,
  VideoEditorProjectHost,
  VideoEditorShotsHost,
  VideoEditorMediaLightboxHost,
  VideoEditorAgentChatHost,
  VideoEditorToastHost,
  VideoEditorTelemetryHost,
} from '@/tools/video-editor/runtime/ports.ts';
import { createLivePermissionService } from '@/tools/video-editor/runtime/livePermissions.ts';
import type { ExtensionStateRepository } from '@/tools/video-editor/runtime/extensionStateRepository';
import type { ExtensionSettingsSnapshot } from '@/tools/video-editor/runtime/extensionStateRepository';
import {
  createExtensionSettingsNotificationRegistry,
  type ExtensionSettingsNotificationRegistry,
} from '@/tools/video-editor/runtime/extensionSettingsNotification';
import type { ProcessManager } from '@/tools/video-editor/runtime/processes/ProcessManager.ts';
import { PUBLIC_TIMELINE_SERVICE_HOOKS } from '@/tools/video-editor/runtime/timelineHostServiceHooks.ts';

export interface EditorRuntimeProviderProps {
  astridElementHost: AstridElementHost;
  timelineEditability?: TimelineEditability;
  timelineServices?: TimelineHostServiceHooks;
  effectsQueryData?: Array<{ slug: string; code: string }>;
  enableMutationServices?: boolean;
  enableLiveServices?: boolean;
  enableRenderExport?: boolean;
  dataProvider: DataProvider;
  timelineId: string;
  timelineName?: string | null;
  userId?: string | null;
  effectCatalog?: VideoEditorEffectCatalog | null;
  sequenceComponentCatalog?: VideoEditorSequenceComponentCatalog | null;
  runtime?: Pick<VideoEditorRuntimeContextValue, 'assetResolver' | 'exporter' | 'hostContext'>;
  extensions?: readonly AstridExtension[];
  /** Package-state inventory entries propagated from the loader. */
  packageStateEntries?: readonly PackageStateInventoryEntry[];
  /** Extension state repository for enable/disable persistence. */
  extensionStateRepository?: ExtensionStateRepository | null;
  /** Trigger extension re-resolution after persistence writes. */
  triggerExtensionRefresh?: () => void;
  /** Host-provided process manager override. When absent, a default
   *  ProcessManager is created from the extension runtime's declared process
   *  specs. */
  processManager?: ProcessManager;
  /** Provider-owned timeline-overlay feature flag. Explicitly defaults
   *  to false; hosts opt in by supplying `true`. */
  timelineOverlaysEnabled?: boolean;
  /** Explicit ports for an admitted, independently scoped editor instance. */
  hostServices?: VideoEditorScopedServices;
  onSaveStatusChange?: (status: SaveStatus) => void;
  children: ReactNode;
}

// Only installed hosts activate extensions. Keep their UI and settings
// validator behind EditorRuntimeProvider, outside the public entry.
type RuntimeRootProps = EditorRuntimeProviderProps & (
  | { hostServices?: never; scopedContent?: never; initialTimelineData?: TimelineData;
      enableMutationServices: false; createExtensionContext?: never }
  | { scopedContent: typeof VideoEditorRuntimeContent; initialTimelineData?: never;
      createExtensionContext: ExtensionContextFactory }
);

function EditorRuntimeProviderInner({
  Content,
  createExtensionContext,
  children,
  timelineId,
  initialTimelineData,
  userId,
  effectCatalog,
  sequenceComponentCatalog,
  assembly,
  enableMutationServices,
  proposalPersistenceProvider,
  settingsSnapshotsRef,
  settingsSnapshotsReady,
  settingsSnapshotsUnavailable,
  settingsNotificationRegistryRef,
  extensionStateRepository,
  projectObjects,
  timelineServices,
  effectsQueryData,
  hostServices,
  onSaveStatusChange,
}: {
  Content: typeof VideoEditorRuntimeContent;
  createExtensionContext?: ExtensionContextFactory;
  children: ReactNode;
  timelineId: string;
  initialTimelineData?: TimelineData;
  userId: string | null;
  effectCatalog?: VideoEditorEffectCatalog | null;
  sequenceComponentCatalog?: VideoEditorSequenceComponentCatalog | null;
  assembly: EditorRuntimeAssembly;
  enableMutationServices: boolean;
  proposalPersistenceProvider: ProposalPersistenceProvider | null | undefined;
  settingsSnapshotsRef: React.MutableRefObject<Record<string, ExtensionSettingsSnapshot> | null>;
  /** False until the stored settings snapshots have been read, so an extension never starts on empty settings. */
  settingsSnapshotsReady: boolean;
  /** True when the read failed or timed out: extensions then run on local settings only and never write the durable snapshot. */
  settingsSnapshotsUnavailable: boolean;
  settingsNotificationRegistryRef: React.MutableRefObject<ExtensionSettingsNotificationRegistry | null>;
  extensionStateRepository: ExtensionStateRepository | null | undefined;
  projectObjects?: DataProvider['projectObjects'];
  timelineServices?: TimelineHostServiceHooks;
  effectsQueryData?: Array<{ slug: string; code: string }>;
  hostServices?: VideoEditorScopedServices;
  onSaveStatusChange?: (status: SaveStatus) => void;
}) {
  const sync = useEditorRuntimeSync({
    assembly,
    createExtensionContext,
    timelineServices,
    effectsQueryData,
    projectId: hostServices?.scope.projectId ?? null,
    timelineId,
    initialTimelineData,
    projectObjects,
    effectsQueryEnabled: !effectCatalog && Boolean(userId),
    effectCatalog,
    sequenceComponentCatalog,
    proposalPersistenceProvider,
    enableMutationServices,
    eagerProposalRetry: false,
    settings: {
      repository: extensionStateRepository,
      snapshotsRef: settingsSnapshotsRef,
      snapshotsReady: settingsSnapshotsReady,
      snapshotsUnavailable: settingsSnapshotsUnavailable,
      notificationRegistryRef: settingsNotificationRegistryRef,
    },
  });

  const draftRuntime = useVideoEditorRuntime();

  // Pre-existing embed-host behavior (suspected redundant, preserved as-is):
  // a second useEffectRegistry call outside the EffectRegistryProvider, which
  // registers into a standalone throwaway registry. The scaffold's effect
  // registry bridge performs the registration that actually matters.
  useEffectRegistry(
    sync.effectsQueryData?.map((effect) => ({
      slug: effect.slug,
      code: effect.code,
    })),
    sync.effectResources.effects,
    { projectId: draftRuntime.project.projectId, provider: draftRuntime.provider },
  );

  useLayoutEffect(() => {
    sync.store.getState().setMounted(true);
  }, [sync.store]);

  const saveStatus = !hostServices && onSaveStatusChange ? sync.chrome.saveStatus : undefined;
  useEffect(() => {
    if (saveStatus) onSaveStatusChange?.(saveStatus);
  }, [onSaveStatusChange, saveStatus]);

  return (
    <Content assembly={assembly} sync={sync} onSaveStatusChange={onSaveStatusChange} operationsEnabled={enableMutationServices}>
      {children}
    </Content>
  );
}

/** Longest an extension waits for its stored settings before starting without them. */
const SETTINGS_SNAPSHOT_WAIT_MS = 3000;

export function EditorRuntimeRoot(props: RuntimeRootProps) {
  const authority = useRef({ provider: props.dataProvider, elementHost: props.astridElementHost,
    repository: props.extensionStateRepository, processManager: props.processManager, generation: 0 });
  if (authority.current.provider !== props.dataProvider || authority.current.elementHost !== props.astridElementHost
      || authority.current.repository !== props.extensionStateRepository || authority.current.processManager !== props.processManager) {
    authority.current = { provider: props.dataProvider, elementHost: props.astridElementHost,
      repository: props.extensionStateRepository, processManager: props.processManager, generation: authority.current.generation + 1 };
  }
  if (props.hostServices) {
    if (props.hostServices.contract !== VIDEO_EDITOR_SCOPED_SERVICES_CONTRACT) throw new Error('Unsupported Video Editor scoped service contract.');
    assertVideoEditorScope(props.hostServices.scope, props.timelineId);
    if (props.runtime?.hostContext?.projectId && props.runtime.hostContext.projectId !== props.hostServices.scope.projectId) {
      throw new Error('Video Editor hostContext projectId must match the captured service scope.');
    }
  }
  const scopeKey = props.hostServices ? videoEditorScopeKey(props.hostServices.scope)
    : JSON.stringify([props.runtime?.hostContext?.projectId ?? null, props.timelineId]);
  return <EditorRuntimeProviderInstance key={JSON.stringify([scopeKey, props.userId ?? null, authority.current.generation,
    props.enableMutationServices ?? true, props.enableLiveServices ?? true, props.enableRenderExport ?? true])}
    {...props} Content={props.hostServices ? props.scopedContent : EditorRuntimeScaffold} />;
}

function EditorRuntimeProviderInstance({
  Content,
  createExtensionContext,
  astridElementHost,
  timelineEditability,
  effectsQueryData,
  enableMutationServices = true,
  enableLiveServices = true,
  enableRenderExport = true,
  dataProvider,
  timelineId,
  initialTimelineData,
  timelineName,
  userId = null,
  effectCatalog,
  sequenceComponentCatalog,
  timelineServices = PUBLIC_TIMELINE_SERVICE_HOOKS,
  runtime,
  hostServices,
  onSaveStatusChange,
  extensions,
  packageStateEntries,
  extensionStateRepository: suppliedExtensionStateRepository,
  triggerExtensionRefresh,
  processManager: hostProcessManager,
  timelineOverlaysEnabled = false,
  children,
}: EditorRuntimeProviderProps & {
  Content: typeof VideoEditorRuntimeContent;
  createExtensionContext?: ExtensionContextFactory;
  initialTimelineData?: TimelineData;
}) {
  const elementHost = requireAstridElementHost(astridElementHost);
  const extensionStateRepository = enableMutationServices ? suppliedExtensionStateRepository : null;
  // The permission service only exists while the host advertises live-service
  // access. A changed flag disposes the old instance through effect cleanup.
  const livePermissionServiceRef = useRef<ReturnType<typeof createLivePermissionService> | null>(null);
  if (enableLiveServices && !livePermissionServiceRef.current) {
    livePermissionServiceRef.current = createLivePermissionService();
  } else if (!enableLiveServices) {
    livePermissionServiceRef.current = null;
  }
  const livePermissionService = livePermissionServiceRef.current;
  useOwnedResourceDisposal(livePermissionService, (service) => {
    service?.getDisposeHandle().dispose();
  });

  // ---- Host-visible settings notification registry (one per provider) -----
  const settingsNotificationRegistry = useMemo(
    () => enableMutationServices ? createExtensionSettingsNotificationRegistry() : null,
    [enableMutationServices],
  );
  const settingsNotificationRegistryRef = useRef<ExtensionSettingsNotificationRegistry | null>(null);
  settingsNotificationRegistryRef.current = settingsNotificationRegistry;

  const activeExtensionStateRepository = enableMutationServices
    ? extensionStateRepository
    : null;
  const activeTriggerExtensionRefresh = enableMutationServices
    ? triggerExtensionRefresh
    : undefined;
  const activeProcessManager = enableMutationServices ? hostProcessManager : undefined;

  const effectiveExtensions = useMemo(() => enableMutationServices ? extensions : [], [enableMutationServices, extensions]);
  const effectivePackageStateEntries = useMemo(() => enableMutationServices ? packageStateEntries : [], [enableMutationServices, packageStateEntries]);
  // Bind optional provider ports once, just like the routed editor. Browser hosts
  // can now supply real extension document/profile behavior without a Runtime.
  const loadAssetProfile = useMemo(() => dataProvider.loadAssetProfile?.bind(dataProvider), [dataProvider]);
  const assembly = useEditorRuntimeAssembly({
    extensions: effectiveExtensions,
    documents: enableMutationServices ? dataProvider.documents : undefined,
    loadAssetProfile: enableMutationServices ? loadAssetProfile : undefined,
    packageStateEntries: effectivePackageStateEntries,
    hostProcessManager: activeProcessManager,
    enableLiveData: enableLiveServices,
    enableShaderRegistry: enableLiveServices,
    enableMutationServices,
    // Embed-host feedback channel: no host toast in browser context.
    commandRegistryCallbacks: {
      onCommandFailure: (commandId, error, extensionId) => {
        console.error(`[CommandRegistry] Command "${commandId}" failed (${extensionId}): ${error.message}`);
      },
      onReservedCommand: (commandId, extensionId) => {
        console.warn(`[CommandRegistry] Reserved command "${commandId}" rejected for extension "${extensionId}".`);
      },
      onReservedKeybinding: (key, extensionId, commandId) => {
        console.warn(`[CommandRegistry] Reserved keybinding "${key}" for "${commandId}" rejected for extension "${extensionId}".`);
      },
      onDuplicateCommand: (commandId, originalExtension, conflictingExtension) => {
        console.warn(`[CommandRegistry] Command "${commandId}" already registered by "${originalExtension}". Extension "${conflictingExtension}" cannot override it.`);
      },
      onKeybindingConflict: (key, originalExtension, conflictingExtension) => {
        console.warn(`[CommandRegistry] Keybinding "${key}" already bound by "${originalExtension}". Extension "${conflictingExtension}" cannot override it.`);
      },
      onContextMenuStaleTarget: (commandId, extensionId, reason) => {
        console.warn(`[CommandRegistry] Context menu command "${commandId}" rejected for extension "${extensionId}": ${reason}`);
      },
    },
  });

  // ---- Pre-load settings snapshots from repository for context factory ----
  const [, setSettingsSnapshots] = useState<
    Record<string, ExtensionSettingsSnapshot> | null
  >(null);
  const settingsSnapshotsRef = useRef<Record<string, ExtensionSettingsSnapshot> | null>(null);

  const [settingsSnapshotsReady, setSettingsSnapshotsReady] = useState(false);
  const [settingsSnapshotsUnavailable, setSettingsSnapshotsUnavailable] = useState(false);

  useEffect(() => {
    const repo = activeExtensionStateRepository;
    if (!repo || repo.isDisposed) {
      setSettingsSnapshots(null);
      settingsSnapshotsRef.current = null;
      setSettingsSnapshotsReady(true);
      setSettingsSnapshotsUnavailable(false);
      return;
    }

    let cancelled = false;
    let settled = false;
    setSettingsSnapshotsReady(false);
    setSettingsSnapshotsUnavailable(false);
    // Extensions wait for the stored settings, but never for long: after the bound they start without
    // durable settings, so a later write cannot replace a snapshot that was never read.
    const giveUp = (reason: string) => {
      if (cancelled || settled) return;
      settled = true;
      console.warn(`[ExtensionSettings] Stored settings unavailable (${reason}); extensions start without durable settings.`);
      setSettingsSnapshots(null);
      settingsSnapshotsRef.current = null;
      setSettingsSnapshotsUnavailable(true);
      setSettingsSnapshotsReady(true);
    };
    const timeout = setTimeout(() => giveUp('timed out'), SETTINGS_SNAPSHOT_WAIT_MS);

    repo.getAllSettingsSnapshots().then((snapshots) => {
      if (cancelled || settled) return;
      settled = true;
      clearTimeout(timeout);
      const byId: Record<string, ExtensionSettingsSnapshot> = {};
      for (const snap of snapshots) {
        byId[snap.extensionId] = snap;
      }
      setSettingsSnapshots(byId);
      settingsSnapshotsRef.current = byId;
      setSettingsSnapshotsReady(true);
    }).catch((error) => {
      clearTimeout(timeout);
      giveUp(error instanceof Error ? error.message : 'read failed');
    });

    return () => {
      cancelled = true;
      clearTimeout(timeout);
    };
  }, [activeExtensionStateRepository]);

  // ---- Proposal persistence service lifecycle (provider-owned) ----------
  const proposalPersistenceBridgeRef = useRef<ProposalPersistenceProvider | null | undefined>(undefined);
  const [, setPersistenceInitVersion] = useState(0);

  // Track the current scope so we can detect userId / timelineId / provider
  // changes and tear down the old persistence service before creating a new
  // one.  Without this the lazy-init guard never resets and a disposed service
  // is re-used for the new scope.
  const persistedServiceRef = useRef<ExtensionPersistenceService | null>(null);
  const scopeKeyRef = useRef<string | undefined>(undefined);
  const currentScopeKey = `${userId ?? 'unknown'}::${timelineId}::${enableMutationServices}::${!!dataProvider.createExtensionPersistenceService}`;

  if (scopeKeyRef.current !== undefined && scopeKeyRef.current !== currentScopeKey) {
    // Scope changed — reset so a fresh service is created for the new scope.
    // Disposal of the *old* service is handled by the effect cleanup below
    // (which captures the old svc in its closure), so we only null the refs here.
    persistedServiceRef.current = null;
    proposalPersistenceBridgeRef.current = undefined;
  }
  scopeKeyRef.current = currentScopeKey;

  // Lazy-initialize the persistence service when the provider supports it.
  if (enableMutationServices && !persistedServiceRef.current && dataProvider.createExtensionPersistenceService) {
    persistedServiceRef.current = dataProvider.createExtensionPersistenceService(
      { userId: userId ?? 'unknown', timelineId },
      [],
    );
  }

  // When the provider does NOT support extension persistence, mark the bridge
  // null immediately so ProposalRuntime is created without persistence on the
  // first render.  When the provider DOES support persistence, the bridge stays
  // undefined until the initialize effect succeeds (fail-closed contract).
  if (
    proposalPersistenceBridgeRef.current === undefined
    && (!enableMutationServices || !dataProvider.createExtensionPersistenceService)
  ) {
    proposalPersistenceBridgeRef.current = null;
  }

  const persistenceInitializationRef = useRef<{
    service: ExtensionPersistenceService;
    ready: Promise<void>;
  } | null>(null);
  // Initialize once per owned service, even if React replays the effect, and
  // gate downstream readiness on success. Each effect cancels its own observer.
  useEffect(() => {
    const svc = persistedServiceRef.current;
    if (!svc) {
      // No persistence service — inner already has a null bridge.
      return;
    }

    if (persistenceInitializationRef.current?.service !== svc) {
      persistenceInitializationRef.current = { service: svc, ready: svc.initialize() };
    }
    let cancelled = false;
    persistenceInitializationRef.current.ready.then(() => {
      if (cancelled) return;
      proposalPersistenceBridgeRef.current = svc.capabilities.proposals
        ? createProposalPersistenceBridge(svc)
        : null;
      setPersistenceInitVersion((v) => v + 1);
    }).catch((err: unknown) => {
      if (cancelled) return;
      console.error(
        '[EditorRuntimeProvider] Extension persistence initialization failed:',
        err,
      );
      // Fail-closed: bridge stays undefined, so ProposalRuntime is never
      // exposed. The provider advertised persistence support but could not
      // initialize — operating without it would violate the contract.
    });

    return () => {
      cancelled = true;
    };
  }, [enableMutationServices, userId, timelineId, dataProvider]);
  useOwnedResourceDisposal(persistedServiceRef.current, (service) => service?.dispose());

  // ---- stub hosts for browser-embedded contexts that don't provide full Astrid shell ----
  const stubShotsHost = useMemo<VideoEditorShotsHost>(() => ({
    shots: undefined,
    isLoading: false,
    error: null,
    refetchShots: () => {},
  }), []);

  const stubMediaLightboxHost = useMemo<VideoEditorMediaLightboxHost>(() => ({
    Lightbox: (() => null) as unknown as VideoEditorMediaLightboxHost['Lightbox'],
    loadGenerationForLightbox: async () => null,
  }), []);

  const stubAgentChatHost = useMemo<VideoEditorAgentChatHost>(() => ({
    registerTimeline: () => {},
    unregisterTimeline: () => {},
  }), []);

  const stubToastHost = useMemo<VideoEditorToastHost>(() => ({
    error: () => '',
    success: () => '',
    warning: () => '',
    info: () => '',
  }), []);

  const stubTelemetryHost = useMemo<VideoEditorTelemetryHost>(() => ({
    log: (..._args: unknown[]) => {},
    warn: (..._args: unknown[]) => {},
    error: (..._args: unknown[]) => {},
  }), []);

  const defaultAssetResolver = useMemo(() => ({
    resolveAssetUrl: async (file: string) => file,
  }), []);

  // A host can supply a fresh shots projection and a new object for the
  // same scope. Keep the public identity stable for subscribed extensions.
  // assertVideoEditorScope already checked this provider's timelineId.
  const { instanceId, projectId, projectSlug } = hostServices?.scope ?? {};
  const instanceScope = useMemo(() => {
    if (!instanceId || !projectId) return undefined;
    const project = projectSlug === undefined ? { projectId } : { projectId, projectSlug };
    return Object.freeze({ instanceId, ...project, timelineId });
  }, [instanceId, projectId, projectSlug, timelineId]);
  const liveDataRegistry = assembly.liveDataRegistryRef.current ?? undefined;

  const contextValue = useMemo<VideoEditorRuntimeContextValue>(() => ({
    astridElementHost: elementHost,
    timelineEditability,
    renderExportEnabled: enableRenderExport,
    shellRootRef: assembly.shellRootRef,
    agentSelectionOwner: assembly.agentSelectionOwner,
    instanceScope,
    provider: dataProvider,
    assetResolver: runtime?.assetResolver ?? defaultAssetResolver,
    auth: { userId } satisfies VideoEditorAuthHost,
    project: { projectId: hostServices?.scope.projectId ?? runtime?.hostContext?.projectId ?? null, projectSlug: hostServices?.scope.projectSlug } satisfies VideoEditorProjectHost,
    shots: hostServices?.shots ?? stubShotsHost,
    mediaLightbox: hostServices?.mediaLightbox ?? stubMediaLightboxHost,
    agentChat: hostServices?.agentChat ?? stubAgentChatHost,
    toast: hostServices?.toast ?? stubToastHost,
    telemetry: hostServices?.telemetry ?? stubTelemetryHost,
    timelineId,
    timelineName,
    userId,
    exporter: enableRenderExport ? runtime?.exporter ?? null : null,
    hostContext: runtime?.hostContext ?? null,
    extensions: assembly.resolvedExtensionsConfig,
    extensionRuntime: assembly.extensionRuntime,
    commandRegistry: enableMutationServices ? assembly.commandRegistryRef.current ?? undefined : undefined,
    agentToolRegistry: enableMutationServices ? assembly.agentToolRegistryRef.current ?? undefined : undefined,
    liveDataRegistry,
    livePermissionService: enableLiveServices ? livePermissionService ?? undefined : undefined,
    liveSceneOperationPort: enableMutationServices ? assembly.liveSceneOperationPort : undefined,
    diagnosticCollection: assembly.diagnosticCollectionRef.current ?? undefined,
    extensionStateRepository: activeExtensionStateRepository ?? null,
    triggerExtensionRefresh: activeTriggerExtensionRefresh,
    settingsNotificationRegistry: settingsNotificationRegistryRef.current ?? undefined,
    getRecoveryKey: assembly.getRecoveryKey,
    incrementRecoveryKey: assembly.incrementRecoveryKey,
    processManager: enableMutationServices ? assembly.processManagerRef.current ?? undefined : undefined,
    processStatuses: enableMutationServices ? assembly.processStatuses : undefined,
    processResultAttachRecords: enableMutationServices && assembly.processResultAttachRecords.length > 0
      ? assembly.processResultAttachRecords
      : undefined,
    recordProcessResultAttach: enableMutationServices ? assembly.recordProcessResultAttach : undefined,
    timelineOverlaysEnabled,
    timelineViewStore: assembly.timelineViewStoreRef.current ?? undefined,
  }), [
    elementHost,
    timelineEditability,
    enableRenderExport,
    enableMutationServices,
    enableLiveServices,
    assembly.shellRootRef,
    assembly.agentSelectionOwner,
    instanceScope,
    hostServices,
    dataProvider,
    runtime?.assetResolver,
    runtime?.exporter,
    runtime?.hostContext,
    userId,
    stubShotsHost,
    stubMediaLightboxHost,
    stubAgentChatHost,
    stubToastHost,
    stubTelemetryHost,
    defaultAssetResolver,
    timelineId,
    timelineName,
    assembly.resolvedExtensionsConfig,
    assembly.extensionRuntime,
    assembly.agentToolRegistryRef,
    assembly.commandRegistryRef,
    assembly.diagnosticCollectionRef,
    assembly.liveSceneOperationPort,
    assembly.processManagerRef,
    assembly.timelineViewStoreRef,
    liveDataRegistry,
    livePermissionService,
    activeExtensionStateRepository,
    activeTriggerExtensionRefresh,
    assembly.processResultAttachRecords,
    assembly.processStatuses,
    assembly.recordProcessResultAttach,
    assembly.getRecoveryKey,
    assembly.incrementRecoveryKey,
    timelineOverlaysEnabled,
  ]);

  return (
    <VideoEditorRuntimeProvider value={contextValue}>
      <EditorRuntimeProviderInner
        Content={Content}
        createExtensionContext={createExtensionContext}
        timelineServices={timelineServices}
        effectsQueryData={effectsQueryData}
        userId={userId}
        timelineId={timelineId}
        initialTimelineData={initialTimelineData}
        effectCatalog={effectCatalog}
        sequenceComponentCatalog={sequenceComponentCatalog}
        assembly={assembly}
        enableMutationServices={enableMutationServices}
        proposalPersistenceProvider={proposalPersistenceBridgeRef.current}
        settingsSnapshotsRef={settingsSnapshotsRef}
        settingsSnapshotsReady={settingsSnapshotsReady}
        settingsSnapshotsUnavailable={settingsSnapshotsUnavailable}
        settingsNotificationRegistryRef={settingsNotificationRegistryRef}
        extensionStateRepository={activeExtensionStateRepository}
        projectObjects={dataProvider.projectObjects}
        hostServices={hostServices}
        onSaveStatusChange={onSaveStatusChange}
      >
        {children}
      </EditorRuntimeProviderInner>
    </VideoEditorRuntimeProvider>
  );
}
