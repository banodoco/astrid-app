// @vitest-environment jsdom
import { createRef, type ComponentProps } from 'react';
import { act, cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_THEME, toRuntimeTheme } from '@banodoco/timeline-composition';
import { collectBuiltInKnownIds, collectExtensionDeclaredIds, scanExportConfig } from './exportGuard';
import { createTransitionSnapshot, resolveTransition } from '../transitions/catalog';
import { RemotionPreview } from '../components/PreviewPanel/RemotionPreview';
import { ClipEffectsTab } from '../components/PropertiesPanel/ClipEffectsTab';
import { VideoEditorRuntimeProvider, type VideoEditorRuntimeContextValue } from '../contexts/VideoEditorRuntimeContext';
import type { ResolvedTimelineConfig } from '../types';
import { getAdmittedElementReadiness, refreshAdmittedElements, setAdmittedElementScope } from './admitted-elements';
import { ASTRID_TRANSITION_CATALOG } from './astrid-element-catalog';
import { INSTALLED_ASTRID_ELEMENT_HOST as host } from './astrid-element-components';
import { AstridElementOperationAdapter, type ElementTimelineRoutes } from './element-adapter';
import { buildAstridAgentElementContext } from './element-contract';

vi.mock('remotion', async (original) => ({
  ...await original<typeof import('remotion')>(),
  useCurrentFrame: () => 4,
}));

// Exercise the actual editor lookup paths. Replace only the external list read and player.
vi.mock('./admittedElementLoader', async (original) => ({
  ...await original<typeof import('./admittedElementLoader')>(),
  readProjectElementList: async () => null,
}));
vi.mock('@remotion/player', async () => {
  const React = await import('react');
  return {
    Player: React.forwardRef(function Player(_, ref) {
      React.useImperativeHandle(ref, () => ({
        addEventListener: vi.fn(), removeEventListener: vi.fn(), getCurrentFrame: () => 0,
        isPlaying: () => false, play: vi.fn(), pause: vi.fn(), toggle: vi.fn(), seekTo: vi.fn(),
      }), []);
      return <div data-testid="preview-player" />;
    }),
  };
});
afterEach(cleanup);

const scenarios = ['slide-push', 'wipe', 'zoom-through', 'cross-fade'].flatMap((id) =>
  (['exact', 'wrong-pack', 'wrong-revision'] as const).map((mode) => ({ id, mode })),
);

async function savedTransition({ id, mode }: typeof scenarios[number]) {
  const projectId = 'transition-' + id + '-' + mode;
  setAdmittedElementScope(projectId, []);
  const matches = ASTRID_TRANSITION_CATALOG.filter((row) => row.transitionId === id && row.packId === 'rendering');
  expect(matches).toHaveLength(1);
  const exact = { id, kind: 'transition' as const, packId: 'rendering', revision: matches[0].revision };
  const ref = mode === 'wrong-pack' ? { ...exact, packId: 'other' }
    : mode === 'wrong-revision' ? { ...exact, revision: 'sha256:' + '0'.repeat(64) } : exact;
  const clips = ['a', 'b'].map((clipId, index) => ({
    id: clipId, track: 'V1', at: index * 2, hold: 2, clipType: 'hold',
  }));
  const context = buildAstridAgentElementContext({
    astridTransitions: ASTRID_TRANSITION_CATALOG,
    clips: clips.map((c) => ({ id: c.id, trackId: c.track, at: c.at, duration: c.hold })),
  });
  const config = {
    output: { resolution: '1280x720', fps: 30, file: 'preview.mp4' },
    tracks: [{ id: 'V1', kind: 'visual', label: 'V1' }], clips,
  };
  const save = vi.fn<ElementTimelineRoutes['save']>(async (_, input) => ({
    config: input.config, registry: input.registry, config_version: 8,
  }));
  const adapter = new AstridElementOperationAdapter(context, {
    get: async () => ({ config, registry: {}, config_version: 7 }), save,
  }, projectId);
  const op = {
    name: 'timeline.apply_transition', project: projectId, timeline: 'main', expected_version: 7,
    from_clip: 'a', to_clip: 'b', transition: exact,
  };
  if (mode !== 'exact') {
    await expect(adapter.execute({ ...op, transition: ref })).rejects.toThrow(/not registered/);
    expect(save).not.toHaveBeenCalled();
  }
  if (mode === 'exact') {
    await expect(adapter.execute({ ...op, transition: { ...exact, packId: undefined } })).rejects.toThrow();
    expect(save).not.toHaveBeenCalled();
  }
  const result = await adapter.execute(op);
  expect(save).toHaveBeenCalledTimes(1);
  const saved = result.config!;
  const incoming = saved.clips[1];
  expect(incoming.elementRef).toEqual(exact);
  expect(incoming.transition).toMatchObject({ type: id, revision: exact.revision, duration: 8 / 30 });
  // Simulate opening a document containing an invalid pinned reference, without authorizing that edit.
  const clip = { ...incoming, elementRef: ref, transition: { ...incoming.transition!, revision: ref.revision } };
  const resolveComponent = vi.fn(host.resolveComponent);
  const runtime = { project: { projectId }, astridElementHost: { ...host, resolveComponent } } as unknown as VideoEditorRuntimeContextValue;
  const timeline = { ...saved, clips: [saved.clips[0], clip] } as ResolvedTimelineConfig;
  return { ref, runtime, resolveComponent, timeline, clip, projectId };
}

describe('typed rendering transitions', () => {
  it.each(scenarios)('preview distinguishes $id / $mode when the project read fails', async (scenario) => {
    const { ref, runtime, resolveComponent, timeline, projectId } = await savedTransition(scenario);
    render(<VideoEditorRuntimeProvider value={runtime}>
      <RemotionPreview config={timeline} onTimeUpdate={vi.fn()} playerContainerRef={createRef<HTMLDivElement>()} />
    </VideoEditorRuntimeProvider>);
    expect(screen.getByTestId('preview-player')).toBeInTheDocument();
    expect(resolveComponent).toHaveBeenCalledWith(ref.id, ref.kind, ref.packId, ref.revision);
    expect(screen.queryByRole('alert')).toBeNull();
    await act(async () => {
      await refreshAdmittedElements(async () => { throw new Error('injected unrelated read failure'); });
    });
    expect(getAdmittedElementReadiness()).toMatchObject({ projectId, phase: 'error' });
    if (scenario.mode === 'exact') {
      expect(screen.queryByRole('alert')).toBeNull();
      expect(host.resolveComponent(ref.id, ref.kind, ref.packId, ref.revision)).toBeTypeOf('function');
    } else {
      expect(screen.getByRole('alert')).toHaveTextContent(/Preview pack could not be loaded/);
      expect(host.resolveComponent(ref.id, ref.kind, ref.packId, ref.revision)).toBeUndefined();
    }
  });

  it.each(scenarios)('effects uses the exact saved host reference for $id / $mode', async (scenario) => {
    const { ref, runtime, resolveComponent, clip } = await savedTransition(scenario);
    const props = {
      clip, onChange: vi.fn(), effectResources: {}, clipTypeResolution: { status: 'unavailable' },
      isEffectLayer: false, isSequenceClip: false, registry: {}, currentTime: 0, creatorOpen: false,
      setCreatorOpen: vi.fn(), editingEffect: null, setEditingEffect: vi.fn(), hasActiveAstridElementParams: true,
    } as unknown as ComponentProps<typeof ClipEffectsTab>;
    const view = render(<VideoEditorRuntimeProvider value={runtime}><ClipEffectsTab {...props} /></VideoEditorRuntimeProvider>);
    if (scenario.mode === 'exact') {
      expect(resolveComponent).toHaveBeenCalledWith(ref.id, ref.kind, ref.packId, ref.revision);
      expect(view.container).toBeEmptyDOMElement();
    } else {
      expect(resolveComponent).not.toHaveBeenCalled();
      expect(screen.getByText('hold is not available in this editor build.')).toBeInTheDocument();
    }
  });
});

describe('installed built-in transition previews', () => {
  it.each([
    { id: 'slide-push', style: { transform: 'translateX(50%)' } },
    { id: 'wipe', style: { clipPath: 'inset(0 50% 0 0)' } },
    { id: 'zoom-through', style: { opacity: '0.5', transform: 'scale(1.06)' } },
  ])('renders the saved $id clip without granting export', async ({ id, style }) => {
    const { clip, ref, timeline } = await savedTransition({ id, mode: 'exact' });
    const Preview = host.resolveComponent(id, ref.kind, ref.packId, ref.revision)!;
    expect(host.resolveComponent(id, ref.kind, undefined, ref.revision)).toBeUndefined();
    expect(host.resolveComponent(id, 'effect', ref.packId, ref.revision)).toBeUndefined();
    const record = resolveTransition(id);
    expect(record?.provenance).toBe('built-in');
    expect(record?.renderability?.capabilities).toEqual(expect.arrayContaining([
      expect.objectContaining({ route: 'preview', status: 'supported' }),
      expect.objectContaining({ route: 'browser-export', status: 'blocked' }),
      expect.objectContaining({ route: 'worker-export', status: 'blocked' }),
    ]));
    const scan = scanExportConfig(
      timeline, collectBuiltInKnownIds(), collectExtensionDeclaredIds([]), undefined, createTransitionSnapshot(),
    );
    expect(scan.blockers.filter(blocker => blocker.id.startsWith(`export.transition.${clip.id}.${id}.`))
      .map(blocker => blocker.route).sort()).toEqual(['browser-export', 'worker-export']);
    const props = { params: {}, fps: 30, theme: toRuntimeTheme(DEFAULT_THEME) };
    const view = render(<Preview {...props} clip={clip}><span>incoming</span></Preview>);
    expect(view.queryByTestId('missing-transition-placeholder')).toBeNull();
    expect(view.getByText('incoming').parentElement?.style).toMatchObject(style);

    const transition = clip.transition;
    for (const mismatch of [
      { ...clip, transition: { ...transition, id: id === 'wipe' ? 'slide-push' : 'wipe' } },
      { ...clip, transition: { ...transition, type: 'fade' } },
      { ...clip, transition: { ...transition, revision: 'wrong' } },
      { ...clip, transition: { ...transition, revision: undefined } },
      { ...clip, elementRef: { ...ref, packId: 'other' } },
      { ...clip, elementRef: { ...ref, packId: undefined } },
      { ...clip, elementRef: { ...ref, revision: 'wrong' } },
      { ...clip, elementRef: undefined },
    ]) {
      view.rerender(<Preview {...props} clip={mismatch}><span>incoming</span></Preview>);
      expect(view.getByTestId('missing-transition-placeholder')).toHaveAttribute('data-clip-id', clip.id);
      expect(view.queryByText('incoming')).toBeNull();
    }
  });
});
