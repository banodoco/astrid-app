import { createRef, forwardRef } from 'react';
import type { PreviewHandle } from '@/tools/video-editor/components/PreviewPanel/RemotionPreview.tsx';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createVideoEditorEffectCatalog,
  EffectCatalogProvider,
} from '@/tools/video-editor/hooks/useEffectResources.ts';
import { PublicAstridInspector, PublicAstridPreview } from './PublicAstridEditorParts.tsx';

const mocks = vi.hoisted(() => ({
  onEffectResources: vi.fn(),
  useTimelineEditorData: vi.fn(),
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
  usePublicAstridExample: () => ({ silentVideoWaveformAssetHashes: { shot: 'verified' } }),
}));

vi.mock('@/tools/video-editor/hooks/timelineStore.ts', () => ({
  useTimelineEditorData: mocks.useTimelineEditorData,
  useTimelinePlaybackContext: () => ({}),
  useTimelineStoreApiSafe: () => null,
}));

vi.mock('@/tools/video-editor/components/PreviewPanel/RemotionPreview.tsx', () => ({
  RemotionPreview: forwardRef<PreviewHandle, { silentPreview: boolean }>(({ silentPreview }, _ref) => (
    <div data-testid="player" data-silent={silentPreview} />
  )),
}));

describe('PublicAstridPreview', () => {
  const shot = { asset: 'shot', assetEntry: { type: 'video/mp4', content_sha256: 'verified' } };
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
    render(<PublicAstridPreview transportOutlet={null} previewRef={createRef<PreviewHandle>()} playerContainerRef={createRef<HTMLDivElement>()} />);
    expect(screen.getByTestId('player')).toHaveAttribute('data-silent', String(silent));
  });
});

function renderInspector(effectCatalog: ReturnType<typeof createVideoEditorEffectCatalog>) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <EffectCatalogProvider value={effectCatalog}>
        <PublicAstridInspector />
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
});
