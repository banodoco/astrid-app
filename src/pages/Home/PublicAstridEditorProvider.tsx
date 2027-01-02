import { useState, type ReactNode } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, useInRouterContext } from 'react-router-dom';
import { EditorRuntimeRoot } from '@/tools/video-editor/contexts/EditorRuntimeRoot.tsx';
import { PublicPreviewMediaFailureProvider, type PreviewVideoRequest } from '@/tools/video-editor/compositions/PreviewMediaFailureContext.tsx';
import { createVideoEditorEffectCatalog } from '@/tools/video-editor/lib/effect-catalog.ts';
import { createVideoEditorSequenceComponentCatalog } from '@/tools/video-editor/lib/sequence-component-catalog.ts';
import { PUBLIC_TIMELINE_SERVICE_HOOKS } from '@/tools/video-editor/runtime/timelineHostServiceHooks.ts';
import { assetRegistryQueryKey, timelineQueryKey } from '@/tools/video-editor/hooks/useTimeline.ts';
import type { TimelineData } from '@/tools/video-editor/lib/timeline-data.ts';
import type { TimelineEditability } from '@/tools/video-editor/lib/timeline-editability.ts';
import { PUBLIC_ASTRID_ELEMENT_HOST } from './astrid-public-host.tsx';
import { PublicAstridExampleProvider, type PublicAstridExampleBundle } from './publicAstridExample.tsx';

const DENIED = Object.freeze({allowed: false, reason: 'timeline_read_only' as const});
export const PUBLIC_ASTRID_READ_ONLY_EDITABILITY: TimelineEditability = Object.freeze({
  checkTimeline: () => DENIED,
  check: () => DENIED,
  checkMove: () => DENIED,
});

const EMPTY_EFFECT_CATALOG = createVideoEditorEffectCatalog();
const EMPTY_SEQUENCE_CATALOG = createVideoEditorSequenceComponentCatalog();

function createPublicQueryClient(preparedTimelineId?: string): QueryClient {
  const client = new QueryClient({defaultOptions: {queries: {retry: false}}});
  if (preparedTimelineId) {
    // A direct chapter link can invalidate the opening cut in the child's
    // effect before the parent query subscribes. Read that new cut on mount
    // while still avoiding a duplicate read of the unmodified introduction.
    client.setQueryDefaults(timelineQueryKey(preparedTimelineId), {
      refetchOnMount: query => query.state.isInvalidated,
    });
    client.setQueryDefaults(assetRegistryQueryKey(preparedTimelineId), {refetchOnMount: false});
  }
  return client;
}

// Some WebCodecs implementations emit the string "unspecified" for untagged
// H.264 frames. The bundled media decoder rejects that value after startup,
// too late for its own native fallback. Probe the enum, not the user agent.
function needsNativeVideoPreview(): boolean {
  if (typeof VideoColorSpace === 'undefined') return false;
  const unspecified = 'unspecified' as VideoColorPrimaries;
  try {
    return new VideoColorSpace({primaries: unspecified}).primaries === unspecified;
  } catch {
    return false;
  }
}

/** One runtime parent for public preview, timeline, and inspector. */
export function PublicAstridEditorProvider({
  children,
  example,
  initialTimelineData,
  openingVideo,
  previewFailureEnabled = false,
}: {
  children: ReactNode;
  example: PublicAstridExampleBundle;
  initialTimelineData?: TimelineData;
  openingVideo?: PreviewVideoRequest;
  previewFailureEnabled?: boolean;
}) {
  const [queryClient] = useState(() => createPublicQueryClient(initialTimelineData ? example.timelineId : undefined));
  const [preferNativeVideo] = useState(needsNativeVideoPreview);
  const hasRouter = useInRouterContext();
  const editor = (
    <EditorRuntimeRoot
      astridElementHost={PUBLIC_ASTRID_ELEMENT_HOST}
      dataProvider={example.dataProvider}
      timelineServices={PUBLIC_TIMELINE_SERVICE_HOOKS}
      timelineId={example.timelineId}
      initialTimelineData={initialTimelineData}
      timelineName={example.metadata.timelineName}
      timelineEditability={PUBLIC_ASTRID_READ_ONLY_EDITABILITY}
      effectCatalog={EMPTY_EFFECT_CATALOG}
      sequenceComponentCatalog={EMPTY_SEQUENCE_CATALOG}
      runtime={{assetResolver: example.dataProvider, exporter: null, hostContext: null}}
      enableMutationServices={false}
      enableLiveServices={false}
      enableRenderExport={false}
      timelineOverlaysEnabled={false}
    >
      {children}
    </EditorRuntimeRoot>
  );

  return (
    <PublicAstridExampleProvider example={example}>
      <QueryClientProvider client={queryClient}>
        <PublicPreviewMediaFailureProvider enabled={previewFailureEnabled} preferNativeVideo={preferNativeVideo} openingVideo={openingVideo}>
          {hasRouter ? editor : <MemoryRouter initialEntries={['/']}>{editor}</MemoryRouter>}
        </PublicPreviewMediaFailureProvider>
      </QueryClientProvider>
    </PublicAstridExampleProvider>
  );
}
