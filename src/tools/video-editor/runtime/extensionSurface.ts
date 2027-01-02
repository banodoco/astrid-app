import type { ReactNode } from 'react';
import { DEFAULT_VIDEO_EDITOR_EXTENSION_RUNTIME, EMPTY_EXTENSION_RUNTIME } from './extensionView.ts';

export {
  DEFAULT_VIDEO_EDITOR_EXTENSION_RUNTIME,
  findContributionOwnerId,
  getInspectorContributions,
  resolveVideoEditorPanelRegistry,
  type InspectorContribution,
  type InspectorSelectionSnapshot,
} from './extensionView.ts';
import type { DataProvider } from '@/tools/video-editor/data/DataProvider.ts';
import type {
  TimelineChromeContextValue,
  TimelineEditorDataContextValue,
  TimelineEditorOpsContextValue,
  TimelinePlaybackContextValue,
} from '@/tools/video-editor/hooks/useTimelineState.types.ts';
import type {
  CompositionGraph,
  AstridExtension,
  ExtensionManifestContribution,
  ExtensionDiagnostic,
  ContributionKind,
  MetadataFacetValueKind,
  RouteFitMetadata,
  ShaderFallbackBehavior,
  ShaderMaterializerDescriptor,
  ShaderPassDescriptor,
  ShaderPassKind,
  ShaderSourceDescriptor,
  ShaderTextureSchema,
  ShaderUniformSchema,
  TimelineOverlayDescriptor,
  ToolResultFamily,
  RenderRoute,
  DeterminismStatus,
  RenderBlockerReason,
  SamplingConfig,
  RenderArtifactSidecarDescriptor,
  IntegrationCapabilities,
  CapabilitySourceRef,
  ProjectExtensionRequirement,
  PanelRenderProps,
} from '@astrid/editor-sdk';
import type { ProcessOperationSpec, ProcessSpec } from '@/sdk/video/families/processes';
import { buildFamilyContributionSequence } from '@/tools/video-editor/runtime/families/FamilyContributionSequence.ts';
import { assembleExtensionRuntime } from '@/tools/video-editor/runtime/families/FamilyRuntimeAssembly.ts';
import { VIDEO_EDITOR_FAMILY_ADAPTER_REGISTRY } from '@/tools/video-editor/runtime/families/familyAdapterRegistry.ts';
import type {
  PackageState,
  PackageMetadata,
} from '@/tools/video-editor/runtime/extensionLoader';

// Re-export types / functions moved to FamilyRuntimeAssembly for backwards compatibility
export {
  computePackageContributionSummary,
} from '@/tools/video-editor/runtime/families/FamilyRuntimeAssembly.ts';
export type { PackageContributionSummary } from '@/tools/video-editor/runtime/families/FamilyRuntimeAssembly.ts';

import type { PackageContributionSummary } from '@/tools/video-editor/runtime/families/FamilyRuntimeAssembly.ts';

export type VideoEditorSlotName =
  | 'header'
  | 'toolbar'
  | 'leftPanel'
  | 'rightPanel'
  | 'codePanel'
  | 'writingPanel'
  | 'stagePanel'
  | 'timelineFooter'
  | 'statusBar'
  | 'dialogs'
  | 'assetPanel'
  | 'inspectorPanel';

export interface VideoEditorRuntimeSlices {
  data: TimelineEditorDataContextValue;
  ops: TimelineEditorOpsContextValue;
  chrome: TimelineChromeContextValue;
  playback: TimelinePlaybackContextValue;
}

export interface VideoEditorRenderContext extends VideoEditorRuntimeSlices {
  provider: DataProvider;
  timelineId: string;
  timelineName: string | null;
  userId: string;
  extensions: VideoEditorExtensionRuntimeConfig;
}

export type VideoEditorVisibilityPredicate = (context: VideoEditorRenderContext) => boolean;
export type VideoEditorSlotRenderer = (context: VideoEditorRenderContext) => ReactNode;

export interface VideoEditorDialogDescriptor {
  id: string;
  order?: number;
  layer?: 'modal' | 'overlay';
  when?: VideoEditorVisibilityPredicate;
  render: VideoEditorSlotRenderer;
}

export interface VideoEditorPanelDescriptor {
  id: string;
  /** Manifest owner and renderer binding; absent only for host-local descriptors. */
  extensionId?: string;
  renderId?: string;
  label?: string;
  placement: 'asset-panel';
  order?: number;
  when?: VideoEditorVisibilityPredicate;
  render: (props: PanelRenderProps) => ReactNode;
}

export interface VideoEditorInspectorSectionDescriptor {
  id: string;
  placement: 'before-default' | 'after-default';
  order?: number;
  when?: VideoEditorVisibilityPredicate;
  render: VideoEditorSlotRenderer;
}

/**
 * @deprecated Compatibility alias for the SDK-owned
 * {@link TimelineOverlayDescriptor}. The runtime overlay contract is no
 * longer duplicated here: `timelineOverlay` contributions project through
 * `families/projectors/timelineOverlayProjector.ts` into SDK descriptor
 * types. New code should use `TimelineOverlayDescriptor` directly.
 */
export type VideoEditorOverlayDescriptor = TimelineOverlayDescriptor;

export interface VideoEditorPanelRegistryConfig {
  panels?: readonly VideoEditorPanelDescriptor[];
  inspectorSections?: readonly VideoEditorInspectorSectionDescriptor[];
}

export interface VideoEditorDialogHostConfig {
  dialogs?: readonly VideoEditorDialogDescriptor[];
}

export interface VideoEditorExtensionConfig {
  slots?: Partial<Record<VideoEditorSlotName, VideoEditorSlotRenderer>>;
  dialogHost?: VideoEditorDialogHostConfig;
  registry?: VideoEditorPanelRegistryConfig;
  overlays?: readonly TimelineOverlayDescriptor[];
}

export interface VideoEditorExtensionRuntimeConfig {
  slots: Partial<Record<VideoEditorSlotName, VideoEditorSlotRenderer>>;
  dialogHost: {
    dialogs: readonly VideoEditorDialogDescriptor[];
  };
  registry: {
    panels: readonly VideoEditorPanelDescriptor[];
    inspectorSections: readonly VideoEditorInspectorSectionDescriptor[];
  };
  overlays: readonly TimelineOverlayDescriptor[];
  /** Normalized asset parser descriptors, provider-scoped and deterministically ordered. */
  assetParsers: readonly VideoEditorAssetParserDescriptor[];
  /** Normalized output format descriptors (disabled diagnostics for render-dependent). */
  outputFormats: readonly VideoEditorOutputFormatDescriptor[];
  /** Normalized process descriptors, declaration-only until host runtime activation. */
  processes: readonly VideoEditorProcessDescriptor[];
  /** Normalized search provider descriptors, declaration-only until execution is bridged. */
  searchProviders: readonly VideoEditorSearchProviderDescriptor[];
  /** Normalized metadata facet descriptors for the asset panel. */
  metadataFacets: readonly VideoEditorMetadataFacetDescriptor[];
  /** Normalized asset detail section descriptors for the asset detail panel. */
  assetDetailSections: readonly VideoEditorAssetDetailSectionDescriptor[];
  /** Normalized component-backed effect descriptors, provider-scoped and deterministically ordered. */
  effects: readonly VideoEditorEffectDescriptor[];
  /** Normalized component-backed transition descriptors, provider-scoped and deterministically ordered. */
  transitions: readonly VideoEditorTransitionDescriptor[];
  /** Normalized WebGL shader descriptors, provider-scoped and deterministically ordered. */
  shaders: readonly VideoEditorShaderDescriptor[];
  /** Normalized agent tool descriptors, provider-scoped and deterministically ordered. */
  agentTools: readonly VideoEditorAgentToolDescriptor[];
}

export interface ResolvedVideoEditorPanelRegistry {
  assetPanels: readonly VideoEditorPanelDescriptor[];
  inspectorSections: {
    all: readonly VideoEditorInspectorSectionDescriptor[];
    beforeDefault: readonly VideoEditorInspectorSectionDescriptor[];
    afterDefault: readonly VideoEditorInspectorSectionDescriptor[];
  };
}

// ---------------------------------------------------------------------------
// Asset parser / output format / search provider descriptors
// ---------------------------------------------------------------------------

/** A normalized asset parser descriptor produced by runtime normalization. */
export interface VideoEditorAssetParserDescriptor {
  id: string;
  extensionId: string;
  order?: number;
  label: string;
  acceptMimeTypes?: readonly string[];
  acceptExtensions?: readonly string[];
  maxBytes?: number;
  required?: boolean;
}

/** A normalized output format descriptor produced by runtime normalization. */
export interface VideoEditorOutputFormatDescriptor {
  id: string;
  extensionId: string;
  order?: number;
  label: string;
  requiresRender: boolean;
  outputExtension: string;
  outputMimeType?: string;
  description?: string;
  /** When true, direct compile-only execution is unavailable. */
  disabled: boolean;
  /** Reason for disabled state, surfaced in the export UI. */
  disabledReason?: string;
  /** Planner-visible routes declared by render-dependent output formats. */
  availableRoutes: readonly RenderRoute[];
  /** Render route/process requirements for planner-owned execution. */
  routeRequirements: readonly VideoEditorRouteRequirementDescriptor[];
  /** Process requirements referenced by this output format. */
  processRequirements: readonly VideoEditorProcessRequirementDescriptor[];
  /** Declaration-time blockers that the planner should surface before execution. */
  blockers: readonly VideoEditorPlannerBlockerDescriptor[];
  /** Suggested planner actions for making this output executable. */
  nextActions: readonly VideoEditorPlannerNextActionDescriptor[];
  /** Aggregated capability metadata derived from the output declaration. */
  capabilities?: IntegrationCapabilities;
  /** Optional declarative sampling defaults for export configuration. */
  sampling?: SamplingConfig;
  /** Sidecar descriptors the output may produce. */
  sidecars: readonly RenderArtifactSidecarDescriptor[];
}

/** Host-normalized route-scope metadata for route-aware descriptors. */
export interface VideoEditorRouteScopeDescriptor {
  /** Owning descriptor family that declared the route set. */
  source: 'output-format-render' | 'output-format-process' | 'process-operation';
  /** Whether the declaration carried an explicit non-empty route set. */
  mode: 'explicit-routes' | 'missing-routes';
  /** Normalized route array copied from the declaration. */
  routes: readonly RenderRoute[];
}

/** A normalized route requirement record consumed by render planning. */
export interface VideoEditorRouteRequirementDescriptor {
  routes: readonly RenderRoute[];
  routeScope: VideoEditorRouteScopeDescriptor;
  requiredCapabilities: readonly string[];
  processId?: string;
  operationId?: string;
  determinism: DeterminismStatus;
  unavailableMessage?: string;
}

/** A normalized process dependency declared by an output or route. */
export interface VideoEditorProcessRequirementDescriptor {
  processId: string;
  operationId?: string;
  routeScope: VideoEditorRouteScopeDescriptor;
  requiredCapabilities: readonly string[];
}

/** Declaration-time blocker metadata surfaced to the planner and UI. */
export interface VideoEditorPlannerBlockerDescriptor {
  id: string;
  extensionId: string;
  contributionId: string;
  route?: RenderRoute;
  reason: RenderBlockerReason;
  message: string;
  nextAction?: VideoEditorPlannerNextActionDescriptor;
}

export type VideoEditorPlannerNextActionKind =
  | 'select-route'
  | 'materialize'
  | 'bake'
  | 'invoke-agent'
  | 'open-settings'
  | 'install-extension'
  | 'enable-extension'
  | 'start-process';

export interface VideoEditorPlannerNextActionDetail {
  specificKind?: 'resolve-blocker' | 'start-process';
}

/** Planner next-action metadata for resolving route/process/material blockers. */
export interface VideoEditorPlannerNextActionDescriptor {
  kind: VideoEditorPlannerNextActionKind;
  label: string;
  route?: RenderRoute;
  processId?: string;
  operationId?: string;
  message?: string;
  detail?: VideoEditorPlannerNextActionDetail;
}

/** A normalized trusted-local process operation descriptor produced by runtime normalization. */
export interface VideoEditorProcessOperationDescriptor extends Omit<ProcessOperationSpec, 'routes'> {
  routes: readonly RenderRoute[];
  routeScope: VideoEditorRouteScopeDescriptor;
}

/** A normalized trusted-local process descriptor produced by runtime normalization. */
export interface VideoEditorProcessDescriptor {
  id: string;
  extensionId: string;
  order?: number;
  processId: string;
  label: string;
  description?: string;
  spec: ProcessSpec;
  protocol: ProcessSpec['protocol'];
  operations: readonly VideoEditorProcessOperationDescriptor[];
  availableRoutes: readonly RenderRoute[];
  capabilities?: IntegrationCapabilities;
  requiredBy: readonly CapabilitySourceRef[];
  blockers: readonly VideoEditorPlannerBlockerDescriptor[];
  nextActions: readonly VideoEditorPlannerNextActionDescriptor[];
}

/** A normalized search provider descriptor produced by runtime normalization. */
export interface VideoEditorSearchProviderDescriptor {
  id: string;
  extensionId: string;
  order?: number;
  label: string;
  description?: string;
  resultKinds?: readonly ('asset' | 'material')[];
}

/** A normalized metadata facet descriptor produced by runtime normalization. */
export interface VideoEditorMetadataFacetDescriptor {
  id: string;
  extensionId: string;
  order?: number;
  fieldPath: string;
  displayName: string;
  valueKind: MetadataFacetValueKind;
  aggregationPosture?: 'exact' | 'range' | 'presence';
  enumValues?: readonly string[];
}

/** A normalized asset detail section descriptor produced by runtime normalization. */
export interface VideoEditorAssetDetailSectionDescriptor {
  id: string;
  extensionId: string;
  order?: number;
  title: string;
  placement: 'before-default' | 'after-default';
  fieldPaths?: readonly string[];
  when?: string;
}

// ---------------------------------------------------------------------------
// Trusted component effect descriptors
// ---------------------------------------------------------------------------

/** A normalized component-backed effect descriptor produced by runtime normalization. */
export interface VideoEditorEffectDescriptor {
  id: string;
  extensionId: string;
  order?: number;
  /** The effect identifier that must match registerComponent calls. */
  effectId: string;
  /** Human-readable label, falling back to effectId. */
  label: string;
  /** When true, the effect contribution allows browser export. */
  allowBrowserExport: boolean;
  /** When true, the effect contribution allows worker export. */
  allowWorkerExport: boolean;
  /** Whether the contribution has component metadata (always true for active descriptors). */
  hasComponentMetadata: boolean;
}

// ---------------------------------------------------------------------------
// Trusted component transition descriptors
// ---------------------------------------------------------------------------

/**
 * A normalized material slot surfaced from a transition's descriptor-declared
 * {@link TransitionMaterialSlotDeclaration}.
 *
 * Each slot can receive a {@link MaterialRef} / {@link RenderMaterialRef}
 * binding at runtime through the internal material.attach graph preview
 * operation.  No new material identity types are introduced — bound
 * materials reuse the existing {@link MaterialRef} / {@link RenderMaterialRef}
 * contract.
 */
export interface VideoEditorTransitionMaterialSlotDescriptor {
  readonly name: string;
  readonly label?: string;
}

/** A normalized component-backed transition descriptor produced by runtime normalization. */
export interface VideoEditorTransitionDescriptor {
  id: string;
  extensionId: string;
  order?: number;
  /** The transition identifier that must match registerRenderer calls. */
  transitionId: string;
  /** Human-readable label, falling back to transitionId. */
  label: string;
  /** When true, the transition contribution allows browser export. */
  allowBrowserExport: boolean;
  /** When true, the transition contribution allows worker export. */
  allowWorkerExport: boolean;
  /** Whether the contribution has renderer metadata (always true for active descriptors). */
  hasRendererMetadata: boolean;
  /**
   * Named material (mask) slot declarations normalized from the
   * contribution manifest.  An empty array means the transition declares
   * no material inputs.
   */
  materialSlots: readonly VideoEditorTransitionMaterialSlotDescriptor[];
}

// ---------------------------------------------------------------------------
// WebGL shader descriptors
// ---------------------------------------------------------------------------

/** A normalized WebGL shader descriptor produced by runtime normalization. */
export interface VideoEditorShaderDescriptor {
  id: string;
  extensionId: string;
  order?: number;
  /** The shader identifier that must match registerShader calls. */
  shaderId: string;
  /** Human-readable label, falling back to shaderId. */
  label: string;
  description?: string;
  /** V1 shader pass scope. */
  pass: ShaderPassKind | ShaderPassDescriptor;
  source?: ShaderSourceDescriptor;
  uniforms?: ShaderUniformSchema;
  textures?: ShaderTextureSchema;
  fallback?: ShaderFallbackBehavior;
  materializer?: ShaderMaterializerDescriptor;
  /** Whether the contribution included declaration-time source metadata. */
  hasSourceMetadata: boolean;
}

// ---------------------------------------------------------------------------
// Agent tool descriptors
// ---------------------------------------------------------------------------

/** A normalized agent tool descriptor produced by runtime normalization. */
export interface VideoEditorAgentToolDescriptor {
  id: string;
  extensionId: string;
  order?: number;
  /** The tool identifier used in ctx.agentTools registration calls. */
  toolId: string;
  /** Human-readable label for discovery / UI. */
  label: string;
  /** Human-readable description shown in tooltips / panel. */
  description?: string;
  /** Result families this tool can produce (empty = all accepted). */
  resultFamilies: readonly ToolResultFamily[];
  /** Whether a handler has been registered (always false at normalization time). */
  hasHandler: boolean;
}

// ---------------------------------------------------------------------------
// Host-owned runtime normalization types
// ---------------------------------------------------------------------------

/** A contribution that was declared but is not yet bridged in this runtime. */
export interface InactiveReservedContribution {
  extensionId: string;
  contributionId: string;
  kind: ContributionKind;
  /** Canonical scoped identity key (`kind:extensionId:contributionId`). */
  scopedKey: string;
  /** Encounter ordinal within an exact scoped-key duplicate group (0 = first). */
  duplicateOrdinal: number;
  /** Whether this declaration remains eligible for descriptor projection fallback. */
  projectionEligible: boolean;
  /** The earliest milestone that activates this kind. */
  milestone: string;
}

// ---------------------------------------------------------------------------
// Host-owned contribution index types
// ---------------------------------------------------------------------------

/** Runtime-owned status for a contribution-index entry. */
export type ContributionIndexStatus =
  | 'active'
  | 'inactive-reserved'
  | 'disabled'
  | 'invalid';

/** Projection metadata for a contribution-index entry. */
export interface ContributionIndexProjectionMetadata {
  /** Encounter ordinal within an exact scoped-key duplicate group (0 = first). */
  readonly duplicateOrdinal: number;
  /** Whether this record remained eligible for descriptor projection. */
  readonly eligible: boolean;
  /** Whether the host actually projected this record into a descriptor array. */
  readonly projected: boolean;
  /** Provenance of the runtime-facing record. */
  readonly source: 'descriptor-array' | 'preserved-record';
}

/** Structured host-owned resolution policy for preserved duplicate records. */
export interface ContributionIndexResolutionPolicy {
  readonly kind: 'exact-duplicate';
  readonly strategy: 'first-wins-projection';
  readonly winnerScopedKey: string;
  readonly winnerDuplicateOrdinal: number;
}

/**
 * A single entry in the host-owned contribution index.
 *
 * Each entry maps a scoped key (`kind:extensionId:contributionId`) to its
 * identity triple. This index is populated at runtime assembly time from
 * bridged contributions and is frozen with nested data.
 *
 * These types are **not** exposed through SDK descriptor pointer types or
 * manifest schema — they are owned exclusively by the host runtime.
 */
export interface ContributionIndexEntry {
  readonly scopedKey: string;
  readonly kind: string;
  readonly extensionId: string;
  readonly contributionId: string;
  /** Runtime-owned status for this contribution record. */
  readonly status: ContributionIndexStatus;
  /** Package-state classification when the host supplied package inventory data. */
  readonly packageState?: PackageState;
  /** Optional render identifier assigned by the host render pipeline. */
  readonly renderId?: string;
  /** Optional route-fit metadata attributed to this contribution when a planner
   *  finding or blocker can be resolved to a scoped contribution key. */
  readonly routeFit?: RouteFitMetadata;
  /** Scoped diagnostics directly attributable to this contribution key. */
  readonly diagnostics: readonly ExtensionDiagnostic[];
  /** Encounter ordinal within an exact scoped-key duplicate group (0 = first). */
  readonly duplicateOrdinal: number;
  /** Whether this entry was eligible for descriptor projection. */
  readonly projectionEligible: boolean;
  /** Structured projection metadata for planner/runtime consumers. */
  readonly projection: ContributionIndexProjectionMetadata;
  /** Resolution metadata for preserved exact duplicates that were not projected. */
  readonly resolutionPolicy?: ContributionIndexResolutionPolicy;
}

/**
 * Host-owned contribution index keyed by scoped key.
 *
 * Format: `kind:extensionId:contributionId`
 *
 * The index is frozen at assembly time and provides O(1) lookup of
 * contribution identity records by scoped key. Exact scoped-key duplicates
 * are preserved as frozen arrays in encounter order. The batch populates
 * active bridged records plus preserved exact-duplicate records.
 */
export type ContributionIndex = Readonly<Record<string, readonly ContributionIndexEntry[]>>;

/**
 * The normalized, frozen result of host-owned extension runtime normalization.
 * Produced by {@link normalizeExtensionRuntime} and scoped to a provider render.
 */
export interface ExtensionRuntime {
  /** The rendered runtime config consumed by shell chrome and slots. */
  readonly config: VideoEditorExtensionRuntimeConfig;
  /** All enabled extensions in deterministic order. */
  readonly extensions: readonly AstridExtension[];
  /** Structured diagnostics from registration (duplicates, validation, etc.). */
  readonly diagnostics: readonly ExtensionDiagnostic[];
  /** Contributions whose kind is not yet bridged in this runtime. */
  readonly inactiveReserved: readonly InactiveReservedContribution[];
  /** Set of contribution IDs that are known to have render declarations. */
  readonly knownRenderIds: ReadonlySet<string>;
  /**
   * Host-owned contribution index keyed by scoped key (`kind:extensionId:contributionId`).
   *
   * Built from bridged contributions at assembly time and frozen with nested
   * entry objects. Provides O(1) lookup of contribution identity without
   * scanning descriptor arrays.
   *
   * **Not** exposed through SDK descriptor pointer types or manifest schema.
   */
  readonly contributionIndex: ContributionIndex;
  /**
   * Eager composition-graph projection built from the contribution index.
   *
   * This is the graph authority surface for shader/ref consumers.
   * Legacy descriptor arrays and the contribution index remain attached for
   * compatibility callers that have not migrated yet.
   */
  readonly compositionGraph: CompositionGraph;
  /** Extension-scoped settings defaults keyed by extension ID. */
  readonly settingsDefaults: Readonly<Record<string, Readonly<Record<string, unknown>>>>;
  /** Normalized parser descriptors, ordered by extension order then contribution order. */
  readonly assetParsers: readonly VideoEditorAssetParserDescriptor[];
  /** Output format descriptors with disabled diagnostics for render-dependent formats. */
  readonly outputFormats: readonly VideoEditorOutputFormatDescriptor[];
  /** Process descriptors, declaration-only until host runtime activation. */
  readonly processes: readonly VideoEditorProcessDescriptor[];
  /** Search provider descriptors, declaration-only. */
  readonly searchProviders: readonly VideoEditorSearchProviderDescriptor[];
  /** Metadata facet descriptors from all extensions. */
  readonly metadataFacets: readonly VideoEditorMetadataFacetDescriptor[];
  /** Asset detail section descriptors from all extensions. */
  readonly assetDetailSections: readonly VideoEditorAssetDetailSectionDescriptor[];
  /** Normalized component-backed effect descriptors. */
  readonly effects: readonly VideoEditorEffectDescriptor[];
  /** Normalized component-backed transition descriptors. */
  readonly transitions: readonly VideoEditorTransitionDescriptor[];
  /** Normalized WebGL shader descriptors. */
  readonly shaders: readonly VideoEditorShaderDescriptor[];
  /** Normalized agent tool descriptors. */
  readonly agentTools: readonly VideoEditorAgentToolDescriptor[];
  /** Project-level extension requirements referenced by the active extensions. */
  readonly requirements: readonly ProjectExtensionRequirement[];
  /**
   * Full package-state inventory for every package that reached the loader,
   * including non-activated packages (disabled, invalid, incompatible,
   * duplicate, settings-error, runtime-error).
   *
   * Empty array when no package-state data was supplied (backward compatible
   * with direct-extension-only providers that bypass the loader).
   */
  readonly packageStateInventory: readonly PackageStateInventoryEntry[];
}

// ---------------------------------------------------------------------------
// Package state inventory (propagated from ExtensionLoader load result)
// ---------------------------------------------------------------------------

/**
 * A single entry in the package-state inventory, propagated from the
 * ExtensionLoader's load result so UI consumers can read package-state
 * data directly without deriving it from active `loadedExtensions`.
 *
 * Mirrors the state/metadata fields of {@link ExtensionLoadEntry} but is
 * owned by the runtime normalization layer.
 */
export interface PackageStateInventoryEntry {
  readonly extensionId: string;
  /** Host-owned provenance; direct workspace code is never repository-toggleable. */
  readonly packageSource?: 'direct' | 'installed';
  readonly packageState: PackageState;
  readonly stateReason: string;
  readonly packageMetadata: PackageMetadata | null;
  /**
   * Manifest contributions preserved from the loader so contribution
   * summaries can be derived for disabled/error packages without
   * active runtime descriptors.
   */
  readonly manifestContributions?: readonly ExtensionManifestContribution[] | null;
  /**
   * Precomputed contribution summary for UI rendering.
   * Populated by {@link normalizeExtensionRuntime} so the ExtensionManager
   * can render contribution counts, kind labels, and contribution IDs
   * for every package regardless of activation state.
   */
  readonly contributionSummary?: PackageContributionSummary | null;
}

/** Signature for host-owned runtime normalization. */
export type ExtensionHost = (extensions: readonly AstridExtension[]) => ExtensionRuntime;

/**
 * Host-owned runtime normalization: converts a list of AstridExtension objects
 * into a frozen, deterministic, provider-scoped {@link ExtensionRuntime}.
 *
 * - Preserves {@link DEFAULT_VIDEO_EDITOR_EXTENSION_RUNTIME} identity when
 *   the extension list is empty or all contributions are inactive/reserved.
 * - Detects duplicate extension IDs and exact scoped-key duplicate
 *   contribution declarations, emitting structured diagnostics without
 *   dropping preserved records.
 * - Separates bridged contributions (slot, dialog, panel, inspectorSection)
 *   from reserved future kinds (effect, transition, clipType, parser, agentTool,
 *   agent) and collects the latter as inactive reserved metadata.
 * - Orders contributions deterministically: by `order` ascending, then by
 *   contribution ID alphabetically. (Built-in priority is reserved for a
 *   future flag.)
 * - Collects known render IDs and extension-scoped settings defaults.
 * - Freezes the returned runtime and all nested objects.
 */
export function normalizeExtensionRuntime(
  extensions: readonly AstridExtension[],
  packageStateEntries?: readonly PackageStateInventoryEntry[],
): ExtensionRuntime {
  // ---- Empty fast path: preserve the default empty identity ----------------
  if (extensions.length === 0 && (!packageStateEntries || packageStateEntries.length === 0)) {
    return EMPTY_EXTENSION_RUNTIME;
  }

  // ---- Phase 1–3: sequence contributions -----------------------------------
  const seq = buildFamilyContributionSequence(extensions);

  // ---- Phase 4–5: assemble and freeze (delegated to FamilyRuntimeAssembly) --
  return assembleExtensionRuntime(
    seq,
    packageStateEntries,
    DEFAULT_VIDEO_EDITOR_EXTENSION_RUNTIME,
    VIDEO_EDITOR_FAMILY_ADAPTER_REGISTRY,
  );
}

// ---------------------------------------------------------------------------
// Timeline overlay — SDK-owned contracts
// ---------------------------------------------------------------------------
//
// The timelineOverlay family contracts (manifest contribution, unresolved
// `TimelineOverlayDescriptor`, resolved descriptor, render props, geometry,
// stores, and primitives) are owned by the SDK in
// `src/sdk/video/families/timelineOverlays.ts` and re-exported through
// `@astrid/editor-sdk`. Runtime projection of `timelineOverlay` contributions
// lives in `families/projectors/timelineOverlayProjector.ts` and produces
// SDK-owned unresolved descriptors (`config.overlays`); renderers are resolved
// only after the owning extension registers them via `ctx.ui`, so no callable
// or `null` placeholder renderer is ever fabricated at projection time.
