// @vitest-environment jsdom

import type { FC, PropsWithChildren } from 'react';
import * as composition from '@banodoco/timeline-composition';
import { useEffect } from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  createTransitionRegistry,
  TransitionRegistryProvider,
  useTransitionRegistryContext,
  type TransitionRegistryRecord,
} from '@/tools/video-editor/transitions/registry/index.ts';
import { VisualClip, VisualClipSequence } from '@/tools/video-editor/compositions/VisualClip.tsx';
import type { ResolvedTimelineClip, TrackDefinition } from '@/tools/video-editor/types/index.ts';
import type { RenderMaterialRef } from '@astrid/editor-sdk';
import type { ShaderEffectRegistryRecord, ShaderEffectRegistrySnapshot } from '@/tools/video-editor/shaders/registry/types.ts';

afterEach(() => vi.restoreAllMocks());

// ---------------------------------------------------------------------------
// Remotion mocks (mirrors ClipEffectsSnapshot.test.tsx)
// ---------------------------------------------------------------------------

let currentFrame = 0;
let currentEnvironment = {
  isRendering: false,
  isClientSideRendering: false,
};

const previewSurfaceInstances: Array<{
  input: Record<string, unknown>;
  surface: {
    canvas: HTMLCanvasElement;
    setUniformValues: ReturnType<typeof vi.fn>;
    setTextureValues: ReturnType<typeof vi.fn>;
    resize: ReturnType<typeof vi.fn>;
    renderFrame: ReturnType<typeof vi.fn>;
    dispose: ReturnType<typeof vi.fn>;
  };
}> = [];

vi.mock('remotion', async () => ({
  AbsoluteFill: ({ children, style, ...props }: PropsWithChildren<Record<string, unknown>>) => (
    <div data-testid="absolute-fill" data-style={JSON.stringify(style)} {...props}>{children}</div>
  ),
  Img: ({ src, ...props }: Record<string, unknown>) => (
    <div data-testid="image-asset" data-src={String(src)} {...props} />
  ),
  Sequence: ({ children, ...props }: PropsWithChildren<Record<string, unknown>>) => (
    <div data-testid="sequence" {...props}>{children}</div>
  ),
  Internals: {useTimelinePosition: () => 0},
  interpolate: () => 0.5,
  useCurrentFrame: () => currentFrame,
  useRemotionEnvironment: () => currentEnvironment,
  useVideoConfig: () => ({ fps: 30, width: 1920, height: 1080 }),
}));

vi.mock('@/tools/video-editor/shaders/preview/WebGLShaderPreviewSurface.ts', () => ({
  createWebGLShaderPreviewSurface: vi.fn((input: Record<string, unknown>) => {
    const surface = {
      canvas: document.createElement('canvas'),
      setUniformValues: vi.fn(),
      setTextureValues: vi.fn(),
      resize: vi.fn(),
      renderFrame: vi.fn(() => true),
      dispose: vi.fn(),
    };
    previewSurfaceInstances.push({ input, surface });
    return surface;
  }),
}));

vi.mock('@remotion/media', () => ({
  Video: ({ src, ...props }: Record<string, unknown>) => (
    <div data-testid="video-asset" data-src={String(src)} {...props} />
  ),
}));

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const track: TrackDefinition = {
  id: 'V1',
  type: 'video',
};

function mediaClip(overrides?: Partial<ResolvedTimelineClip>): ResolvedTimelineClip {
  return {
    id: 'clip-1',
    clipType: 'media',
    track: 'V1',
    at: 0,
    hold: 1,
    assetEntry: {
      id: 'asset-1',
      type: 'image/png',
      src: 'https://example.test/image.png',
      resolution: '1920x1080',
    },
    ...overrides,
  };
}

it('ends a transition preroll sequence at the authored clip boundary', () => {
  const predecessor = mediaClip({ id: 'previous', at: 0 });
  const clip = mediaClip({ id: 'incoming', at: 1, transition: { type: 'crossfade', duration: 0.2 } });
  render(<VisualClipSequence clip={clip} track={track} fps={30} predecessor={predecessor} />);
  const sequence = screen.getByTestId('sequence');
  expect(sequence.getAttribute('from')).toBe('24');
  expect(sequence.getAttribute('durationinframes')).toBe('36');
});

function makeTransitionRecord(
  transitionId: string,
  renderer: TransitionRegistryRecord['renderer'],
  overrides?: Partial<TransitionRegistryRecord>,
): TransitionRegistryRecord {
  return {
    transitionId,
    contributionId: `test:${transitionId}`,
    renderer,
    provenance: 'trusted-loader',
    ownerExtensionId: 'test-extension',
    renderability: {
      defaultRoute: 'preview',
      determinism: 'deterministic',
      capabilities: [
        {
          route: 'preview',
          status: 'supported',
          determinism: 'deterministic',
        },
      ],
    },
    status: 'active',
    ...overrides,
  };
}

function materialRef(overrides: Partial<RenderMaterialRef> = {}): RenderMaterialRef {
  return {
    id: 'mat-1',
    mediaKind: 'image',
    locator: { kind: 'url', uri: 'https://example.test/material.png' },
    producerExtensionId: 'ext.materials',
    determinism: 'live-unbaked',
    replacementPolicy: 'materialize-on-export',
    ...overrides,
  };
}

function shaderRecord(overrides: Partial<ShaderEffectRegistryRecord> = {}): ShaderEffectRegistryRecord {
  return {
    shaderId: 'shader.preview.clip',
    ownerExtensionId: 'ext.shader',
    contributionId: 'ext.shader.clip',
    label: 'Preview Clip Shader',
    source: {
      kind: 'inline',
      fragment: 'precision mediump float; void main(){ gl_FragColor = vec4(1.0); }',
    },
    pass: 'clip',
    uniforms: [
      { name: 'intensity', label: 'Intensity', type: 'float', default: 0.5 },
    ],
    provenance: 'trusted-loader',
    renderability: {
      defaultRoute: 'preview',
      determinism: 'preview-only',
      capabilities: [
        {
          route: 'preview',
          status: 'supported',
          determinism: 'preview-only',
        },
      ],
    },
    status: 'active',
    ...overrides,
  };
}

function shaderSnapshot(record: ShaderEffectRegistryRecord): ShaderEffectRegistrySnapshot {
  return {
    records: [record],
    diagnostics: [],
    get: (shaderId, ownerExtensionId) => (
      shaderId === record.shaderId && ownerExtensionId === record.ownerExtensionId ? record : undefined
    ),
    getByLookup: (lookup) => (
      lookup.shaderId === record.shaderId && lookup.ownerExtensionId === record.ownerExtensionId ? record : undefined
    ),
    has: (shaderId, ownerExtensionId) => shaderId === record.shaderId && ownerExtensionId === record.ownerExtensionId,
    hasByLookup: (lookup) => lookup.shaderId === record.shaderId && lookup.ownerExtensionId === record.ownerExtensionId,
  };
}

// Provider-mounted record helper: registers a transition into the provider
// registry so it can be resolved by VisualClip.
function ProviderRecord({
  transitionId,
  renderer,
  children,
}: PropsWithChildren<{
  transitionId: string;
  renderer: TransitionRegistryRecord['renderer'];
}>) {
  const { registry } = useTransitionRegistryContext();

  useEffect(() => {
    const handle = registry.register(makeTransitionRecord(transitionId, renderer));
    return () => handle.dispose();
  }, [transitionId, renderer, registry]);

  return <>{children}</>;
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('VisualClip transition rendering', () => {
  afterEach(() => {
    currentFrame = 0;
    currentEnvironment = {
      isRendering: false,
      isClientSideRendering: false,
    };
    previewSurfaceInstances.length = 0;
    vi.restoreAllMocks();
  });

  it('renders clip-local shader preview in browser mode and updates current clip time and frame', () => {
    const record = shaderRecord();
    const clip = mediaClip({
      app: {
        shader: {
          scope: 'clip',
          extensionId: 'ext.shader',
          contributionId: 'ext.shader.clip',
          shaderId: 'shader.preview.clip',
          uniforms: { intensity: 0.75 },
        },
      },
    });

    currentFrame = 15;
    const { rerender } = render(
      <VisualClip
        clip={clip}
        track={track}
        fps={30}
        shaderRegistrySnapshot={shaderSnapshot(record)}
      />,
    );

    expect(screen.getByTestId('visual-clip-shader-preview')).toHaveAttribute('data-shader-frame', '15');
    expect(screen.getByTestId('visual-clip-shader-preview')).toHaveAttribute('data-shader-time', '0.5');
    expect(previewSurfaceInstances).toHaveLength(1);
    expect(previewSurfaceInstances[0].input).toMatchObject({
      shaderId: 'shader.preview.clip',
      width: 1920,
      height: 1080,
      uniformValues: { intensity: 0.75 },
    });
    expect(previewSurfaceInstances[0].surface.renderFrame).toHaveBeenLastCalledWith(0.5, 15);

    currentFrame = 30;
    rerender(
      <VisualClip
        clip={clip}
        track={track}
        fps={30}
        shaderRegistrySnapshot={shaderSnapshot(record)}
      />,
    );

    expect(screen.getByTestId('visual-clip-shader-preview')).toHaveAttribute('data-shader-frame', '30');
    expect(screen.getByTestId('visual-clip-shader-preview')).toHaveAttribute('data-shader-time', '1');
    expect(previewSurfaceInstances[0].surface.renderFrame).toHaveBeenLastCalledWith(1, 30);
  });

  it('keeps Remotion export honest by showing clip shaders as unsupported instead of running WebGL preview', () => {
    currentEnvironment = {
      isRendering: true,
      isClientSideRendering: false,
    };

    render(
      <VisualClip
        clip={mediaClip({
          app: {
            shader: {
              scope: 'clip',
              extensionId: 'ext.shader',
              contributionId: 'ext.shader.clip',
              shaderId: 'shader.preview.clip',
            },
          },
        })}
        track={track}
        fps={30}
        shaderRegistrySnapshot={shaderSnapshot(shaderRecord())}
      />,
    );

    expect(screen.queryByTestId('visual-clip-shader-preview')).not.toBeInTheDocument();
    expect(previewSurfaceInstances).toHaveLength(0);
    expect(screen.getByTestId('unsupported-clip-shader-export')).toHaveTextContent(
      'export requires a shader materializer that produces RenderMaterial',
    );
  });

  it('renders pending, materializing, stale, missing, and failed material placeholders with diagnostics', () => {
    const ref = materialRef();
    const { rerender } = render(
      <VisualClip
        clip={mediaClip()}
        track={track}
        fps={30}
        materialRefs={[ref]}
        materialStatuses={[{ materialRefId: 'mat-1', state: 'pending', message: 'Queued for materialization', detail: { phase: 'queued' } }]}
      />,
    );

    const placeholder = screen.getByTestId('pending-material-placeholder');
    expect(placeholder).toHaveAttribute('data-material-state', 'pending');
    expect(placeholder).toHaveAttribute('data-material-phase', 'queued');
    expect(placeholder).not.toHaveAttribute('data-material-quality');
    expect(screen.getByText(/pending materialization: mat-1/)).toBeInTheDocument();

    // active phase → materializing label
    rerender(
      <VisualClip
        clip={mediaClip()}
        track={track}
        fps={30}
        materialRefs={[ref]}
        materialStatuses={[{ materialRefId: 'mat-1', state: 'pending', detail: { phase: 'active' } }]}
      />,
    );
    expect(screen.getByTestId('pending-material-placeholder')).toHaveAttribute('data-material-phase', 'active');
    expect(screen.getByText(/materializing…: mat-1/)).toBeInTheDocument();

    // pending + live-only phase
    rerender(
      <VisualClip
        clip={mediaClip()}
        track={track}
        fps={30}
        materialRefs={[ref]}
        materialStatuses={[{ materialRefId: 'mat-1', state: 'pending', detail: { phase: 'live-only' } }]}
      />,
    );
    expect(screen.getByTestId('pending-material-placeholder')).toHaveAttribute('data-material-phase', 'live-only');
    expect(screen.getByText(/live-only preview: mat-1/)).toBeInTheDocument();

    // stale state with quality
    rerender(
      <VisualClip
        clip={mediaClip()}
        track={track}
        fps={30}
        materialRefs={[ref]}
        materialStatuses={[{ materialRefId: 'mat-1', state: 'stale', message: 'Refreshing bytes', detail: { quality: 'weaker-provenance' } }]}
      />,
    );
    expect(screen.getByTestId('pending-material-placeholder')).toHaveAttribute('data-material-state', 'stale');
    expect(screen.getByTestId('pending-material-placeholder')).toHaveAttribute('data-material-quality', 'weaker-provenance');
    expect(screen.getByText('Refreshing bytes')).toBeInTheDocument();

    // missing state
    rerender(
      <VisualClip
        clip={mediaClip()}
        track={track}
        fps={30}
        materialRefs={[ref]}
        materialStatuses={[{ materialRefId: 'mat-1', state: 'missing' }]}
        materialDiagnostics={[{ id: 'diag-1', severity: 'error', materialRefId: 'mat-1', message: 'Materialization failed' }]}
      />,
    );
    expect(screen.getByTestId('pending-material-placeholder')).toHaveAttribute('data-material-state', 'missing');
    expect(screen.getByText('Materialization failed')).toBeInTheDocument();

    // failed state with route-incompatible quality
    rerender(
      <VisualClip
        clip={mediaClip()}
        track={track}
        fps={30}
        materialRefs={[ref]}
        materialStatuses={[{ materialRefId: 'mat-1', state: 'failed', message: 'Render processor crashed', detail: { quality: 'route-incompatible' } }]}
      />,
    );
    expect(screen.getByTestId('pending-material-placeholder')).toHaveAttribute('data-material-state', 'failed');
    expect(screen.getByTestId('pending-material-placeholder')).toHaveAttribute('data-material-quality', 'route-incompatible');
    expect(screen.getByText('Render processor crashed')).toBeInTheDocument();
  });

  it('renders concrete material-backed clips normally when material is resolved', async () => {
    render(
      <VisualClip
        clip={mediaClip()}
        track={track}
        fps={30}
        materialRefs={[materialRef({ determinism: 'deterministic' })]}
        materialStatuses={[{ materialRefId: 'mat-1', state: 'resolved' }]}
      />,
    );

    await waitFor(() => expect(screen.getByTestId('image-asset')).toBeInTheDocument());
    expect(screen.queryByTestId('pending-material-placeholder')).not.toBeInTheDocument();
  });

  it('probes an undeclared-size managed video in CORS mode before setting its source', async () => {
    const managed = 'http://127.0.0.1:59681/api/runtime/v1/objects/sha256%3Aa4765b871ab78d821c83370d144968f05930f37746a430d3a8311903c99f5f41';
    const probes: Array<{ crossOrigin: string | null; crossOriginWhenSrcSet: string | null | undefined }> = [];
    const createElement = document.createElement.bind(document);
    vi.spyOn(document, 'createElement').mockImplementation(((tag: string, options?: ElementCreationOptions) => {
      const element = createElement(tag, options);
      if (tag === 'video') {
        const probe: { crossOrigin: string | null; crossOriginWhenSrcSet: string | null | undefined } = { crossOrigin: null, crossOriginWhenSrcSet: undefined };
        probes.push(probe);
        const video = element as HTMLVideoElement;
        const source = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'src')!;
        Object.defineProperty(video, 'src', {
          configurable: true,
          get: () => source.get!.call(video),
          set: (value: string) => {
            probe.crossOriginWhenSrcSet = video.getAttribute('crossorigin');
            source.set!.call(video, value);
          },
        });
      }
      return element;
    }) as typeof document.createElement);

    render(
      <VisualClip
        clip={mediaClip({ assetEntry: { id: 'asset-1', type: 'video/mp4', src: managed } })}
        track={track}
        fps={30}
      />,
    );

    await waitFor(() => expect(probes.length).toBeGreaterThan(0));
    expect(probes[0].crossOriginWhenSrcSet).toBe('anonymous');
  });

  it('leaves an unmanaged cross-origin probe source in its existing media mode', async () => {
    const seen: Array<string | null> = [];
    const createElement = document.createElement.bind(document);
    vi.spyOn(document, 'createElement').mockImplementation(((tag: string, options?: ElementCreationOptions) => {
      const element = createElement(tag, options);
      if (tag === 'video') {
        const video = element as HTMLVideoElement;
        const source = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'src')!;
        Object.defineProperty(video, 'src', {
          configurable: true,
          get: () => source.get!.call(video),
          set: (value: string) => { seen.push(video.getAttribute('crossorigin')); source.set!.call(video, value); },
        });
      }
      return element;
    }) as typeof document.createElement);

    render(
      <VisualClip
        clip={mediaClip({ assetEntry: { id: 'asset-1', type: 'video/mp4', src: 'https://example.test/clip.mp4' } })}
        track={track}
        fps={30}
      />,
    );

    await waitFor(() => expect(seen.length).toBeGreaterThan(0));
    expect(seen[0]).toBeNull();
  });

  it('falls back nondeterministic material to pending+queued placeholder when no status provided', () => {
    render(
      <VisualClip
        clip={mediaClip()}
        track={track}
        fps={30}
        materialRefs={[materialRef({ determinism: 'live-unbaked' })]}
      />,
    );

    const placeholder = screen.getByTestId('pending-material-placeholder');
    expect(placeholder).toHaveAttribute('data-material-state', 'pending');
    expect(placeholder).toHaveAttribute('data-material-phase', 'queued');
    expect(screen.getByText(/pending materialization: mat-1/)).toBeInTheDocument();
  });

  // -- Built-in transitions -------------------------------------------------

  it('resolves and renders a built-in transition (crossfade)', async () => {
    render(
      <TransitionRegistryProvider>
        <VisualClip
          clip={mediaClip({ transition: { type: 'crossfade', duration: 0.5 } })}
          track={track}
          fps={30}
        />
      </TransitionRegistryProvider>,
    );

    // The clip content should still render inside an AbsoluteFill with transition style
    await waitFor(() => {
      expect(screen.getByTestId('image-asset')).toBeInTheDocument();
    });
    // The AbsoluteFill should have overflow:hidden plus transition style
    const fill = screen.getByTestId('absolute-fill');
    const style = JSON.parse(fill.getAttribute('data-style') ?? '{}');
    expect(style.overflow).toBe('hidden');
  });

  it('renders canonical package transition references with frame durations', async () => {
    const { container } = render(
      <VisualClip
        clip={mediaClip({ transition: { id: 'cross-fade', durationFrames: 15 } as never })}
        track={track}
        fps={30}
      />,
    );

    await waitFor(() => {
      expect(container.querySelector('[data-testid="missing-transition-placeholder"]')).toBeNull();
    });
    const transitionFill = screen.getAllByTestId('absolute-fill').find((node) => {
      const style = node.getAttribute('data-style') ?? '';
      return style.includes('opacity');
    });
    expect(transitionFill).toBeDefined();
  });

  it.each(['fade', 'cross-fade'])(
    'renders %s from the incoming clip transition reference',
    async (id) => {
      const incoming = mediaClip({
        id: 'incoming',
        transition: { id, durationFrames: 8 } as never,
      });
      const { container } = render(
        <VisualClip clip={incoming} track={track} fps={30} predecessor={mediaClip({ id: 'outgoing' })} />,
      );

      await waitFor(() => expect(screen.getByTestId('image-asset')).toBeInTheDocument());
      expect(screen.getAllByTestId('absolute-fill').some((node) => {
        const style = JSON.parse(node.getAttribute('data-style') ?? '{}') as Record<string, unknown>;
        return typeof style.opacity === 'number';
      })).toBe(true);
      expect(container.querySelector('[data-testid="missing-transition-placeholder"]')).toBeNull();
    },
  );

  it('resolves and renders built-in wipe transition', async () => {
    render(
      <TransitionRegistryProvider>
        <VisualClip
          clip={mediaClip({ transition: { type: 'wipe', duration: 0.5 } })}
          track={track}
          fps={30}
        />
      </TransitionRegistryProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('image-asset')).toBeInTheDocument();
    });
  });

  it('resolves and renders built-in slide-push transition', async () => {
    render(
      <TransitionRegistryProvider>
        <VisualClip
          clip={mediaClip({ transition: { type: 'slide-push', duration: 0.5 } })}
          track={track}
          fps={30}
        />
      </TransitionRegistryProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('image-asset')).toBeInTheDocument();
    });
  });

  it('resolves and renders built-in zoom-through transition', async () => {
    render(
      <TransitionRegistryProvider>
        <VisualClip
          clip={mediaClip({ transition: { type: 'zoom-through', duration: 0.5 } })}
          track={track}
          fps={30}
        />
      </TransitionRegistryProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('image-asset')).toBeInTheDocument();
    });
  });

  // -- Contributed transitions -----------------------------------------------

  it('resolves and renders a contributed transition from the provider registry', async () => {
    const contributedRenderer = vi.fn(() => ({ transform: 'scale(0.5)' }));

    render(
      <TransitionRegistryProvider>
        <ProviderRecord transitionId="custom-spin" renderer={contributedRenderer}>
          <VisualClip
            clip={mediaClip({ transition: { type: 'custom-spin', duration: 0.5 } })}
            track={track}
            fps={30}
          />
        </ProviderRecord>
      </TransitionRegistryProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('image-asset')).toBeInTheDocument();
    });

    // The contributed renderer should have been called
    expect(contributedRenderer).toHaveBeenCalled();
  });

  it('passes transition progress and params to contributed renderer', async () => {
    const contributedRenderer = vi.fn(() => ({ opacity: 0.5 }));

    render(
      <TransitionRegistryProvider>
        <ProviderRecord transitionId="custom-wipe" renderer={contributedRenderer}>
          <VisualClip
            clip={mediaClip({
              transition: {
                type: 'custom-wipe',
                duration: 0.8,
                params: { direction: 'left', intensity: 0.7 },
              },
            })}
            track={track}
            fps={30}
          />
        </ProviderRecord>
      </TransitionRegistryProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('image-asset')).toBeInTheDocument();
    });

    // The renderer should be called with progress (0.5 from mock) and params
    expect(contributedRenderer).toHaveBeenCalledWith(
      0.5,
      { direction: 'left', intensity: 0.7 },
    );
  });

  it('passes empty params object when clip transition has no params', async () => {
    const contributedRenderer = vi.fn(() => ({}));

    render(
      <TransitionRegistryProvider>
        <ProviderRecord transitionId="plain-transition" renderer={contributedRenderer}>
          <VisualClip
            clip={mediaClip({
              transition: { type: 'plain-transition', duration: 0.5 },
            })}
            track={track}
            fps={30}
          />
        </ProviderRecord>
      </TransitionRegistryProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('image-asset')).toBeInTheDocument();
    });

    expect(contributedRenderer).toHaveBeenCalledWith(0.5, {});
  });

  it('handles object-style renderer (static CSSProperties)', async () => {
    const staticStyle = { opacity: 0.3, filter: 'blur(2px)' };

    render(
      <TransitionRegistryProvider>
        <ProviderRecord transitionId="static-blur" renderer={staticStyle}>
          <VisualClip
            clip={mediaClip({
              transition: { type: 'static-blur', duration: 0.5 },
            })}
            track={track}
            fps={30}
          />
        </ProviderRecord>
      </TransitionRegistryProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('image-asset')).toBeInTheDocument();
    });

    // The AbsoluteFill should have the static style applied
    const fill = screen.getByTestId('absolute-fill');
    const style = JSON.parse(fill.getAttribute('data-style') ?? '{}');
    expect(style.opacity).toBe(0.3);
    expect(style.filter).toBe('blur(2px)');
  });

  // -- Missing / unrenderable transitions (no crossfade fallback!) -----------

  it('renders diagnostic placeholder for missing transition (no crossfade fallback)', async () => {
    render(
      <TransitionRegistryProvider>
        <VisualClip
          clip={mediaClip({ transition: { type: 'nonexistent-transition', duration: 0.5 } })}
          track={track}
          fps={30}
        />
      </TransitionRegistryProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('missing-transition-placeholder')).toBeInTheDocument();
    });

    const placeholder = screen.getByTestId('missing-transition-placeholder');
    expect(placeholder).toHaveAttribute('data-clip-id', 'clip-1');
    expect(placeholder).toHaveAttribute('data-transition-type', 'nonexistent-transition');
    expect(placeholder.textContent).toContain("transition 'nonexistent-transition' not found");
  });

  it('does NOT fall back to crossfade for missing contributed transition', async () => {
    // This is the critical invariant: a missing transition must never
    // silently become crossfade. We ensure the diagnostic placeholder
    // is rendered instead.
    render(
      <TransitionRegistryProvider>
        <VisualClip
          clip={mediaClip({ transition: { type: 'removed-contrib-transition', duration: 0.5 } })}
          track={track}
          fps={30}
        />
      </TransitionRegistryProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('missing-transition-placeholder')).toBeInTheDocument();
    });

    // No image asset should be rendered when transition is missing
    // (the placeholder replaces the entire clip output)
    expect(screen.queryByTestId('image-asset')).not.toBeInTheDocument();
  });

  it('renders clip normally when there is no transition at all', async () => {
    render(
      <TransitionRegistryProvider>
        <VisualClip
          clip={mediaClip({ transition: undefined })}
          track={track}
          fps={30}
        />
      </TransitionRegistryProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('image-asset')).toBeInTheDocument();
    });

    // No placeholder should be present (no transition is fine)
    expect(screen.queryByTestId('missing-transition-placeholder')).not.toBeInTheDocument();
  });

  // -- Built-in priority over contributed ------------------------------------

  it('prefers built-in transition over contributed with same ID', async () => {
    // Register a contributed renderer for 'crossfade' — it should be ignored
    // in favor of the built-in crossfade renderer.
    const contributedCrossfade = vi.fn(() => ({ opacity: 0.1 }));

    render(
      <TransitionRegistryProvider>
        <ProviderRecord transitionId="crossfade" renderer={contributedCrossfade}>
          <VisualClip
            clip={mediaClip({ transition: { type: 'crossfade', duration: 0.5 } })}
            track={track}
            fps={30}
          />
        </ProviderRecord>
      </TransitionRegistryProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('image-asset')).toBeInTheDocument();
    });

    // The contributed renderer should NOT have been called (built-in takes priority)
    expect(contributedCrossfade).not.toHaveBeenCalled();
  });

  // -- No context fallback ---------------------------------------------------

  it('renders built-in transitions even without a TransitionRegistryProvider', async () => {
    // Without a provider, the optional context returns null, and
    // createTransitionSnapshot still includes built-in transitions.
    render(
      <VisualClip
        clip={mediaClip({ transition: { type: 'crossfade', duration: 0.5 } })}
        track={track}
        fps={30}
      />,
    );

    await waitFor(() => {
      expect(screen.getByTestId('image-asset')).toBeInTheDocument();
    });
  });

  it('renders diagnostic placeholder for unknown transition without provider', async () => {
    render(
      <VisualClip
        clip={mediaClip({ transition: { type: 'unknown-transition', duration: 0.5 } })}
        track={track}
        fps={30}
      />,
    );

    await waitFor(() => {
      expect(screen.getByTestId('missing-transition-placeholder')).toBeInTheDocument();
    });
  });
});

describe('shared media placement', () => {
  it('uses inherited fit and a clip override without changing crop', async () => {
    const clip = mediaClip({cropLeft: 0.25, assetEntry: {id: 'a', type: 'image/png', src: 'https://example.test/a.png', resolution: '1920x800'}});
    const visualTrack = {...track, kind: 'visual' as const, label: 'V1', fit: 'contain' as const};
    const {rerender} = render(<VisualClip clip={clip} track={visualTrack} fps={30} />);
    const image = await screen.findByTestId('image-asset');
    expect(image.style.width).toBe('1920px');
    const viewport = image.parentElement!;
    expect(viewport.style.left).toBe('480px');
    expect(viewport.style.width).toBe('1440px');
    rerender(<VisualClip clip={{...clip, fit: 'cover'}} track={visualTrack} fps={30} />);
    expect(image.style.width).toBe('2592px');
    expect(viewport.style.left).toBe('480px');
    expect(viewport.style.width).toBe('1440px');
  });
  it.each([undefined, 'invalid'])('loads natural dimensions when resolution is %s', async (resolution) => {
    const create = document.createElement.bind(document);
    let probe: HTMLImageElement | undefined;
    const spy = vi.spyOn(document, 'createElement').mockImplementation(((tag: string, options?: ElementCreationOptions) => {
      const element = create(tag, options);
      if (tag === 'img' && !probe) probe = element as HTMLImageElement;
      return element;
    }) as typeof document.createElement);
    const clip = mediaClip({assetEntry: {id: 'a', type: 'image/png', src: 'https://example.test/a.png', resolution}});
    const visualTrack = {...track, kind: 'visual' as const, label: 'V1', fit: 'contain' as const};
    const view = render(<VisualClip clip={clip} track={visualTrack} fps={30} />);
    expect(probe).toBeDefined();
    Object.defineProperties(probe!, {naturalWidth: {value: 1920}, naturalHeight: {value: 800}});
    fireEvent.load(probe!);
    const image = await screen.findByTestId('image-asset');
    expect(image.style.height).toBe('800px');
    view.rerender(<VisualClip clip={{...clip, fit: 'cover'}} track={visualTrack} fps={30} />);
    expect(image.style.width).toBe('2592px');
    spy.mockRestore();
  });

  it('shows a named failure when intrinsic metadata cannot load', () => {
    const create = document.createElement.bind(document);
    let probe: HTMLImageElement | undefined;
    const spy = vi.spyOn(document, 'createElement').mockImplementation(((tag: string, options?: ElementCreationOptions) => {
      const element = create(tag, options);
      if (tag === 'img' && !probe) probe = element as HTMLImageElement;
      return element;
    }) as typeof document.createElement);
    render(<VisualClip clip={mediaClip({asset: 'missing-size', assetEntry: {id: 'missing-size', type: 'image/png', src: '/missing'}})} track={track} fps={30} />);
    fireEvent.error(probe!);
    expect(screen.getByRole('alert')).toHaveTextContent("Clip 'clip-1' asset 'missing-size'");
    spy.mockRestore();
  });

  it('uses natural video metadata when resolution is missing', async () => {
    const create = document.createElement.bind(document);
    let probe: HTMLVideoElement | undefined;
    const spy = vi.spyOn(document, 'createElement').mockImplementation(((tag: string, options?: ElementCreationOptions) => {
      const element = create(tag, options);
      if (tag === 'video' && !probe) probe = element as HTMLVideoElement;
      return element;
    }) as typeof document.createElement);
    render(<VisualClip clip={mediaClip({assetEntry: {id: 'video', type: 'video/mp4', src: '/video'}})} track={track} fps={30} />);
    Object.defineProperties(probe!, {videoWidth: {value: 1920}, videoHeight: {value: 800}});
    fireEvent.loadedMetadata(probe!);
    expect((await screen.findByTestId('video-asset')).style.height).toBe('800px');
    spy.mockRestore();
  });

});


describe('asset resolution states', () => {
  const pendingClip = () => mediaClip({
    asset: 'media-a8f1080cff2d4eaab666d1cc335e929b',
    assetEntry: undefined,
    assetPending: true,
  });

  afterEach(() => {
    currentEnvironment = { isRendering: false, isClientSideRendering: false };
    vi.useRealTimers();
  });

  it('holds a quiet pending surface while a registered asset resolves instead of the missing-asset body', () => {
    render(<VisualClip clip={pendingClip()} track={track} fps={30} />);

    const pending = screen.getByTestId('asset-pending-placeholder');
    expect(pending).toHaveAttribute('data-asset-pending', 'true');
    expect(pending).toHaveAttribute('data-clip-id', 'clip-1');
    expect(pending.querySelector('img, video')).toBeNull();
    expect(screen.queryByTestId('missing-asset-placeholder')).not.toBeInTheDocument();
    expect(screen.queryByText(/missing asset/)).not.toBeInTheDocument();
  });

  it('keeps the loud missing-asset body for a pending clip while a render is running', () => {
    currentEnvironment = { isRendering: true, isClientSideRendering: false };
    render(<VisualClip clip={pendingClip()} track={track} fps={30} />);

    expect(screen.getByTestId('missing-asset-placeholder'))
      .toHaveTextContent("clipType 'media' missing asset — clip will not appear in render");
    expect(screen.queryByTestId('asset-pending-placeholder')).not.toBeInTheDocument();
  });

  it('reports a clip whose asset is not registered at all as missing', () => {
    render(<VisualClip clip={mediaClip({ asset: 'asset-that-never-existed', assetEntry: undefined })} track={track} fps={30} />);

    expect(screen.getByTestId('missing-asset-placeholder'))
      .toHaveTextContent("clipType 'media' missing asset — clip will not appear in render");
    expect(screen.queryByTestId('asset-pending-placeholder')).not.toBeInTheDocument();
  });

  it('gives up the pending surface for the loud body once no resolver answers', () => {
    vi.useFakeTimers();
    render(<VisualClip clip={pendingClip()} track={track} fps={30} />);
    expect(screen.getByTestId('asset-pending-placeholder')).toBeInTheDocument();

    act(() => { vi.advanceTimersByTime(5000); });

    expect(screen.queryByTestId('asset-pending-placeholder')).not.toBeInTheDocument();
    expect(screen.getByTestId('missing-asset-placeholder'))
      .toHaveTextContent("clipType 'media' missing asset — clip will not appear in render");
  });
});

it('draws the exact viewport and media rectangles returned by shared placement', async () => {
  const actual = composition.resolveClipPlacement;
  const spy = vi.spyOn(composition, 'resolveClipPlacement').mockImplementation(input => {
    const result = actual(input);
    return {...result, local: {...result.local, clip: {x: 100, y: 50, width: 300, height: 200}, media: {x: 80, y: 30, width: 500, height: 400}}};
  });
  const clip = mediaClip({assetEntry: {id: 'a', type: 'image/png', src: '/a', resolution: '1920x800'}});
  render(<VisualClip clip={clip} track={track} fps={30} />);
  const media = await screen.findByTestId('image-asset');
  expect(media.parentElement).toHaveStyle({left: '100px', top: '50px', width: '300px', height: '200px', overflow: 'hidden'});
  expect(media).toHaveStyle({left: '-20px', top: '-20px', width: '500px', height: '400px'});
  spy.mockRestore();
});
