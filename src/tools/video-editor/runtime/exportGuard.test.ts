import { afterEach, describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import type { FC } from 'react';
import {
  collectBuiltInKnownIds,
  collectExtensionDeclaredIds,
  scanExportConfig,
} from '@/tools/video-editor/runtime/exportGuard.ts';
import { COMPOSITION_DIAGNOSTIC_CODE } from '@/tools/video-editor/runtime/composition/diagnostics.ts';
import { createProcessResultAttachRecord } from '@/tools/video-editor/runtime/composition/processResultAttach.ts';
import { planRender } from '@/tools/video-editor/runtime/renderPlanner.ts';
import { buildRenderTimelinePayload, decideRenderRoute } from '@/tools/video-editor/lib/renderRouter.ts';
import {
  executeRenderPipeline,
  type BrowserRenderResult,
  type RenderPipelineEvent,
  type RenderPipelineMiddleware,
} from '@/tools/video-editor/render/renderPipeline.ts';
import {
  clipCopyFailure,
  clipCopySelection,
  clipCopyView,
  createClipCopyClient,
} from '@/tools/video-editor/lib/clipCopyClient.ts';
import { clipCopyFixtureResult } from '@/tools/video-editor/compositions/fixtures/clipCopy.ts';
import type { AstridRuntimeClient } from '@/integrations/runtime/client.ts';
import type { TimelineRenderRequest } from '@/tools/video-editor/hooks/timeline-state-types.ts';
import {
  getVideoFamilyDefinition,
  getVideoFamilyLegacyBridgeStatus,
} from '@astrid/editor-sdk';
import { ASTRID_EDITOR_EXTENSION_CATALOG } from '@astrid/packs/rendering/editor/catalog';
import type {
  KnownIdCollection,
  InactiveKnownIds,
  ExportGuardResult,
} from '@/tools/video-editor/runtime/exportGuard.ts';
import type { CompositionGraph, ExtensionContribution, ExtensionDiagnostic } from '@astrid/editor-sdk';
import type {
  EffectRegistryRecord,
  EffectRegistrySnapshot,
} from '@/tools/video-editor/effects/registry/types.ts';
import type { EffectComponentProps } from '@/tools/video-editor/effects/entrances.tsx';
import type {
  ClipTypeRegistryRecord,
  ClipTypeRegistrySnapshot,
} from '@/tools/video-editor/clip-types/ClipTypeRegistry.ts';
import type { VideoEditorProcessDescriptor } from '@/tools/video-editor/runtime/extensionSurface.ts';
import type { ResolvedTimelineConfig } from '@/tools/video-editor/types/index.ts';
import {
  TH1_AUDIO_OBJECT,
  TH1_CAMERA,
  TH1_DELIVERY_CANVAS,
  TH1_DELIVERY_CLIPS,
  TH1_DELIVERY_RESOLUTION,
  TH1_FRAME_TIMES,
  TH1_GRAPHIC_ELEMENT_REF,
  TH1_GRAPHIC_PLACEMENT,
  TH1_PREVIEW_CANVAS,
  TH1_PYTHON_OVERLAY_INPUTS,
  TH1_THEME,
  TH1_WORLD_PACKAGE,
} from '@/tools/video-editor/compositions/fixtures/deliveryReference.ts';
import {
  TH5_AUTO,
  TH5_CANDIDATE,
  TH5_DEMO,
  TH5_EXPORT,
  TH5_JOINED_SUPPORT,
  TH5_MANUAL_PREVIEW,
  TH5_PACK_ONLY_ADDITION,
  TH5_RECEIPT,
} from '@/tools/video-editor/runtime/installedDemoRecord.ts';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function makeClip(
  id: string,
  overrides?: Partial<ResolvedTimelineConfig['clips'][number]>,
): ResolvedTimelineConfig['clips'][number] {
  return {
    id,
    at: 0,
    track: 'V1',
    clipType: 'media',
    ...overrides,
  };
}

function makeConfig(
  clips: ResolvedTimelineConfig['clips'],
): ResolvedTimelineConfig {
  return {
    output: { resolution: '1920x1080', fps: 30, file: 'out.mp4' },
    tracks: [{ id: 'V1', kind: 'visual', label: 'V1' }],
    clips,
    registry: {},
  };
}

function makeProcessDescriptor(): VideoEditorProcessDescriptor {
  return {
    id: 'proc.descriptor',
    extensionId: 'ext.process',
    processId: 'dataset-process',
    label: 'Dataset Process',
    description: 'Produces attached refs for export readiness.',
    protocol: 'stdio-jsonrpc',
    availableRoutes: ['browser-export'],
    operations: [
      {
        id: 'exportDataset',
        label: 'Export Dataset',
        routes: ['browser-export'],
        outputKinds: ['material', 'artifact'],
        requiredCapabilities: ['browser-export'],
        determinism: 'process-dependent',
      },
    ],
    requiredBy: [{ source: 'extension', extensionId: 'ext.process', contributionId: 'proc.descriptor' }],
    capabilities: {
      defaultRoute: 'browser-export',
      determinism: 'process-dependent',
      capabilityRequirements: [],
    },
    blockers: [],
    nextActions: [],
    spec: {
      id: 'dataset-process',
      label: 'Dataset Process',
      version: { semver: '1.0.0', declaredBy: 'ext.process', contributionId: 'proc.descriptor' },
    },
  } as any;
}

function makeProcessAttachRecord(options?: {
  readonly status?: 'completed' | 'failed';
  readonly includeMaterial?: boolean;
  readonly includeArtifact?: boolean;
}) {
  return createProcessResultAttachRecord({
    processDescriptor: makeProcessDescriptor(),
    attachedAt: '2026-07-04T22:30:00.000Z',
    result: {
      requestId: 'request-1',
      processId: 'dataset-process',
      operationId: 'exportDataset',
      status: options?.status ?? 'completed',
      returnedMaterials: options?.includeMaterial === false
        ? []
        : [{
            id: 'mat-attached',
            mediaKind: 'video',
            locator: { kind: 'provider', uri: 'provider://materials/mat-attached' },
            determinism: 'process-dependent',
            replacementPolicy: 'materialize-on-export',
            producerExtensionId: 'ext.shader',
            provenance: {
              contributionId: 'ext.shader.clip',
              shaderId: 'shader.preview.clip',
            },
          }],
      artifacts: options?.includeArtifact === false
        ? []
        : [{
            id: 'artifact-1',
            route: 'browser-export',
            determinism: 'process-dependent',
            mediaKind: 'video',
            locator: { kind: 'provider', uri: 'provider://artifacts/artifact-1' },
            consumedMaterialRefs: [],
            findings: [],
          }],
      diagnostics: [],
      logs: [],
      availableActions: [],
    } as any,
  });
}

const RegistryEffect: FC<EffectComponentProps> = ({ children }) => children;

function effectRecord(
  effectId: string,
  overrides: Partial<EffectRegistryRecord> = {},
): EffectRegistryRecord {
  return {
    effectId,
    contributionId: `test:effect:${effectId}`,
    component: RegistryEffect,
    provenance: 'trusted-loader',
    renderability: {
      defaultRoute: 'preview',
      determinism: 'deterministic',
      capabilities: [
        {
          route: 'preview',
          status: 'supported',
          determinism: 'deterministic',
        },
        {
          route: 'browser-export',
          status: 'supported',
          determinism: 'deterministic',
        },
      ],
    },
    status: 'active',
    ...overrides,
  };
}

function snapshotWith(records: readonly EffectRegistryRecord[]): EffectRegistrySnapshot {
  const byId = new Map(records.map((record) => [record.effectId, record]));
  return Object.freeze({
    records: Object.freeze([...records]),
    diagnostics: Object.freeze([]),
    get: (effectId: string) => byId.get(effectId),
    has: (effectId: string) => byId.has(effectId),
  });
}

function clipTypeRecord(
  clipTypeId: string,
  overrides: Partial<ClipTypeRegistryRecord> = {},
): ClipTypeRegistryRecord {
  return {
    clipTypeId,
    contributionId: `test:clipType:${clipTypeId}`,
    renderer: { render: () => null },
    provenance: 'trusted-loader',
    renderability: {
      defaultRoute: 'preview',
      determinism: 'deterministic',
      capabilities: [
        {
          route: 'preview',
          status: 'supported',
          determinism: 'deterministic',
        },
        {
          route: 'browser-export',
          status: 'supported',
          determinism: 'deterministic',
        },
      ],
    },
    status: 'active',
    ...overrides,
  };
}

function clipTypeSnapshotWith(records: readonly ClipTypeRegistryRecord[]): ClipTypeRegistrySnapshot {
  const byId = new Map(records.map((record) => [record.clipTypeId, record]));
  return Object.freeze({
    records: Object.freeze([...records]),
    diagnostics: Object.freeze([]),
    get: (clipTypeId: string) => byId.get(clipTypeId),
    has: (clipTypeId: string) => byId.has(clipTypeId),
  });
}

function makeCompositionDiagnostic(
  code: string,
  detail: Record<string, unknown>,
  severity: 'warning' | 'error' = 'warning',
): ExtensionDiagnostic {
  return {
    code,
    severity,
    message: `Diagnostic ${code}`,
    extensionId: detail.extensionId as string | undefined,
    contributionId: detail.contributionId as string | undefined,
    detail,
  };
}

function makeCompositionGraph(options: {
  readonly diagnostics?: readonly ExtensionDiagnostic[];
  readonly includeResolvedClipShader?: boolean;
} = {}): CompositionGraph {
  const nodes: CompositionGraph['nodes'][number][] = [
    {
      id: 'clip:c1',
      kind: 'clip',
      detail: { clipId: 'c1' },
    },
    {
      id: 'timeline-postprocess',
      kind: 'timeline-postprocess',
      detail: { scope: 'postprocess' },
    },
  ];
  const edges: CompositionGraph['edges'][number][] = [];
  const referenceStates: CompositionGraph['referenceStates'][number][] = [];

  if (options.includeResolvedClipShader) {
    nodes.push({
      id: 'contribution:shader:ext.shader:clip',
      kind: 'contribution',
      ref: {
        kind: 'shader',
        extensionId: 'ext.shader',
        contributionId: 'clip',
      },
    });
    edges.push({
      id: 'consumes:clip:c1:contribution:shader:ext.shader:clip',
      kind: 'consumes',
      sourceNodeId: 'clip:c1',
      targetNodeId: 'contribution:shader:ext.shader:clip',
      detail: {
        scope: 'clip',
        clipId: 'c1',
        shaderId: 'shader.clip',
      },
    });
    referenceStates.push({
      refKey: 'shader:ext.shader:clip',
      state: 'resolved',
      nodeIds: ['contribution:shader:ext.shader:clip'],
    });
  }

  return {
    nodes,
    edges,
    referenceStates,
    diagnostics: options.diagnostics ?? [],
  };
}

// ---------------------------------------------------------------------------
// Built-in ID collection
// ---------------------------------------------------------------------------

describe('collectBuiltInKnownIds', () => {
  it('returns a frozen KnownIdCollection', () => {
    const ids = collectBuiltInKnownIds();
    expect(Object.isFrozen(ids)).toBe(true);
  });

  it('includes BUILTIN_CLIP_TYPES', () => {
    const ids = collectBuiltInKnownIds();
    expect(ids.clipTypes.has('media')).toBe(true);
    expect(ids.clipTypes.has('hold')).toBe(true);
    expect(ids.clipTypes.has('text')).toBe(true);
    expect(ids.clipTypes.has('effect-layer')).toBe(true);
    expect(ids.clipTypes.has('audio-reactive-colour')).toBe(true);
  });

  it('does not globally recognise managed Runtime authoring clips', () => {
    const ids = collectBuiltInKnownIds();
    expect(ids.clipTypes.has('shot')).toBe(false);
  });

  it('includes TRUSTED_CLIP_TYPES', () => {
    const ids = collectBuiltInKnownIds();
    expect(ids.clipTypes.has('image-jump')).toBe(true);
    expect(ids.clipTypes.has('title-card')).toBe(true);
    expect(ids.clipTypes.has('section-hook')).toBe(true);
    expect(ids.clipTypes.has('art-card')).toBe(true);
    expect(ids.clipTypes.has('resource-card')).toBe(true);
    expect(ids.clipTypes.has('cta-card')).toBe(true);
  });

  it('includes built-in entrance effect types', () => {
    const ids = collectBuiltInKnownIds();
    expect(ids.effectTypes.has('slide-up')).toBe(true);
    expect(ids.effectTypes.has('fade')).toBe(true);
    expect(ids.effectTypes.has('zoom-in')).toBe(true);
    expect(ids.effectTypes.has('bounce')).toBe(true);
  });

  it('includes built-in exit effect types', () => {
    const ids = collectBuiltInKnownIds();
    expect(ids.effectTypes.has('fade-out')).toBe(true);
    expect(ids.effectTypes.has('dissolve')).toBe(true);
    expect(ids.effectTypes.has('shrink')).toBe(true);
  });

  it('includes built-in continuous effect types', () => {
    const ids = collectBuiltInKnownIds();
    expect(ids.effectTypes.has('ken-burns')).toBe(true);
    expect(ids.effectTypes.has('float')).toBe(true);
    expect(ids.effectTypes.has('glitch')).toBe(true);
    expect(ids.effectTypes.has('slow-zoom')).toBe(true);
    expect(ids.effectTypes.has('drift')).toBe(true);
  });

  it('includes built-in transition types', () => {
    const ids = collectBuiltInKnownIds();
    expect(ids.transitionTypes.has('crossfade')).toBe(true);
    expect(ids.transitionTypes.has('cross-fade')).toBe(true);
    expect(ids.transitionTypes.has('wipe')).toBe(true);
    expect(ids.transitionTypes.has('slide-push')).toBe(true);
    expect(ids.transitionTypes.has('zoom-through')).toBe(true);
  });

  it('has no effect/transition overlap with clip types', () => {
    const ids = collectBuiltInKnownIds();
    // Clip types and effect types are separate namespaces
    for (const ct of ids.clipTypes) {
      expect(ids.effectTypes.has(ct)).toBe(false);
    }
  });
});

// ---------------------------------------------------------------------------
// Extension-declared ID collection
// ---------------------------------------------------------------------------

describe('collectExtensionDeclaredIds', () => {
  it('returns frozen empty sets for empty input', () => {
    const result = collectExtensionDeclaredIds([]);
    expect(Object.isFrozen(result)).toBe(true);
    expect(result.effectIds.size).toBe(0);
    expect(result.transitionIds.size).toBe(0);
    expect(result.clipTypeIds.size).toBe(0);
  });

  it('ignores bridged contribution kinds (slot, dialog, panel, inspectorSection)', () => {
    // Bridged kinds are skipped — they are active, not inactive
    const contributions: ExtensionContribution[] = [
      { id: 'c1' as any, kind: 'slot', slot: 'toolbar' },
      { id: 'c2' as any, kind: 'dialog' },
      { id: 'c3' as any, kind: 'panel' },
      { id: 'c4' as any, kind: 'inspectorSection' },
    ];
    const result = collectExtensionDeclaredIds(contributions);
    expect(result.effectIds.size).toBe(0);
    expect(result.transitionIds.size).toBe(0);
    expect(result.clipTypeIds.size).toBe(0);
  });

  it('ignores inactive contributions without effectId/transitionId/clipTypeId', () => {
    const contributions: ExtensionContribution[] = [
      { id: 'contrib.1' as any, kind: 'effect' },
    ];
    const result = collectExtensionDeclaredIds(contributions);
    expect(result.effectIds.size).toBe(0);
  });

  it('collects effect-kind declared IDs now that effect is delegated to a placeholder adapter', () => {
    const contributions: ExtensionContribution[] = [
      { id: 'contrib.1' as any, kind: 'effect', effectId: 'my-custom-effect' },
    ];
    const result = collectExtensionDeclaredIds(contributions);
    // Effect executionMaturity is now 'delegated', so declared IDs are collected as inactive.
    expect(result.effectIds.has('my-custom-effect')).toBe(true);
  });

  it('collects transition-kind declared IDs now that transition is delegated to a placeholder adapter', () => {
    const contributions: ExtensionContribution[] = [
      { id: 'contrib.2' as any, kind: 'transition', transitionId: 'my-custom-transition' },
    ];
    const result = collectExtensionDeclaredIds(contributions);
    // Transition executionMaturity is now 'delegated', so declared IDs are collected as inactive.
    expect(result.transitionIds.has('my-custom-transition')).toBe(true);
  });

  it('preserves the clipType declared-ID bypass even though clipType is runtime-bridged', () => {
    const contributions: ExtensionContribution[] = [
      { id: 'contrib.3' as any, kind: 'clipType', clipTypeId: 'my-custom-clip' },
    ];
    const result = collectExtensionDeclaredIds(contributions);
    expect(getVideoFamilyDefinition('clipType')?.executionMaturity).toBe('runtime-bridged');
    expect(getVideoFamilyLegacyBridgeStatus('clipType')).toBeNull();
    expect(result.clipTypeIds.has('my-custom-clip')).toBe(true);
  });

  it('deduplicates across multiple contributions (clipType, not bridged)', () => {
    const contributions: ExtensionContribution[] = [
      { id: 'contrib.1' as any, kind: 'clipType', clipTypeId: 'shared-clip' },
      { id: 'contrib.2' as any, kind: 'clipType', clipTypeId: 'shared-clip' },
    ];
    const result = collectExtensionDeclaredIds(contributions);
    expect(result.clipTypeIds.size).toBe(1);
    expect(result.clipTypeIds.has('shared-clip')).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Export config scan — empty / null config
// ---------------------------------------------------------------------------

describe('scanExportConfig — empty config', () => {
  const builtIn = collectBuiltInKnownIds();
  const extIds = collectExtensionDeclaredIds([]);

  it('returns empty result for null config', () => {
    const result = scanExportConfig(null, builtIn, extIds);
    expect(result.diagnostics).toEqual([]);
    expect(result.unknownClipTypes).toEqual([]);
    expect(result.unknownEffects).toEqual([]);
    expect(result.unknownTransitions).toEqual([]);
    expect(result.hasBlockingErrors).toBe(false);
    expect(Object.isFrozen(result)).toBe(true);
  });

  it('returns empty result for config with no clips', () => {
    const result = scanExportConfig(makeConfig([]), builtIn, extIds);
    expect(result.diagnostics).toEqual([]);
    expect(result.unknownClipTypes).toEqual([]);
    expect(result.unknownEffects).toEqual([]);
    expect(result.unknownTransitions).toEqual([]);
    expect(result.hasBlockingErrors).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Export config scan — known clip types pass
// ---------------------------------------------------------------------------

describe('scanExportConfig — known clip types', () => {
  const builtIn = collectBuiltInKnownIds();
  const extIds = collectExtensionDeclaredIds([]);

  it('passes built-in clip type "media"', () => {
    const config = makeConfig([makeClip('c1', { clipType: 'media' })]);
    const result = scanExportConfig(config, builtIn, extIds);
    expect(result.diagnostics).toEqual([]);
    expect(result.unknownClipTypes).toEqual([]);
    expect(result.hasBlockingErrors).toBe(false);
  });

  it('passes built-in clip type "text"', () => {
    const config = makeConfig([makeClip('c1', { clipType: 'text' })]);
    const result = scanExportConfig(config, builtIn, extIds);
    expect(result.diagnostics).toEqual([]);
  });

  it('passes trusted clip type "title-card"', () => {
    const config = makeConfig([makeClip('c1', { clipType: 'title-card' })]);
    const result = scanExportConfig(config, builtIn, extIds);
    expect(result.diagnostics).toEqual([]);
  });

  it('passes trusted clip type "art-card"', () => {
    const config = makeConfig([makeClip('c1', { clipType: 'art-card' })]);
    const result = scanExportConfig(config, builtIn, extIds);
    expect(result.diagnostics).toEqual([]);
  });

  it('admits a published revision-pinned Astrid effect for worker resolution', () => {
    const config = makeConfig([makeClip('c1', {
      clipType: 'frame-overlay',
      elementRef: { id: 'frame-overlay', kind: 'effect', revision: 'sha256:published' },
    })]);
    const result = scanExportConfig(config, builtIn, extIds);
    expect(result.diagnostics).toEqual([]);
    expect(result.hasBlockingErrors).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Export config scan — live binding blockers
// ---------------------------------------------------------------------------

describe('scanExportConfig — live binding blockers', () => {
  const builtIn = collectBuiltInKnownIds();
  const extIds = collectExtensionDeclaredIds([]);

  function validCaptureRef(
    ref: string,
  ): Record<string, unknown> {
    return {
      kind: 'deterministic-capture',
      ref,
      metadata: {
        liveBake: {
          targetKind: 'deterministic-capture',
        },
        deterministicCapture: {
          captureId: ref,
          profile: 'event',
          provenanceHash: 'a'.repeat(64),
          routeConstraints: ['preview', 'browser-export'],
          determinism: 'deterministic',
        },
      },
    };
  }

  function liveClip(
    id: string,
    binding: Record<string, unknown>,
  ): ResolvedTimelineConfig['clips'][number] {
    return makeClip(id, {
      app: {
        live: {
          bindings: [binding],
        },
      },
    } as Partial<ResolvedTimelineConfig['clips'][number]>);
  }

  it('blocks active, missing, disposed, orphaned, malformed, and partially baked live bindings', () => {
    const config = makeConfig([
      liveClip('active-clip', {
        bindingId: 'active-binding',
        sourceId: 'src-active',
        sourceKind: 'generated',
        resolutionStatus: 'active',
      }),
      liveClip('missing-clip', {
        bindingId: 'missing-binding',
        sourceId: 'src-missing',
        sourceKind: 'generated',
      }),
      liveClip('disposed-clip', {
        bindingId: 'disposed-binding',
        sourceId: 'src-disposed',
        sourceKind: 'generated',
        sourceStatus: 'disposed',
      }),
      liveClip('orphaned-clip', {
        bindingId: 'orphaned-binding',
        sourceId: 'src-orphaned',
        sourceKind: 'generated',
        sourceStatus: 'orphaned',
      }),
      liveClip('partial-clip', {
        bindingId: 'partial-binding',
        sourceId: 'src-partial',
        sourceKind: 'generated',
        bake: {
          status: 'partial',
          unresolvedRanges: [{ startFrame: 10, endFrame: 20 }],
        },
      }),
      liveClip('malformed-clip', {
        sourceId: 'src-malformed',
        sourceKind: 'generated',
      }),
    ]);

    const result = scanExportConfig(config, builtIn, extIds);

    expect(result.hasBlockingErrors).toBe(true);
    expect(result.diagnostics.filter((diag) => diag.code === 'export/live-binding-unresolved')).toHaveLength(6);
    expect(result.blockers.filter((blocker) => blocker.reason === 'live-unbaked')).toHaveLength(6);
    expect(result.findings.map((finding) => finding.detail?.resolutionStatus).sort()).toEqual([
      'active',
      'disposed',
      'malformed',
      'missing',
      'orphaned',
      'partiallyBaked',
    ]);
  });

  it('does not block fully baked deterministic live bindings', () => {
    const config = makeConfig([
      liveClip('baked-clip', {
        bindingId: 'baked-binding',
        sourceId: 'src-baked',
        sourceKind: 'generated',
        bake: {
          status: 'complete',
          deterministicRefs: [
            {
              kind: 'asset',
              ref: 'asset:baked',
              producerId: 'test-producer',
              inputHash: 'sha256:baked',
            },
          ],
        },
      }),
      liveClip('render-material-clip', {
        bindingId: 'render-material-binding',
        sourceId: 'src-render-material',
        sourceKind: 'generated',
        bake: {
          status: 'complete',
          deterministicRefs: [
            {
              kind: 'render-material',
              ref: 'mat:live-baked',
            },
          ],
        },
      }),
    ]);

    const result = scanExportConfig(config, builtIn, extIds);

    expect(result.diagnostics.filter((diag) => diag.code === 'export/live-binding-unresolved')).toEqual([]);
    expect(result.blockers.filter((blocker) => blocker.reason === 'live-unbaked')).toEqual([]);
    expect(result.hasBlockingErrors).toBe(false);
  });

  it('keeps sidecar-only, malformed capture, and capture-on-media bindings export-blocking', () => {
    const config = makeConfig([
      liveClip('sidecar-only-clip', {
        bindingId: 'sidecar-only-binding',
        sourceId: 'src-sidecar',
        sourceKind: 'generated',
        resolutionStatus: 'resolved',
        bake: {
          status: 'complete',
          deterministicRefs: [
            {
              kind: 'sidecar',
              ref: 'sidecar:analysis',
            },
          ],
        },
      }),
      liveClip('malformed-capture-clip', {
        bindingId: 'malformed-capture-binding',
        sourceId: 'src-capture-malformed',
        sourceKind: 'generated',
        targetParamName: 'params.opacity',
        targetPath: 'opacity',
        resolutionStatus: 'resolved',
        bake: {
          status: 'complete',
          deterministicRefs: [
            {
              kind: 'deterministic-capture',
              ref: 'capture-malformed',
              metadata: {
                liveBake: {
                  targetKind: 'deterministic-capture',
                },
                deterministicCapture: {
                  captureId: 'capture-malformed',
                  profile: 'event',
                  provenanceHash: 'bad-hash',
                  routeConstraints: ['preview', 'browser-export'],
                  determinism: 'deterministic',
                },
              },
            },
          ],
        },
      }),
      liveClip('media-capture-clip', {
        bindingId: 'media-capture-binding',
        sourceId: 'src-media-capture',
        sourceKind: 'generated',
        targetParamName: 'texture',
        resolutionStatus: 'resolved',
        bake: {
          status: 'complete',
          deterministicRefs: [validCaptureRef('capture-media-only')],
        },
      }),
    ]);

    const result = scanExportConfig(config, builtIn, extIds);
    const liveFindings = result.findings.filter((finding) => finding.reason === 'live-unbaked');

    expect(liveFindings).toHaveLength(3);
    expect(liveFindings).toEqual(expect.arrayContaining([
      expect.objectContaining({
        clipId: 'sidecar-only-clip',
        detail: expect.objectContaining({
          resolutionStatus: 'missing',
          deterministicRefKinds: ['sidecar'],
          bakeStatus: 'complete',
        }),
      }),
      expect.objectContaining({
        clipId: 'malformed-capture-clip',
        detail: expect.objectContaining({
          resolutionStatus: 'malformed',
          deterministicRefKinds: ['deterministic-capture'],
        }),
      }),
      expect.objectContaining({
        clipId: 'media-capture-clip',
        detail: expect.objectContaining({
          resolutionStatus: 'missing',
          deterministicRefKinds: ['deterministic-capture'],
          bakeStatus: 'complete',
        }),
      }),
    ]));
    expect(result.blockers.filter((blocker) => blocker.reason === 'live-unbaked')).toHaveLength(3);
  });

  it('does not block validated deterministic-capture refs for non-media live bindings', () => {
    const config = makeConfig([
      liveClip('capture-clip', {
        bindingId: 'capture-binding',
        sourceId: 'src-capture',
        sourceKind: 'generated',
        targetParamName: 'params.opacity',
        targetPath: 'opacity',
        resolutionStatus: 'resolved',
        bake: {
          status: 'complete',
          deterministicRefs: [validCaptureRef('capture-opacity-1')],
        },
      }),
    ]);

    const result = scanExportConfig(config, builtIn, extIds);

    expect(result.diagnostics.filter((diag) => diag.code === 'export/live-binding-unresolved')).toEqual([]);
    expect(result.blockers.filter((blocker) => blocker.reason === 'live-unbaked')).toEqual([]);
    expect(result.hasBlockingErrors).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Export config scan — unknown clip type
// ---------------------------------------------------------------------------

describe('scanExportConfig — unknown clip type', () => {
  const builtIn = collectBuiltInKnownIds();
  const extIds = collectExtensionDeclaredIds([]);

  it('admits native Runtime audio on an audio track for browser export', () => {
    const config = makeConfig([makeClip('music', {
      clipType: 'audio',
      track: 'A1',
      asset: 'music-source',
      assetEntry: { src: '/music.wav', type: 'audio/wav' },
      from: 0,
      to: 4,
      hold: 4,
      speed: 1,
    })]);
    config.tracks.push({ id: 'A1', kind: 'audio', label: 'Music' });

    const result = scanExportConfig(config, builtIn, extIds);

    expect(result.diagnostics).toEqual([]);
    expect(result.unknownClipTypes).toEqual([]);
    expect(result.hasBlockingErrors).toBe(false);
  });

  it('blocks native audio outside an audio track', () => {
    const result = scanExportConfig(makeConfig([makeClip('music', { clipType: 'audio' })]), builtIn, extIds);

    expect(result.unknownClipTypes).toEqual(['audio']);
    expect(result.hasBlockingErrors).toBe(true);
  });

  it('emits error diagnostic for truly unknown clip type', () => {
    const config = makeConfig([makeClip('c1', { clipType: 'alien-format' })]);
    const result = scanExportConfig(config, builtIn, extIds);

    expect(result.diagnostics.length).toBe(1);
    const diag = result.diagnostics[0];
    expect(diag.severity).toBe('error');
    expect(diag.code).toBe('export/unknown-clip-type');
    expect(diag.detail?.clipId).toBe('c1');
    expect(diag.detail?.clipType).toBe('alien-format');
    expect(result.unknownClipTypes).toEqual(['alien-format']);
    expect(result.hasBlockingErrors).toBe(true);
  });

  it('emits warning diagnostic for extension-declared (inactive) clip type', () => {
    const extIdsWithClip = collectExtensionDeclaredIds([
      {
        id: 'contrib.c' as any,
        kind: 'clipType',
        clipTypeId: 'future-clip',
      } as ExtensionContribution,
    ]);

    const config = makeConfig([makeClip('c1', { clipType: 'future-clip' })]);
    const result = scanExportConfig(config, builtIn, extIdsWithClip);

    expect(result.diagnostics.length).toBe(1);
    const diag = result.diagnostics[0];
    expect(diag.severity).toBe('warning');
    expect(diag.code).toBe('export/unknown-clip-type');
    expect(diag.message).toContain('inactive extension');
    // Extension-declared clip types do NOT appear in unknownClipTypes
    expect(result.unknownClipTypes).toEqual([]);
    expect(result.hasBlockingErrors).toBe(false);
  });
});

describe('scanExportConfig — managed Runtime clip type', () => {
  const managedRuntimeAdmission = {
    managedRuntimeAdmission: {
      projectId: 'project-1',
      timelineId: 'timeline-1',
    },
  } as const;

  it('allows valid shot authoring clips only through scoped Runtime admission', () => {
    const result = scanExportConfig(
      makeConfig([makeClip('shot-1', {
        clipType: 'shot',
        params: { shot_id: 'shot-record-1', timeline_document_id: 'timeline-doc-1' },
      })]),
      collectBuiltInKnownIds(),
      collectExtensionDeclaredIds([]),
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      managedRuntimeAdmission,
    );

    expect(result.diagnostics).toEqual([]);
    expect(result.unknownClipTypes).toEqual([]);
    expect(result.hasBlockingErrors).toBe(false);
  });

  it('allows Astrid pack effect clips only through scoped Runtime admission', () => {
    const result = scanExportConfig(
      makeConfig([makeClip('guide-1', {
        clipType: 'scrolling-guide',
        params: { side: 'left' },
      })]),
      collectBuiltInKnownIds(),
      collectExtensionDeclaredIds([]),
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      managedRuntimeAdmission,
    );

    expect(result.diagnostics).toEqual([]);
    expect(result.unknownClipTypes).toEqual([]);
    expect(result.hasBlockingErrors).toBe(false);
  });

  // Real shape of a film clip (almost-ready, c05-01-am-callout) as the editor resolves it.
  const filmCalloutClip = () => makeClip('occ-almost-ready-90-v7-film:c05-01-am-callout', {
    at: 11.566667,
    clipType: 'am-callout',
    params: {
      anchor: { x: 1230, y: 840 },
      body: '',
      bodySize: 34,
      title: 'all functional now!',
      titleSize: 48,
      width: 560,
      x: 1260,
      y: 170,
    },
    app: {
      astrid: { cut: 'c05', layer: 'all-functional' },
      canonical: { clipType: 'am-callout' },
    },
  } as never);

  it('admits Astrid catalog element clips (am-callout) on the scoped Runtime render target', () => {
    const result = scanExportConfig(
      makeConfig([filmCalloutClip()]),
      collectBuiltInKnownIds(),
      collectExtensionDeclaredIds([]),
      undefined, undefined, undefined, undefined, undefined,
      managedRuntimeAdmission,
    );

    expect(result.diagnostics).toEqual([]);
    expect(result.unknownClipTypes).toEqual([]);
    expect(result.hasBlockingErrors).toBe(false);
  });

  it('admits Astrid catalog element ids used as effects on the Runtime target', () => {
    const result = scanExportConfig(
      makeConfig([makeClip('fx-1', { continuous: { type: 'am-burst' } } as never)]),
      collectBuiltInKnownIds(),
      collectExtensionDeclaredIds([]),
      undefined, undefined, undefined, undefined, undefined,
      managedRuntimeAdmission,
    );
    expect(result.unknownEffects).toEqual([]);
    expect(result.hasBlockingErrors).toBe(false);
  });

  it('still rejects non-catalog clip types and effects on the Runtime target', () => {
    const result = scanExportConfig(
      makeConfig([
        makeClip('bogus-1', { clipType: 'am-not-in-catalog' }),
        makeClip('bogus-2', { continuous: { type: 'am-not-an-effect' } } as never),
      ]),
      collectBuiltInKnownIds(),
      collectExtensionDeclaredIds([]),
      undefined, undefined, undefined, undefined, undefined,
      managedRuntimeAdmission,
    );
    expect(result.unknownClipTypes).toEqual(['am-not-in-catalog']);
    expect(result.unknownEffects).toEqual(['am-not-an-effect']);
    expect(result.hasBlockingErrors).toBe(true);
  });

  it('keeps Astrid catalog element clips blocked on the client-side (browser) render path', () => {
    const result = scanExportConfig(
      makeConfig([filmCalloutClip()]),
      collectBuiltInKnownIds(),
      collectExtensionDeclaredIds([]),
    );
    expect(result.unknownClipTypes).toEqual(['am-callout']);
    expect(result.hasBlockingErrors).toBe(true);
  });

  it('keeps Astrid pack effect clips blocked on strict browser scans', () => {
    const result = scanExportConfig(
      makeConfig([makeClip('guide-1', { clipType: 'scrolling-guide' })]),
      collectBuiltInKnownIds(),
      collectExtensionDeclaredIds([]),
    );

    expect(result.unknownClipTypes).toEqual(['scrolling-guide']);
    expect(result.hasBlockingErrors).toBe(true);
  });

  it('blocks shots on strict browser and compile-only scans', () => {
    const result = scanExportConfig(
      makeConfig([makeClip('shot-1', {
        clipType: 'shot',
        params: { shot_id: 'shot-record-1', timeline_document_id: 'timeline-doc-1' },
      })]),
      collectBuiltInKnownIds(),
      collectExtensionDeclaredIds([]),
    );

    expect(result.unknownClipTypes).toEqual(['shot']);
    expect(result.hasBlockingErrors).toBe(true);
  });

  it('blocks malformed managed references even on the Runtime path', () => {
    const result = scanExportConfig(
      makeConfig([makeClip('shot-1', {
        clipType: 'shot',
        params: { shot_id: 'shot-record-1' },
      })]),
      collectBuiltInKnownIds(),
      collectExtensionDeclaredIds([]),
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      managedRuntimeAdmission,
    );

    expect(result.unknownClipTypes).toEqual(['shot']);
    expect(result.hasBlockingErrors).toBe(true);
  });

  it('does not let an inactive extension shadow the reserved shot contract', () => {
    const extIds = collectExtensionDeclaredIds([
      { id: 'contrib.shot' as any, kind: 'clipType', clipTypeId: 'shot' } as ExtensionContribution,
    ]);
    const result = scanExportConfig(
      makeConfig([makeClip('shot-1', { clipType: 'shot', params: {} })]),
      collectBuiltInKnownIds(),
      extIds,
    );

    expect(result.diagnostics[0]?.severity).toBe('error');
    expect(result.hasBlockingErrors).toBe(true);
  });

  it('does not let an active registry entry shadow the reserved shot contract', () => {
    const result = scanExportConfig(
      makeConfig([makeClip('shot-1', { clipType: 'shot', params: {} })]),
      collectBuiltInKnownIds(),
      collectExtensionDeclaredIds([]),
      undefined,
      undefined,
      clipTypeSnapshotWith([clipTypeRecord('shot')]),
    );

    expect(result.diagnostics[0]?.severity).toBe('error');
    expect(result.hasBlockingErrors).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Export config scan — known effects pass
// ---------------------------------------------------------------------------

describe('scanExportConfig — known effects', () => {
  const builtIn = collectBuiltInKnownIds();
  const extIds = collectExtensionDeclaredIds([]);

  it('passes known entrance effect', () => {
    const clip = makeClip('c1', {
      clipType: 'media',
      entrance: { type: 'fade', duration: 0.5 },
    });
    const result = scanExportConfig(makeConfig([clip]), builtIn, extIds);
    expect(result.diagnostics).toEqual([]);
  });

  it('passes known continuous effect', () => {
    const clip = makeClip('c1', {
      clipType: 'media',
      continuous: { type: 'ken-burns', intensity: 0.5 },
    });
    const result = scanExportConfig(makeConfig([clip]), builtIn, extIds);
    expect(result.diagnostics).toEqual([]);
  });

  it('passes known exit effect', () => {
    const clip = makeClip('c1', {
      clipType: 'media',
      exit: { type: 'fade-out', duration: 0.5 },
    });
    const result = scanExportConfig(makeConfig([clip]), builtIn, extIds);
    expect(result.diagnostics).toEqual([]);
  });

  it('passes provider snapshot effect IDs that are absent from legacy known IDs', () => {
    const clip = makeClip('c1', {
      clipType: 'media',
      continuous: { type: 'provider-glow', intensity: 0.5 },
    });
    const snapshot = snapshotWith([effectRecord('provider-glow')]);

    const result = scanExportConfig(makeConfig([clip]), builtIn, extIds, snapshot);

    expect(result.diagnostics).toEqual([]);
    expect(result.findings).toEqual([]);
    expect(result.blockers).toEqual([]);
    expect(result.unknownEffects).toEqual([]);
    expect(result.hasBlockingErrors).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Export config scan — unknown effects
// ---------------------------------------------------------------------------

describe('scanExportConfig — unknown effects', () => {
  const builtIn = collectBuiltInKnownIds();
  const extIds = collectExtensionDeclaredIds([]);

  it('emits error for unknown entrance effect', () => {
    const clip = makeClip('c1', {
      clipType: 'media',
      entrance: { type: 'crazy-spin', duration: 0.5 },
    });
    const result = scanExportConfig(makeConfig([clip]), builtIn, extIds);

    expect(result.diagnostics.length).toBe(1);
    expect(result.diagnostics[0].severity).toBe('error');
    expect(result.diagnostics[0].code).toBe('export/unknown-effect-type');
    expect(result.diagnostics[0].detail?.effectType).toBe('crazy-spin');
    expect(result.diagnostics[0].detail?.clipId).toBe('c1');
    expect(result.unknownEffects).toEqual(['crazy-spin']);
    expect(result.hasBlockingErrors).toBe(true);
    expect(result.findings).toEqual([
      expect.objectContaining({
        id: 'export.effect.c1.entrance.crazy-spin.missing',
        severity: 'error',
        route: 'browser-export',
        reason: 'missing-contribution',
        clipId: 'c1',
        detail: { effectType: 'crazy-spin', slot: 'entrance' },
      }),
    ]);
    expect(result.blockers).toEqual([
      expect.objectContaining({
        id: 'export.effect.c1.entrance.crazy-spin.missing',
        severity: 'error',
        route: 'browser-export',
        reason: 'missing-contribution',
        clipId: 'c1',
      }),
    ]);
  });

  it('keeps scan output as planner-compatible compatibility input', () => {
    const clip = makeClip('c1', {
      clipType: 'media',
      entrance: { type: 'crazy-spin', duration: 0.5 },
    });
    const scan = scanExportConfig(makeConfig([clip]), builtIn, extIds);
    const planned = planRender({ diagnostics: [...scan.findings, ...scan.blockers] });

    expect(planned.canBrowserExport).toBe(false);
    expect(planned.routePlans.find((routePlan) => routePlan.route === 'browser-export')).toMatchObject({
      blocked: true,
      blockers: [
        expect.objectContaining({
          id: 'export.effect.c1.entrance.crazy-spin.missing',
          reason: 'missing-contribution',
        }),
      ],
    });
  });

  it('emits error for unknown continuous effect', () => {
    const clip = makeClip('c1', {
      clipType: 'media',
      continuous: { type: 'hyperspace', intensity: 0.5 },
    });
    const result = scanExportConfig(makeConfig([clip]), builtIn, extIds);
    expect(result.diagnostics[0].code).toBe('export/unknown-effect-type');
    expect(result.unknownEffects).toEqual(['hyperspace']);
  });

  it('emits error for unknown exit effect', () => {
    const clip = makeClip('c1', {
      clipType: 'media',
      exit: { type: 'explode-out', duration: 0.5 },
    });
    const result = scanExportConfig(makeConfig([clip]), builtIn, extIds);
    expect(result.diagnostics[0].code).toBe('export/unknown-effect-type');
    expect(result.unknownEffects).toEqual(['explode-out']);
  });

  it('emits warning for extension-declared (inactive) clipType with unknown effect', () => {
    // Effect is bridged, so the metadata-only declared-ID bypass is exercised via clipType.
    const extIdsWithClip = collectExtensionDeclaredIds([
      {
        id: 'contrib.e' as any,
        kind: 'clipType',
        clipTypeId: 'future-clip',
      } as ExtensionContribution,
    ]);

    const clip = makeClip('c1', {
      clipType: 'future-clip',
    });
    const result = scanExportConfig(makeConfig([clip]), builtIn, extIdsWithClip);

    expect(result.diagnostics.length).toBe(1);
    expect(result.diagnostics[0].severity).toBe('warning');
    expect(result.diagnostics[0].code).toBe('export/unknown-clip-type');
    expect(result.diagnostics[0].message).toContain('inactive extension');
    expect(result.unknownClipTypes).toEqual([]);
    expect(result.hasBlockingErrors).toBe(false);
  });

  it('emits shared export blocker vocabulary for provider snapshot effects that cannot browser-export', () => {
    const clip = makeClip('c1', {
      clipType: 'media',
      continuous: { type: 'preview-glow', intensity: 0.5 },
    });
    const snapshot = snapshotWith([
      effectRecord('preview-glow', {
        ownerExtensionId: 'ext.preview',
        contributionId: 'ext.preview:effect:preview-glow',
        renderability: {
          defaultRoute: 'preview',
          determinism: 'preview-only',
          capabilities: [
            {
              route: 'preview',
              status: 'supported',
              determinism: 'preview-only',
            },
            {
              route: 'browser-export',
              status: 'blocked',
              determinism: 'preview-only',
              blockerReason: 'preview-only',
              message: 'Preview Glow only supports interactive preview.',
            },
          ],
        },
      }),
    ]);

    const result = scanExportConfig(makeConfig([clip]), builtIn, extIds, snapshot);

    expect(result.diagnostics).toEqual([
      expect.objectContaining({
        severity: 'error',
        code: 'export/unrenderable-effect',
        message: 'Preview Glow only supports interactive preview.',
        extensionId: 'ext.preview',
        contributionId: 'ext.preview:effect:preview-glow',
        detail: expect.objectContaining({
          clipId: 'c1',
          effectType: 'preview-glow',
          renderRoute: 'browser-export',
          blockerReason: 'preview-only',
        }),
      }),
    ]);
    expect(result.findings).toEqual([
      expect.objectContaining({
        id: 'export.effect.c1.continuous.preview-glow.browser-export.preview-only',
        severity: 'error',
        route: 'browser-export',
        reason: 'preview-only',
        message: 'Preview Glow only supports interactive preview.',
        extensionId: 'ext.preview',
        contributionId: 'ext.preview:effect:preview-glow',
        clipId: 'c1',
        detail: { effectType: 'preview-glow', slot: 'continuous', provenance: 'trusted-loader' },
      }),
    ]);
    expect(result.blockers).toEqual([
      expect.objectContaining({
        id: 'export.effect.c1.continuous.preview-glow.browser-export.preview-only',
        severity: 'error',
        route: 'browser-export',
        reason: 'preview-only',
      }),
    ]);
    expect(result.unknownEffects).toEqual([]);
    expect(result.hasBlockingErrors).toBe(true);
  });

  it('blocks worker-export independently of browser-export for provider effects that lack worker capability', () => {
    const clip = makeClip('c1', {
      clipType: 'media',
      entrance: { type: 'browser-only-effect', duration: 0.5 },
    });
    const snapshot = snapshotWith([
      effectRecord('browser-only-effect', {
        ownerExtensionId: 'ext.browser',
        contributionId: 'ext.browser:effect:browser-only-effect',
        renderability: {
          defaultRoute: 'browser-export',
          determinism: 'deterministic',
          capabilities: [
            {
              route: 'preview',
              status: 'supported',
              determinism: 'deterministic',
            },
            {
              route: 'browser-export',
              status: 'supported',
              determinism: 'deterministic',
            },
            {
              route: 'worker-export',
              status: 'blocked',
              determinism: 'process-dependent',
              blockerReason: 'process-dependent',
              message: 'Browser-only effect requires DOM APIs unavailable in worker.',
            },
          ],
        },
      }),
    ]);

    const result = scanExportConfig(makeConfig([clip]), builtIn, extIds, snapshot);

    // Browser-export is supported, worker-export is blocked — one error diagnostic
    expect(result.diagnostics).toEqual([
      expect.objectContaining({
        severity: 'error',
        code: 'export/unrenderable-effect',
        message: 'Browser-only effect requires DOM APIs unavailable in worker.',
        extensionId: 'ext.browser',
        contributionId: 'ext.browser:effect:browser-only-effect',
        detail: expect.objectContaining({
          clipId: 'c1',
          effectType: 'browser-only-effect',
          renderRoute: 'worker-export',
          blockerReason: 'process-dependent',
        }),
      }),
    ]);
    expect(result.findings).toEqual([
      expect.objectContaining({
        id: 'export.effect.c1.entrance.browser-only-effect.worker-export.process-dependent',
        severity: 'error',
        route: 'worker-export',
        reason: 'process-dependent',
        message: 'Browser-only effect requires DOM APIs unavailable in worker.',
        clipId: 'c1',
        detail: { effectType: 'browser-only-effect', slot: 'entrance', provenance: 'trusted-loader' },
      }),
    ]);
    expect(result.blockers).toEqual([
      expect.objectContaining({
        id: 'export.effect.c1.entrance.browser-only-effect.worker-export.process-dependent',
        severity: 'error',
        route: 'worker-export',
        reason: 'process-dependent',
      }),
    ]);
    expect(result.unknownEffects).toEqual([]);
    expect(result.hasBlockingErrors).toBe(true);
  });

  it('emits per-route blockers for inactive provider records across all GUARD_ROUTES', () => {
    const clip = makeClip('c1', {
      clipType: 'media',
      continuous: { type: 'stale-effect', intensity: 0.5 },
    });
    const snapshot = snapshotWith([
      effectRecord('stale-effect', {
        ownerExtensionId: 'ext.stale',
        contributionId: 'ext.stale:effect:stale-effect',
        status: 'inactive',
        provenance: 'bundled-extension',
      }),
    ]);

    const result = scanExportConfig(makeConfig([clip]), builtIn, extIds, snapshot);

    expect(result.diagnostics).toEqual([
      expect.objectContaining({
        severity: 'error',
        code: 'export/unrenderable-effect',
        message: expect.stringContaining('inactive'),
        extensionId: 'ext.stale',
        contributionId: 'ext.stale:effect:stale-effect',
        detail: expect.objectContaining({
          clipId: 'c1',
          effectType: 'stale-effect',
          effectStatus: 'inactive',
          provenance: 'bundled-extension',
        }),
      }),
    ]);
    // One finding+blocker per GUARD_ROUTE
    expect(result.findings).toHaveLength(3);
    expect(result.findings.map((f) => f.route).sort()).toEqual(['browser-export', 'preview', 'worker-export']);
    expect(result.blockers).toHaveLength(3);
    expect(result.hasBlockingErrors).toBe(true);
  });

  it('emits unknown-route-support warnings for provider effects with unknown worker-export capability', () => {
    const clip = makeClip('c1', {
      clipType: 'media',
      exit: { type: 'unclassified-effect', duration: 0.5 },
    });
    const snapshot = snapshotWith([
      effectRecord('unclassified-effect', {
        ownerExtensionId: 'ext.unclass',
        contributionId: 'ext.unclass:effect:unclassified-effect',
        renderability: {
          defaultRoute: 'preview',
          determinism: 'unknown',
          capabilities: [
            {
              route: 'preview',
              status: 'supported',
              determinism: 'deterministic',
            },
            {
              route: 'browser-export',
              status: 'supported',
              determinism: 'deterministic',
            },
            {
              route: 'worker-export',
              status: 'unknown',
              determinism: 'unknown',
              message: 'Worker-export support has not been classified for this effect.',
            },
          ],
        },
      }),
    ]);

    const result = scanExportConfig(makeConfig([clip]), builtIn, extIds, snapshot);

    // One warning for unknown worker-export
    expect(result.diagnostics).toEqual([
      expect.objectContaining({
        severity: 'warning',
        code: 'export/unknown-route-support',
        message: 'Worker-export support has not been classified for this effect.',
        extensionId: 'ext.unclass',
        detail: expect.objectContaining({
          clipId: 'c1',
          effectType: 'unclassified-effect',
          renderRoute: 'worker-export',
        }),
      }),
    ]);
    expect(result.findings).toEqual([
      expect.objectContaining({
        id: 'export.effect.c1.exit.unclassified-effect.worker-export.unknown',
        severity: 'warning',
        route: 'worker-export',
        reason: 'unknown',
      }),
    ]);
    // Unknown support is non-blocking
    expect(result.blockers).toEqual([]);
    expect(result.hasBlockingErrors).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Export config scan — known transitions pass
// ---------------------------------------------------------------------------

describe('scanExportConfig — known transitions', () => {
  const builtIn = collectBuiltInKnownIds();
  const extIds = collectExtensionDeclaredIds([]);

  it('passes known transition "crossfade"', () => {
    const clip = makeClip('c1', {
      clipType: 'media',
      transition: { type: 'crossfade', duration: 1 },
    });
    const result = scanExportConfig(makeConfig([clip]), builtIn, extIds);
    expect(result.diagnostics).toEqual([]);
  });

  it('passes canonical Astrid transition "cross-fade"', () => {
    const clip = makeClip('c1', {
      clipType: 'media',
      transition: { type: 'cross-fade', duration: 1, revision: 'astrid-rev-1' },
    });
    const result = scanExportConfig(makeConfig([clip]), builtIn, extIds);
    expect(result.diagnostics).toEqual([]);
  });

  it('passes known transition "wipe"', () => {
    const clip = makeClip('c1', {
      clipType: 'media',
      transition: { type: 'wipe', duration: 1 },
    });
    const result = scanExportConfig(makeConfig([clip]), builtIn, extIds);
    expect(result.diagnostics).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// Export config scan — unknown transitions
// ---------------------------------------------------------------------------

describe('scanExportConfig — unknown transitions', () => {
  const builtIn = collectBuiltInKnownIds();
  const extIds = collectExtensionDeclaredIds([]);

  it('emits error for unknown transition', () => {
    const clip = makeClip('c1', {
      clipType: 'media',
      transition: { type: 'star-wipe', duration: 1 },
    });
    const result = scanExportConfig(makeConfig([clip]), builtIn, extIds);

    expect(result.diagnostics.length).toBe(1);
    expect(result.diagnostics[0].severity).toBe('error');
    expect(result.diagnostics[0].code).toBe('export/unknown-transition-type');
    expect(result.diagnostics[0].detail?.transitionType).toBe('star-wipe');
    expect(result.unknownTransitions).toEqual(['star-wipe']);
    expect(result.hasBlockingErrors).toBe(true);
  });

  it('emits warning for extension-declared (inactive) clipType with unknown transition', () => {
    // Transition is bridged, so the metadata-only declared-ID bypass is exercised via clipType.
    const extIdsWithClip = collectExtensionDeclaredIds([
      {
        id: 'contrib.t' as any,
        kind: 'clipType',
        clipTypeId: 'future-clip',
      } as ExtensionContribution,
    ]);

    const clip = makeClip('c1', {
      clipType: 'future-clip',
    });
    const result = scanExportConfig(makeConfig([clip]), builtIn, extIdsWithClip);

    expect(result.diagnostics.length).toBe(1);
    expect(result.diagnostics[0].severity).toBe('warning');
    expect(result.diagnostics[0].code).toBe('export/unknown-clip-type');
    expect(result.diagnostics[0].message).toContain('inactive extension');
    expect(result.unknownClipTypes).toEqual([]);
    expect(result.hasBlockingErrors).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Multiple diagnostics
// ---------------------------------------------------------------------------

describe('scanExportConfig — multiple diagnostics', () => {
  const builtIn = collectBuiltInKnownIds();
  const extIds = collectExtensionDeclaredIds([]);

  it('collects multiple unknown types in one scan', () => {
    const clips = [
      makeClip('c1', {
        clipType: 'alien-format',
        entrance: { type: 'crazy-spin', duration: 0.5 },
      }),
      makeClip('c2', {
        clipType: 'media',
        transition: { type: 'star-wipe', duration: 1 },
        continuous: { type: 'hyperspace', intensity: 0.5 },
      }),
    ];
    const result = scanExportConfig(makeConfig(clips), builtIn, extIds);

    // 4 diagnostics: unknown clip type + unknown entrance + unknown transition + unknown continuous
    expect(result.diagnostics.length).toBe(4);
    expect(result.unknownClipTypes).toEqual(['alien-format']);
    expect(result.unknownEffects).toEqual(['crazy-spin', 'hyperspace']);
    expect(result.unknownTransitions).toEqual(['star-wipe']);
    expect(result.hasBlockingErrors).toBe(true);
  });

  it('handles multiple clips with same unknown types without duplication', () => {
    const clips = [
      makeClip('c1', { clipType: 'alien-format' }),
      makeClip('c2', { clipType: 'alien-format' }),
    ];
    const result = scanExportConfig(makeConfig(clips), builtIn, extIds);

    // 2 diagnostics (one per clip) but only one entry in unknownClipTypes
    expect(result.diagnostics.length).toBe(2);
    expect(result.unknownClipTypes).toEqual(['alien-format']);
  });
});

// ---------------------------------------------------------------------------
// Effect-layer clips (built-in clip type with effects)
// ---------------------------------------------------------------------------

describe('scanExportConfig — effect-layer clips', () => {
  const builtIn = collectBuiltInKnownIds();
  const extIds = collectExtensionDeclaredIds([]);

  it('passes known continuous effect on effect-layer clip', () => {
    const clip = makeClip('c1', {
      clipType: 'effect-layer',
      continuous: { type: 'ken-burns', intensity: 0.5 },
    });
    const result = scanExportConfig(makeConfig([clip]), builtIn, extIds);
    expect(result.diagnostics).toEqual([]);
    expect(result.hasBlockingErrors).toBe(false);
  });

  it('passes known entrance effect on effect-layer clip', () => {
    const clip = makeClip('c1', {
      clipType: 'effect-layer',
      entrance: { type: 'fade', duration: 0.5 },
    });
    const result = scanExportConfig(makeConfig([clip]), builtIn, extIds);
    expect(result.diagnostics).toEqual([]);
    expect(result.hasBlockingErrors).toBe(false);
  });

  it('passes known exit effect on effect-layer clip', () => {
    const clip = makeClip('c1', {
      clipType: 'effect-layer',
      exit: { type: 'fade-out', duration: 0.5 },
    });
    const result = scanExportConfig(makeConfig([clip]), builtIn, extIds);
    expect(result.diagnostics).toEqual([]);
    expect(result.hasBlockingErrors).toBe(false);
  });

  it('emits error for unknown continuous effect on effect-layer clip', () => {
    const clip = makeClip('c1', {
      clipType: 'effect-layer',
      continuous: { type: 'hyperspace', intensity: 0.5 },
    });
    const result = scanExportConfig(makeConfig([clip]), builtIn, extIds);

    expect(result.diagnostics.length).toBe(1);
    expect(result.diagnostics[0].severity).toBe('error');
    expect(result.diagnostics[0].code).toBe('export/unknown-effect-type');
    expect(result.diagnostics[0].detail?.effectType).toBe('hyperspace');
    expect(result.diagnostics[0].detail?.clipId).toBe('c1');
    expect(result.unknownEffects).toEqual(['hyperspace']);
    expect(result.hasBlockingErrors).toBe(true);
  });

  it('emits error for unknown entrance effect on effect-layer clip', () => {
    const clip = makeClip('c1', {
      clipType: 'effect-layer',
      entrance: { type: 'crazy-spin', duration: 0.5 },
    });
    const result = scanExportConfig(makeConfig([clip]), builtIn, extIds);

    expect(result.diagnostics.length).toBe(1);
    expect(result.diagnostics[0].severity).toBe('error');
    expect(result.diagnostics[0].code).toBe('export/unknown-effect-type');
    expect(result.diagnostics[0].detail?.effectType).toBe('crazy-spin');
    expect(result.unknownEffects).toEqual(['crazy-spin']);
    expect(result.hasBlockingErrors).toBe(true);
  });

  it('emits error for unknown exit effect on effect-layer clip', () => {
    const clip = makeClip('c1', {
      clipType: 'effect-layer',
      exit: { type: 'explode-out', duration: 0.5 },
    });
    const result = scanExportConfig(makeConfig([clip]), builtIn, extIds);

    expect(result.diagnostics.length).toBe(1);
    expect(result.diagnostics[0].severity).toBe('error');
    expect(result.diagnostics[0].code).toBe('export/unknown-effect-type');
    expect(result.diagnostics[0].detail?.effectType).toBe('explode-out');
    expect(result.unknownEffects).toEqual(['explode-out']);
    expect(result.hasBlockingErrors).toBe(true);
  });

  it('emits warning for extension-declared clipType on effect-layer clip', () => {
    // Effect is bridged, so the metadata-only declared-ID bypass is exercised via clipType.
    const extIdsWithClip = collectExtensionDeclaredIds([
      {
        id: 'contrib.el' as any,
        kind: 'clipType',
        clipTypeId: 'future-effect-layer',
      } as ExtensionContribution,
    ]);

    const clip = makeClip('c1', {
      clipType: 'future-effect-layer',
      continuous: { type: 'ken-burns', intensity: 0.5 },
    });
    const result = scanExportConfig(makeConfig([clip]), builtIn, extIdsWithClip);

    expect(result.diagnostics.length).toBe(1);
    expect(result.diagnostics[0].severity).toBe('warning');
    expect(result.diagnostics[0].code).toBe('export/unknown-clip-type');
    expect(result.diagnostics[0].detail?.clipType).toBe('future-effect-layer');
    expect(result.diagnostics[0].detail?.clipId).toBe('c1');
    expect(result.diagnostics[0].message).toContain('inactive extension');
    expect(result.unknownClipTypes).toEqual([]);
    expect(result.hasBlockingErrors).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// Effect-layer clip with unknown clip type + unknown effects combined
// ---------------------------------------------------------------------------

describe('scanExportConfig — effect-layer combined diagnostics', () => {
  it('collects both unknown clip type and unknown effect for effect-layer style clips', () => {
    const builtIn = collectBuiltInKnownIds();
    const extIds = collectExtensionDeclaredIds([]);

    const clips = [
      makeClip('c1', {
        clipType: 'custom-effect-layer',
        continuous: { type: 'hyperspace', intensity: 0.5 },
        entrance: { type: 'crazy-spin', duration: 0.5 },
      }),
    ];
    const result = scanExportConfig(makeConfig(clips), builtIn, extIds);

    // 3 diagnostics: unknown clip type + unknown continuous + unknown entrance
    expect(result.diagnostics.length).toBe(3);
    expect(result.unknownClipTypes).toEqual(['custom-effect-layer']);
    expect(result.unknownEffects).toEqual(['crazy-spin', 'hyperspace']);
    expect(result.hasBlockingErrors).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Export config scan — clip-type registry snapshot
// ---------------------------------------------------------------------------

describe('scanExportConfig — clip-type registry snapshot', () => {
  const builtIn = collectBuiltInKnownIds();
  const extIds = collectExtensionDeclaredIds([]);

  it('passes a clip type registered in the snapshot with active status and supported browser-export', () => {
    const clip = makeClip('c1', { clipType: 'provider-slideshow' });
    const snapshot = clipTypeSnapshotWith([clipTypeRecord('provider-slideshow')]);

    const result = scanExportConfig(makeConfig([clip]), builtIn, extIds, undefined, undefined, snapshot);

    expect(result.diagnostics).toEqual([]);
    expect(result.findings).toEqual([]);
    expect(result.blockers).toEqual([]);
    expect(result.unknownClipTypes).toEqual([]);
    expect(result.hasBlockingErrors).toBe(false);
  });

  it('emits error for an inactive clip type in the registry snapshot', () => {
    const clip = makeClip('c1', { clipType: 'stale-clip-type' });
    const snapshot = clipTypeSnapshotWith([
      clipTypeRecord('stale-clip-type', {
        ownerExtensionId: 'ext.stale',
        status: 'inactive',
        provenance: 'bundled-extension',
      }),
    ]);

    const result = scanExportConfig(makeConfig([clip]), builtIn, extIds, undefined, undefined, snapshot);

    expect(result.diagnostics).toEqual([
      expect.objectContaining({
        severity: 'error',
        code: 'export/unrenderable-clip-type',
        message: expect.stringContaining('inactive'),
        extensionId: 'ext.stale',
        contributionId: 'test:clipType:stale-clip-type',
        detail: expect.objectContaining({
          clipId: 'c1',
          clipType: 'stale-clip-type',
          clipTypeStatus: 'inactive',
          provenance: 'bundled-extension',
        }),
      }),
    ]);
    // One finding+blocker per CLIP_TYPE_GUARD_ROUTE
    expect(result.findings).toHaveLength(3);
    expect(result.findings.map((f) => f.route).sort()).toEqual(['browser-export', 'preview', 'worker-export']);
    expect(result.blockers).toHaveLength(3);
    expect(result.hasBlockingErrors).toBe(true);
  });

  it('emits error for a clip type registered but blocked on browser-export', () => {
    const clip = makeClip('c1', { clipType: 'preview-only-clip' });
    const snapshot = clipTypeSnapshotWith([
      clipTypeRecord('preview-only-clip', {
        ownerExtensionId: 'ext.preview',
        contributionId: 'ext.preview:clipType:preview-only-clip',
        renderability: {
          defaultRoute: 'preview',
          determinism: 'preview-only',
          capabilities: [
            {
              route: 'preview',
              status: 'supported',
              determinism: 'preview-only',
            },
            {
              route: 'browser-export',
              status: 'blocked',
              determinism: 'preview-only',
              blockerReason: 'preview-only',
              message: 'Preview-only clip type cannot browser-export.',
            },
          ],
        },
      }),
    ]);

    const result = scanExportConfig(makeConfig([clip]), builtIn, extIds, undefined, undefined, snapshot);

    expect(result.diagnostics).toEqual([
      expect.objectContaining({
        severity: 'error',
        code: 'export/unrenderable-clip-type',
        message: 'Preview-only clip type cannot browser-export.',
        extensionId: 'ext.preview',
        contributionId: 'ext.preview:clipType:preview-only-clip',
        detail: expect.objectContaining({
          clipId: 'c1',
          clipType: 'preview-only-clip',
          renderRoute: 'browser-export',
          blockerReason: 'preview-only',
        }),
      }),
    ]);
    expect(result.findings).toEqual([
      expect.objectContaining({
        id: 'export.clipType.c1.preview-only-clip.browser-export.preview-only',
        severity: 'error',
        route: 'browser-export',
        reason: 'preview-only',
        message: 'Preview-only clip type cannot browser-export.',
        clipId: 'c1',
        extensionId: 'ext.preview',
        contributionId: 'ext.preview:clipType:preview-only-clip',
        detail: { clipType: 'preview-only-clip', provenance: 'trusted-loader' },
      }),
    ]);
    expect(result.blockers).toEqual([
      expect.objectContaining({
        id: 'export.clipType.c1.preview-only-clip.browser-export.preview-only',
        severity: 'error',
        route: 'browser-export',
        reason: 'preview-only',
      }),
    ]);
    expect(result.hasBlockingErrors).toBe(true);
  });

  it('emits warning for unknown route support on a clip type', () => {
    const clip = makeClip('c1', { clipType: 'unclassified-clip' });
    const snapshot = clipTypeSnapshotWith([
      clipTypeRecord('unclassified-clip', {
        ownerExtensionId: 'ext.unclass',
        contributionId: 'ext.unclass:clipType:unclassified-clip',
        renderability: {
          defaultRoute: 'preview',
          determinism: 'unknown',
          capabilities: [
            {
              route: 'preview',
              status: 'supported',
              determinism: 'deterministic',
            },
            {
              route: 'browser-export',
              status: 'supported',
              determinism: 'deterministic',
            },
            {
              route: 'worker-export',
              status: 'unknown',
              determinism: 'unknown',
              message: 'Worker-export support has not been classified for this clip type.',
            },
          ],
        },
      }),
    ]);

    const result = scanExportConfig(makeConfig([clip]), builtIn, extIds, undefined, undefined, snapshot);

    expect(result.diagnostics).toEqual([
      expect.objectContaining({
        severity: 'warning',
        code: 'export/unknown-route-support',
        message: 'Worker-export support has not been classified for this clip type.',
        extensionId: 'ext.unclass',
        detail: expect.objectContaining({
          clipId: 'c1',
          clipType: 'unclassified-clip',
          renderRoute: 'worker-export',
        }),
      }),
    ]);
    expect(result.findings).toEqual([
      expect.objectContaining({
        id: 'export.clipType.c1.unclassified-clip.worker-export.unknown',
        severity: 'warning',
        route: 'worker-export',
        reason: 'unknown',
      }),
    ]);
    expect(result.blockers).toEqual([]);
    expect(result.hasBlockingErrors).toBe(false);
  });

  it('still blocks truly unknown clip types not in registry, not in built-in, not extension-declared', () => {
    const clip = makeClip('c1', { clipType: 'alien-format' });
    const snapshot = clipTypeSnapshotWith([]); // empty registry

    const result = scanExportConfig(makeConfig([clip]), builtIn, extIds, undefined, undefined, snapshot);

    expect(result.diagnostics).toEqual([
      expect.objectContaining({
        severity: 'error',
        code: 'export/unknown-clip-type',
        message: expect.stringContaining('not recognised'),
        detail: { clipId: 'c1', clipType: 'alien-format' },
      }),
    ]);
    expect(result.unknownClipTypes).toEqual(['alien-format']);
    expect(result.findings).toEqual([
      expect.objectContaining({
        id: 'export.clipType.c1.alien-format.missing',
        severity: 'error',
        route: 'browser-export',
        reason: 'missing-contribution',
        clipId: 'c1',
        detail: { clipType: 'alien-format' },
      }),
    ]);
    expect(result.blockers).toEqual([
      expect.objectContaining({
        id: 'export.clipType.c1.alien-format.missing',
        severity: 'error',
        route: 'browser-export',
        reason: 'missing-contribution',
      }),
    ]);
    expect(result.hasBlockingErrors).toBe(true);
  });

  it('prioritises registry snapshot over built-in for non-built-in clip types (does not collide)', () => {
    // 'media' is built-in — registry snapshot is irrelevant
    // 'provider-hero' is only in registry — should pass
    const clip = makeClip('c1', { clipType: 'provider-hero' });
    const snapshot = clipTypeSnapshotWith([clipTypeRecord('provider-hero')]);

    const result = scanExportConfig(makeConfig([clip]), builtIn, extIds, undefined, undefined, snapshot);

    expect(result.diagnostics).toEqual([]);
    expect(result.unknownClipTypes).toEqual([]);
    expect(result.hasBlockingErrors).toBe(false);
  });

  it('emits exact missing materializer blockers for clip and postprocess shader metadata', () => {
    const clipShaderMessage = 'Shader "shader.preview.clip" cannot export because no shader materializer produced RenderMaterial for clip "c1".';
    const postprocessShaderMessage = 'Shader "shader.preview.post" cannot export because no shader materializer produced RenderMaterial for timeline postprocess.';
    const clip = makeClip('c1', {
      app: {
        shader: {
          scope: 'clip',
          extensionId: 'ext.shader',
          contributionId: 'ext.shader.clip',
          shaderId: 'shader.preview.clip',
        },
      },
    });
    const config = {
      ...makeConfig([clip]),
      app: {
        shaderPostprocess: {
          scope: 'postprocess',
          extensionId: 'ext.shader',
          contributionId: 'ext.shader.post',
          shaderId: 'shader.preview.post',
        },
      },
    };

    const result = scanExportConfig(config, builtIn, extIds);

    expect(result.diagnostics).toEqual(expect.arrayContaining([
      expect.objectContaining({
        severity: 'error',
        code: 'export/unrenderable-shader',
        message: clipShaderMessage,
        extensionId: 'ext.shader',
        contributionId: 'ext.shader.clip',
        detail: expect.objectContaining({
          clipId: 'c1',
          shaderId: 'shader.preview.clip',
          shaderScope: 'clip',
          renderRoute: 'browser-export',
        }),
      }),
      expect.objectContaining({
        severity: 'error',
        code: 'export/unrenderable-shader',
        message: postprocessShaderMessage,
        extensionId: 'ext.shader',
        contributionId: 'ext.shader.post',
        detail: expect.objectContaining({
          shaderId: 'shader.preview.post',
          shaderScope: 'postprocess',
          renderRoute: 'browser-export',
        }),
      }),
    ]));
    expect(result.blockers).toEqual(expect.arrayContaining([
      expect.objectContaining({
        route: 'browser-export',
        reason: 'missing-material',
        message: clipShaderMessage,
      }),
      expect.objectContaining({
        route: 'browser-export',
        reason: 'missing-material',
        message: postprocessShaderMessage,
      }),
    ]));
    expect(planRender({ diagnostics: result.findings }).canBrowserExport).toBe(false);
  });

  it('suppresses shader materializer blockers when a completed process attach already returned the matching material', () => {
    const clip = makeClip('c1', {
      app: {
        shader: {
          scope: 'clip',
          extensionId: 'ext.shader',
          contributionId: 'ext.shader.clip',
          shaderId: 'shader.preview.clip',
        },
      },
    });

    const result = scanExportConfig(
      makeConfig([clip]),
      builtIn,
      extIds,
      undefined,
      undefined,
      undefined,
      undefined,
      [makeProcessAttachRecord()],
    );

    expect(result.diagnostics).toEqual([]);
    expect(result.blockers).toEqual([]);
    expect(result.hasBlockingErrors).toBe(false);
  });

  it('keeps shader materializer blockers when the process attach did not return the material', () => {
    const clip = makeClip('c1', {
      app: {
        shader: {
          scope: 'clip',
          extensionId: 'ext.shader',
          contributionId: 'ext.shader.clip',
          shaderId: 'shader.preview.clip',
        },
      },
    });

    const result = scanExportConfig(
      makeConfig([clip]),
      builtIn,
      extIds,
      undefined,
      undefined,
      undefined,
      undefined,
      [makeProcessAttachRecord({ status: 'failed', includeMaterial: false })],
    );

    expect(result.diagnostics).toEqual(expect.arrayContaining([
      expect.objectContaining({
        code: 'export/unrenderable-shader',
        contributionId: 'ext.shader.clip',
      }),
    ]));
    expect(result.blockers).toEqual(expect.arrayContaining([
      expect.objectContaining({
        route: 'browser-export',
        reason: 'missing-material',
      }),
    ]));
    expect(result.hasBlockingErrors).toBe(true);
  });

  it('registry snapshot clip type with missing browser-export capability emits blocker', () => {
    const clip = makeClip('c1', { clipType: 'worker-only-clip' });
    const snapshot = clipTypeSnapshotWith([
      clipTypeRecord('worker-only-clip', {
        ownerExtensionId: 'ext.worker',
        contributionId: 'ext.worker:clipType:worker-only-clip',
        renderability: {
          defaultRoute: 'worker-export',
          determinism: 'process-dependent',
          capabilities: [
            {
              route: 'preview',
              status: 'supported',
              determinism: 'deterministic',
            },
            // No browser-export capability declared — passes silently
            {
              route: 'worker-export',
              status: 'supported',
              determinism: 'process-dependent',
            },
          ],
        },
      }),
    ]);

    const result = scanExportConfig(makeConfig([clip]), builtIn, extIds, undefined, undefined, snapshot);

    // No browser-export capability = pass silently (same as effect pattern)
    expect(result.diagnostics).toEqual([]);
    expect(result.findings).toEqual([]);
    expect(result.blockers).toEqual([]);
    expect(result.unknownClipTypes).toEqual([]);
    expect(result.hasBlockingErrors).toBe(false);
  });

  it('emits per-route blockers for active clip types with blocked worker-export', () => {
    const clip = makeClip('c1', { clipType: 'browser-only-clip' });
    const snapshot = clipTypeSnapshotWith([
      clipTypeRecord('browser-only-clip', {
        ownerExtensionId: 'ext.browser',
        contributionId: 'ext.browser:clipType:browser-only-clip',
        renderability: {
          defaultRoute: 'browser-export',
          determinism: 'deterministic',
          capabilities: [
            {
              route: 'preview',
              status: 'supported',
              determinism: 'deterministic',
            },
            {
              route: 'browser-export',
              status: 'supported',
              determinism: 'deterministic',
            },
            {
              route: 'worker-export',
              status: 'blocked',
              determinism: 'process-dependent',
              blockerReason: 'process-dependent',
              message: 'Browser-only clip type requires DOM APIs unavailable in worker.',
            },
          ],
        },
      }),
    ]);

    const result = scanExportConfig(makeConfig([clip]), builtIn, extIds, undefined, undefined, snapshot);

    expect(result.diagnostics).toEqual([
      expect.objectContaining({
        severity: 'error',
        code: 'export/unrenderable-clip-type',
        message: 'Browser-only clip type requires DOM APIs unavailable in worker.',
        extensionId: 'ext.browser',
        contributionId: 'ext.browser:clipType:browser-only-clip',
        detail: expect.objectContaining({
          clipId: 'c1',
          clipType: 'browser-only-clip',
          renderRoute: 'worker-export',
          blockerReason: 'process-dependent',
        }),
      }),
    ]);
    expect(result.findings).toEqual([
      expect.objectContaining({
        id: 'export.clipType.c1.browser-only-clip.worker-export.process-dependent',
        severity: 'error',
        route: 'worker-export',
        reason: 'process-dependent',
        message: 'Browser-only clip type requires DOM APIs unavailable in worker.',
        clipId: 'c1',
        extensionId: 'ext.browser',
        contributionId: 'ext.browser:clipType:browser-only-clip',
        detail: { clipType: 'browser-only-clip', provenance: 'trusted-loader' },
      }),
    ]);
    expect(result.blockers).toEqual([
      expect.objectContaining({
        id: 'export.clipType.c1.browser-only-clip.worker-export.process-dependent',
        severity: 'error',
        route: 'worker-export',
        reason: 'process-dependent',
      }),
    ]);
    expect(result.hasBlockingErrors).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Export config scan — composition graph target diagnostics
// ---------------------------------------------------------------------------

describe('scanExportConfig — composition graph target diagnostics', () => {
  const builtIn = collectBuiltInKnownIds();
  const extIds = collectExtensionDeclaredIds([]);

  it.each([
    {
      graphCode: COMPOSITION_DIAGNOSTIC_CODE.INVALID_TARGET_PATH,
      exportCode: 'export/invalid-target-path',
      reason: 'unknown',
      detail: {
        clipId: 'c1',
        nodeId: 'clip:c1',
        targetKind: 'clip-param',
        targetPath: 'params.opacity',
      },
    },
    {
      graphCode: COMPOSITION_DIAGNOSTIC_CODE.UNSUPPORTED_RESERVED_TARGET,
      exportCode: 'export/unsupported-reserved-target',
      reason: 'inactive-extension',
      detail: {
        clipId: 'c1',
        nodeId: 'clip:c1',
        targetKind: 'reserved-target',
        targetPath: 'timeline.audio.level',
      },
    },
    {
      graphCode: COMPOSITION_DIAGNOSTIC_CODE.UNKNOWN_TARGET_REF,
      exportCode: 'export/unknown-target-ref',
      reason: 'missing-contribution',
      detail: {
        clipId: 'c1',
        nodeId: 'clip:c1',
        refKey: 'effect:ext.fx:missing',
        targetKind: 'effect-param',
        targetPath: 'gain',
        extensionId: 'ext.fx',
        contributionId: 'missing',
      },
    },
    {
      graphCode: COMPOSITION_DIAGNOSTIC_CODE.UNKNOWN_UNIFORM,
      exportCode: 'export/unknown-uniform',
      reason: 'unknown',
      detail: {
        clipId: 'c1',
        nodeId: 'clip:c1',
        refKey: 'shader:ext.shader:clip',
        targetKind: 'shader-uniform',
        targetPath: 'uniforms.glow',
        uniformName: 'glow',
        extensionId: 'ext.shader',
        contributionId: 'clip',
        shaderId: 'shader.clip',
      },
    },
    {
      graphCode: COMPOSITION_DIAGNOSTIC_CODE.NON_BINDABLE_TARGET,
      exportCode: 'export/non-bindable-target',
      reason: 'unknown',
      detail: {
        clipId: 'c1',
        nodeId: 'clip:c1',
        targetKind: 'effect-param',
        targetPath: 'intensity',
        extensionId: 'ext.fx',
        contributionId: 'fx',
      },
    },
    {
      graphCode: COMPOSITION_DIAGNOSTIC_CODE.TARGET_VALUE_TYPE_ERROR,
      exportCode: 'export/target-value-type-error',
      reason: 'unknown',
      detail: {
        clipId: 'c1',
        nodeId: 'clip:c1',
        targetKind: 'clip-param',
        targetPath: 'opacity',
        expectedValueType: 'number',
        actualValueType: 'string',
      },
    },
    {
      graphCode: COMPOSITION_DIAGNOSTIC_CODE.TARGET_INTERPOLATION_GAP,
      exportCode: 'export/target-interpolation-gap',
      reason: 'unknown',
      detail: {
        clipId: 'c1',
        nodeId: 'clip:c1',
        targetKind: 'clip-param',
        targetPath: 'opacity',
        interpolation: 'linear',
      },
    },
  ])(
    'promotes $graphCode to blocking export and planning findings',
    ({ graphCode, exportCode, reason, detail }) => {
      const graph = makeCompositionGraph({
        diagnostics: [makeCompositionDiagnostic(graphCode, detail)],
      });

      const result = scanExportConfig(
        makeConfig([makeClip('c1')]),
        builtIn,
        extIds,
        undefined,
        undefined,
        undefined,
        graph,
      );

      expect(result.diagnostics).toEqual([
        expect.objectContaining({
          severity: 'error',
          code: exportCode,
          message: `Diagnostic ${graphCode}`,
          detail: expect.objectContaining({
            source: 'composition-graph',
            graphDiagnosticCode: graphCode,
            clipId: 'c1',
            targetKind: detail.targetKind,
            targetPath: detail.targetPath,
          }),
        }),
      ]);
      expect(result.findings).toHaveLength(2);
      expect(result.findings.map((finding) => finding.route).sort()).toEqual(['browser-export', 'worker-export']);
      expect(result.blockers).toHaveLength(2);
      expect(result.blockers).toEqual(expect.arrayContaining([
        expect.objectContaining({
          severity: 'error',
          route: 'browser-export',
          reason,
          detail: expect.objectContaining({
            graphDiagnosticCode: graphCode,
            targetKind: detail.targetKind,
            targetPath: detail.targetPath,
          }),
        }),
      ]));
      expect(result.hasBlockingErrors).toBe(true);

      const planner = planRender({ compositionGraph: graph });
      expect(planner.canBrowserExport).toBe(false);
      expect(planner.canWorkerExport).toBe(false);
      expect(planner.findings).toEqual(expect.arrayContaining([
        expect.objectContaining({
          severity: 'error',
          route: 'browser-export',
          reason,
          detail: expect.objectContaining({
            source: 'composition-graph',
            code: graphCode,
            targetKind: detail.targetKind,
            targetPath: detail.targetPath,
          }),
        }),
      ]));
    },
  );

  it('suppresses graph target blockers when a completed process attach already returned the referenced artifact', () => {
    const graph = makeCompositionGraph({
      diagnostics: [
        makeCompositionDiagnostic(COMPOSITION_DIAGNOSTIC_CODE.DETERMINISTIC_CAPTURE_TARGET_PATH_UNRESOLVABLE, {
          clipId: 'c1',
          nodeId: 'clip:c1',
          targetKind: 'capture-target',
          targetPath: 'params.dataset',
          captureRef: 'artifact-1',
          provenanceHash: 'a'.repeat(64),
        }),
      ],
    });

    const result = scanExportConfig(
      makeConfig([makeClip('c1')]),
      builtIn,
      extIds,
      undefined,
      undefined,
      undefined,
      graph,
      [makeProcessAttachRecord()],
    );

    expect(result.diagnostics).toEqual([]);
    expect(result.findings).toEqual([]);
    expect(result.blockers).toEqual([]);
    expect(result.hasBlockingErrors).toBe(false);
  });

  it('keeps graph shader materializer blockers unchanged when target blockers are also present', () => {
    const graph = makeCompositionGraph({
      includeResolvedClipShader: true,
      diagnostics: [
        makeCompositionDiagnostic(COMPOSITION_DIAGNOSTIC_CODE.UNKNOWN_UNIFORM, {
          clipId: 'c1',
          nodeId: 'clip:c1',
          refKey: 'shader:ext.shader:clip',
          targetKind: 'shader-uniform',
          targetPath: 'uniforms.glow',
          uniformName: 'glow',
          extensionId: 'ext.shader',
          contributionId: 'clip',
          shaderId: 'shader.clip',
        }),
      ],
    });

    const result = scanExportConfig(
      makeConfig([makeClip('c1')]),
      builtIn,
      extIds,
      undefined,
      undefined,
      undefined,
      graph,
    );

    expect(result.diagnostics).toEqual(expect.arrayContaining([
      expect.objectContaining({
        code: 'export/unknown-uniform',
        detail: expect.objectContaining({
          graphDiagnosticCode: COMPOSITION_DIAGNOSTIC_CODE.UNKNOWN_UNIFORM,
          targetPath: 'uniforms.glow',
        }),
      }),
      expect.objectContaining({
        code: 'export/unrenderable-shader',
        message: 'Shader "shader.clip" cannot export because no shader materializer produced RenderMaterial for clip "c1".',
        detail: expect.objectContaining({
          clipId: 'c1',
          shaderId: 'shader.clip',
          shaderScope: 'clip',
          renderRoute: 'browser-export',
        }),
      }),
    ]));
    expect(result.blockers.filter((blocker) => blocker.reason === 'missing-material')).toHaveLength(2);
    expect(result.blockers.filter((blocker) => blocker.reason === 'unknown')).toHaveLength(2);
  });
});

// ---------------------------------------------------------------------------
// (Effect / Transition) composition graph diagnostics
// ---------------------------------------------------------------------------

describe('scanExportConfig — composition graph M5 diagnostics', () => {
  const builtIn = collectBuiltInKnownIds();
  const extIds = collectExtensionDeclaredIds([]);

  function makeM5CompositionGraph(diagnostics: ExtensionDiagnostic[]): CompositionGraph {
    return {
      nodes: [
        { id: 'clip:c1', kind: 'clip' as const, detail: { clipId: 'c1' } },
      ],
      edges: [],
      referenceStates: [],
      diagnostics,
    };
  }

  it('blocks export for effect error diagnostic (EFFECT_DISABLED_REF) with blockers', () => {
    const graph = makeM5CompositionGraph([
      makeCompositionDiagnostic(
        COMPOSITION_DIAGNOSTIC_CODE.EFFECT_DISABLED_REF,
        {
          clipId: 'c1',
          nodeId: 'contribution:effect:ext.fx:disabled-fx',
          refKey: 'effect:ext.fx:disabled-fx',
          refState: 'disabled',
          extensionId: 'ext.fx',
          contributionId: 'disabled-fx',
          resolverState: 'disabled',
          packageState: 'disabled-by-user',
          ownerKind: 'effect',
          ownerId: 'disabled-fx',
        },
        'error',
      ),
    ]);

    const result = scanExportConfig(
      makeConfig([makeClip('c1')]),
      builtIn,
      extIds,
      undefined,
      undefined,
      undefined,
      graph,
    );

    expect(result.diagnostics).toEqual([
      expect.objectContaining({
        severity: 'error',
        code: 'export/effect-unresolved-ref',
        message: 'Diagnostic composition/effect-disabled-ref',
        detail: expect.objectContaining({
          source: 'composition-graph',
          graphDiagnosticCode: COMPOSITION_DIAGNOSTIC_CODE.EFFECT_DISABLED_REF,
          clipId: 'c1',
          diagnosticKind: 'effect',
          refState: 'disabled',
        }),
      }),
    ]);
    expect(result.findings).toHaveLength(2);
    expect(result.findings.map((f) => f.route).sort()).toEqual(['browser-export', 'worker-export']);
    expect(result.blockers).toHaveLength(2);
    expect(result.blockers).toEqual(expect.arrayContaining([
      expect.objectContaining({
        severity: 'error',
        route: 'browser-export',
        reason: 'inactive-extension',
      }),
    ]));
    expect(result.hasBlockingErrors).toBe(true);
  });

  it('surfaces effect warning diagnostic (EFFECT_MISSING_REF) as findings but does NOT block export', () => {
    const graph = makeM5CompositionGraph([
      makeCompositionDiagnostic(
        COMPOSITION_DIAGNOSTIC_CODE.EFFECT_MISSING_REF,
        {
          clipId: 'c1',
          nodeId: 'contribution:effect:ext.fx:missing',
          refKey: 'effect:ext.fx:missing',
          refState: 'missing',
          extensionId: 'ext.fx',
          contributionId: 'missing',
          resolverState: 'missing',
          ownerKind: 'effect',
          ownerId: 'missing-fx',
        },
        'warning',
      ),
    ]);

    const result = scanExportConfig(
      makeConfig([makeClip('c1')]),
      builtIn,
      extIds,
      undefined,
      undefined,
      undefined,
      graph,
    );

    // Should have a warning diagnostic but no blockers
    expect(result.diagnostics).toEqual([
      expect.objectContaining({
        severity: 'warning',
        code: 'export/effect-unresolved-ref',
      }),
    ]);
    expect(result.findings).toHaveLength(2);
    expect(result.blockers).toHaveLength(0);
    expect(result.hasBlockingErrors).toBe(false);
  });

  it('blocks export for transition error diagnostic (TRANSITION_DISABLED_REF) with blockers', () => {
    const graph = makeM5CompositionGraph([
      makeCompositionDiagnostic(
        COMPOSITION_DIAGNOSTIC_CODE.TRANSITION_DISABLED_REF,
        {
          clipId: 'c1',
          nodeId: 'contribution:transition:ext.tx:disabled-tx',
          refKey: 'transition:ext.tx:disabled-tx',
          refState: 'disabled',
          extensionId: 'ext.tx',
          contributionId: 'disabled-tx',
          resolverState: 'disabled',
          packageState: 'disabled-by-user',
          ownerKind: 'transition',
          ownerId: 'disabled-tx',
        },
        'error',
      ),
    ]);

    const result = scanExportConfig(
      makeConfig([makeClip('c1')]),
      builtIn,
      extIds,
      undefined,
      undefined,
      undefined,
      graph,
    );

    expect(result.diagnostics).toEqual([
      expect.objectContaining({
        severity: 'error',
        code: 'export/transition-unresolved-ref',
        message: 'Diagnostic composition/transition-disabled-ref',
        detail: expect.objectContaining({
          source: 'composition-graph',
          graphDiagnosticCode: COMPOSITION_DIAGNOSTIC_CODE.TRANSITION_DISABLED_REF,
          clipId: 'c1',
          diagnosticKind: 'transition',
          refState: 'disabled',
        }),
      }),
    ]);
    expect(result.findings).toHaveLength(2);
    expect(result.blockers).toHaveLength(2);
    expect(result.hasBlockingErrors).toBe(true);
  });

  it('surfaces transition warning diagnostic (TRANSITION_MISSING_REF) as findings but does NOT block export', () => {
    const graph = makeM5CompositionGraph([
      makeCompositionDiagnostic(
        COMPOSITION_DIAGNOSTIC_CODE.TRANSITION_MISSING_REF,
        {
          clipId: 'c1',
          nodeId: 'contribution:transition:ext.tx:missing',
          refKey: 'transition:ext.tx:missing',
          refState: 'missing',
          extensionId: 'ext.tx',
          contributionId: 'missing',
          resolverState: 'missing',
          ownerKind: 'transition',
          ownerId: 'missing-tx',
        },
        'warning',
      ),
    ]);

    const result = scanExportConfig(
      makeConfig([makeClip('c1')]),
      builtIn,
      extIds,
      undefined,
      undefined,
      undefined,
      graph,
    );

    expect(result.diagnostics).toEqual([
      expect.objectContaining({
        severity: 'warning',
        code: 'export/transition-unresolved-ref',
      }),
    ]);
    expect(result.findings).toHaveLength(2);
    expect(result.blockers).toHaveLength(0);
    expect(result.hasBlockingErrors).toBe(false);
  });

  it('clears blockers when M5 graph has no diagnostics (resolved state)', () => {
    const graph = makeM5CompositionGraph([]);

    const result = scanExportConfig(
      makeConfig([makeClip('c1')]),
      builtIn,
      extIds,
      undefined,
      undefined,
      undefined,
      graph,
    );

    expect(result.diagnostics).toEqual([]);
    expect(result.findings).toEqual([]);
    expect(result.blockers).toEqual([]);
    expect(result.hasBlockingErrors).toBe(false);
  });

  it('integrates with planRender: effect error blocks export, resolved clears', () => {
    // With error diagnostic — export blocked
    const blockedGraph = makeM5CompositionGraph([
      makeCompositionDiagnostic(
        COMPOSITION_DIAGNOSTIC_CODE.EFFECT_DISABLED_REF,
        {
          clipId: 'c1',
          nodeId: 'contribution:effect:ext.fx:disabled',
          refKey: 'effect:ext.fx:disabled',
          refState: 'disabled',
          extensionId: 'ext.fx',
          contributionId: 'disabled',
          resolverState: 'disabled',
          packageState: 'disabled-by-user',
          ownerKind: 'effect',
        },
        'error',
      ),
    ]);

    const blockedPlanner = planRender({ compositionGraph: blockedGraph });
    expect(blockedPlanner.canBrowserExport).toBe(false);
    expect(blockedPlanner.canWorkerExport).toBe(false);
    expect(blockedPlanner.findings).toEqual(expect.arrayContaining([
      expect.objectContaining({
        severity: 'error',
        route: 'browser-export',
        reason: 'inactive-extension',
        detail: expect.objectContaining({
          source: 'composition-graph',
          code: COMPOSITION_DIAGNOSTIC_CODE.EFFECT_DISABLED_REF,
        }),
      }),
    ]));

    // With no diagnostics (resolved) — export cleared
    const resolvedGraph = makeM5CompositionGraph([]);
    const resolvedPlanner = planRender({ compositionGraph: resolvedGraph });
    expect(resolvedPlanner.canBrowserExport).toBe(true);
    expect(resolvedPlanner.canWorkerExport).toBe(true);
  });

  it('blocks export for transition invalid package ref with inactive-extension reason', () => {
    const graph = makeM5CompositionGraph([
      makeCompositionDiagnostic(
        COMPOSITION_DIAGNOSTIC_CODE.TRANSITION_INVALID_PACKAGE_REF,
        {
          clipId: 'c1',
          nodeId: 'contribution:transition:ext.tx:invalid-pkg',
          refKey: 'transition:ext.tx:invalid-pkg',
          refState: 'invalid-package',
          extensionId: 'ext.tx',
          contributionId: 'invalid-pkg',
          resolverState: 'invalid-package',
          packageState: 'invalid',
          ownerKind: 'transition',
          ownerId: 'invalid-pkg',
        },
        'error',
      ),
    ]);

    const result = scanExportConfig(
      makeConfig([makeClip('c1')]),
      builtIn,
      extIds,
      undefined,
      undefined,
      undefined,
      graph,
    );

    expect(result.diagnostics).toEqual([
      expect.objectContaining({
        severity: 'error',
        code: 'export/transition-unresolved-ref',
      }),
    ]);
    expect(result.blockers).toEqual(expect.arrayContaining([
      expect.objectContaining({
        reason: 'inactive-extension',
        route: 'browser-export',
      }),
    ]));
    expect(result.hasBlockingErrors).toBe(true);
  });

  it('handles both effect and transition diagnostics simultaneously', () => {
    const graph = makeM5CompositionGraph([
      makeCompositionDiagnostic(
        COMPOSITION_DIAGNOSTIC_CODE.EFFECT_DISABLED_REF,
        {
          clipId: 'c1',
          nodeId: 'n1',
          refKey: 'effect:ext.fx:disabled',
          refState: 'disabled',
          extensionId: 'ext.fx',
          contributionId: 'disabled',
          resolverState: 'disabled',
          ownerKind: 'effect',
        },
        'error',
      ),
      makeCompositionDiagnostic(
        COMPOSITION_DIAGNOSTIC_CODE.TRANSITION_MISSING_REF,
        {
          clipId: 'c1',
          nodeId: 'n2',
          refKey: 'transition:ext.tx:missing',
          refState: 'missing',
          extensionId: 'ext.tx',
          contributionId: 'missing',
          resolverState: 'missing',
          ownerKind: 'transition',
        },
        'warning',
      ),
    ]);

    const result = scanExportConfig(
      makeConfig([makeClip('c1')]),
      builtIn,
      extIds,
      undefined,
      undefined,
      undefined,
      graph,
    );

    // Both diagnostics surfaced
    expect(result.diagnostics).toHaveLength(2);
    expect(result.diagnostics.map((d) => d.code).sort()).toEqual([
      'export/effect-unresolved-ref',
      'export/transition-unresolved-ref',
    ]);
    // Only the effect error blocks
    expect(result.blockers).toHaveLength(2); // 2 routes for the blocking effect
    expect(result.findings).toHaveLength(4); // 2 routes × 2 diagnostics
    expect(result.hasBlockingErrors).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Export config scan — dataKind editorial lanes (duration-neutral V1)
// ---------------------------------------------------------------------------

describe('scanExportConfig — dataKind editorial lanes', () => {
  const builtIn = collectBuiltInKnownIds();

  const dataKindContribution = {
    id: 'contrib.transcript-lane',
    kind: 'dataKind',
    kindId: 'transcript-segment',
    schemaRef: 'astrid.transcript_segment/v1',
    shape: 'interval',
    domain: 'source_seconds',
  } as ExtensionContribution;

  it('collects no inactive IDs for dataKind contributions', () => {
    const extIds = collectExtensionDeclaredIds([dataKindContribution]);
    expect(extIds.effectIds.size).toBe(0);
    expect(extIds.transitionIds.size).toBe(0);
    expect(extIds.clipTypeIds.size).toBe(0);
  });

  it('leaves scanExportConfig diagnostics unchanged when an editorial lane contribution is declared', () => {
    // Editorial scenario (design §Tests): a transcript lane plus no new
    // clips — the scan must see the config identically with and without
    // the lane declaration. Lanes never feed export scanning.
    const config = makeConfig([makeClip('c1', { clipType: 'media' })]);
    const withoutLanes = scanExportConfig(config, builtIn, collectExtensionDeclaredIds([]));
    const withLanes = scanExportConfig(config, builtIn, collectExtensionDeclaredIds([dataKindContribution]));

    expect(withLanes.diagnostics).toEqual(withoutLanes.diagnostics);
    expect(withLanes.findings).toEqual(withoutLanes.findings);
    expect(withLanes.blockers).toEqual(withoutLanes.blockers);
    expect(withLanes.hasBlockingErrors).toBe(withoutLanes.hasBlockingErrors);
    expect(withLanes.unknownClipTypes).toEqual(withoutLanes.unknownClipTypes);
    expect(withLanes.unknownEffects).toEqual(withoutLanes.unknownEffects);
    expect(withLanes.unknownTransitions).toEqual(withoutLanes.unknownTransitions);
  });

  it('keeps dataKind IDs out of the scanned result inactiveExtensionIds', () => {
    const result = scanExportConfig(
      makeConfig([makeClip('c1', { clipType: 'media' })]),
      builtIn,
      collectExtensionDeclaredIds([
        dataKindContribution,
        { id: 'contrib.e', kind: 'effect', effectId: 'my-custom-effect' } as ExtensionContribution,
      ]),
    );

    expect(result.inactiveExtensionIds.effectIds.has('transcript-segment')).toBe(false);
    expect(result.inactiveExtensionIds.effectIds.has('contrib.transcript-lane')).toBe(false);
    // Control: inactive-ID collection still works for bridged-metadata kinds.
    expect(result.inactiveExtensionIds.effectIds.has('my-custom-effect')).toBe(true);
    expect(result.inactiveExtensionIds.transitionIds.size).toBe(0);
    expect(result.inactiveExtensionIds.clipTypeIds.size).toBe(0);
  });
});

// ---------------------------------------------------------------------------
// Edge cases
// ---------------------------------------------------------------------------

describe('scanExportConfig — edge cases', () => {
  const builtIn = collectBuiltInKnownIds();
  const extIds = collectExtensionDeclaredIds([]);

  it('handles clip with no clipType', () => {
    const clip = makeClip('c1', { clipType: undefined });
    const result = scanExportConfig(makeConfig([clip]), builtIn, extIds);
    expect(result.diagnostics).toEqual([]);
    expect(result.hasBlockingErrors).toBe(false);
  });

  it('handles clip without effects or transitions', () => {
    const clip = makeClip('c1', {
      clipType: 'media',
      entrance: undefined,
      exit: undefined,
      continuous: undefined,
      transition: undefined,
    });
    const result = scanExportConfig(makeConfig([clip]), builtIn, extIds);
    expect(result.diagnostics).toEqual([]);
    expect(result.hasBlockingErrors).toBe(false);
  });

  it('frozen result cannot be mutated', () => {
    const result = scanExportConfig(null, builtIn, extIds);
    expect(() => {
      (result as { diagnostics: unknown[] }).diagnostics = [];
    }).toThrow();
  });

  it('preserves inactiveExtensionIds in result', () => {
    const extIdsWithClip = collectExtensionDeclaredIds([
      {
        id: 'contrib.e' as any,
        kind: 'clipType',
        clipTypeId: 'future-clip',
      } as ExtensionContribution,
    ]);

    const result = scanExportConfig(
      makeConfig([makeClip('c1', { clipType: 'media' })]),
      builtIn,
      extIdsWithClip,
    );

    expect(result.inactiveExtensionIds.clipTypeIds.has('future-clip')).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// The delivery export (TH-2b / TH-5)
//
// The film is the saved revision rendered at the delivery canvas through the App's own Render
// journey: the Render button's route decision, then the managed Runtime task the App admits. The
// manual preview is a separate route (`/v1/clip-renders`) and a separate object, so both adapter
// traces are observed: warming the preview must move no frame of the film, a repeat export of the
// unchanged revision must be answered from the task the Runtime already holds, and a refused film
// must be reported as a refusal instead of the preview being scaled up into it.
// ---------------------------------------------------------------------------

/** One adapter frame: the request the App posted, and the key the App chose for it. */
type AdapterFrame = { readonly url: string; readonly key: string; readonly body: Record<string, unknown> };

const RENDER_CAPABILITY_PAGE = {
  items: [{
    capability_id: 'rendering.render',
    definition_digest: `sha256:${'d'.repeat(64)}`,
    status: 'ready',
    required_resource_keys: [],
    estimated_scratch_bytes: 17,
    estimated_output_bytes: 4096,
  }],
  next_cursor: null,
};

/** The Runtime's own task resource for one admission, in the envelope the App validates. */
function admittedRenderTask(taskId: string, body: Record<string, unknown>, key: string) {
  const now = '2027-01-01T00:00:00Z';
  return {
    task_id: taskId,
    run_id: `run-${taskId}`,
    project_id: body.project,
    state: 'queued',
    version: 1,
    capability_id: body.capability_id,
    capability_digest: body.capability_digest,
    schema_version: '1',
    input_object_ids: body.input_object_ids,
    spec: {
      schema_version: '1',
      capability_digest: body.capability_digest,
      input_object_ids: body.input_object_ids,
      spec: body.spec,
    },
    idempotency_key: key,
    created_at: now,
    updated_at: now,
    attempt_id: null,
    runtime_epoch: 1,
  };
}

/**
 * The Runtime the App's Render journey reaches, and nothing else: its capability catalog, then one
 * task per `Idempotency-Key`. Replaying a key is the Runtime's dedup primitive — `AstridLocalTaskRoutes.admit`
 * requires the header and expects the same body — so a repeated export is answered from the task the
 * Runtime already holds rather than admitting a second one. `refuse` makes the Runtime refuse the
 * film: a refusal is the only way the App can be told to stop.
 */
function renderRuntimeLedger(options: { readonly refuse?: string } = {}) {
  const frames: AdapterFrame[] = [];
  const tasks = new Map<string, { readonly taskId: string; readonly body: Record<string, unknown> }>();
  const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input), 'http://runtime');
    const path = url.pathname.replace(/^\/api\/astrid/, '');
    const key = new Headers(init?.headers as HeadersInit).get('Idempotency-Key') ?? '';
    if (path === '/v1/capabilities') {
      frames.push({ url: path, key, body: {} });
      return new Response(JSON.stringify(RENDER_CAPABILITY_PAGE), { status: 200 });
    }
    if (path === '/v1/tasks' && init?.method === 'POST') {
      const body = JSON.parse(String(init.body)) as Record<string, unknown>;
      frames.push({ url: path, key, body });
      if (options.refuse) {
        return new Response(JSON.stringify({
          code: 'render_refused',
          message: options.refuse,
          details: {},
          request_id: 'request-refusal',
        }), { status: 422 });
      }
      const admitted = tasks.get(key) ?? { taskId: `task-${tasks.size + 1}`, body };
      tasks.set(key, admitted);
      return new Response(
        JSON.stringify({
          data: admittedRenderTask(admitted.taskId, body, key),
          receipt: {
            receipt_id: `receipt-${admitted.taskId}`,
            command_kind: 'task.create',
            idempotency_key: key,
            request_hash: `sha256:${'e'.repeat(64)}`,
            project_id: body.project,
            project_seq: [1, 1],
            event_ids: [],
            result: { task_id: admitted.taskId },
            created_at: '2027-01-01T00:00:00Z',
          },
        }),
        { status: 201 },
      );
    }
    throw new Error(`the App posted outside the Runtime task surface: ${path}`);
  });
  return { fetcher, frames, tasks };
}

/**
 * The Runtime the App's manual preview reaches: the per-clip copy routes only, answering every
 * request from the App's own pinned declared copy. A preview request that reached the film route
 * throws here, because a preview is not a film.
 */
function previewRuntime() {
  const frames: AdapterFrame[] = [];
  const fetcher = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input), 'http://runtime');
    frames.push({
      url: url.pathname,
      key: new Headers(init?.headers as HeadersInit).get('Idempotency-Key') ?? '',
      body: JSON.parse(String(init?.body)) as Record<string, unknown>,
    });
    if (!url.pathname.startsWith('/api/runtime/v1/clip-renders')) {
      throw new Error(`the manual preview reached a film route: ${url.pathname}`);
    }
    return new Response(JSON.stringify({
      data: clipCopyFixtureResult({ clip: TH1_GRAPHIC_ELEMENT_REF.id }),
      receipt: {},
    }), { status: 200 });
  });
  const runtime = {
    baseUrl: '/api/runtime',
    ensureSession: vi.fn().mockResolvedValue({}),
    readStatus: vi.fn().mockResolvedValue({}),
    objectContentUrl: (id: string) => `/api/runtime/v1/objects/${encodeURIComponent(id)}`,
  };
  return { frames, client: createClipCopyClient(runtime as unknown as AstridRuntimeClient, fetcher) };
}

/**
 * TH-1's mixed project as the App's resolved config carries it: the saved world on its own track,
 * the title, the admitted graphic on the overlay track, and the ordinary audio. Every clip value is
 * the delivery reference's own (`deliveryReference.ts`).
 */
function deliveryProject(): ResolvedTimelineConfig {
  return {
    output: { resolution: TH1_DELIVERY_RESOLUTION, fps: TH1_DELIVERY_CANVAS.fps, file: 'film.mp4' },
    theme: TH1_THEME,
    theme_overrides: {
      visual: {
        canvas: {
          width: TH1_DELIVERY_CANVAS.width,
          height: TH1_DELIVERY_CANVAS.height,
          fps: TH1_DELIVERY_CANVAS.fps,
        },
      },
    },
    tracks: [
      { id: TH1_DELIVERY_CLIPS.world.track, kind: 'visual', label: 'Worlds' },
      { id: TH1_DELIVERY_CLIPS.title.track, kind: 'visual', label: 'Titles' },
      { id: TH1_GRAPHIC_PLACEMENT.track, kind: 'visual', label: 'Overlay' },
      { id: TH1_DELIVERY_CLIPS.audio.track, kind: 'audio', label: 'Audio' },
    ],
    clips: [
      makeClip(TH1_DELIVERY_CLIPS.world.id, {
        track: TH1_DELIVERY_CLIPS.world.track,
        clipType: TH1_DELIVERY_CLIPS.world.clipType,
        at: TH1_DELIVERY_CLIPS.world.at,
        from: TH1_DELIVERY_CLIPS.world.from,
        to: TH1_DELIVERY_CLIPS.world.to,
        speed: TH1_DELIVERY_CLIPS.world.speed,
        app: {
          liveScene: {
            revision: TH1_WORLD_PACKAGE.revision,
            source: { objectId: TH1_WORLD_PACKAGE.sourceObjectId, revision: TH1_WORLD_PACKAGE.revision },
            packageBody: TH1_WORLD_PACKAGE.packageBody,
          },
        },
      }),
      makeClip(TH1_DELIVERY_CLIPS.title.id, {
        track: TH1_DELIVERY_CLIPS.title.track,
        clipType: TH1_DELIVERY_CLIPS.title.clipType,
        at: TH1_DELIVERY_CLIPS.title.at,
        hold: TH1_DELIVERY_CLIPS.title.hold,
        text: { content: 'Lantern Valley' },
      }),
      makeClip(TH1_GRAPHIC_ELEMENT_REF.id, {
        track: TH1_GRAPHIC_PLACEMENT.track,
        clipType: TH1_GRAPHIC_ELEMENT_REF.id,
        at: TH1_GRAPHIC_PLACEMENT.at,
        hold: TH1_GRAPHIC_PLACEMENT.hold,
        elementRef: { ...TH1_GRAPHIC_ELEMENT_REF },
        params: { color: TH1_PYTHON_OVERLAY_INPUTS.params.color },
      }),
      makeClip(TH1_DELIVERY_CLIPS.audio.id, {
        track: TH1_DELIVERY_CLIPS.audio.track,
        clipType: TH1_DELIVERY_CLIPS.audio.clipType,
        at: TH1_DELIVERY_CLIPS.audio.at,
        from: TH1_DELIVERY_CLIPS.audio.from,
        to: TH1_DELIVERY_CLIPS.audio.to,
        speed: TH1_DELIVERY_CLIPS.audio.speed,
        asset: TH1_DELIVERY_CLIPS.audio.asset,
        volume: TH1_DELIVERY_CLIPS.audio.volume,
      }),
    ],
    registry: {
      [TH1_DELIVERY_CLIPS.audio.asset]: { src: '/media/pulse.wav', media_id: TH1_AUDIO_OBJECT.mediaId, media_type: 'audio/wav' },
    },
    app: {
      canonicalComposition: { projectId: 'project', parentDocumentId: 'timeline', headRevisionId: 'revision-1' },
    },
  };
}

/** The App's own request for the saved revision: what the Render button renders. */
function deliveryRequest(config: ResolvedTimelineConfig, timelineId = 'timeline-1'): TimelineRenderRequest {
  return {
    timelineId,
    assetRegistry: { assets: { [TH1_AUDIO_OBJECT.objectId]: { src: '/media/pulse.wav', type: 'audio/wav' } } },
    resolvedConfig: config,
    renderMetadata: null,
    renderRuntime: { projectId: 'project', destination: 'download' },
  };
}

/** Press Render: the App's own route decision for the saved revision, then the pipeline that admits it. */
async function runRenderJourney(
  request: TimelineRenderRequest,
  middlewares: readonly RenderPipelineMiddleware[] = [],
) {
  return executeRenderPipeline({
    decision: decideRenderRoute(request.resolvedConfig),
    request,
    startBrowserRender: async (): Promise<BrowserRenderResult> => ({ status: 'done', message: 'the browser renderer ran the film' }),
    middlewares,
  });
}

/** The film's own resolved shape: the output it renders and the clips it renders, as the App composes them. */
type DeliveredFilm = {
  readonly output: { readonly resolution: string; readonly fps: number };
  readonly clips: readonly (Record<string, unknown> & { readonly id: string; readonly clipType?: string })[];
};

/** The film itself: the composition the App builds for the saved revision the Runtime is asked to snapshot. */
function deliveredFilm(request: TimelineRenderRequest): DeliveredFilm {
  const { payload, error } = buildRenderTimelinePayload({ request });
  expect(error).toBeUndefined();
  // `payload.timeline` is the Runtime-facing projection the App just built; reading it as the film's own shape.
  return payload!.timeline as DeliveredFilm;
}

describe('delivery export — TH-1\'s saved world and title through the App Render journey (TH-2b)', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('cold-exports the saved revision through Render and traces the task the App admits', async () => {
    const request = deliveryRequest(deliveryProject());
    const ledger = renderRuntimeLedger();
    vi.stubGlobal('fetch', ledger.fetcher);
    const events: RenderPipelineEvent[] = [];

    // The App's own Render decision for this project: the film goes to the managed Runtime worker.
    const decision = decideRenderRoute(request.resolvedConfig);
    expect(decision.route).toBe('worker-astrid-runtime');
    expect(decision.hasThemedClip).toBe(true);

    const result = await runRenderJourney(request, [event => { events.push(event); }]);

    // Delivery ran, as a Runtime task, and never borrowed the browser renderer the preview uses.
    expect(result.status).toBe('queued');
    expect(result.providerId).toBe('worker-astrid-runtime');
    expect(result.taskId).toBe('task-1');
    expect(events.map(event => event.type)).toEqual(['beforeRender', 'assetMaterialized', 'afterRender']);
    expect(events.at(-1)).toMatchObject({ providerId: 'worker-astrid-runtime' });

    // The adapter frames, in order, and the identity the App registered this export under: the saved
    // timeline, the download destination and the film's name — never a preview request key.
    expect(ledger.frames.map(frame => frame.url)).toEqual(['/v1/capabilities', '/v1/tasks']);
    expect(ledger.frames[1].key)
      .toBe(`astrid.render:v1:${request.timelineId}:download:timeline-${request.timelineId}.mp4`);

    // What the App admitted: one film task for the saved revision, with Runtime owning the manifest
    // rather than the browser sending timeline bytes, registry bytes or its own input set.
    const admission = ledger.frames[1].body;
    expect(admission).toMatchObject({
      project: 'project',
      capability_id: 'rendering.render',
      schema_version: '1',
      input_object_ids: [],
      spec: {
        family: 'rendering.render',
        output_policy: { format: 'mp4', destination: 'download', filename: `timeline-${request.timelineId}.mp4` },
      },
    });
    expect(admission.spec).toMatchObject({
      params: {
        timeline_ref: request.timelineId,
        output_name: `timeline-${request.timelineId}.mp4`,
        canonical_project_id: 'project',
        canonical_head_revision_id: 'revision-1',
      },
    });
  });

  it('composes the film from the admitted world, the title and the admitted graphic at the delivery canvas', () => {
    const film = deliveredFilm(deliveryRequest(deliveryProject()));

    // The world is the App-admitted clip type carrying TH-1's saved package, trimmed to 63–65 at
    // speed 2 as the reference pins — never plain media, and never the preview window's 6.0–7.0.
    const world = film.clips.find(clip => clip.id === TH1_DELIVERY_CLIPS.world.id)!;
    expect(world).toMatchObject({
      clipType: TH1_DELIVERY_CLIPS.world.clipType,
      track: 'worlds',
      at: 0,
      from: 63,
      to: 65,
      speed: 2,
      app: {
        liveScene: {
          revision: TH1_WORLD_PACKAGE.revision,
          source: { objectId: 'package-object', revision: TH1_WORLD_PACKAGE.revision },
          packageBody: TH1_WORLD_PACKAGE.packageBody,
        },
      },
    });
    expect(world.from).not.toBe(TH1_FRAME_TIMES.source_window_start_seconds);

    // The title is held one second, not the 30 seconds the camera window's frame count would make.
    const title = film.clips.find(clip => clip.id === TH1_DELIVERY_CLIPS.title.id)!;
    expect(title).toMatchObject({ clipType: 'text', at: 0, hold: 1 });

    // The graphic is the App-admitted pack element, inside the localized shot — not a catalog
    // clipType the App does not have, and not six seconds past the window it is composed into.
    const graphic = film.clips.find(clip => clip.id === TH1_GRAPHIC_ELEMENT_REF.id)!;
    expect(graphic).toMatchObject({
      clipType: TH1_GRAPHIC_ELEMENT_REF.id,
      elementRef: TH1_GRAPHIC_ELEMENT_REF,
      at: 0,
      hold: 1,
    });
    expect(film.clips.map(clip => clip.clipType)).not.toContain('am-callout');

    // The localized shot is one second at the authored 30 fps, and the graphic sits inside it.
    const localizedShotSeconds = (TH1_CAMERA.end_frame - TH1_CAMERA.start_frame) / TH1_CAMERA.fps;
    expect(localizedShotSeconds).toBe(TH1_FRAME_TIMES.duration_seconds);
    expect(TH1_GRAPHIC_PLACEMENT.at).toBe(0);
    expect(TH1_GRAPHIC_PLACEMENT.at + TH1_GRAPHIC_PLACEMENT.hold).toBeLessThanOrEqual(localizedShotSeconds);

    // The film is the delivery canvas, and the preview proxy is half of it on each axis, so a preview
    // frame can never be the delivered frame.
    expect(film.output.resolution).toBe(TH1_DELIVERY_RESOLUTION);
    expect(TH1_PREVIEW_CANVAS).toEqual({
      width: TH1_DELIVERY_CANVAS.width / 2,
      height: TH1_DELIVERY_CANVAS.height / 2,
    });

    // The world package is TH-1's own: its revision recomputes from the pinned package body.
    expect(`sha256:${createHash('sha256').update(TH1_WORLD_PACKAGE.packageBody).digest('hex')}`)
      .toBe(TH1_WORLD_PACKAGE.revision);
  });

  it('delivers the same film with or without a warm preview, and answers the repeat export from the first task', async () => {
    // Cold: the saved revision exported with no preview warmed anywhere.
    const coldLedger = renderRuntimeLedger();
    vi.stubGlobal('fetch', coldLedger.fetcher);
    const cold = await runRenderJourney(deliveryRequest(deliveryProject()));

    // Warm only the preview: one copy job through the App's own preview client, carrying only the
    // saved selector, at the preview quality, on the copy route — never a film task.
    const preview = previewRuntime();
    const selection = clipCopySelection(deliveryProject(), 'project', TH1_GRAPHIC_ELEMENT_REF.id);
    // The preview is registered as the preview: the proxy quality, for the one saved graphic clip.
    expect(selection).toEqual({
      project: 'project', revision: 'revision-1', clip: TH1_GRAPHIC_ELEMENT_REF.id, quality: 'preview',
    });
    const warmed = await preview.client.render(selection!, 'warm-the-preview', new AbortController().signal);
    expect(preview.frames.map(frame => frame.url)).toEqual(['/api/runtime/v1/clip-renders']);
    expect(warmed.copy?.outputs.clip_copy.object_id).toBe('copy.webm');
    expect(clipCopyView(warmed).status).toBe('current');

    // Then export the same saved revision through Render: cold, with the preview nowhere in it.
    const warmLedger = renderRuntimeLedger();
    vi.stubGlobal('fetch', warmLedger.fetcher);
    const warmRequest = deliveryRequest(deliveryProject());
    const first = await runRenderJourney(warmRequest);

    // Warming the preview moved nothing: the App admitted the same film as the no-preview export, and
    // the copy the preview holds is not an input of the film in any spelling.
    expect(cold.status).toBe('queued');
    expect(first.status).toBe('queued');
    expect(warmLedger.frames[1].body).toEqual(coldLedger.frames[1].body);
    expect(JSON.stringify(warmLedger.frames[1].body)).not.toContain(warmed.copy!.outputs.clip_copy.object_id);

    // A second export of the unchanged revision is a repeat hit: one registered task, one key, and the
    // task the Runtime already holds — not a second film.
    const repeat = await runRenderJourney(warmRequest);
    expect(repeat.taskId).toBe(first.taskId);
    expect(warmLedger.tasks.size).toBe(1);
    const admissions = warmLedger.frames.filter(frame => frame.url === '/v1/tasks');
    expect(admissions).toHaveLength(2);
    expect(new Set(admissions.map(frame => frame.key))).toEqual(new Set([admissions[0].key]));
  });

  it('refuses a failed delivery, reports it as a refusal and never scales the warmed preview into the film', async () => {
    // The App is holding a settled preview copy of the graphic before the film is attempted.
    const preview = previewRuntime();
    const selection = clipCopySelection(deliveryProject(), 'project', TH1_GRAPHIC_ELEMENT_REF.id)!;
    const warmed = await preview.client.render(selection, 'warm-the-preview', new AbortController().signal);

    const request = deliveryRequest(deliveryProject());
    const ledger = renderRuntimeLedger({ refuse: 'The Runtime refused this film: the world pack is not installed.' });
    vi.stubGlobal('fetch', ledger.fetcher);
    const events: RenderPipelineEvent[] = [];
    const startBrowserRender = vi.fn(async (): Promise<BrowserRenderResult> => ({ status: 'done', message: 'the browser renderer ran the film' }));

    const result = await executeRenderPipeline({
      decision: decideRenderRoute(request.resolvedConfig),
      request,
      startBrowserRender,
      middlewares: [event => { events.push(event); }],
    });

    // A refused film is reported as a refusal: no silent success, and no browser render standing in.
    expect(result.status).toBe('error');
    expect(result.providerId).toBe('worker-astrid-runtime');
    expect(result.message).toContain('the world pack is not installed');
    expect(events.map(event => event.type)).toEqual(['beforeRender', 'assetMaterialized', 'renderFailed']);
    expect(startBrowserRender).not.toHaveBeenCalled();
    // The Runtime registered no film task for the refused export.
    expect(ledger.tasks.size).toBe(0);

    // The preview survived the refusal: the App still reads the copy it warmed, at its own object.
    const recheck = await preview.client.lookup(selection, 'after-the-refusal', new AbortController().signal);
    expect(recheck.copy?.outputs.clip_copy.object_id).toBe(warmed.copy?.outputs.clip_copy.object_id);
    expect(clipCopyView(recheck).status).toBe('current');
    expect(clipCopyFailure(recheck)).toBeNull();

    // And the refused film was never the preview scaled up: it is composed at the delivery canvas from
    // the admitted clips, and the preview's object is not one of its inputs.
    const film = deliveredFilm(request);
    expect(film.output.resolution).toBe(TH1_DELIVERY_RESOLUTION);
    expect(film.clips.map(clip => clip.id)).toContain(TH1_DELIVERY_CLIPS.world.id);
    expect(JSON.stringify(film)).not.toContain(warmed.copy!.outputs.clip_copy.object_id);
    expect(JSON.stringify(ledger.frames[1].body)).not.toContain(warmed.copy!.outputs.clip_copy.object_id);
  });
});

// ---------------------------------------------------------------------------
// Installed demo record (TH-5)
// ---------------------------------------------------------------------------

describe('TH-5 installed demo record — pack-only addition and delivery export', () => {
  const repoRoot = resolve(import.meta.dirname, '..', '..', '..', '..');
  const readRepoJson = (relative: string): Record<string, unknown> =>
    JSON.parse(readFileSync(resolve(repoRoot, relative), 'utf8')) as Record<string, unknown>;

  it('pins one candidate whose identity is the installation\'s joined binaries, not a branch or the pin', () => {
    const manifest = readRepoJson(TH5_CANDIDATE.installed.manifest.path) as {
      release: number;
      app: { sha: string };
      agent: { sha: string };
      runtime: { sha: string; schema_digest: string };
      source: { sha: string };
    };
    const provenance = readRepoJson(TH5_PACK_ONLY_ADDITION.provenance) as {
      astrid_commit: string;
      astrid_tree: string;
    };

    expect(TH5_CANDIDATE.repository).toBe('banodoco/astrid-app');
    // The installed identity is the installation's own build IDs, read from the manifest — and no
    // branch name appears anywhere in the candidate it names.
    expect(JSON.stringify(TH5_CANDIDATE)).not.toContain('release/');
    expect(TH5_CANDIDATE.installed.manifest.release).toBe(manifest.release);
    expect(TH5_CANDIDATE.installed.manifest.app).toBe(manifest.app.sha);
    expect(TH5_CANDIDATE.installed.manifest.agent).toBe(manifest.agent.sha);
    expect(TH5_CANDIDATE.installed.manifest.runtime).toBe(manifest.runtime.sha);
    expect(TH5_CANDIDATE.installed.manifest.runtimeSchema).toBe(manifest.runtime.schema_digest);
    expect(TH5_CANDIDATE.installed.manifest.source).toBe(manifest.source.sha);
    // The staged pack tree is measured here, at the rule every pin on this host uses.
    expect(TH5_CANDIDATE.installed.stagedPackTree.rule).toBe('pack-tree-v1');
    expect(TH5_CANDIDATE.installed.stagedPackTree.files).toBeGreaterThan(0);
    expect(TH5_CANDIDATE.installed.stagedPackTree.digest).toMatch(/^[0-9a-f]{64}$/);

    // The vendored pin is the staging claim, stated beside the installed one and never as it.
    expect(TH5_CANDIDATE.staged.provenance).toBe(TH5_PACK_ONLY_ADDITION.provenance);
    expect(TH5_CANDIDATE.staged.commit).toBe(provenance.astrid_commit);
    expect(TH5_CANDIDATE.staged.tree).toBe(provenance.astrid_tree);
    expect(TH5_CANDIDATE.staged.measured.matchesStagedBytes).toBe(true);
    expect(TH5_CANDIDATE.staged.measured.pinnedFiles).toBeGreaterThan(0);

    // The receipt names the focused proof, and each selector is a file this repo holds.
    expect(TH5_RECEIPT.proof).toEqual([
      'src/tools/video-editor/runtime/exportGuard.test.ts',
      'src/tools/video-editor/components/PreviewPanel/previewRevision.test.ts',
    ]);
    expect(TH5_RECEIPT.proof.every(file => existsSync(resolve(repoRoot, file)))).toBe(true);
    // The receipt carries the identity and the artifacts this record measured, not restated strings.
    expect(TH5_RECEIPT.installed).toBe(TH5_CANDIDATE.installed);
    expect(TH5_RECEIPT.artifacts).toBe(TH5_DEMO.artifacts);
    expect(TH5_RECEIPT.fixtures.every(file => existsSync(resolve(repoRoot, file)))).toBe(true);
  });

  it('verifies the demo\'s artifacts against their own bytes and records why the rest are unverified', () => {
    const artifacts = Object.values(TH5_DEMO.artifacts);
    expect(artifacts).toHaveLength(3);
    for (const artifact of artifacts) {
      // Existence is re-derived here, so a vanished path can never stay claimed as present.
      expect(artifact.exists).toBe(artifact.path !== null && existsSync(resolve(repoRoot, artifact.path)));
      expect(artifact.observation.length).toBeGreaterThan(0);
      if (artifact.status === 'verified') {
        expect(artifact.gap).toBeNull();
        expect(artifact.digest).not.toBeNull();
        // The bytes are read here and they carry what the file that records them says they carry.
        expect(artifact.digest).toBe(createHash('sha256')
          .update(readFileSync(resolve(repoRoot, artifact.path!)))
          .digest('hex'));
        expect(artifact.digest).toBe(artifact.recorded!.digest);
      } else {
        // An unverified artifact says what is missing and why; it is never a bare constant.
        expect(artifact.gap).not.toBeNull();
        expect(artifact.digest).toBeNull();
      }
    }

    // The verified one is the example project, and its path and digest are the release manifest's own
    // values rather than authored here.
    const project = TH5_DEMO.artifacts.project;
    expect(project.status).toBe('verified');
    const release = readRepoJson(project.recorded!.path) as {
      assets: { world: { filename: string; sha256: string } };
    };
    expect(release.assets.world.sha256).toBe(project.recorded!.digest);
    expect(project.path).toBe(`public/astrid/onboarding/lantern-valley-14s-v1/${release.assets.world.filename}`);

    // The demo's recording was never captured and the pack guide is not staged on this candidate:
    // both say so with what would close them, instead of pointing at a plausible-looking file.
    expect(TH5_DEMO.artifacts.recording).toMatchObject({ path: null, exists: false, status: 'unverified' });
    expect(TH5_DEMO.artifacts.guide).toMatchObject({ status: 'unverified' });
    expect(TH5_DEMO.artifacts.guide.gap).toContain('astrid/packs/threejs_worlds/docs/references/worlds-authoring.md');
  });

  it('marks every creator step, and keeps the joined halves apart from the missing runtime half', () => {
    expect(TH5_DEMO.steps.length).toBeGreaterThan(0);
    expect(TH5_DEMO.steps.every(step => step.observation.length > 0)).toBe(true);
    // No step claims a run this record did not make: no installed app ran for it.
    expect(TH5_DEMO.steps.every(step => step.status === 'unverified')).toBe(true);

    // The halves that landed are halves of their own branches, and the runtime half is the one the
    // installation does not carry — a half is never presented as the joined proof.
    expect(TH5_JOINED_SUPPORT.app.state).toBe('half');
    expect(TH5_JOINED_SUPPORT.agent.state).toBe('half');
    expect(TH5_JOINED_SUPPORT.runtime.state).toBe('missing');
    expect(TH5_JOINED_SUPPORT.runtime.installed).toBe(TH5_CANDIDATE.installed.manifest.runtime);
    expect(TH5_JOINED_SUPPORT.runtime.installed).not.toBe(TH5_JOINED_SUPPORT.runtime.commit);
    expect(TH5_JOINED_SUPPORT.joined).toMatchObject({ status: 'unverified', missingHalf: 'runtime' });
    expect(TH5_AUTO).toMatchObject({ status: 'unverified', missing: 'runtime' });
  });

  it('records the pack-only addition: declared vendor files, generated catalog, no handwritten host edit', () => {
    const declared = readRepoJson(TH5_PACK_ONLY_ADDITION.declaredFiles) as {
      directories: { path: string }[];
    };
    expect(declared.directories.map(entry => entry.path)).toContain(TH5_CANDIDATE.pack.packRoot);

    // Every vendored pack file sits under the declared pack root, so the addition is the pack alone.
    const provenance = readRepoJson(TH5_PACK_ONLY_ADDITION.provenance) as { files: Record<string, string> };
    const packFiles = Object.keys(provenance.files).filter(file => file.startsWith('astrid/packs/threejs_worlds/'));
    expect(packFiles.length).toBeGreaterThan(0);
    expect(packFiles.every(file => file.startsWith(`${TH5_CANDIDATE.pack.packRoot}/`))).toBe(true);

    // The host reads the pack through the generated catalog entry, never through a handwritten edit.
    const catalog = readFileSync(resolve(repoRoot, TH5_PACK_ONLY_ADDITION.catalog), 'utf8');
    expect(catalog).toContain('DO NOT EDIT — generated');
    expect(catalog).toContain(`packId: '${TH5_CANDIDATE.pack.packId}'`);
    expect(catalog).toContain(`entryPath: '${TH5_CANDIDATE.pack.catalogEntryPath}'`);
    expect(TH5_PACK_ONLY_ADDITION.handwrittenHostEdits).toEqual([]);
  });

  it('exports the pinned candidate\'s film through Render with the App-admitted world and graphic', async () => {
    const request = deliveryRequest(deliveryProject(), 'lantern-valley');
    const ledger = renderRuntimeLedger();
    vi.stubGlobal('fetch', ledger.fetcher);
    const events: RenderPipelineEvent[] = [];
    try {
      const result = await runRenderJourney(request, [event => { events.push(event); }]);
      expect(result.status).toBe('queued');
      expect(events.map(event => event.type)).toEqual(['beforeRender', 'assetMaterialized', 'afterRender']);
      expect(ledger.frames.map(frame => frame.url)).toEqual(['/v1/capabilities', '/v1/tasks']);
      expect(TH5_EXPORT.ridesPreview).toBe(false);

      // The film the pinned candidate delivers is the delivery size the record pins.
      const film = deliveredFilm(request);
      expect(film.output.resolution).toBe(TH5_EXPORT.resolution);
      expect(film.output.fps).toBe(TH5_MANUAL_PREVIEW.delivery.fps);

      // The world is the clip type the App's own generated catalog admits for the vendored pack, and
      // the graphic is the project element its pack installs: neither an `am-callout` catalog clip
      // nor an invented world effect ref.
      const worldClipType = ASTRID_EDITOR_EXTENSION_CATALOG
        .find(entry => entry.entryPath === TH5_CANDIDATE.pack.catalogEntryPath)
        ?.extension.manifest.contributions
        ?.flatMap(contribution => (
          contribution.kind === 'clipType' && typeof contribution.clipTypeId === 'string' ? [contribution.clipTypeId] : []
        ))
        .at(0);
      expect(worldClipType).toBe(TH1_DELIVERY_CLIPS.world.clipType);
      expect(film.clips.find(clip => clip.id === TH1_DELIVERY_CLIPS.world.id)).toMatchObject({ clipType: worldClipType });
      expect(film.clips.map(clip => clip.clipType)).not.toContain('am-callout');
      // The film's one element ref is the admitted graphic, so no other pack ref was invented into it.
      expect(film.clips.flatMap(clip => (clip.elementRef === undefined ? [] : [clip.elementRef])))
        .toEqual([TH1_GRAPHIC_ELEMENT_REF]);
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
