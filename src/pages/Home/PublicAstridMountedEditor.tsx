import { Component, lazy, Suspense, useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode, type RefCallback } from 'react';
import type { PreviewHandle } from '@/tools/video-editor/components/PreviewPanel/RemotionPreview.tsx';
import { useOptionalPreviewMediaFailure } from '@/tools/video-editor/compositions/PreviewMediaFailureContext.tsx';
import { createJourneySession } from './journey/journeyTimeline.ts';
import { JourneyPublisher } from './journey/journeyTimelinePublisher.tsx';
import { generationTrackHeights } from './journey/useJourneyPose.ts';
import { mixAt } from './journey/journeyTiming.ts';
import { EDIT, EXTEND, GENERATE, useJourney } from './journey/JourneyContext.ts';
import { PublicAstridEditorProvider } from './PublicAstridEditorProvider.tsx';
import {
  PublicAstridInitialSelection,
  PublicAstridInspector,
  PublicAstridPlaybackCoordinator,
  PublicAstridPreview,
  PublicAstridTimeline,
} from './PublicAstridEditorParts.tsx';
import type { PublicAstridExampleBundle } from './publicAstridExample.tsx';
import './PublicAstridMountedEditor.css';

export interface PublicAstridMountedEditorProps {
  example: PublicAstridExampleBundle;
  audience: 'app' | 'agent';
  timelineRowHeight?: number;
  attempt: number;
  active?: boolean;
  transportOutlet: HTMLDivElement | null;
  onTransportOutletChange: (outlet: HTMLDivElement | null) => void;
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
  conversationHeaderAction?: ReactNode;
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
export function PublicAstridMountedEditor({
  example,
  audience,
  timelineRowHeight = 52,
  attempt,
  active = true,
  transportOutlet,
  onTransportOutletChange,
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
  conversationHeaderAction,
}: PublicAstridMountedEditorProps) {
  const [session] = useState(() => createJourneySession(example));
  const { section, step } = useJourney();
  const appView = audience === 'app';
  const agentView = audience === 'agent';
  const [conversationRequested, setConversationRequested] = useState(agentView);
  const [conversationAttempt, setConversationAttempt] = useState(0);
  const [LazyConversation, setLazyConversation] = useState(createLazyScriptedConversation);
  useEffect(() => {
    if (agentView || preloadConversation) setConversationRequested(true);
  }, [agentView, preloadConversation]);
  const retryConversation = useCallback(() => {
    setConversationAttempt((attempt) => attempt + 1);
    setLazyConversation(() => createLazyScriptedConversation());
  }, []);
  const markConversationReady = useCallback(() => onConversationReady(attempt), [attempt, onConversationReady]);
  const markInspectorReady = useCallback(() => onInspectorReady(attempt), [attempt, onInspectorReady]);
  const markTimelineReady = useCallback(() => onTimelineReady(attempt), [attempt, onTimelineReady]);
  const bindTransportOutlet = useCallback((element: HTMLDivElement | null) => {
    transportRef(element);
    onTransportOutletChange(element);
  }, [onTransportOutletChange, transportRef]);
  // One player for the public surface: the mount point owns its handles and hands the
  // same refs to the preview and to the activity policy, which used to share them
  // through the editor store.
  const previewRef = useRef<PreviewHandle>(null);
  const playerContainerRef = useRef<HTMLDivElement>(null);

  return (
    <PublicAstridEditorProvider example={session.example} previewFailureEnabled>
      <PublicAstridInitialSelection />
      <PublicAstridPlaybackCoordinator audience={audience} active={active && section === 1} previewRef={previewRef} />
      <div className="astrid-editor-tilt">
        <div className="astrid-editor-surfaces" data-astrid-editor-root>
          <section
            className="astrid-surface astrid-player-surface"
            ref={playerRef}
            aria-label="Composition preview"
            aria-hidden={!appView}
            data-astrid-player-state={appView ? 'active' : 'background'}
          >
            <PublicAstridPreview transportOutlet={transportOutlet} previewRef={previewRef} playerContainerRef={playerContainerRef} />
          </section>
          <aside
            className="astrid-surface astrid-inspector-surface"
            ref={inspectorRef}
            id="astrid-public-inspector"
            aria-label="Inspector"
            aria-hidden={!appView}
          >
            <PublicAstridInspector active={active} onReady={markInspectorReady} />
          </aside>
          <section
            className="astrid-surface astrid-timeline-surface"
            ref={timelineRef}
            onWheelCapture={(event) => {
              // Keep pinch and browser zoom out of the editor's native zoom handler.
              if (event.ctrlKey || event.metaKey) event.stopPropagation();
            }}
            style={section > 1 ? {
              '--j-volume': mixAt(section === EDIT ? step : section >= EXTEND ? 6 : 0).volume,
              '--j-picture-height': section === GENERATE ? `${generationTrackHeights.V1}px` : undefined,
              '--j-row-height': `${timelineRowHeight}px`,
            } as CSSProperties : undefined}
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
          </section>
          <aside
            className="astrid-surface astrid-chat-surface"
            ref={chatRef}
            aria-label="Agent conversation"
            aria-hidden={!agentView}
          >
            {conversationRequested && (
              <ConversationErrorBoundary
                key={conversationAttempt}
                onRetry={retryConversation}
                onFailure={markConversationReady}
              >
                <Suspense fallback={<div className="astrid-conversation-loading" role="status">Loading {example.metadata.title} conversation…</div>}>
                  <LazyConversation
                    onReady={markConversationReady}
                    onOpenVerifiedResult={onOpenVerifiedResult}
                    active={conversationActive}
                    headerAction={conversationHeaderAction}
                  />
                </Suspense>
              </ConversationErrorBoundary>
            )}
          </aside>
        </div>
      </div>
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
    </PublicAstridEditorProvider>
  );
}
