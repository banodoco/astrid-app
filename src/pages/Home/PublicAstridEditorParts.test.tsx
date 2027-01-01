import { createRef, forwardRef } from 'react';
import type { PreviewHandle } from '@/tools/video-editor/components/PreviewPanel/RemotionPreview.tsx';
import type { PropertiesPanelBody } from '@/tools/video-editor/components/PropertiesPanel/PropertiesPanelBody.tsx';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { buildTimelineData } from '@/tools/video-editor/lib/timeline-data.ts';
import { PublicPreviewMediaFailureProvider, useOptionalPreviewMediaFailure } from '@/tools/video-editor/compositions/PreviewMediaFailureContext.tsx';
import type { ResolvedTimelineClip, ResolvedTimelineConfig } from '@/tools/video-editor/types/index.ts';
import {
  createVideoEditorEffectCatalog,
  EffectCatalogProvider,
} from '@/tools/video-editor/hooks/useEffectResources.ts';
import { LIGHT_STUDY_METADATA } from './content/light-study-v1/metadata.ts';
import { LIGHT_STUDY_REGISTRY, LIGHT_STUDY_TIMELINE } from './content/light-study-v1/timeline.ts';
import { PublicAstridInspector, PublicAstridPreview } from './PublicAstridEditorParts.tsx';

const mocks = vi.hoisted(() => ({
  onEffectResources: vi.fn(),
  usePublicAstridExample: vi.fn(),
  useTimelineEditorData: vi.fn(),
  playback: {currentTime: 0, onPreviewTimeUpdate: vi.fn()},
}));

vi.mock('@/features/resources/hooks/useResources.ts', () => {
  const emptyQuery = () => ({
    data: [],
    error: null,
    isFetching: false,
    isLoading: false,
    refetch: vi.fn(),
  });
  const mutation = () => ({
    mutate: vi.fn(),
    mutateAsync: vi.fn(),
  });
  return {
    useCreateResource: mutation,
    useDeleteResource: mutation,
    useListPublicResources: emptyQuery,
    useListResources: emptyQuery,
    useUpdateResource: mutation,
  };
});

vi.mock('@/tools/video-editor/components/PropertiesPanel/PropertiesPanelBody.tsx', () => ({
  PropertiesPanelBody: ({ effectResources }: { effectResources: unknown }) => {
    mocks.onEffectResources(effectResources);
    return <div data-testid="public-properties-body" />;
  },
}));

vi.mock('./publicAstridExample.tsx', () => ({
  usePublicAstridExample: mocks.usePublicAstridExample,
}));

vi.mock('@/tools/video-editor/hooks/timelineStore.ts', () => ({
  useTimelineDataSelector: (select: (data: {resolvedConfig: ResolvedTimelineConfig}) => unknown) => select(mocks.useTimelineEditorData()),
  useTimelineStoreApi: () => ({getState: () => ({playback: mocks.playback})}),
  useTimelineStoreApiSafe: () => null,
}));

vi.mock('@/tools/video-editor/components/PreviewPanel/RemotionPreview.tsx', () => ({
  RemotionPreview: forwardRef<PreviewHandle, {
    config: ResolvedTimelineConfig;
    initialTime: number;
    onTimeUpdate: (time: number) => void;
    silentPreview: boolean;
    canSkipCompositionFonts?: (config: ResolvedTimelineConfig) => boolean;
  }>(function Player({ config, initialTime, onTimeUpdate, silentPreview, canSkipCompositionFonts }, _ref) {
    const policy = useOptionalPreviewMediaFailure();
    return <button type="button" onClick={() => onTimeUpdate(3)} data-testid="player" data-time={initialTime}
      data-native={!!policy?.preferNativeVideo} data-silent={silentPreview} data-skip-fonts={canSkipCompositionFonts?.(config) ?? false} />;
  }),
}));

beforeEach(() => {
  mocks.playback = {currentTime: 0, onPreviewTimeUpdate: vi.fn()};
  mocks.usePublicAstridExample.mockReturnValue({
    metadata: LIGHT_STUDY_METADATA,
    silentVideoWaveformAssetHashes: { shot: 'verified' },
  });
});

function renderPreview() {
  return render(<PublicAstridPreview transportOutlet={null} previewRef={createRef<PreviewHandle>()} playerContainerRef={createRef<HTMLDivElement>()} />);
}

describe('PublicAstridPreview', () => {
  const shot = { asset: 'shot', assetEntry: { type: 'video/mp4', content_sha256: 'verified' } };
  it('seeds the clock once and delivers each frame to the current focus policy', () => {
    mocks.useTimelineEditorData.mockReturnValue({resolvedConfig: {clips: [shot]}});
    mocks.playback.currentTime = 2;
    const previous = mocks.playback.onPreviewTimeUpdate;
    renderPreview();
    const player = screen.getByTestId('player');
    expect(player).toHaveAttribute('data-time', '2');
    mocks.playback = {currentTime: 3, onPreviewTimeUpdate: vi.fn()};
    player.click();
    expect(previous).not.toHaveBeenCalled();
    expect(mocks.playback.onPreviewTimeUpdate).toHaveBeenCalledWith('preview:main', 3);
  });

  it.each([
    ['the complete silent project', [shot], true],
    [
      'a replaced video',
      [{ asset: 'shot', assetEntry: { ...shot.assetEntry, content_sha256: 'new' } }],
      false,
    ],
    [
      'a different media type',
      [{ asset: 'shot', assetEntry: { ...shot.assetEntry, type: 'audio/mpeg' } }],
      false,
    ],
    ['a second clip with no proof', [shot, { ...shot, asset: 'other' }], false],
    ['an unresolved asset', [{ asset: 'shot' }], false],
    ['an empty timeline', [], false],
  ] as const)('sets the correct audio policy for %s', (_description, clips, silent) => {
    mocks.useTimelineEditorData.mockReturnValue({ resolvedConfig: { clips } });
    renderPreview();
    expect(screen.getByTestId('player')).toHaveAttribute('data-silent', String(silent));
  });

  it('skips composition fonts for the authored Light study preview after timeline resolution', async () => {
    const data = await buildTimelineData(LIGHT_STUDY_TIMELINE, LIGHT_STUDY_REGISTRY, (file) => file);
    mocks.useTimelineEditorData.mockReturnValue(data);
    renderPreview();
    expect(screen.getByTestId('player')).toHaveAttribute('data-skip-fonts', 'true');
  });

  it.each(['probably', ''] as const)('uses the native decoder only for supported, verified Light study footage (support "%s")', async support => {
    const probe = vi.spyOn(HTMLMediaElement.prototype, 'canPlayType').mockReturnValue(support);
    try {
      const { resolvedConfig } = await buildTimelineData(LIGHT_STUDY_TIMELINE, LIGHT_STUDY_REGISTRY, file => file);
      const proofs = Object.fromEntries(resolvedConfig.clips.map(clip => [clip.asset, clip.assetEntry!.content_sha256]));
      const opening = {source: resolvedConfig.clips[0].assetEntry!.src, ready: Promise.resolve('blob:opening')};
      const preview = (config: ResolvedTimelineConfig, hashes = proofs, id = LIGHT_STUDY_METADATA.id, prepared = true) => {
        mocks.usePublicAstridExample.mockReturnValue({metadata: {id}, silentVideoWaveformAssetHashes: hashes});
        mocks.useTimelineEditorData.mockReturnValue({resolvedConfig: config});
        return <PublicPreviewMediaFailureProvider enabled openingVideo={prepared ? opening : undefined}>
          <PublicAstridPreview transportOutlet={null} previewRef={createRef<PreviewHandle>()} playerContainerRef={createRef<HTMLDivElement>()} />
        </PublicPreviewMediaFailureProvider>;
      };
      const view = render(preview(resolvedConfig));
      const player = screen.getByTestId('player');
      expect(probe).toHaveBeenCalledWith('video/mp4; codecs="avc1.64001f"');
      expect(player).toHaveAttribute('data-native', String(!!support));
      // A cold Agent or Save-Data visit has no reusable object URL.
      view.rerender(preview(resolvedConfig, proofs, LIGHT_STUDY_METADATA.id, false));
      expect(player).toHaveAttribute('data-native', 'false');
      view.rerender(preview(resolvedConfig));
      expect(player).toHaveAttribute('data-native', String(!!support));
      const [first, ...others] = resolvedConfig.clips;
      const changed = (change: Partial<ResolvedTimelineClip>) => ({...resolvedConfig, clips: [{...first, ...change}, ...others]});
      for (const config of [
        changed({assetEntry: {...first.assetEntry!, src: '/replacement.mp4'}}),
        changed({transition: {type: 'crossfade', duration: 0.5}}),
        changed({speed: 0.5}),
      ]) {
        view.rerender(preview(config));
        expect(player).toHaveAttribute('data-native', 'false');
      }
      view.rerender(preview(resolvedConfig, {}));
      expect(player).toHaveAttribute('data-native', 'false');
      view.rerender(preview(resolvedConfig, proofs, 'other-example'));
      expect(player).toHaveAttribute('data-native', 'false');
      expect(screen.getByTestId('player')).toBe(player);
    } finally {
      probe.mockRestore();
    }
  });

  it.each<[string, Partial<ResolvedTimelineClip>]>([
    ['text', { clipType: 'text', text: { content: 'Title' } }],
    ['an effect', { effects: { blur: 1 } }],
    ['an animation', { elementRef: { kind: 'animation', id: 'flash', revision: 'v1' } }],
    ['a transition', { transition: { type: 'crossfade', duration: 0.5 } }],
    ['unverified footage', { asset: 'replacement' }],
  ])('keeps composition fonts when Light study gains %s', async (_description, change) => {
    const { resolvedConfig } = await buildTimelineData(LIGHT_STUDY_TIMELINE, LIGHT_STUDY_REGISTRY, (file) => file);
    resolvedConfig.clips[0] = { ...resolvedConfig.clips[0], ...change };
    mocks.useTimelineEditorData.mockReturnValue({ resolvedConfig });
    renderPreview();
    expect(screen.getByTestId('player')).toHaveAttribute('data-skip-fonts', 'false');
  });

  it('keeps composition fonts for other public examples', async () => {
    const data = await buildTimelineData(LIGHT_STUDY_TIMELINE, LIGHT_STUDY_REGISTRY, (file) => file);
    mocks.useTimelineEditorData.mockReturnValue(data);
    mocks.usePublicAstridExample.mockReturnValue({ metadata: { id: 'other-example' }, silentVideoWaveformAssetHashes: {} });
    renderPreview();
    expect(screen.getByTestId('player')).toHaveAttribute('data-skip-fonts', 'false');
  });
});

function renderInspector(effectCatalog: ReturnType<typeof createVideoEditorEffectCatalog>, panel?: typeof PropertiesPanelBody, onReady = vi.fn()) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <EffectCatalogProvider value={effectCatalog}>
        <PublicAstridInspector active onReady={onReady} panel={panel} />
      </EffectCatalogProvider>
    </QueryClientProvider>,
  );
}

describe('PublicAstridInspector', () => {
  beforeEach(() => {
    mocks.onEffectResources.mockReset();
  });

  it('reads the effect catalog supplied by the public editor host', async () => {
    const effectCatalog = createVideoEditorEffectCatalog();

    renderInspector(effectCatalog);

    await waitFor(() => expect(mocks.onEffectResources).toHaveBeenCalledWith(effectCatalog));
    expect(screen.getByTestId('public-properties-body')).toBeInTheDocument();
  });

  it('commits the packed inspector and signals readiness without a suspended frame', async () => {
    const {PropertiesPanelBody} = await import('@/tools/video-editor/components/PropertiesPanel/PropertiesPanelBody.tsx');
    const onReady = vi.fn();
    renderInspector(createVideoEditorEffectCatalog(), PropertiesPanelBody, onReady);
    expect(screen.getByTestId('public-properties-body')).toBeInTheDocument();
    expect(screen.queryByText('Loading inspector…')).not.toBeInTheDocument();
    expect(onReady).toHaveBeenCalledTimes(1);
  });
});
