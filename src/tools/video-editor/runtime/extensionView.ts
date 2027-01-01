/**
 * Shared runtime defaults and selectors. The empty extension configuration
 * and its panel lookups do not need to register any installed adapters.
 */
import type { ReactNode } from 'react';
import type { CompositionGraph, TimelineOverlayDescriptor } from '@astrid/editor-sdk';
import type {
  ContributionIndex,
  ExtensionRuntime,
  ResolvedVideoEditorPanelRegistry,
  VideoEditorAgentToolDescriptor,
  VideoEditorAssetDetailSectionDescriptor,
  VideoEditorAssetParserDescriptor,
  VideoEditorDialogDescriptor,
  VideoEditorEffectDescriptor,
  VideoEditorExtensionRuntimeConfig,
  VideoEditorInspectorSectionDescriptor,
  VideoEditorMetadataFacetDescriptor,
  VideoEditorOutputFormatDescriptor,
  VideoEditorPanelDescriptor,
  VideoEditorProcessDescriptor,
  VideoEditorRenderContext,
  VideoEditorSearchProviderDescriptor,
  VideoEditorShaderDescriptor,
  VideoEditorSlotName,
  VideoEditorSlotRenderer,
  VideoEditorTransitionDescriptor,
  VideoEditorVisibilityPredicate,
} from './extensionSurface.ts';

/** Resolve a contribution's owner from the host-owned scoped contribution index. */
export function findContributionOwnerId(
  contributionIndex: ContributionIndex | undefined,
  kind: string,
  contributionId: string,
): string | undefined {
  if (!contributionIndex) return undefined;
  for (const entries of Object.values(contributionIndex)) {
    const match = entries.find((entry) =>
      entry.kind === kind && entry.contributionId === contributionId && entry.projectionEligible,
    );
    if (match) return match.extensionId;
  }
  return undefined;
}

const EMPTY_SLOTS: Partial<Record<VideoEditorSlotName, VideoEditorSlotRenderer>> = Object.freeze({});
const EMPTY_DIALOGS: readonly VideoEditorDialogDescriptor[] = Object.freeze([]);
const EMPTY_OVERLAYS: readonly TimelineOverlayDescriptor[] = Object.freeze([]);
const EMPTY_PANELS: readonly VideoEditorPanelDescriptor[] = Object.freeze([]);
const EMPTY_INSPECTOR_SECTIONS: readonly VideoEditorInspectorSectionDescriptor[] = Object.freeze([]);
const EMPTY_ASSET_PARSERS: readonly VideoEditorAssetParserDescriptor[] = Object.freeze([]);
const EMPTY_OUTPUT_FORMATS: readonly VideoEditorOutputFormatDescriptor[] = Object.freeze([]);
const EMPTY_PROCESSES: readonly VideoEditorProcessDescriptor[] = Object.freeze([]);
const EMPTY_SEARCH_PROVIDERS: readonly VideoEditorSearchProviderDescriptor[] = Object.freeze([]);
const EMPTY_METADATA_FACETS: readonly VideoEditorMetadataFacetDescriptor[] = Object.freeze([]);
const EMPTY_ASSET_DETAIL_SECTIONS: readonly VideoEditorAssetDetailSectionDescriptor[] = Object.freeze([]);
const EMPTY_EFFECTS: readonly VideoEditorEffectDescriptor[] = Object.freeze([]);
const EMPTY_TRANSITIONS: readonly VideoEditorTransitionDescriptor[] = Object.freeze([]);

const EMPTY_SHADERS: readonly VideoEditorShaderDescriptor[] = Object.freeze([]);
const EMPTY_AGENT_TOOLS: readonly VideoEditorAgentToolDescriptor[] = Object.freeze([]);

const EMPTY_RESOLVED_PANEL_REGISTRY: ResolvedVideoEditorPanelRegistry = Object.freeze({
  assetPanels: EMPTY_PANELS,
  inspectorSections: Object.freeze({
    all: EMPTY_INSPECTOR_SECTIONS,
    beforeDefault: EMPTY_INSPECTOR_SECTIONS,
    afterDefault: EMPTY_INSPECTOR_SECTIONS,
  }),
});

export const DEFAULT_VIDEO_EDITOR_EXTENSION_RUNTIME: VideoEditorExtensionRuntimeConfig = Object.freeze({
  slots: EMPTY_SLOTS,
  dialogHost: Object.freeze({
    dialogs: EMPTY_DIALOGS,
  }),
  registry: Object.freeze({
    panels: EMPTY_PANELS,
    inspectorSections: EMPTY_INSPECTOR_SECTIONS,
  }),
  overlays: EMPTY_OVERLAYS,
  assetParsers: EMPTY_ASSET_PARSERS,
  outputFormats: EMPTY_OUTPUT_FORMATS,
  processes: EMPTY_PROCESSES,
  searchProviders: EMPTY_SEARCH_PROVIDERS,
  metadataFacets: EMPTY_METADATA_FACETS,
  assetDetailSections: EMPTY_ASSET_DETAIL_SECTIONS,
  effects: EMPTY_EFFECTS,
  transitions: EMPTY_TRANSITIONS,
  shaders: EMPTY_SHADERS,
  agentTools: EMPTY_AGENT_TOOLS,
});

const EMPTY_RUNTIME_COMPOSITION_GRAPH: CompositionGraph = Object.freeze({
  nodes: Object.freeze([
    Object.freeze({
      id: 'timeline-postprocess',
      kind: 'timeline-postprocess',
      detail: Object.freeze({ scope: 'postprocess' }),
    }),
  ]),
  edges: Object.freeze([]),
  referenceStates: Object.freeze([]),
  diagnostics: Object.freeze([]),
});

/** Frozen empty runtime, preserving {@link DEFAULT_VIDEO_EDITOR_EXTENSION_RUNTIME} identity. */
export const EMPTY_EXTENSION_RUNTIME: ExtensionRuntime = Object.freeze({
  config: DEFAULT_VIDEO_EDITOR_EXTENSION_RUNTIME,
  extensions: Object.freeze([]),
  diagnostics: Object.freeze([]),
  inactiveReserved: Object.freeze([]),
  knownRenderIds: Object.freeze(new Set<string>()),
  contributionIndex: Object.freeze({}),
  compositionGraph: EMPTY_RUNTIME_COMPOSITION_GRAPH,
  settingsDefaults: Object.freeze({}),
  assetParsers: EMPTY_ASSET_PARSERS,
  outputFormats: EMPTY_OUTPUT_FORMATS,
  processes: EMPTY_PROCESSES,
  searchProviders: EMPTY_SEARCH_PROVIDERS,
  metadataFacets: EMPTY_METADATA_FACETS,
  assetDetailSections: EMPTY_ASSET_DETAIL_SECTIONS,
  effects: EMPTY_EFFECTS,
  transitions: EMPTY_TRANSITIONS,
  shaders: EMPTY_SHADERS,
  agentTools: EMPTY_AGENT_TOOLS,
  requirements: Object.freeze([]),
  packageStateInventory: Object.freeze([]),
});

type RegistryDescriptor = {
  id: string;
  order?: number;
  when?: VideoEditorVisibilityPredicate;
};

function sortRegistryDescriptors<T extends RegistryDescriptor>(descriptors: readonly T[]) {
  return [...descriptors].sort((left, right) => {
    const leftOrder = left.order ?? 0;
    const rightOrder = right.order ?? 0;
    if (leftOrder !== rightOrder) {
      return leftOrder - rightOrder;
    }

    return left.id.localeCompare(right.id);
  });
}

function resolveVisibleRegistryDescriptors<T extends RegistryDescriptor>(
  descriptors: readonly T[],
  context: VideoEditorRenderContext,
) {
  if (descriptors.length === 0) {
    return EMPTY_PANELS as unknown as readonly T[];
  }

  return sortRegistryDescriptors(
    descriptors.filter((descriptor) => !descriptor.when || descriptor.when(context)),
  );
}

export function resolveVideoEditorPanelRegistry(
  registry: VideoEditorExtensionRuntimeConfig['registry'],
  context: VideoEditorRenderContext,
): ResolvedVideoEditorPanelRegistry {
  const assetPanels = resolveVisibleRegistryDescriptors(registry.panels, context);
  const inspectorSections = resolveVisibleRegistryDescriptors(registry.inspectorSections, context);

  if (assetPanels.length === 0 && inspectorSections.length === 0) {
    return EMPTY_RESOLVED_PANEL_REGISTRY;
  }

  const beforeDefault = inspectorSections.filter((descriptor) => descriptor.placement === 'before-default');
  const afterDefault = inspectorSections.filter((descriptor) => descriptor.placement === 'after-default');

  return {
    assetPanels,
    inspectorSections: {
      all: inspectorSections,
      beforeDefault,
      afterDefault,
    },
  };
}

// ---------------------------------------------------------------------------
// getInspectorContributions — canonical selector for inspector consumers
// ---------------------------------------------------------------------------

/** Selection context supplied by the host to inspector contributions. */
export interface InspectorSelectionSnapshot {
  /** Discriminated kind of the current selection. */
  readonly kind: 'clip' | 'selection' | 'track' | 'timeline' | 'shader' | 'dataLane' | 'dataItem' | 'shotOccurrence';
  /** Single clip ID when kind === 'clip'. */
  readonly clipId?: string;
  /** Multiple clip IDs when kind === 'selection'. */
  readonly clipIds?: readonly string[];
  /** Typed lane occurrence refs included in a read-only mixed selection. */
  readonly dataItems?: readonly { readonly laneId: string; readonly itemId: string }[];
  /** Track ID when kind === 'track'. */
  readonly trackId?: string;
  /** Shader scope when kind === 'shader'. */
  readonly shaderScope?: 'clip' | 'postprocess';
  /** Shader ID when kind === 'shader'. */
  readonly shaderId?: string;
  /** Owning extension ID when kind === 'shader'. */
  readonly extensionId?: string;
  /** Contribution ID when kind === 'shader'. */
  readonly contributionId?: string;
  /** Lane ID when kind === 'dataLane' | 'dataItem'. */
  readonly laneId?: string;
  /** Item ID when kind === 'dataItem'. */
  readonly itemId?: string;
  /** Shot occurrence identity and time range when kind === 'shotOccurrence'. */
  readonly occurrenceId?: string;
  readonly shotId?: string;
  readonly revisionId?: string;
  readonly parentDocumentId?: string;
  readonly shotName?: string;
  readonly start?: number;
  readonly end?: number;
}

/** A resolved, selection-aware inspector contribution ready for rendering. */
export interface InspectorContribution {
  readonly id: string;
  readonly placement: 'before-default' | 'after-default';
  readonly order?: number;
  /** Render the contribution with full host context and the current selection snapshot. */
  readonly render: (
    context: VideoEditorRenderContext,
    selection: InspectorSelectionSnapshot | null,
  ) => ReactNode;
}

/**
 * Canonical selector that resolves inspector contributions scoped to the
 * current host state.
 *
 * Consumed by the PropertiesPanel and any other inspector host surfaces.
 * Delegates to {@link resolveVideoEditorPanelRegistry} for visibility
 * filtering and deterministic ordering.
 *
 * @returns frozen-structured buckets keyed by placement.
 */
export function getInspectorContributions(
  registry: VideoEditorExtensionRuntimeConfig['registry'],
  context: VideoEditorRenderContext,
  _selection: InspectorSelectionSnapshot | null,
): {
  readonly all: readonly InspectorContribution[];
  readonly beforeDefault: readonly InspectorContribution[];
  readonly afterDefault: readonly InspectorContribution[];
} {
  const resolved = resolveVideoEditorPanelRegistry(registry, context);

  // Map inspector section descriptors to InspectorContribution wrappers
  // that forward selection alongside the render context.
  const wrap = (descriptor: VideoEditorInspectorSectionDescriptor): InspectorContribution => {
    const originalRender = descriptor.render;
    return {
      id: descriptor.id,
      placement: descriptor.placement,
      order: descriptor.order,
      render: (ctx, _sel) => originalRender(ctx),
    };
  };

  const all = resolved.inspectorSections.all.map(wrap);
  const beforeDefault = resolved.inspectorSections.beforeDefault.map(wrap);
  const afterDefault = resolved.inspectorSections.afterDefault.map(wrap);

  // Preserve empty array identity for stable React memo comparisons
  if (all.length === 0) {
    return {
      all: EMPTY_INSPECTOR_CONTRIBUTIONS,
      beforeDefault: EMPTY_INSPECTOR_CONTRIBUTIONS,
      afterDefault: EMPTY_INSPECTOR_CONTRIBUTIONS,
    };
  }

  return { all, beforeDefault, afterDefault };
}

const EMPTY_INSPECTOR_CONTRIBUTIONS: readonly InspectorContribution[] = Object.freeze([]);
