import { Component, lazy, memo, Suspense, useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode, type RefCallback, type RefObject } from 'react';
import type { PreviewHandle } from '@/tools/video-editor/components/PreviewPanel/RemotionPreview.tsx';
import type { PropertiesPanelBody } from '@/tools/video-editor/components/PropertiesPanel/PropertiesPanelBody.tsx';
import { useOptionalPreviewMediaFailure, type PreviewVideoRequest } from '@/tools/video-editor/compositions/PreviewMediaFailureContext.tsx';
import { loadTimelineJsonFromProvider, type TimelineData } from '@/tools/video-editor/lib/timeline-data.ts';
import { createJourneySession } from './journey/journeyTimeline.ts';
import { LIGHT_STUDY_MEDIA } from './content/light-study-v1/media.ts';
import { JourneyPublisher } from './journey/journeyTimelinePublisher.tsx';
import { generationTrackHeights } from './journey/useJourneyPose.ts';
import { mixAt, OPENING_RETURN } from './journey/journeyTiming.ts';
import { EDIT, EXTEND, GENERATE, useJourney } from './journey/JourneyContext.ts';
import { ConversationContents } from './journey/ConversationWindow';
import { PaneSkeleton, PublicAstridEditorFrame } from './PublicAstridEditorFrame.tsx';
import { PublicAstridEditorProvider } from './PublicAstridEditorProvider.tsx';
import {
  PublicAstridInitialSelection,
  PublicAstridInspector,
  PublicAstridPlaybackCoordinator,
  PublicAstridPreview,
  PublicAstridTimeline,
} from './PublicAstridEditorParts.tsx';
import type { PublicAstridExampleBundle } from './publicAstridExample.tsx';
import type { PublicAstridScriptedConversation } from './PublicAstridScriptedConversation.tsx';
import './PublicAstridMountedEditor.css';

/**
 * Resolve the packaged opening cut before React mounts the editor. Give the
 * visible shell the verified source while the player and panels initialize.
 * Preparation never waits for the film or mutates the resolved timeline.
 */
export async function preparePublicAstridEditor(example: PublicAstridExampleBundle, onOpeningVideo?: (source: string) => void) {
  const opening = createJourneySession(example).example;
  // Replacement packages keep their own provider and normal query lifecycle.
  if (opening === example) return undefined;
  const { dataProvider, timelineId } = opening;
  // Leave load errors and retries to the normal editor query path.
  const data = await loadTimelineJsonFromProvider(dataProvider, dataProvider, timelineId).catch(() => undefined);
  const first = data?.resolvedConfig.clips[0];
  const film = LIGHT_STUDY_MEDIA['first-light'];
  if (first?.at === 0 && first.asset === 'first-light' && first.assetEntry?.src === film.videoUrl
    && first.assetEntry.content_sha256 === film.sha256 && first.assetEntry.type === 'video/mp4') {
    onOpeningVideo?.(film.videoUrl);
  }
  return data;
}

export interface PublicAstridMountedEditorProps {
  example: PublicAstridExampleBundle;
  initialTimelineData?: TimelineData;
  openingVideo?: PreviewVideoRequest;
  inspectorPanel?: typeof PropertiesPanelBody;
  compactInspector?: boolean;
  conversationPanel?: typeof PublicAstridScriptedConversation;
  audience: 'app' | 'agent';
  timelineRowHeight?: number;
  filmLoader?: ReactNode;
  workingPreview?: RefObject<PreviewHandle>;
  attempt: number;
  active?: boolean;
  playerRef: RefCallback<HTMLElement>;
  inspectorRef: RefCallback<HTMLElement>;
  timelineRef: RefCallback<HTMLElement>;
  chatRef: RefCallback<HTMLElement>;
  transportRef: RefCallback<HTMLDivElement>;
  onConversationReady: (attempt: number) => void;
  onInspectorReady: (attempt: number) => void;
  onTimelineReady: (attempt: number) => void;
  /** Mount the Agent conversation in the background (e.g. once App has finished loading). */
  preloadConversation: boolean;
  /** The conversation is on screen (Agent, once the editor has been revealed). */
  conversationActive: boolean;
  onOpenVerifiedResult: () => void;
}

interface ConversationErrorBoundaryProps {
  children: ReactNode;
  onRetry: () => void;
  onFailure: () => void;
}

interface ConversationErrorBoundaryState {
  hasError: boolean;
}

function createLazyScriptedConversation() {
  return lazy(() => import('./PublicAstridScriptedConversation.tsx').then((module) => ({
    default: module.PublicAstridScriptedConversation,
  })));
}

class ConversationErrorBoundary extends Component<ConversationErrorBoundaryProps, ConversationErrorBoundaryState> {
  state: ConversationErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): ConversationErrorBoundaryState {
    return { hasError: true };
  }

  componentDidCatch() {
    this.props.onFailure();
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="astrid-conversation-load-error" role="alert" tabIndex={-1}>
          <p>The example conversation could not be loaded.</p>
          <button type="button" onClick={this.props.onRetry}>Try again</button>
        </div>
      );
    }
    return this.props.children;
  }
}

/** Retry the failed clip in place, keeping the editor, selection and conversation mounted. */
function PreviewRetry() {
  const policy = useOptionalPreviewMediaFailure();
  useEffect(() => {
    if (!policy?.failure || !policy.retryPending) return;
    const { clipId, source } = policy.failure;
    const token = policy.retryTokenFor(clipId, source);
    const timer = window.setTimeout(() => policy.markRetryFailed(clipId, source, token), 5_000);
    return () => window.clearTimeout(timer);
  }, [policy]);
  if (!policy?.enabled || !policy.failure) return null;
  return (
    <button className="astrid-preview-retry" type="button" onClick={policy.retry} disabled={policy.retryPending}>
      {policy.retryPending ? 'Retrying…' : 'Retry video'}
    </button>
  );
}

/** Loads the real shared editor only after the light landing shell can paint. */
export const PublicAstridMountedEditor = memo(function PublicAstridMountedEditor({
  example,
  initialTimelineData,
  openingVideo,
  ...props
}: PublicAstridMountedEditorProps) {
  const [session] = useState(() => createJourneySession(example));
  return (
    <PublicAstridEditorProvider example={session.example} initialTimelineData={initialTimelineData} openingVideo={openingVideo} previewFailureEnabled>
      <EditorSurfaces {...props} session={session} />
    </PublicAstridEditorProvider>
  );
});

// Keep portal attachment and journey updates below the runtime provider.
function EditorSurfaces({
  session,
  inspectorPanel,
  compactInspector,
  conversationPanel,
  audience,
  timelineRowHeight = 52,
  filmLoader,
  workingPreview,
  attempt,
  active = true,
  playerRef,
  inspectorRef,
  timelineRef,
  chatRef,
  transportRef,
  onConversationReady,
  onInspectorReady,
  onTimelineReady,
  onOpenVerifiedResult,
  preloadConversation,
  conversationActive,
}: Omit<PublicAstridMountedEditorProps, 'example' | 'initialTimelineData' | 'openingVideo'> & {session: ReturnType<typeof createJourneySession>}) {
  const [transportOutlet, setTransportOutlet] = useState<HTMLDivElement | null>(null);
  const { section, step } = useJourney();
  const appView = audience === 'app';
  const agentView = audience === 'agent';
  const [conversationRequested, setConversationRequested] = useState(agentView);
  const [conversationAttempt, setConversationAttempt] = useState(0);
  const [LazyConversation, setLazyConversation] = useState(createLazyScriptedConversation);
  const Conversation = conversationAttempt === 0 && conversationPanel ? conversationPanel : LazyConversation;
  useEffect(() => {
    if (conversationRequested) return;
    if (agentView) {
      setConversationRequested(true);
      return;
    }
    if (!active || !preloadConversation) return;
    // Let the working App controls paint before mounting the hidden chat.
    // A switch to Agent cancels this callback and mounts it immediately.
    const warm = () => setConversationRequested(true);
    if (typeof window.requestIdleCallback === 'function' && typeof window.cancelIdleCallback === 'function') {
      const idle = window.requestIdleCallback(warm, { timeout: 1500 });
      return () => window.cancelIdleCallback(idle);
    }
    const timer = window.setTimeout(warm, 250);
    return () => window.clearTimeout(timer);
  }, [active, agentView, conversationRequested, preloadConversation]);
  const retryConversation = useCallback(() => {
    setConversationAttempt((attempt) => attempt + 1);
    setLazyConversation(() => createLazyScriptedConversation());
  }, []);
  const markConversationReady = useCallback(() => onConversationReady(attempt), [attempt, onConversationReady]);
  const markInspectorReady = useCallback(() => onInspectorReady(attempt), [attempt, onInspectorReady]);
  const markTimelineReady = useCallback(() => onTimelineReady(attempt), [attempt, onTimelineReady]);
  const bindTransportOutlet = useCallback((element: HTMLDivElement | null) => {
    transportRef(element);
    setTransportOutlet(element);
  }, [transportRef]);
  // One player for the public surface: the mount point owns its handles and hands the
  // same refs to the preview and to the activity policy, which used to share them
  // through the editor store.
  const localPreview = useRef<PreviewHandle>(null);
  const previewRef = workingPreview ?? localPreview;
  const playerContainerRef = useRef<HTMLDivElement>(null);

  return (
    <>
      <PublicAstridInitialSelection />
      <PublicAstridPlaybackCoordinator audience={audience} active={active && section === 1} previewRef={previewRef} />
      <PublicAstridEditorFrame
        appView={appView}
        filmLoader={filmLoader}
        playerRef={playerRef}
        preview={<PublicAstridPreview atHero={section === 1} transportOutlet={transportOutlet} previewRef={previewRef} playerContainerRef={playerContainerRef} />}
      >
        <aside
          className="astrid-surface astrid-inspector-surface"
          ref={inspectorRef}
          id="astrid-public-inspector"
          aria-label="Inspector"
          aria-hidden={!appView}
        >
          <PublicAstridInspector active={active} onReady={markInspectorReady} panel={inspectorPanel} compact={compactInspector} />
          <PaneSkeleton />
        </aside>
        <section
          className="astrid-surface astrid-timeline-surface"
          ref={timelineRef}
          style={section > 1 ? {
            '--j-volume': mixAt(section === EDIT ? step : section >= EXTEND ? 6 : 0).volume,
            '--j-picture-height': section === GENERATE ? `${generationTrackHeights.V1}px` : undefined,
            '--j-row-height': `${timelineRowHeight}px`,
          } as CSSProperties : {
            '--j-return-hold': `${OPENING_RETURN.scoreMs}ms`,
            '--j-return-slide': `${OPENING_RETURN.pictureMs}ms`,
          } as CSSProperties}
          aria-label="Timeline"
          aria-hidden={!appView}
        >
          <JourneyPublisher session={session} />
          <PublicAstridTimeline
            active={active}
            onReady={markTimelineReady}
            rowHeight={timelineRowHeight}
            trackHeights={section === GENERATE ? generationTrackHeights : undefined}
          />
          <PaneSkeleton />
        </section>
        <aside
          className="astrid-surface astrid-chat-surface"
          ref={chatRef}
          aria-label="Agent conversation"
          aria-hidden={!agentView}
        >
          <ConversationContents home>
            {conversationRequested && (
              <ConversationErrorBoundary
                key={conversationAttempt}
                onRetry={retryConversation}
                onFailure={markConversationReady}
              >
                <Suspense fallback={<div className="astrid-conversation-loading" role="status">Loading {session.example.metadata.title} conversation…</div>}>
                  <Conversation
                    onReady={markConversationReady}
                    onOpenVerifiedResult={onOpenVerifiedResult}
                    active={conversationActive}
                  />
                </Suspense>
              </ConversationErrorBoundary>
            )}
          </ConversationContents>
          <PaneSkeleton />
        </aside>
      </PublicAstridEditorFrame>
      <div
        className="astrid-preview-transport-outlet"
        data-astrid-rider="app"
        ref={bindTransportOutlet}
        aria-label="Preview playback controls"
        aria-hidden={!appView}
        {...(agentView ? { inert: '' } : {})}
      >
        {active && appView && section === 1 && <PreviewRetry />}
      </div>
    </>
  );
}
