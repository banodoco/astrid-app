/**
 * surface-coverage — Comprehensive SDK surface coverage example.
 *
 * Imports and exercises every public SDK export that isn't already
 * covered by the focused examples (toolbar, inspector, overlay,
 * status, code-panel, writing-canary, stage-canary).
 *
 * This file is a governance fixture: it exists to prove that every
 * public type/interface/function in @astrid/editor-sdk is importable
 * by SDK-only extension code and has a documented usage pattern.
 *
 * @publicContract
 */

import {
  defineExtension,
  validateExtensionId,
  validateContributionId,
  DIAGNOSTIC_SOURCE_EXTENSION,
  DEFAULT_DIAGNOSTIC_PER_EXTENSION_CAPACITY,
  KNOWN_CONTRIBUTION_KINDS,
  KNOWN_CONTRIBUTION_KINDS_SET,
  KNOWN_SLOT_NAMES,
  KNOWN_SLOT_NAMES_SET,
  INSPECTOR_SECTION_PLACEMENTS,
  PANEL_PLACEMENTS,
  ASSET_DETAIL_SECTION_PLACEMENTS,
  ALL_VALID_PLACEMENTS,
  BUILTIN_CLIP_TYPES,
  DETERMINISM_STATUSES,
  DOCUMENT_SCHEMA_SUBSET,
  FamilyAdapterRegistryImpl,
  RENDER_BLOCKER_REASONS,
  RENDER_ROUTES,
  TIMELINE_DIFF_GRANULARITIES,
  TIMELINE_DIFF_KINDS,
  TIMELINE_PATCH_ALL_OP_FAMILIES,
  TIMELINE_PATCH_OP_FAMILIES,
  TIMELINE_PATCH_RESERVED_OP_FAMILIES,
  aggregateHostConformance,
  buildFamilyAdapterManifest,
  classifyGeneratedOutputSync,
  combineDisposeHandles,
  computeHostFingerprint,
  computeTimelineClipOutputFingerprint,
  createHostGeneratedObjectMeta,
  createDocumentSchemaChecker,
  createExtensionSettingsService,
  crossReferenceManifest,
  describeShaderMaterializerRequirementScope,
  disposeAll,
  findAdapter,
  findSettingsMigrationDeclarations,
  getConfigSignature,
  getSettingsPrefix,
  getStableConfigSignature,
  HOST_GENERATION_PROVENANCE_VERSION,
  identifyDelegatedFamilies,
  isTimelineVersionConflictError,
  isValidDelegatedGap,
  listRegisteredKinds,
  normalizeAdapters,
  projectMaturityCapabilities,
  readHostGenerationProvenance,
  shaderMissingMaterializerBlockerMessage,
  sourceToTimelineTime,
  timelineToSourceTime,
  UnsupportedDocumentSchemaError,
} from '@astrid/editor-sdk';
import type {
  AstridExtension,
  ExtensionContext,
  DisposeHandle,
  ExtensionId,
  ContributionId,
  ExtensionManifest,
  ExtensionActivateFn,
  DefineExtensionOptions,
  ExtensionSettingsService,
  ExtensionI18nService,
  ExtensionDiagnosticsService,
  ExtensionChromeService,
  ProcessSpawnConfig,
  ProcessManifestEntry,
  ExtensionPermissionDeclaration,
  ProjectExtensionRequirement,
  ProjectExtensionRequirements,
  DiagnosticSource,
  CreateDiagnosticCollectionOptions,
  ProposalExpiryDetail,
  ProposalEnvelope,
  ProposalImportStatus,
  ProposalImportDiagnostic,
  ProposalImportResult,
  ArtifactBoundary,
  BakeContract,
  BuiltinClipType,
  ConformanceGap,
  ConformanceGapCategory,
  ContributionRenderability,
  CreateExtensionSettingsServiceOptions,
  CreateHostGeneratedObjectMetaInput,
  DeclarationMaturity,
  DelegatedConformanceGap,
  DeterminismStatus,
  DocumentSchemaChecker,
  DocumentSchemaIssue,
  DocumentSchemaSubset,
  ExecutionMaturity,
  FamilyAdapterManifest,
  FamilyAdapterManifestEntry,
  FamilyAdapterRegistry,
  FamilyCapabilityInput,
  FamilyConformanceReport,
  FamilyContributionRef,
  FamilyDefinition,
  FamilyNormalizeResult,
  FamilyRequirementChecklist,
  GeneratedOutputConflictPolicy,
  GeneratedOutputSyncState,
  HostAdapterManifest,
  HostAdapterRegistrationDescriptor,
  HostFamilyAdapter,
  HostGenerationProvenance,
  ManifestCrossReferenceResult,
  NormalizeFamilyInput,
  PanelMediaImportProgress,
  PanelMediaImportRequest,
  PanelMediaImportResult,
  PanelMediaPlacementRefusal,
  PanelMediaPlacementRequest,
  PanelMediaPlacementResult,
  PanelVideoAdapter,
  RenderBlocker,
  RenderBlockerReason,
  RenderCapability,
  RenderCapabilityStatus,
  RenderLocatorKind,
  RenderMaterial,
  RenderMaterialMediaKind,
  RenderMaterialRef,
  RenderRoute,
  RenderStorageLocator,
  SettingsMigrationConfig,
  SettingsPersistenceError,
  SettingsPersistenceOperation,
  SettingsPersistenceSuccess,
  StableTimelineAssetRegistryInput,
  StableTimelineConfigSignatureInput,
  TimelineClipOutputFingerprintInput,
  TimelineConfigSignatureInput,
  DataLaneActionDescriptor,
  DataKindSourceItem,
  CreativeAssetReadSurface,
  CreativeDocumentPage,
  CreativeProjectDocument,
  ExtensionPendingWork,
  ExtensionPendingWorkService,
  ExtensionPendingWorkState,
  ProjectDocumentSurface,
  TimelineVersionConflictError,
  TimelineSurfaceView,
  TimelineViewSnapshot,
  TimelineViewStore,
} from '@astrid/editor-sdk';

// ---------------------------------------------------------------------------
// Type-level demonstrations (compile-time only, no runtime side effects)
// ---------------------------------------------------------------------------

/** Demonstrate branded ExtensionId shape. */
const exampleExtensionId: ExtensionId = 'com.example.coverage' as ExtensionId;

/** Demonstrate branded ContributionId shape. */
const exampleContributionId: ContributionId =
  'coverage-demo' as ContributionId;

/** Demonstrate ExtensionManifest shape (the full manifest contract). */
const exampleManifest: ExtensionManifest = {
  id: exampleExtensionId,
  version: '1.0.0',
  label: 'Surface Coverage Example',
  description: 'Covers all remaining public SDK surface types.',
  apiVersion: 1,
  contributions: [
    {
      id: exampleContributionId,
      kind: 'slot',
      slot: 'toolbar',
      label: 'Coverage toolbar slot',
    },
  ],
};

/** Demonstrate ExtensionActivateFn alias. */
const exampleActivate: ExtensionActivateFn = (
  _ctx: ExtensionContext,
): DisposeHandle => ({
  dispose(): void {
    /* noop */
  },
});

/** Demonstrate DefineExtensionOptions shape. */
const exampleOptions: DefineExtensionOptions = {
  manifest: exampleManifest,
  activate: exampleActivate,
};

/** Demonstrate ProcessSpawnConfig (reserved, descriptive only). */
const exampleProcessSpawn: ProcessSpawnConfig = {
  command: 'node',
  args: ['--version'],
  env: { NODE_ENV: 'development' },
  cwd: '/tmp',
};

/** Demonstrate ProcessManifestEntry (reserved, descriptive only). */
const exampleProcessManifest: ProcessManifestEntry = {
  id: 'coverage-process',
  label: 'Coverage helper process',
  spawn: exampleProcessSpawn,
  protocol: 'stdio-jsonrpc',
  restartPolicy: 'on-failure',
};

/** Demonstrate ExtensionPermissionDeclaration (reserved, descriptive only). */
const examplePermission: ExtensionPermissionDeclaration = {
  reason: 'Network access for fetching project assets.',
  posture: { network: true },
};

/** Demonstrate ProjectExtensionRequirement shape. */
const exampleProjectReq: ProjectExtensionRequirement = {
  extensionId: 'com.example.dependency',
  versionRange: '>=1.0.0',
  posture: 'required',
};

/** Demonstrate ProjectExtensionRequirements container. */
const exampleProjectReqs: ProjectExtensionRequirements = {
  requirements: [exampleProjectReq],
};

/**
 * Demonstrate a recorder panel handing a captured take to the host: the panel
 * names the media and its own operation id, watches the import's progress and
 * keeps the stored media's digest. Nothing here touches the timeline.
 */
export async function importRecordedTake(
  video: PanelVideoAdapter,
  request: PanelMediaImportRequest,
): Promise<PanelMediaImportResult | null> {
  const progress: PanelMediaImportProgress[] = [];
  const imported = await video.importMedia?.({
    ...request,
    onProgress: (state) => progress.push(state),
  });
  void progress;
  return imported ?? null;
}

/**
 * Demonstrate a recorder panel putting a take it already stored on the open
 * timeline: the panel names the media its own import returned and hands the
 * host its own `app` namespace for the new clip. A placement answers with the
 * clip and the track it landed on, or refuses with a machine-readable reason
 * and one sentence — and has left the timeline untouched — so the panel shows
 * the sentence and never parses it. Nothing here holds the host's ids beyond
 * the call.
 */
export async function placeRecordedTake(
  video: PanelVideoAdapter,
  media: PanelMediaImportResult,
  app: Readonly<Record<string, unknown>>,
): Promise<PanelMediaPlacementResult | null> {
  const request: PanelMediaPlacementRequest = { media, app };
  const placement = await video.placeMedia?.(request);
  return placement ?? null;
}

/**
 * The reason a placement was refused, for a panel that keeps a machine-readable
 * record beside the sentence it showed. Null when the media was placed.
 */
export function placementRefusal(
  result: PanelMediaPlacementResult,
): PanelMediaPlacementRefusal | null {
  return result.placed ? null : result.reason;
}

/** Demonstrate a host-rendered data-lane action descriptor. */
export const exampleDataLaneAction: DataLaneActionDescriptor = {
  id: 'summarize-lane',
  label: 'Summarize lane',
  ariaLabel: 'Summarize every item in this data lane',
  invoke: async (items) => {
    void items;
  },
};

/** Demonstrate a source item in its native coordinates (before clip occurrences are derived). */
export const exampleDataKindSourceItem: DataKindSourceItem = {
  id: 'coverage-source-item',
  shape: 'interval',
  domain: 'source_seconds',
  extent: { start: 1, end: 3 },
  schemaRef: 'schema://example/coverage/v1',
  payload: { text: 'Example payload' },
  sourceArtifactRef: { assetId: 'asset-1' },
  provenance: { adapterId: 'com.example.coverage', adapterVersion: '1.0.0' },
};

/**
 * Generic editor surfaces: project documents, pending-work reporting, registry
 * asset reads and source/timeline time arithmetic. Compile-time reference only;
 * the coverage extension never calls this against a live context.
 */
export async function demonstrateGenericEditorSurfaces(ctx: ExtensionContext): Promise<number> {
  const documents: ProjectDocumentSurface = ctx.creative.documents;
  const created: CreativeProjectDocument = await documents.create('coverage-note', { text: 'hello' });
  const updated: CreativeProjectDocument = await documents.update(created.document_id, { text: 'hi' }, created.version);
  const page: CreativeDocumentPage = await documents.list('coverage-note', { limit: 10 });
  const stopListening = documents.onChange(() => undefined);
  stopListening();

  const pendingWork: ExtensionPendingWorkService = ctx.creative.pendingWork;
  const pendingState: ExtensionPendingWorkState = { writing: false, unsaved: page.items.length > 0 };
  pendingWork.report(pendingState);
  // Work in progress (a recording) holds navigation and shows a Stop outside the panel until ended.
  const openWork: ExtensionPendingWork = { status: 'Recording', stop: () => undefined };
  const endWork: () => void = pendingWork.begin(openWork);
  endWork();

  const assets: CreativeAssetReadSurface = ctx.creative.assets;
  const assetMedia = assets.get('asset-1')?.media_id;
  void [updated, assetMedia];

  const clip = { at: 12, from: 4, speed: 2 };
  return timelineToSourceTime(clip, sourceToTimelineTime(clip, exampleDataKindSourceItem.extent.start));
}

// ---------------------------------------------------------------------------
// Extension definition
// ---------------------------------------------------------------------------

export const surfaceCoverageExtension: AstridExtension = defineExtension(
  exampleOptions,
);

/** Activate the coverage extension, demonstrating all service interfaces. */
export function activateCoverageExtension(
  ctx: ExtensionContext,
): DisposeHandle {
  // ---- ExtensionSettingsService -----------------------------------------
  const settings: ExtensionSettingsService = ctx.services.settings;
  settings.set('coverage.activated', true);
  const activated = settings.get<boolean>('coverage.activated');
  const allKeys = settings.keys();

  // ---- ExtensionI18nService ----------------------------------------------
  const i18n: ExtensionI18nService = ctx.services.i18n;
  const greeting = i18n.t('coverage.greeting', { name: 'world' });

  // ---- ExtensionDiagnosticsService ---------------------------------------
  const diag: ExtensionDiagnosticsService = ctx.services.diagnostics;
  diag.report({
    severity: 'info',
    code: 'coverage/activated',
    message: `Coverage activated. Settings keys: ${allKeys.join(', ')}`,
    detail: { activated, greeting },
  });

  // ---- ExtensionChromeService --------------------------------------------
  const chrome: ExtensionChromeService = ctx.chrome;
  chrome.toast('Coverage extension ready.', 'info');
  chrome.progress(100, 'Coverage complete');
  chrome.announce('Coverage extension activated.');

  // ---- ID validation -----------------------------------------------------
  const idErrors = validateExtensionId(exampleExtensionId);
  const contribErrors = validateContributionId(exampleContributionId);
  if (idErrors.length > 0 || contribErrors.length > 0) {
    chrome.toast('ID validation failed unexpectedly.', 'error');
  }

  // ---- Reserved manifest fields (descriptive only, no runtime effect) -----
  // These are exercised above as type-level demonstrations.
  void exampleProcessManifest;
  void examplePermission;
  void exampleProcessSpawn;
  void exampleProjectReqs;

  // ---- Public constants / coverage-only surface (compile-time references) --
  const _diagnosticSource: DiagnosticSource = DIAGNOSTIC_SOURCE_EXTENSION;
  const _capacity = DEFAULT_DIAGNOSTIC_PER_EXTENSION_CAPACITY;
  const _knownKinds = KNOWN_CONTRIBUTION_KINDS;
  const _knownKindsSet = KNOWN_CONTRIBUTION_KINDS_SET;
  const _knownSlots = KNOWN_SLOT_NAMES;
  const _knownSlotsSet = KNOWN_SLOT_NAMES_SET;
  const _placements = [
    ...INSPECTOR_SECTION_PLACEMENTS,
    ...PANEL_PLACEMENTS,
    ...ASSET_DETAIL_SECTION_PLACEMENTS,
    ...ALL_VALID_PLACEMENTS,
  ];
  void _diagnosticSource;
  void _capacity;
  void _knownKinds;
  void _knownKindsSet;
  void _knownSlots;
  void _knownSlotsSet;
  void _placements;


  // ---- additional surface coverage (compile-time only) ------------------
  const _v0 = BUILTIN_CLIP_TYPES;
  void _v0;
  const _v1 = DETERMINISM_STATUSES;
  void _v1;
  const _v2 = FamilyAdapterRegistryImpl;
  void _v2;
  const _v3 = RENDER_BLOCKER_REASONS;
  void _v3;
  const _v4 = RENDER_ROUTES;
  void _v4;
  const _v5 = TIMELINE_DIFF_GRANULARITIES;
  void _v5;
  const _v6 = TIMELINE_DIFF_KINDS;
  void _v6;
  const _v7 = TIMELINE_PATCH_ALL_OP_FAMILIES;
  void _v7;
  const _v8 = TIMELINE_PATCH_OP_FAMILIES;
  void _v8;
  const _v9 = TIMELINE_PATCH_RESERVED_OP_FAMILIES;
  void _v9;
  const _v10 = aggregateHostConformance;
  void _v10;
  const _v11 = buildFamilyAdapterManifest;
  void _v11;
  const _v12 = createExtensionSettingsService;
  void _v12;
  const _v13 = crossReferenceManifest;
  void _v13;
  const _v14 = describeShaderMaterializerRequirementScope;
  void _v14;
  const _v15 = disposeAll;
  void _v15;
  const _v16 = findAdapter;
  void _v16;
  const _v17 = findSettingsMigrationDeclarations;
  void _v17;
  const _v18 = getConfigSignature;
  void _v18;
  const _v19 = getSettingsPrefix;
  void _v19;
  const _v20 = getStableConfigSignature;
  void _v20;
  const _v21 = identifyDelegatedFamilies;
  void _v21;
  const _v22 = isTimelineVersionConflictError;
  void _v22;
  const _v23 = isValidDelegatedGap;
  void _v23;
  const _v24 = listRegisteredKinds;
  void _v24;
  const _v25 = normalizeAdapters;
  void _v25;
  const _v26 = projectMaturityCapabilities;
  void _v26;
  const _v27 = shaderMissingMaterializerBlockerMessage;
  void _v27;
  type _CoverageTypes = [ArtifactBoundary, BakeContract, BuiltinClipType, ConformanceGap, ConformanceGapCategory, ContributionRenderability, CreateExtensionSettingsServiceOptions, DeclarationMaturity, DelegatedConformanceGap, DeterminismStatus, ExecutionMaturity, FamilyAdapterManifest, FamilyAdapterManifestEntry, FamilyAdapterRegistry, FamilyCapabilityInput, FamilyConformanceReport, FamilyContributionRef, FamilyDefinition, FamilyNormalizeResult, FamilyRequirementChecklist, HostAdapterManifest, HostAdapterRegistrationDescriptor, HostFamilyAdapter, ManifestCrossReferenceResult, NormalizeFamilyInput, RenderBlocker, RenderBlockerReason, RenderCapability, RenderCapabilityStatus, RenderLocatorKind, RenderMaterial, RenderMaterialMediaKind, RenderMaterialRef, RenderRoute, RenderStorageLocator, SettingsMigrationConfig, SettingsPersistenceError, SettingsPersistenceOperation, SettingsPersistenceSuccess, StableTimelineAssetRegistryInput, StableTimelineConfigSignatureInput, TimelineConfigSignatureInput];
  void 0 as unknown as _CoverageTypes;

  // ---- Proposal import lifecycle types (compile-time coverage only) --------
  type _ProposalExpiry = ProposalExpiryDetail;
  type _ProposalEnv = ProposalEnvelope;
  type _ProposalStatus = ProposalImportStatus;
  type _ProposalDiag = ProposalImportDiagnostic;
  type _ProposalResult = ProposalImportResult;
  type _CreateDiagOptions = CreateDiagnosticCollectionOptions;
  void 0 as unknown as [_ProposalExpiry, _ProposalEnv, _ProposalStatus, _ProposalDiag, _ProposalResult, _CreateDiagOptions];

  // ---- TimelineSurfaceView per-surface entry (compile-time coverage only) --
  // `TimelineViewSnapshot.surfaces` publishes one entry per live surface; this
  // interface is the public shape of each entry.
  type _TimelineSurfaceView = TimelineSurfaceView;
  void 0 as unknown as _TimelineSurfaceView;

  // ---- TimelineViewStore primitive (compile-time coverage only) ------------
  // `ctx.creative.timelineView` gives renderer-independent access to the
  // timeline's live UX state (playback, selection, viewport, geometry).
  const _timelineViewSnapshot: TimelineViewSnapshot = {
    playhead: { time: 0, isPlaying: false },
    selection: { selectedClipIds: new Set<string>(), hasSelection: false },
    viewport: null,
    geometry: null,
    surfaceMounted: false,
    surfaces: {},
    focusedPanelId: null,
  };
  const _timelineViewStore: TimelineViewStore = {
    getSnapshot: () => _timelineViewSnapshot,
    subscribe: () => ({ dispose() {} }),
  };
  void _timelineViewStore;

  // ---- Host-owned generated-output provenance -----------------------------
  // Extensions provide facts; the SDK owns canonical hashing, metadata shape,
  // and drift classification so generated outputs interoperate.
  const _conflictPolicy: GeneratedOutputConflictPolicy = 'preserve-output';
  const _clipOutput: TimelineClipOutputFingerprintInput = {
    track: 'V1',
    at: 0,
    duration: 2,
    clipType: 'text',
    text: 'Example generated caption',
  };
  const _metaInput: CreateHostGeneratedObjectMetaInput = {
    extensionId: 'com.example.coverage',
    extensionVersion: '1.0.0',
    sourceSchemaRef: 'schema://example/transcript/v1',
    sourceItemId: 'segment-1',
    sourceValue: { text: 'Example generated caption' },
    outputValue: _clipOutput,
    conflictPolicy: _conflictPolicy,
  };
  const _generatedMeta = createHostGeneratedObjectMeta(_metaInput);
  const _provenance: HostGenerationProvenance | undefined =
    readHostGenerationProvenance(_generatedMeta);
  const _syncState: GeneratedOutputSyncState = classifyGeneratedOutputSync({
    meta: _generatedMeta,
    currentSourceValue: _metaInput.sourceValue,
    currentOutputValue: _clipOutput,
  });
  const _hostFingerprint = computeHostFingerprint(_metaInput.sourceValue);
  const _clipFingerprint = computeTimelineClipOutputFingerprint(_clipOutput);
  void [
    HOST_GENERATION_PROVENANCE_VERSION,
    _provenance,
    _syncState,
    _hostFingerprint,
    _clipFingerprint,
  ];

  // ---- Pack data formats -------------------------------------------------
  // A pack declares one schema for its format, and the App applies the same
  // check the agent does. Compile once per panel, check many documents, and
  // refuse a schema outside the published subset rather than skip the format.
  const _documentSchemaSubset: DocumentSchemaSubset = DOCUMENT_SCHEMA_SUBSET;
  const _documentSchemaChecker: DocumentSchemaChecker = createDocumentSchemaChecker({
    $schema: _documentSchemaSubset.dialect,
    type: 'object',
    additionalProperties: false,
    required: ['schema', 'title', 'items'],
    properties: {
      schema: { const: 'coverage.note/v1' },
      title: { type: 'string', minLength: 1, maxLength: 200 },
      items: {
        type: 'array',
        maxItems: 500,
        items: { type: 'object', required: ['id'], properties: { id: { type: 'string' } } },
      },
    },
  });
  const _documentSchemaIssues: DocumentSchemaIssue[] = _documentSchemaChecker.check({
    schema: 'coverage.note/v1',
    title: 'Coverage note',
    items: [],
  });
  const _refusedSchemaPaths: readonly string[] = (() => {
    try {
      createDocumentSchemaChecker({ type: 'array', uniqueItems: true, items: { type: 'string' } });
      return [];
    } catch (error) {
      if (error instanceof UnsupportedDocumentSchemaError) return error.paths;
      throw error;
    }
  })();
  void [_documentSchemaChecker, _documentSchemaIssues, _refusedSchemaPaths];

  return combineDisposeHandles({
    dispose(): void {
      settings.delete('coverage.activated');
      chrome.toast('Coverage extension disposed.', 'info');
    },
  });
}
