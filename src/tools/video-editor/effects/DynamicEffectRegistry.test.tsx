import { render, screen, waitFor } from '@testing-library/react';
import type { FC } from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

const remotionState = vi.hoisted(() => ({
  frame: 0,
  videoConfig: { fps: 30, width: 1920, height: 1080 },
}));

vi.mock('remotion', async (importOriginal) => {
  const actual = await importOriginal<typeof import('remotion')>();
  return {
    ...actual,
    useCurrentFrame: vi.fn(() => remotionState.frame),
    useVideoConfig: vi.fn(() => remotionState.videoConfig),
  };
});

import * as compileEffectModule from '@/tools/video-editor/effects/compileEffect';
import {
  entranceEffects,
  lookupEffect,
  resolvePreviewAnimationReference,
  wrapWithClipEffects,
  wrapWithEffect,
} from '@/tools/video-editor/effects';
import { composeClipAnimationPhase, resolveAnimationReferences, useTheme } from '@banodoco/timeline-composition/theme-api';
import type { EffectComponentProps } from '@/tools/video-editor/effects/entrances';
import { EffectErrorBoundary } from '@/tools/video-editor/effects/EffectErrorBoundary';
import {
  EffectRegistryProvider,
  useEffectRegistrySnapshot,
} from '@/tools/video-editor/effects/registry/EffectRegistryContext';
import type {
  EffectRegistryRecord,
  EffectRegistrySnapshot,
} from '@/tools/video-editor/effects/registry/types';
import { validateAndCoerceParams } from '@/tools/video-editor/effects/validateParams';
import { useEffectRegistry } from '@/tools/video-editor/hooks/useEffectRegistry';
import type { EffectResource } from '@/tools/video-editor/hooks/useEffectResources';
import type { ParameterSchema, ResolvedTimelineClip } from '@/tools/video-editor/types';

function BuiltInFade(_props: EffectComponentProps) {
  return <div data-testid="builtin-fade" />;
}

const EFFECT_CODE = 'export default function Effect(){ return <div data-testid="dynamic-effect" />; }';

function makeResourceEffect(id: string, code: string, parameterSchema?: ParameterSchema): EffectResource {
  return {
    id,
    type: 'effect',
    name: id,
    slug: id,
    code,
    category: 'continuous',
    description: id,
    ...(parameterSchema ? { parameterSchema } : {}),
    created_by: { is_you: true },
    is_public: false,
  };
}

describe('effect resolution and provider registry', () => {
  beforeAll(async () => {
    await compileEffectModule.preloadSucrase();
  });

  afterEach(() => {
    remotionState.frame = 0;
    localStorage.clear();
    vi.restoreAllMocks();
  });

  it('resolves built-in effects by clip type, including the custom: prefix lookup', () => {
    const builtIn = { fade: BuiltInFade };

    expect(lookupEffect(builtIn, 'fade')).toBe(BuiltInFade);
    expect(lookupEffect(builtIn, 'custom:fade')).toBe(BuiltInFade);
    expect(lookupEffect(builtIn, 'not-built-in')).toBeNull();
  });

  it.each([
    ['fade entrance', 'fade', 'entrance', { type: 'fade', duration: 0.4 }],
    ['fade exit', 'fade', 'exit', { id: 'fade', durationFrames: 12 }],
    ['fade-up entrance', 'fade-up', 'entrance', { type: 'fade-up' }],
    ['scale-in entrance', 'scale-in', 'entrance', { id: 'scale-in', durationFrames: 20 }],
    ['slide-left entrance', 'slide-left', 'entrance', { type: 'slide-left', duration: 0.5 }],
    ['slide-up exit', 'slide-up', 'exit', { id: 'slide-up' }],
    ['type-on entrance', 'type-on', 'entrance', { id: 'type-on', durationFrames: 120 }],
  ] as const)(
    'resolves %s through the installed package exactly as the preview adapter does',
    (_name, id, phase, reference) => {
      const [fromPreview] = resolvePreviewAnimationReference(reference, phase, 30);
      const [fromPackage] = resolveAnimationReferences([{
        id,
        ...('durationFrames' in reference ? { durationFrames: reference.durationFrames } : {}),
        ...('duration' in reference ? { durationFrames: Math.round(reference.duration * 30) } : {}),
      }], phase);

      expect(fromPreview.id).toBe(fromPackage.id);
      expect(fromPreview.phase).toBe(fromPackage.phase);
      expect(fromPreview.durationFrames).toBe(fromPackage.durationFrames);
      expect(fromPreview.kind).toBe(fromPackage.kind);
    },
  );

  it.each([
    ['legacy entrance shape', { type: 'fade-up', duration: 0.4, params: { easing: 'ease-in' } }, undefined],
    ['package animation reference shape', { id: 'fade-up', durationFrames: 12, params: { easing: 'step' } }, undefined],
  ])('draws %s through the installed package animation component', (_name, entrance) => {
    const clip = { id: 'preview-field', entrance } as unknown as ResolvedTimelineClip;
    const { container } = render(<>{wrapWithClipEffects(<span>preview content</span>, clip, 60, 30)}</>);
    const fills = Array.from(container.querySelectorAll('[style]')) as HTMLElement[];

    expect(screen.getByText('preview content')).toBeInTheDocument();
    expect(fills.some((element) => element.style.transform.includes('translateY')
      || element.style.transform.includes('scale'))).toBe(true);
  });

  it.each([
    ['fade exit', 'exit', { id: 'fade', durationFrames: 12 }],
    ['slide-up exit', 'exit', { type: 'slide-up', duration: 0.4 }],
    ['fade entrance', 'entrance', { id: 'fade', durationFrames: 12, easing: 'step' }],
    ['fade-up entrance', 'entrance', { type: 'fade-up', duration: 0.4, params: { easing: 'ease-in' } }],
    ['scale-in entrance', 'entrance', { id: 'scale-in' }],
  ] as const)('matches installed phase markup for %s across its window', (_name, phase, reference) => {
    const clip = { id: 'phase-test', [phase]: reference } as unknown as ResolvedTimelineClip;
    const Expected: FC = () => {
      const theme = useTheme();
      return <>{composeClipAnimationPhase({ clip: clip as never, fps: 30, theme, phase,
        reference, clipFrames: 60, children: <span>content</span> }, remotionState.frame)}</>;
    };
    const frames = phase === 'exit' ? [0, 47, 48, 54, 59, 60] : [0, 4, 8, 12, 30];
    for (const frame of frames) {
      remotionState.frame = frame;
      const preview = render(<>{wrapWithClipEffects(<span>content</span>, clip, 60, 30)}</>);
      const expected = render(<Expected />);
      expect(preview.container.innerHTML, `frame ${frame}`).toBe(expected.container.innerHTML);
      preview.unmount();
      expected.unmount();
    }
  });

  it('does not synthesize type-on text or a clip-path for top-level type-on', () => {
    const clip = {
      id: 'preview-field',
      text: { content: 'Visible text' },
      entrance: { id: 'type-on', durationFrames: 120 },
    } as unknown as ResolvedTimelineClip;
    const { container } = render(<>{wrapWithClipEffects(<span>Visible text</span>, clip, 60, 30)}</>);

    expect(screen.getByText('Visible text')).toBeInTheDocument();
    expect(container.querySelector('[style*="clip-path"]')).toBeNull();
    expect(container.textContent).toBe('Visible text');
  });

  it('runs the package exit clock only over the final resolved duration', () => {
    const clip = {
      id: 'preview-field',
      exit: { id: 'slide-up' },
    } as unknown as ResolvedTimelineClip;
    remotionState.frame = 48;
    const view = render(<>{wrapWithClipEffects(<span>preview content</span>, clip, 60, 30)}</>);
    const getAnimationStyle = () => {
      const element = view.container.querySelector('[style*="translateY"]') as HTMLElement | null;
      return element?.style;
    };

    expect(getAnimationStyle()?.transform).toBe('translateY(0px)');
    expect(getAnimationStyle()?.opacity).toBe('1');
    remotionState.frame = 60;
    view.rerender(<>{wrapWithClipEffects(<span>preview content</span>, clip, 60, 30)}</>);
    expect(getAnimationStyle()?.transform).toBe('translateY(-30px)');
    expect(getAnimationStyle()?.opacity).toBe('0');
  });

  it.each([
    ['object', { fade_in: 0.5, fade_out: 0.5 }],
    ['array', [{ fade_in: 0.5 }, { fade_out: 0.5 }]],
  ])('ramps opacity from %s effects fade_in and fade_out like the installed package', (_form, effects) => {
    const clip = { id: 'preview-field', at: 0, hold: 2, effects } as unknown as ResolvedTimelineClip;
    const opacityAt = (frame: number) => {
      remotionState.frame = frame;
      const view = render(<>{wrapWithClipEffects(<span>content</span>, clip, 60, 30)}</>);
      const wrapper = view.container.firstElementChild as HTMLElement;
      const opacity = wrapper.style.opacity;
      view.unmount();
      return opacity;
    };

    expect(opacityAt(0)).toBe('0');
    expect(opacityAt(6)).toBe('0.4');
    expect(opacityAt(30)).toBe('1');
    expect(opacityAt(54)).toBe('0.4');
  });

  it('compiles and renders an effect that calls useAudioReactive without a provider', async () => {
    const result = await compileEffectModule.tryCompileEffectAsync(`
      function AudioReactiveEffect() {
        const audio = useAudioReactive();
        return <div data-testid="audio-reactive-effect">{String(audio.amplitude)}:{String(audio.isBeat)}</div>;
      }
      exports.default = AudioReactiveEffect;
    `);

    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }

    render(<result.component durationInFrames={1}>{null}</result.component>);

    expect(screen.getByTestId('audio-reactive-effect').textContent).toBe('0:false');
  });

  it('compiles and renders an effect that calls useAudioParam', async () => {
    const result = await compileEffectModule.tryCompileEffectAsync(`
      function AudioParamEffect(props) {
        const value = useAudioParam(props.params?.binding);
        return <div data-testid="audio-param-effect">{String(value)}</div>;
      }
      exports.default = AudioParamEffect;
    `);

    expect(result.ok).toBe(true);
    if (!result.ok) {
      return;
    }

    render(
      <result.component
        durationInFrames={1}
        params={{ binding: { source: 'amplitude', min: 2, max: 5 } }}
      >
        {null}
      </result.component>,
    );

    expect(screen.getByTestId('audio-param-effect').textContent).toBe('2');
  });

  it('renders the fallback when an effect throws inside the boundary', () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const ThrowingEffect = () => {
      throw new Error('boom');
    };

    render(
      <EffectErrorBoundary effectName="explode" fallback={<div data-testid="effect-fallback" />}>
        <ThrowingEffect />
      </EffectErrorBoundary>,
    );

    expect(screen.getByTestId('effect-fallback')).toBeInTheDocument();
    expect(errorSpy).toHaveBeenCalledWith('[EffectErrorBoundary] "explode" runtime error: boom');
    errorSpy.mockRestore();
  });

  it('wrapWithEffect validates params before rendering the effect', () => {
    let receivedProps: Omit<EffectComponentProps, 'children'> | null = null;
    const InspectEffect = ({ children, ...props }: EffectComponentProps) => {
      receivedProps = props;
      return <div data-testid="wrapped-effect">{children}</div>;
    };
    const schema: ParameterSchema = [
      { name: 'amount', label: 'Amount', description: 'Effect amount', type: 'number', default: 2, min: 0, max: 5 },
      { name: 'enabled', label: 'Enabled', description: 'Enable effect', type: 'boolean', default: false },
    ];

    render(
      <>
        {wrapWithEffect(<div data-testid="wrapped-child" />, InspectEffect, {
          effectName: 'inspect',
          durationInFrames: 24,
          effectFrames: 12,
          intensity: 0.75,
          params: { amount: 'bad', enabled: 'true' },
          schema,
        })}
      </>,
    );

    expect(screen.getByTestId('wrapped-effect')).toBeInTheDocument();
    expect(screen.getByTestId('wrapped-child')).toBeInTheDocument();
    expect(receivedProps).toEqual({
      durationInFrames: 24,
      effectFrames: 12,
      intensity: 0.75,
      params: { amount: 2, enabled: false },
    });
  });

  it('wrapWithEffect falls back to the original content when the effect throws', () => {
    const errorSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const ThrowingEffect = () => {
      throw new Error('wrap failure');
    };

    render(
      <>
        {wrapWithEffect(<div data-testid="wrap-fallback" />, ThrowingEffect, {
          effectName: 'wrap-failure',
          durationInFrames: 10,
        })}
      </>,
    );

    expect(screen.getByTestId('wrap-fallback')).toBeInTheDocument();
    expect(errorSpy).toHaveBeenCalledWith('[EffectErrorBoundary] "wrap-failure" runtime error: wrap failure');
  });

  it('loads effects into the provider registry', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});

    const resourceEffects: EffectResource[] = [
      makeResourceEffect('resource-effect', EFFECT_CODE),
    ];

    function RegistryHost() {
      const registry = useEffectRegistry(undefined, resourceEffects);
      const snapshot = useEffectRegistrySnapshot();
      const effect = snapshot.get('resource-effect');
      return (
        <div data-testid="registry-state">
          {snapshot === registry.getSnapshot() ? 'same' : 'different'}:{effect ? 'found' : 'missing'}
        </div>
      );
    }

    render(
      <EffectRegistryProvider>
        <RegistryHost />
      </EffectRegistryProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('registry-state').textContent).toBe('same:found');
    });
  });

  it('resolves built-ins and keeps resource-backed custom effects inactive, blocked, and unrendered in provider snapshots', async () => {
    let receivedProps: Omit<EffectComponentProps, 'children'> | null = null;
    const observed: { record?: EffectRegistryRecord } = {};
    const schema: ParameterSchema = [
      { name: 'amount', label: 'Amount', description: 'Effect amount', type: 'number', default: 4, min: 0, max: 10 },
      { name: 'enabled', label: 'Enabled', description: 'Enable effect', type: 'boolean', default: true },
    ];
    const compileSpy = vi.spyOn(compileEffectModule, 'compileEffect').mockImplementation((code: string) => {
      return function ProviderCompiledEffect({ children, ...props }: EffectComponentProps) {
        receivedProps = props;
        return <div data-testid={`provider-${code}`}>{children}</div>;
      };
    });

    const resourceEffects: EffectResource[] = [
      makeResourceEffect('custom:provider-custom', 'provider-custom-code', schema),
    ];

    function ProviderSnapshotHost() {
      const registry = useEffectRegistry(undefined, resourceEffects);
      const snapshot = useEffectRegistrySnapshot();
      const clip = {
        id: 'clip-1',
        continuous: {
          type: 'custom:provider-custom',
          params: { amount: 'bad', enabled: 'false' },
          intensity: 0.8,
        },
      } as ResolvedTimelineClip;
      const wrapped = wrapWithClipEffects(
        <div data-testid="provider-child" />,
        clip,
        30,
        30,
        snapshot,
      );
      const customRecord = snapshot.get('provider-custom');
      observed.record = customRecord;
      return (
        <div data-testid="provider-snapshot-state">
          <span data-testid="builtin-state">
            {snapshot.get('fade')?.component === entranceEffects.fade ? 'builtin-found' : 'builtin-missing'}
          </span>
          <span data-testid="custom-state">
            {customRecord?.schema === schema && registry.resolve('provider-custom') === customRecord
              ? 'custom-found'
              : 'custom-missing'}
          </span>
          {wrapped}
        </div>
      );
    }

    render(
      <EffectRegistryProvider>
        <ProviderSnapshotHost />
      </EffectRegistryProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('builtin-state').textContent).toBe('builtin-found');
      expect(screen.getByTestId('custom-state').textContent).toBe('custom-found');
      expect(screen.getByTestId('provider-child')).toBeInTheDocument();
    });

    // The resource-backed custom effect is registered as inactive, with its
    // capabilities blocked until it is migrated to an admitted element pack.
    expect(observed.record?.status).toBe('inactive');
    expect(observed.record?.renderability.capabilities.length).toBeGreaterThan(0);
    for (const capability of observed.record?.renderability.capabilities ?? []) {
      expect(capability.status).toBe('blocked');
      expect(capability.message).toBe('Requires migration to an admitted element pack.');
    }

    // Its code is never compiled, its component is never rendered, and the
    // child content is passed through unwrapped with no params applied.
    expect(compileSpy).not.toHaveBeenCalled();
    expect(screen.queryByTestId('provider-provider-custom-code')).not.toBeInTheDocument();
    expect(receivedProps).toBeNull();
  });

  it('isolates same effect IDs across provider registries as inactive, unrendered records without compiling or leaking state', async () => {
    const compileSpy = vi.spyOn(compileEffectModule, 'compileEffect').mockImplementation((code: string) => {
      return function MockCompiledEffect({ children }: EffectComponentProps) {
        return <div data-testid={`compiled-${code}`}>{children}</div>;
      };
    });
    const observed: Record<string, EffectRegistryRecord | undefined> = {};

    function ProviderRegistryHost({
      label,
      resourceEffects,
    }: {
      label: string;
      resourceEffects: EffectResource[];
    }) {
      const registry = useEffectRegistry(undefined, resourceEffects);
      const snapshot = useEffectRegistrySnapshot();
      const record = snapshot.get('shared-effect');
      const CompiledEffect = record?.component;
      const registryRecord = registry.resolve('shared-effect');
      observed[label] = registryRecord;
      return (
        <div data-testid={`${label}-state`}>
          <span data-testid={`${label}-code`}>{registryRecord?.code ?? 'missing'}</span>
          {CompiledEffect ? (
            <CompiledEffect durationInFrames={1}>
              <span data-testid={`${label}-child`} />
            </CompiledEffect>
          ) : null}
        </div>
      );
    }

    render(
      <>
        <EffectRegistryProvider>
          <ProviderRegistryHost
            label="provider-a"
            resourceEffects={[makeResourceEffect('shared-effect', 'provider-a')]}
          />
        </EffectRegistryProvider>
        <EffectRegistryProvider>
          <ProviderRegistryHost
            label="provider-b"
            resourceEffects={[makeResourceEffect('shared-effect', 'provider-b')]}
          />
        </EffectRegistryProvider>
      </>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('provider-a-code').textContent).toBe('provider-a');
      expect(screen.getByTestId('provider-b-code').textContent).toBe('provider-b');
    });

    // Each provider keeps its own record: same ID, distinct code, both inactive and blocked.
    for (const label of ['provider-a', 'provider-b']) {
      const record = observed[label];
      expect(record?.status).toBe('inactive');
      expect(record?.renderability.capabilities.length).toBeGreaterThan(0);
      for (const capability of record?.renderability.capabilities ?? []) {
        expect(capability.status).toBe('blocked');
        expect(capability.message).toBe('Requires migration to an admitted element pack.');
      }
    }
    expect(observed['provider-a']).not.toBe(observed['provider-b']);

    // Neither provider compiles or renders its custom component, so no marker
    // or child element appears and no state leaks between the two providers.
    expect(compileSpy).not.toHaveBeenCalled();
    expect(screen.queryByTestId('compiled-provider-a')).not.toBeInTheDocument();
    expect(screen.queryByTestId('compiled-provider-b')).not.toBeInTheDocument();
    expect(screen.queryByTestId('provider-a-child')).not.toBeInTheDocument();
    expect(screen.queryByTestId('provider-b-child')).not.toBeInTheDocument();
  });

  it('uses a memoized standalone fallback registry outside a provider', async () => {
    const resourceEffects: EffectResource[] = [
      makeResourceEffect('standalone-resource-effect', EFFECT_CODE),
    ];

    function RegistryHost() {
      const registry = useEffectRegistry(undefined, resourceEffects);
      const effect = registry.resolve('standalone-resource-effect');
      return (
        <div data-testid="standalone-registry-state">
          {effect ? 'found' : 'missing'}:{registry.getSnapshot().records.length}
        </div>
      );
    }

    render(<RegistryHost />);

    await waitFor(() => {
      expect(screen.getByTestId('standalone-registry-state').textContent).toMatch(/^found:/);
    });
  });

  it('seeds provider-unaware fallback registries locally as inactive, unrendered records without compiling or leaking same effect IDs', async () => {
    const compileSpy = vi.spyOn(compileEffectModule, 'compileEffect').mockImplementation((code: string) => {
      return function MockCompiledEffect({ children }: EffectComponentProps) {
        return <div data-testid={`standalone-${code}`}>{children}</div>;
      };
    });
    const observed: Record<string, EffectRegistryRecord | undefined> = {};

    function StandaloneRegistryHost({
      label,
      resourceEffects,
    }: {
      label: string;
      resourceEffects: EffectResource[];
    }) {
      const registry = useEffectRegistry(undefined, resourceEffects);
      const record = registry.resolve('fallback-shared-effect');
      const CompiledEffect = record?.component;
      observed[label] = record;
      return (
        <div data-testid={`${label}-fallback-state`}>
          <span data-testid={`${label}-fallback-code`}>{record?.code ?? 'missing'}</span>
          {CompiledEffect ? (
            <CompiledEffect durationInFrames={1}>
              <span data-testid={`${label}-fallback-child`} />
            </CompiledEffect>
          ) : null}
        </div>
      );
    }

    render(
      <>
        <StandaloneRegistryHost
          label="fallback-a"
          resourceEffects={[makeResourceEffect('fallback-shared-effect', 'fallback-a')]}
        />
        <StandaloneRegistryHost
          label="fallback-b"
          resourceEffects={[makeResourceEffect('fallback-shared-effect', 'fallback-b')]}
        />
      </>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('fallback-a-fallback-code').textContent).toBe('fallback-a');
      expect(screen.getByTestId('fallback-b-fallback-code').textContent).toBe('fallback-b');
    });

    // Each fallback registry keeps its own record: inactive and blocked until migrated.
    for (const label of ['fallback-a', 'fallback-b']) {
      const record = observed[label];
      expect(record?.status).toBe('inactive');
      expect(record?.renderability.capabilities.length).toBeGreaterThan(0);
      for (const capability of record?.renderability.capabilities ?? []) {
        expect(capability.status).toBe('blocked');
        expect(capability.message).toBe('Requires migration to an admitted element pack.');
      }
    }
    expect(observed['fallback-a']).not.toBe(observed['fallback-b']);

    // Neither fallback compiles or renders its custom component, and no state leaks between them.
    expect(compileSpy).not.toHaveBeenCalled();
    expect(screen.queryByTestId('standalone-fallback-a')).not.toBeInTheDocument();
    expect(screen.queryByTestId('standalone-fallback-b')).not.toBeInTheDocument();
    expect(screen.queryByTestId('fallback-a-fallback-child')).not.toBeInTheDocument();
    expect(screen.queryByTestId('fallback-b-fallback-child')).not.toBeInTheDocument();
  });

  it('wrapWithClipEffects resolves the provider record component and schema for an effect ID', () => {
    const ProviderComponent = ({ children, params }: EffectComponentProps) => (
      <div data-testid="provider-override-component" data-amount={String(params?.amount ?? '')}>{children}</div>
    );
    const providerSchema: ParameterSchema = [
      { name: 'amount', label: 'Amount', type: 'number', default: 42, min: 0, max: 100 },
    ];

    const providerRecord: EffectRegistryRecord = {
      effectId: 'override-effect',
      contributionId: 'test:override-effect',
      component: ProviderComponent,
      provenance: 'trusted-loader',
      ownerExtensionId: 'test-ext',
      status: 'active',
      schema: providerSchema,
      renderability: {
        defaultRoute: 'preview',
        determinism: 'deterministic',
        capabilities: [
          { route: 'preview', status: 'supported', determinism: 'deterministic' },
        ],
      },
    };
    const providerSnapshot: EffectRegistrySnapshot = Object.freeze({
      records: Object.freeze([providerRecord]),
      diagnostics: Object.freeze([]),
      get: (effectId: string) => effectId === 'override-effect' ? providerRecord : undefined,
      has: (effectId: string) => effectId === 'override-effect',
    }) as EffectRegistrySnapshot;

    const clip: ResolvedTimelineClip = {
      id: 'clip-override',
      clipType: 'media',
      track: 'V1',
      at: 0,
      hold: 1,
      continuous: { type: 'override-effect', params: {}, intensity: 0.5 },
    };

    render(
      <>
        {wrapWithClipEffects(
          <div data-testid="override-child" />,
          clip,
          30,
          30,
          providerSnapshot,
        )}
      </>,
    );

    expect(screen.getByTestId('provider-override-component')).toBeInTheDocument();
    // The provider schema default (42) is applied to the rendered effect.
    expect(screen.getByTestId('provider-override-component')).toHaveAttribute('data-amount', '42');
  });

  it('validates and coerces effect params from schema defaults', () => {
    const schema: ParameterSchema = [
      { name: 'size', label: 'Size', description: 'Effect size', type: 'number', default: 2, min: 0, max: 5 },
      { name: 'opacity', label: 'Opacity', description: 'Effect opacity', type: 'number', default: 0.5, min: 0, max: 1 },
      { name: 'enabled', label: 'Enabled', description: 'Enable effect', type: 'boolean', default: false },
      {
        name: 'mode',
        label: 'Mode',
        description: 'Effect mode',
        type: 'select',
        options: [
          { label: 'Soft', value: 'soft' },
          { label: 'Hard', value: 'hard' },
        ],
      },
      { name: 'color', label: 'Color', description: 'Tint color', type: 'color', default: '#123abc' },
      {
        name: 'binding',
        label: 'Binding',
        description: 'Audio binding',
        type: 'audio-binding',
        default: { source: 'bass', min: 1, max: 3 },
      },
    ];

    expect(validateAndCoerceParams({
      size: '3',
      opacity: 9,
      enabled: 'true',
      mode: 'missing',
      color: 'blue',
      binding: { source: 'noise', min: 'low', max: null },
      customSeed: 42,
    }, schema)).toEqual({
      size: 2,
      opacity: 1,
      enabled: false,
      mode: 'soft',
      color: '#123abc',
      binding: { source: 'bass', min: 1, max: 3 },
      customSeed: 42,
    });
  });
});
