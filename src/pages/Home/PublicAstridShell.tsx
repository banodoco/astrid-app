import { Component, lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type CSSProperties, type MouseEvent as ReactMouseEvent, type ReactNode, type RefCallback } from 'react';
import { ArrowUpRight, ChevronDown } from 'lucide-react';
import { PixelDownIcon } from './PublicAstridPixelIcons';
import { retargetMotionTiming, type PublicAstridExperience, type PublicAstridMotionClock, type PublicAstridMotionTiming } from './publicAstridMotion';
import { ACTIVE_PUBLIC_ASTRID_EXAMPLE_METADATA, loadActivePublicAstridExample } from './publicAstridExampleSelection.ts';
import type { PublicAstridMountedEditorProps } from './PublicAstridMountedEditor.tsx';
import { isEditorImportFailure, loadEditorPayload } from './publicEditorDelivery';
import { PublicAstridCallouts } from './PublicAstridCallouts.tsx';
import { PublicAstridHeroCta } from './PublicAstridHeroCta.tsx';
import { PublicAstridEditorFrame } from './PublicAstridEditorFrame.tsx';
import { MinkCircle } from './components/MinkCircle/MinkCircle';
import './PublicAstridShell.css';
import { chapterIds, sceneFor } from './journey/journeyMotion';
import { GENERATE, JourneyContext } from './journey/JourneyContext';
import { useJourneyDirector } from './journey/useJourneyDirector';
import { PendingEditor } from './journey/PendingEditor';
import { JourneyStory, JourneyStage, JourneyFinale } from './journey/Journey';
import { unreadLabel, useOpeningInbox } from './journey/JourneyMessenger';
import { desktopScene, useJourneyPose } from './journey/useJourneyPose';
import { PublicAstridSocialLinks } from './PublicAstridSocialLinks.tsx';
import { usePublicAstridLayoutGlide } from './usePublicAstridLayoutGlide';
import { usePublicAstridPlayerHeight } from './usePublicAstridPlayerHeight';
import { VISION_PATH } from './publicAstridLinks';
import { useInPageLink } from './useInPageLink';
import { usePublicAstridEnvironment, type PublicAstridEnvironment, type PublicAstridLifecycle } from './publicAstridLifecycle';
import { readPublicAstridExperience, usePublicAstridNavigation, writePublicAstridExperience } from './publicAstridNavigation';
import {
  createPublicAstridReadiness,
  isPublicAstridReadinessUsable,
  reducePublicAstridReadiness,
  retryPublicAstridReadiness,
  type PublicAstridReadiness,
  type PublicAstridReadinessEvent,
} from './publicAstridReadiness';
import {
  PUBLIC_ASTRID_SKY_REPLAY_MS,
  PUBLIC_ASTRID_SKY_REPLAY_SETTLE_MS,
  PUBLIC_ASTRID_SKY_REPLAY_TURN_MS,
  PublicAstridSky,
  usePublicAstridSkyControls,
} from './PublicAstridSky.tsx';
import type { PublicAstridSkySession } from './publicAstridSkySession';
import { usePublicAstridSkySession } from './usePublicAstridSkySession';
import { preloadPublicVisionContent, usePublishedVersion } from './publicVisionContent';

const AUDIENCE_CHOICES = [
  { audience: 'app', label: 'App' },
  { audience: 'agent', label: 'Agent' },
] as const;

const EDITOR_RELOAD_PENDING_KEY = 'astrid-public-editor-reload-pending';
/** Bound the wait for the inspector and timeline. The film can decode independently. */
const EDITOR_REVEAL_TIMEOUT_MS = 2_500;

async function loadSplitEditor() {
  const [module, example] = await Promise.all([
    import('./PublicAstridMountedEditor.tsx'),
    loadActivePublicAstridExample(),
  ]);
  return { PublicAstridMountedEditor: module.PublicAstridMountedEditor, example };
}

async function loadPublicAstridMountedEditor(attempt = 0) {
  const { PublicAstridMountedEditor: MountedEditor, example } = await loadEditorPayload(loadSplitEditor, attempt);
  return {
    default: (props: Omit<PublicAstridMountedEditorProps, 'example'>) => (
      <MountedEditor {...props} example={example} />
    ),
  };
}

interface EditorChunkBoundaryProps {
  attempt: number;
  children: ReactNode;
  fallback: ReactNode;
  onChunkFailure: (attempt: number, error: Error) => void;
}

interface EditorChunkBoundaryState {
  attempt: number;
  error: Error | null;
}

/** Keeps a failed editor import inside its reserved stage and can reset for a fresh lazy attempt. */
class EditorChunkBoundary extends Component<EditorChunkBoundaryProps, EditorChunkBoundaryState> {
  constructor(props: EditorChunkBoundaryProps) {
    super(props);
    this.state = { attempt: props.attempt, error: null };
  }

  static getDerivedStateFromProps(
    props: EditorChunkBoundaryProps,
    state: EditorChunkBoundaryState,
  ): Partial<EditorChunkBoundaryState> | null {
    return props.attempt === state.attempt ? null : { attempt: props.attempt, error: null };
  }

  static getDerivedStateFromError(error: Error): Partial<EditorChunkBoundaryState> {
    if (!isEditorImportFailure(error)) throw error;
    return { error };
  }

  componentDidCatch(error: Error): void {
    this.props.onChunkFailure(this.props.attempt, error);
  }

  render() {
    if (this.state.error && this.state.attempt === this.props.attempt) return this.props.fallback;
    return this.props.children;
  }
}

function EditorChunkReady({ attempt, active, onReady }: { attempt: number; active: boolean; onReady: (attempt: number) => void }) {
  useEffect(() => {
    if (active) onReady(attempt);
  }, [active, attempt, onReady]);
  return null;
}

type ExperienceState = PublicAstridExperience;
type MotionTiming = PublicAstridMotionTiming;

function useInactiveSurface<T extends HTMLElement = HTMLElement>(inactive: boolean): RefCallback<T> {
  return useCallback((surface: T | null) => {
    if (!surface) return;
    if (inactive) surface.setAttribute('inert', '');
    else surface.removeAttribute('inert');
  }, [inactive]);
}


function drawnAt(element: Element, x: number, y: number) {
  const box = element.getBoundingClientRect();
  return x >= box.left && x <= box.right && y >= box.top && y <= box.bottom;
}

function routeAnnouncement(state: ExperienceState): string {
  return state.audience === 'app' ? 'App.' : 'Agent.';
}

function HeroSubtitle({ audience, phone, onSwitch }: { audience: ExperienceState['audience']; phone: boolean; onSwitch: (audience: ExperienceState['audience']) => void }) {
  const sentence = useRef<HTMLParagraphElement>(null);
  useLayoutEffect(() => {
    // When the dashed phrase was used from the keyboard, keep its
    // counterpart reachable without moving focus out of the sentence.
    const copy = sentence.current;
    if (copy && copy.contains(document.activeElement)) {
      copy.querySelector<HTMLButtonElement>('[data-active="true"] button')?.focus({ preventScroll: true });
    }
  }, [audience]);

  return (
    <div className={phone ? 'astrid-mobile-hero-subtitles' : undefined}>
      <p className="astrid-hero-subtitle" ref={sentence}>
        {(['app', 'agent'] as const).map((mode) => (
          <span key={mode} className="astrid-subtitle-variant" data-active={audience === mode} aria-hidden={audience !== mode}>
            {mode === 'app' ? 'An' : 'A'} <span className="astrid-subtitle-swap">
              <button
                type="button"
                className="astrid-audience-phrase"
                tabIndex={audience === mode ? undefined : -1}
                onClick={() => onSwitch(mode === 'app' ? 'agent' : 'app')}
                aria-label={mode === 'app' ? 'Switch to Agent' : 'Switch to App'}
              >{mode === 'app' ? 'agent-powered' : 'video editing'}</button>
              {mode === 'app' ? ' video editor' : ' agent'}
            </span><span className="astrid-subtitle-tail"> for open models. You and Astrid share a timeline</span>.
          </span>
        ))}
      </p>
    </div>
  );
}

function sameExperience(left: ExperienceState, right: ExperienceState): boolean {
  return left.audience === right.audience;
}

interface PublicAstridShellProps {
  onOpenVision?: () => void;
  lifecycle?: PublicAstridLifecycle;
  environment?: PublicAstridEnvironment;
  navigation?: { experience: ExperienceState; onExperienceChange: (next: ExperienceState) => void };
  skySession?: PublicAstridSkySession;
}

export function PublicAstridShell({ onOpenVision, lifecycle = 'active', environment: suppliedEnvironment, navigation, skySession: suppliedSkySession }: PublicAstridShellProps = {}) {
  const environment = usePublicAstridEnvironment(suppliedEnvironment);
  const { reducedMotion: prefersReducedMotion } = environment;
  const visualActive = lifecycle === 'active' && environment.visible;
  const skySession = usePublicAstridSkySession(suppliedSkySession, environment);
  const skyControls = usePublicAstridSkyControls(skySession, visualActive);
  const sky = skyControls.settings;
  const palette = skyControls.palette;
  const theme = palette.theme;
  const visualActiveRef = useRef(visualActive);
  visualActiveRef.current = visualActive;
  const { run: runLocalNavigation, invalidate: invalidateLocalNavigation } = usePublicAstridNavigation(environment);
  const [localState, setLocalState] = useState<ExperienceState>(readPublicAstridExperience);
  const state = navigation?.experience ?? localState;
  const standalone = navigation === undefined;
  // The rendered intro guard must also match the current audience: callout
  // componentDidUpdate reads layout before our effects can retire this state.
  const [directEntryAudience, setDirectEntryAudience] = useState<ExperienceState['audience'] | null>(() => state.audience);
  const [transportOutlet, setTransportOutlet] = useState<HTMLDivElement | null>(null);
  const editorStageRef = useRef<HTMLDivElement>(null);
  const editorFailurePanelRef = useRef<HTMLDivElement>(null);
  const editorAttemptRef = useRef(0);
  const editorLoadStatusRef = useRef<'initial' | 'loading' | 'failed' | 'ready'>('initial');
  const editorShellMountedRef = useRef(true);
  const editorReloadPendingRef = useRef(false);
  const [editorAttempt, setEditorAttempt] = useState(0);
  const [editorRetryCount, setEditorRetryCount] = useState(0);
  const [editorLoadStatus, setEditorLoadStatus] = useState<'initial' | 'loading' | 'failed' | 'ready'>('initial');
  const [editorReloadFollowup, setEditorReloadFollowup] = useState(false);
  const [LazyPublicAstridMountedEditor, setLazyPublicAstridMountedEditor] = useState(
    () => lazy(loadPublicAstridMountedEditor),
  );
  const [conversationReady, setConversationReady] = useState(false);
  const initialReadiness = useRef(createPublicAstridReadiness(0)).current;
  const readinessRef = useRef<PublicAstridReadiness>(initialReadiness);
  const [readiness, setReadiness] = useState(initialReadiness);
  const editorRevealed = readiness.phase === 'presenting' || readiness.phase === 'settled';
  const [routeStatusMessage, setRouteStatusMessage] = useState('');
  // The page's colours follow the same scene snapshot as the sky renderer, including twilight boundaries.
  const mainRef = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    if (!visualActive) return undefined;
    return skySession.registerPaletteTarget(mainRef.current, 'home');
  }, [skySession, visualActive]);
  // Easter egg: clicking the mink turns her to face you, then she moves the sky through a whole day by
  // telekinesis (glowing eyes, psychic rings, a slight levitation) before turning back.
  const [minkPose, setMinkPose] = useState<'profile' | 'facing' | 'focus'>('profile');
  const minkTimers = useRef<number[]>([]);
  const minkReplayOwnedRef = useRef(false);
  const replayOperation = useSyncExternalStore(
    visualActive ? skySession.subscribeRaster : () => () => {},
    () => skySession.getSnapshot().replay?.operation ?? null,
    () => skySession.getSnapshot().replay?.operation ?? null,
  );
  useEffect(() => {
    for (const src of ['/astrid-mink-front.png', '/astrid-mink-focus.png', '/astrid-mink-psychic.png', '/astrid-mink-glint.png']) new Image().src = src;
    return () => minkTimers.current.forEach((timer) => window.clearTimeout(timer));
  }, []);
  const endSkyReplay = useCallback(() => {
    minkReplayOwnedRef.current = false;
    minkTimers.current.forEach((timer) => window.clearTimeout(timer));
    minkTimers.current = [];
    skySession.cancelHomeReplay();
    setMinkPose('profile');
  }, [skySession]);
  const playSkyDay = useCallback(() => {
    if (!visualActive || minkPose !== 'profile') return;
    setMinkPose('facing');
    // With reduced motion she still turns to look, but the sky stays put.
    if (prefersReducedMotion || !sky.enabled) {
      minkTimers.current.push(window.setTimeout(endSkyReplay, 1200));
      return;
    }
    if (!skySession.startHomeReplay(endSkyReplay)) {
      minkTimers.current.push(window.setTimeout(endSkyReplay, 1200));
      return;
    }
    minkReplayOwnedRef.current = true;
    minkTimers.current.push(
      window.setTimeout(() => setMinkPose('focus'), PUBLIC_ASTRID_SKY_REPLAY_TURN_MS),
      window.setTimeout(() => setMinkPose('facing'), PUBLIC_ASTRID_SKY_REPLAY_MS - PUBLIC_ASTRID_SKY_REPLAY_SETTLE_MS),
    );
  }, [visualActive, minkPose, prefersReducedMotion, sky.enabled, skySession, endSkyReplay]);
  const minkSrc = { profile: '/astrid-mink-provisional.webp', facing: '/astrid-mink-front.png', focus: '/astrid-mink-focus.png' }[minkPose];
  const [routeAnnouncementGeneration, setRouteAnnouncementGeneration] = useState(0);
  const stateRef = useRef(state);
  const motionClockRef = useRef<PublicAstridMotionClock>(null);
  const reducedMotionRef = useRef(prefersReducedMotion);
  const landingGridRef = useRef<HTMLElement>(null);
  const heroCopyRef = useRef<HTMLDivElement>(null);
  const finaleCopyRef = useRef<HTMLDivElement>(null);
  const journeyReady = isPublicAstridReadinessUsable(readiness);
  const journey = useJourneyDirector(mainRef, skySession, visualActive, prefersReducedMotion, journeyReady);
  const visionLink = useInPageLink(onOpenVision);
  const version = usePublishedVersion();
  const discoverLink = useInPageLink(
    visualActive ? (keyboard) => journey.goToChapter(GENERATE, keyboard) : undefined,
  );
  const atHero = journey.section === 1;
  const atFinale = journey.section === 5;
  useEffect(() => {
    if (!editorRevealed || !window.location.hash || mainRef.current?.hasAttribute('data-chapter-deck')) return;
    // WebKit can keep restoring an opening fragment as the editor loads,
    // swallowing the first Page Down. Confirm the current position once,
    // only if the reader is still exactly at the original chapter.
    const target = mainRef.current?.querySelector('.j-chapter:target, .j-finale:target');
    if (target && Math.abs(target.getBoundingClientRect().top) < 1) {
      window.scrollTo({ top: window.scrollY, behavior: 'instant' });
    }
  }, [editorRevealed]);
  // The hero entrance gets one turn. Reapplying it on the return trip
  // hides the travelling panels and snaps them back to their home boxes.
  const directEntry = atHero && directEntryAudience === state.audience && !prefersReducedMotion;
  useLayoutEffect(() => {
    if (!directEntry) setDirectEntryAudience(null);
  }, [directEntry]);
  // The page heading still names every chapter. Only retire the offscreen controls.
  const heroControls = atHero ? {} : { inert: '' };
  const timelineRowHeight = useJourneyPose(landingGridRef, journey.section, visualActive && journeyReady);
  usePublicAstridLayoutGlide(landingGridRef, prefersReducedMotion, visualActive && atHero);
  const routeAnnouncementGenerationRef = useRef(0);
  const pendingRouteAnnouncementRef = useRef<{ generation: number; state: ExperienceState } | null>(null);
  const lastAnnouncedExperienceRef = useRef<ExperienceState | null>(null);
  const initialRouteAnnouncementDoneRef = useRef(false);
  const lastHistoryChangeRef = useRef(0);
  const pendingAudienceFocusRef = useRef<'agent' | 'launcher' | null>(null);
  const [motionTiming, setMotionTiming] = useState<MotionTiming>({
    duration: 720,
    assemblyDelay: 0,
    assemblyDuration: 720,
    surfaceDelay: 0,
    surfaceDuration: 720,
    labelDelay: 504,
    labelDuration: 216,
  });
  const appView = state.audience === 'app';
  const agentView = state.audience === 'agent';
  // Keep the hero avatar in place after docking. Clearing this as the
  // messenger hides would replay the App-to-Agent entrance in WebKit.
  useLayoutEffect(() => {
    if (!agentView) mainRef.current?.removeAttribute('data-journey-window');
  }, [agentView]);
  const { count, hasViewedAgent, setHasViewedAgent } = useOpeningInbox(atHero && agentView);
  const playerRef = useInactiveSurface(!appView);
  const transportRef = useInactiveSurface<HTMLDivElement>(!appView);
  const chatRef = useInactiveSurface(!agentView);
  const showTimeline = appView;
  const onConversationReady = useCallback((attempt: number) => {
    if (!editorShellMountedRef.current || attempt !== editorAttemptRef.current) return;
    setConversationReady(true);
  }, []);
  const inspectorRef = useInactiveSurface(!appView);
  const timelineRef = useInactiveSurface(!showTimeline);

  const queueRouteAnnouncement = useCallback((nextState: ExperienceState) => {
    const generation = routeAnnouncementGenerationRef.current + 1;
    routeAnnouncementGenerationRef.current = generation;
    pendingRouteAnnouncementRef.current = { generation, state: nextState };
    setRouteAnnouncementGeneration(generation);
  }, []);

  useEffect(() => {
    if (minkReplayOwnedRef.current && replayOperation === null) {
      minkReplayOwnedRef.current = false;
      minkTimers.current.forEach((timer) => window.clearTimeout(timer));
      minkTimers.current = [];
      setMinkPose('profile');
    }
  }, [replayOperation]);

  useEffect(() => {
    reducedMotionRef.current = prefersReducedMotion;
  }, [prefersReducedMotion]);

  useLayoutEffect(() => {
    if (sameExperience(stateRef.current, state)) return;
    const previous = stateRef.current;
    const startedAt = performance.now();
    const timing = retargetMotionTiming(previous, state, motionClockRef.current, startedAt);
    motionClockRef.current = timing.duration ? { startedAt, duration: timing.duration, from: previous, to: state } : null;
    setMotionTiming(timing);
    stateRef.current = state;
    // Keep focus on the desktop switch or inline phrase when using the keyboard.
    // The launcher takes focus into the conversation and receives it back.
    pendingAudienceFocusRef.current = document.activeElement?.closest('.astrid-audience-switch, .astrid-audience-phrase')
      ? null
      : state.audience === 'agent' ? 'agent' : 'launcher';
    queueRouteAnnouncement(state);
  }, [state, queueRouteAnnouncement]);

  useEffect(() => {
    if (visualActive && !prefersReducedMotion) return;
    endSkyReplay();
    if (!visualActive) {
      pendingAudienceFocusRef.current = null;
      invalidateLocalNavigation();
    }
  }, [visualActive, prefersReducedMotion, endSkyReplay, invalidateLocalNavigation, skySession]);

  useEffect(() => {
    if (!visualActive) return;
    if (!initialRouteAnnouncementDoneRef.current) {
      initialRouteAnnouncementDoneRef.current = true;
      lastAnnouncedExperienceRef.current = state;
      setRouteStatusMessage(routeAnnouncement(state));
      return undefined;
    }

    const pending = pendingRouteAnnouncementRef.current;
    if (!pending || pending.generation !== routeAnnouncementGeneration) return undefined;
    if (!sameExperience(pending.state, state)) return undefined;
    if (lastAnnouncedExperienceRef.current && sameExperience(lastAnnouncedExperienceRef.current, state)) {
      pendingRouteAnnouncementRef.current = null;
      return undefined;
    }

    const generation = pending.generation;
    const preferenceAtSchedule = prefersReducedMotion;
    let active = true;
    let timeout: number | null = null;
    let frame: number | null = null;
    const publish = () => {
      if (!active || !visualActiveRef.current
        || routeAnnouncementGenerationRef.current !== generation
        || reducedMotionRef.current !== preferenceAtSchedule
        || !sameExperience(stateRef.current, pending.state)) return;
      if (lastAnnouncedExperienceRef.current && sameExperience(lastAnnouncedExperienceRef.current, pending.state)) {
        pendingRouteAnnouncementRef.current = null;
        return;
      }
      lastAnnouncedExperienceRef.current = pending.state;
      pendingRouteAnnouncementRef.current = null;
      setRouteStatusMessage(routeAnnouncement(pending.state));
    };

    if (preferenceAtSchedule) frame = window.requestAnimationFrame(publish);
    else timeout = window.setTimeout(publish, motionTiming.duration);
    return () => {
      active = false;
      if (timeout !== null) window.clearTimeout(timeout);
      if (frame !== null) window.cancelAnimationFrame(frame);
    };
  }, [state, routeAnnouncementGeneration, prefersReducedMotion, motionTiming.duration, visualActive]);

  useEffect(() => {
    try {
      editorReloadPendingRef.current = window.sessionStorage.getItem(EDITOR_RELOAD_PENDING_KEY) === '1';
      window.sessionStorage.removeItem(EDITOR_RELOAD_PENDING_KEY);
    } catch {
      editorReloadPendingRef.current = false;
    }
    editorShellMountedRef.current = true;
    return () => {
      editorShellMountedRef.current = false;
    };
  }, []);

  const applyReadinessEvent = useCallback((event: PublicAstridReadinessEvent, allowRetained = false) => {
    if (!editorShellMountedRef.current || event.attempt !== editorAttemptRef.current) return false;
    if (!allowRetained && !visualActiveRef.current) return false;
    const next = reducePublicAstridReadiness(readinessRef.current, event);
    if (next === readinessRef.current) return false;
    readinessRef.current = next;
    setReadiness(next);
    return true;
  }, []);

  const markEditorSignal = useCallback((type: 'inspector-ready' | 'timeline-ready', attempt: number) => {
    applyReadinessEvent({type, attempt});
  }, [applyReadinessEvent]);

  const onEditorInspectorReady = useCallback((attempt: number) => {
    markEditorSignal('inspector-ready', attempt);
  }, [markEditorSignal]);

  const onEditorTimelineReady = useCallback((attempt: number) => {
    markEditorSignal('timeline-ready', attempt);
  }, [markEditorSignal]);

  useEffect(() => {
    const stage = editorStageRef.current;
    if (!visualActive || !readiness.moduleReady || readiness.mediaReady || readiness.phase === 'error' || !stage) return undefined;
    const attempt = readiness.attempt;
    const stageElement: HTMLDivElement = stage;
    let currentVideo: HTMLVideoElement | null = null;
    const markMedia = (fallback: boolean) => {
      if (readinessRef.current.mediaReady) return;
      applyReadinessEvent({type: fallback ? 'media-fallback' : 'media-ready', attempt});
    };
    const inspectMedia = () => {
      if (!visualActiveRef.current || editorAttemptRef.current !== attempt) return;
      // Only the composition owns the opening poster. A layer demo can
      // portal its own video into the same surface while this one loads.
      const video = stageElement.querySelector<HTMLVideoElement>('.astrid-player-surface > div video');
      if (video !== currentVideo) {
        currentVideo?.removeEventListener('loadeddata', onMediaReady);
        currentVideo?.removeEventListener('canplay', onMediaReady);
        currentVideo?.removeEventListener('error', onMediaError);
        currentVideo = video;
        currentVideo?.addEventListener('loadeddata', onMediaReady);
        currentVideo?.addEventListener('canplay', onMediaReady);
        currentVideo?.addEventListener('error', onMediaError);
      }
      // A paused native player can report a painted frame but stay at
      // metadata on iOS. The timeline and Play are already usable at this
      // point. Keep the poster over a native video until it has a picture.
      if (stageElement.querySelector('[data-astrid-preview-failed-poster="true"]')) {
        markMedia(true);
      } else if (video ? video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA
        : stageElement.querySelector('[data-astrid-preview-frame-ready="true"]')) {
        markMedia(false);
      }
    };
    const onMediaReady = () => markMedia(false);
    const onMediaError = () => markMedia(true);
    const observer = typeof MutationObserver === 'undefined' ? null : new MutationObserver(inspectMedia);
    observer?.observe(stageElement, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ['data-astrid-preview-frame-ready', 'data-astrid-preview-failed-poster'],
    });
    inspectMedia();
    return () => {
      observer?.disconnect();
      currentVideo?.removeEventListener('loadeddata', onMediaReady);
      currentVideo?.removeEventListener('canplay', onMediaReady);
      currentVideo?.removeEventListener('error', onMediaError);
    };
  }, [applyReadinessEvent, readiness.attempt, readiness.mediaReady, readiness.moduleReady, readiness.phase, state.audience, visualActive]);

  useEffect(() => {
    const stage = editorStageRef.current;
    if (!visualActive || journeyReady || !readiness.moduleReady || readiness.phase === 'error' || !stage) return undefined;
    const attempt = readiness.attempt;
    const revealTimer = window.setTimeout(() => {
      if (!visualActiveRef.current || editorAttemptRef.current !== attempt) return;
      const current = readinessRef.current;
      if (!current.inspectorReady) applyReadinessEvent({type: 'inspector-fallback', attempt});
      if (!current.timelineReady) applyReadinessEvent({type: 'timeline-fallback', attempt});
    }, EDITOR_REVEAL_TIMEOUT_MS);
    return () => window.clearTimeout(revealTimer);
  }, [applyReadinessEvent, journeyReady, readiness.attempt, readiness.moduleReady, readiness.phase, visualActive]);

  // The loader and the working editor trade places in the same commit.
  // Readiness no longer depends on a decorative transition ending.
  useEffect(() => {
    if (visualActive && readiness.phase === 'presenting') {
      applyReadinessEvent({type: 'settled', attempt: readiness.attempt});
    }
  }, [applyReadinessEvent, readiness.attempt, readiness.phase, visualActive]);

  useEffect(() => {
    if (!visualActive || journeyReady || readiness.phase === 'error' || !readiness.moduleReady) return undefined;
    const stage = editorStageRef.current;
    if (!stage) return undefined;
    const checkSurfaceFallbacks = () => {
      const attempt = readinessRef.current.attempt;
      if (editorAttemptRef.current !== attempt || !visualActiveRef.current) return;
      if (!readinessRef.current.inspectorReady
        && stage.querySelector('[data-astrid-inspector-ready="true"], [data-astrid-inspector-ready="error"]')) {
        applyReadinessEvent({type: 'inspector-ready', attempt});
      }
      if (!readinessRef.current.timelineReady && stage.querySelector('.astrid-timeline-surface:not([data-reserved])')) {
        applyReadinessEvent({type: 'timeline-ready', attempt});
      }
    };
    const observer = typeof MutationObserver === 'undefined' ? null : new MutationObserver(checkSurfaceFallbacks);
    observer?.observe(stage, {childList: true, subtree: true});
    checkSurfaceFallbacks();
    return () => observer?.disconnect();
  }, [applyReadinessEvent, journeyReady, readiness.moduleReady, readiness.phase, visualActive]);

  const onEditorChunkFailure = useCallback((attempt: number, error: Error) => {
    if (!editorShellMountedRef.current || attempt !== editorAttemptRef.current) return;
    const followedReload = editorReloadPendingRef.current;
    editorReloadPendingRef.current = false;
    setEditorReloadFollowup(followedReload);
    editorLoadStatusRef.current = 'failed';
    setEditorLoadStatus('failed');
    applyReadinessEvent({type: 'error', attempt, message: error.message}, true);
  }, [applyReadinessEvent]);

  useEffect(() => {
    const stage = editorStageRef.current;
    if (!visualActive || readiness.phase !== 'usable' || !stage) return;
    if (state.audience === 'agent' && !conversationReady) return;
    const attempt = readiness.attempt;
    // The movie can decode before the lazy panels mount. In the other
    // direction, the timeline wrapper mounts before the track or the
    // transport portal exists. Wait for the working surfaces together.
    // A phone may still require a tap on Play to decode its first frame.
    const reveal = () => {
      if (!stage.querySelector('.astrid-preview-transport-outlet .astrid-preview-transport button')
        || !stage.querySelector('.astrid-timeline-surface .timeline-scroll')
        || stage.querySelector('.astrid-inspector-loading')) return false;
      applyReadinessEvent({ type: 'present', attempt });
      return true;
    };
    if (reveal()) return;
    const observer = new MutationObserver(reveal);
    observer.observe(stage, { childList: true, subtree: true });
    // Preserve the rest of the page and the existing retry affordance
    // if a child fails silently instead of leaving a permanent loader.
    const timer = window.setTimeout(() => {
      if (readinessRef.current.phase === 'usable' && !reveal()) {
        onEditorChunkFailure(attempt, new Error('Editor controls did not mount'));
      }
    }, 15_000);
    return () => {
      observer.disconnect();
      window.clearTimeout(timer);
    };
  }, [applyReadinessEvent, conversationReady, onEditorChunkFailure, readiness.attempt, readiness.phase, state.audience, visualActive]);

  const onEditorChunkReady = useCallback((attempt: number) => {
    if (!editorShellMountedRef.current || attempt !== editorAttemptRef.current || !visualActiveRef.current) return;
    const restoreFocus = editorFailurePanelRef.current?.contains(document.activeElement) ?? false;
    editorReloadPendingRef.current = false;
    setEditorReloadFollowup(false);
    editorLoadStatusRef.current = 'ready';
    setEditorLoadStatus('ready');
    applyReadinessEvent({type: 'module-ready', attempt});
    if (restoreFocus) pendingEditorFocusRef.current = attempt;
  }, [applyReadinessEvent]);
  const pendingEditorFocusRef = useRef<number | null>(null);
  useEffect(() => {
    const attempt = pendingEditorFocusRef.current;
    pendingEditorFocusRef.current = null;
    if (!visualActive || attempt === null) return;
    const frame = window.requestAnimationFrame(() => {
      if (visualActiveRef.current && editorShellMountedRef.current && editorAttemptRef.current === attempt) {
        editorStageRef.current?.focus({preventScroll: true});
      }
    });
    return () => window.cancelAnimationFrame(frame);
  }, [editorLoadStatus, visualActive]);

  const retryEditorChunk = useCallback(() => {
    if (editorLoadStatusRef.current === 'loading') return;
    const nextAttempt = editorAttemptRef.current + 1;
    editorAttemptRef.current = nextAttempt;
    const nextReadiness = retryPublicAstridReadiness(readinessRef.current);
    readinessRef.current = nextReadiness;
    setReadiness(nextReadiness);
    editorLoadStatusRef.current = 'loading';
    setEditorRetryCount((count) => count + 1);
    setEditorLoadStatus('loading');
    setConversationReady(false);
    setEditorAttempt(nextAttempt);
    setLazyPublicAstridMountedEditor(() => lazy(() => loadPublicAstridMountedEditor(nextAttempt)));
  }, []);

  useEffect(() => {
    if (editorLoadStatus !== 'failed' || !visualActive) return;
    window.addEventListener('online', retryEditorChunk);
    return () => window.removeEventListener('online', retryEditorChunk);
  }, [editorLoadStatus, retryEditorChunk, visualActive]);

  const reloadEditorPage = useCallback(() => {
    try {
      window.sessionStorage.setItem(EDITOR_RELOAD_PENDING_KEY, '1');
    } catch {
      // The page reload still works when session storage is unavailable.
    }
    window.location.reload();
  }, []);

  // Warm Vision independently of the heavy editor's readiness. Opening it
  // during this request joins the same promise instead of flashing a second load.
  useEffect(() => {
    if (!visualActive) return undefined;
    const timer = window.setTimeout(preloadPublicVisionContent, 150);
    return () => window.clearTimeout(timer);
  }, [visualActive]);

  // The poster is in the first render. Give its inline bytes a head start
  // without holding the page, or waiting for the editor or the movie.
  useLayoutEffect(() => {
    if (!atHero || !appView || !visualActive) return;
    const poster = new Image();
    poster.decoding = 'sync';
    poster.src = ACTIVE_PUBLIC_ASTRID_EXAMPLE_METADATA.posterUrl;
    void poster.decode?.().catch(() => undefined);
  }, [appView, atHero, visualActive]);

  // Keep the small loading mark inside the monitor and skip the image
  // request entirely on a fast decode. It cannot cover another chapter.
  const waitingForFilm = atHero && appView && visualActive && readiness.phase !== 'error'
    && (!editorRevealed || !readiness.mediaReady);
  const [delayedFilm, setDelayedFilm] = useState(false);
  useEffect(() => {
    if (!waitingForFilm) {
      setDelayedFilm(false);
      return;
    }
    const timer = window.setTimeout(() => setDelayedFilm(true), 450);
    return () => window.clearTimeout(timer);
  }, [waitingForFilm]);

  // Before callouts mount, size the preview for readiness. Once revealed, their stage pass owns it.
  usePublicAstridPlayerHeight(editorStageRef, visualActive && !editorRevealed);

  useEffect(() => {
    if (!visualActive) return;
    const focusTarget = pendingAudienceFocusRef.current;
    if (!focusTarget) return;
    if (focusTarget === 'agent' && !conversationReady) return;
    pendingAudienceFocusRef.current = null;
    const frame = window.requestAnimationFrame(() => {
      if (!visualActiveRef.current) return;
      if (focusTarget === 'agent') {
        document.querySelector<HTMLElement>('.astrid-scripted-conversation, .astrid-conversation-load-error')?.focus({ preventScroll: true });
      } else {
        document.querySelector<HTMLButtonElement>('[data-astrid-agent-launcher]')?.focus({ preventScroll: true });
      }
    });
    return () => window.cancelAnimationFrame(frame);
  }, [conversationReady, state.audience, visualActive]);

  useEffect(() => {
    if (!standalone) return;
    const syncFromHistory = () => {
      // Vision & Issues opens over the home page; its history entries carry no App/Agent state.
      if (window.location.pathname === VISION_PATH) return;
      const next = readPublicAstridExperience();
      lastHistoryChangeRef.current = 0;
      runLocalNavigation(() => setLocalState(next));
    };
    window.addEventListener('popstate', syncFromHistory);
    return () => window.removeEventListener('popstate', syncFromHistory);
  }, [standalone, runLocalNavigation]);

  const updateState = (next: Partial<ExperienceState>) => {
    if (!visualActiveRef.current || window.location.pathname === VISION_PATH) return;
    const nextState = { ...stateRef.current, ...next };
    const current = readPublicAstridExperience();
    // A quick reversal can arrive before history and the current frame agree.
    if (sameExperience(nextState, stateRef.current) && sameExperience(nextState, current)) return;
    if (navigation) {
      navigation.onExperienceChange(nextState);
      return;
    }
    const now = Date.now();
    const coalesce = now - lastHistoryChangeRef.current < 350;
    if (!sameExperience(current, nextState)) {
      writePublicAstridExperience(nextState, coalesce);
      lastHistoryChangeRef.current = now;
    }
    runLocalNavigation(() => setLocalState(nextState));
  };

  // In Agent, the editor recedes behind the conversation; clicking that background brings App forward.
  // The minimize button also returns keyboard focus to the launcher.
  // A tap outside a note dismisses it first. Protect the whole footprint
  // of a moving card, including the space between links during a switch.
  const returnToAppFromStage = (x: number, y: number, target: Element, stage: HTMLElement) => {
    if (!atHero || stateRef.current.audience !== 'agent') return;
    if (target.closest('.astrid-chat-surface, .astrid-editor-load-failure, .astrid-callout, button, a')) return;
    if (stage.querySelector('.astrid-callout[data-open="true"]')) return;
    if ([...stage.querySelectorAll('.astrid-callout')].some((label) => drawnAt(label, x, y))) return;
    updateState({ audience: 'app' });
  };
  const onStageClick = (event: ReactMouseEvent<HTMLDivElement>) => {
    if (!(event.target instanceof Element)) return;
    // Touch browsers can open a disclosure without first focusing it.
    // Its hit area is live even before its scheduled beat.
    if (directEntry && event.target.closest('.astrid-callout-toggle')) {
      setDirectEntryAudience(null);
      return;
    }
    returnToAppFromStage(event.clientX, event.clientY, event.target, event.currentTarget);
  };
  const returnToAppFromStageRef = useRef(returnToAppFromStage);
  returnToAppFromStageRef.current = returnToAppFromStage;
  // A natural twilight crossing can briefly place the sky's colour wash
  // over the stage. Preserve the click through that remaining capture.
  useEffect(() => {
    if (!visualActive) return;
    const onDocumentClick = (event: MouseEvent) => {
      if (event.target !== document.documentElement) return;
      const stage = editorStageRef.current;
      if (!stage || !drawnAt(stage, event.clientX, event.clientY)) return;
      const chat = stage.querySelector('.astrid-chat-surface');
      if (chat && drawnAt(chat, event.clientX, event.clientY)) return;
      returnToAppFromStageRef.current(event.clientX, event.clientY, stage, stage);
    };
    document.addEventListener('click', onDocumentClick);
    return () => document.removeEventListener('click', onDocumentClick);
  }, [visualActive]);

  const filmLoader = waitingForFilm && delayedFilm && <MinkCircle reducedMotion={prefersReducedMotion} size={44} />;
  const openingFrame = atHero ? <PublicAstridEditorFrame appView={appView} filmLoader={filmLoader} /> : null;
  const openVerifiedResult = () => {
    updateState({ audience: 'app' });
  };

  return (
    <main
      ref={mainRef}
      className="astrid-public-site"
      data-journey={journey.section}
      data-journey-scene={sceneFor(journey.section)}
      data-reading={journey.reading || undefined}
      data-journey-step={journey.step}
      data-journey-paused={journey.paused}
      data-journey-playing={journey.playing}
      data-journey-settled={journey.settled}
      tabIndex={-1}
      data-astrid-lifecycle={lifecycle}
      data-astrid-visual-active={visualActive}
      data-astrid-public-entry="astrid-public-v1"
      data-astrid-direct-entry={directEntry ? directEntryAudience : undefined}
      data-audience={state.audience}
      data-theme={theme}
      data-dusk
      data-sky-frame={sky.enabled && sky.openFrame ? 'open' : 'solid'}
      data-pixel-mono={sky.details.pixelMono || undefined}
      data-pixel-beta={sky.details.pixelBeta || undefined}
      data-motion-duration={motionTiming.duration}
      style={{
        ...desktopScene,
        '--astrid-motion-duration': `${motionTiming.duration}ms`,
        '--astrid-assembly-delay': `${motionTiming.assemblyDelay}ms`,
        '--astrid-assembly-duration': `${motionTiming.assemblyDuration}ms`,
        '--astrid-surface-delay': `${motionTiming.surfaceDelay}ms`,
        '--astrid-surface-duration': `${motionTiming.surfaceDuration}ms`,
        '--astrid-label-delay': `${motionTiming.labelDelay}ms`,
        '--astrid-label-duration': `${motionTiming.labelDuration}ms`,
        '--astrid-paper': palette.paper,
        '--astrid-dusk': palette.dusk,
        '--astrid-dusk-ink': palette.ink,
        '--astrid-dusk-firm': palette.firm,
        '--astrid-dusk-ink-page': palette.inkPage,
        ...palette.tokens,
      } as CSSProperties}
    >
      <div
        className="astrid-visually-hidden"
        data-astrid-route-status
        role="status"
        aria-live="polite"
        aria-atomic="true"
      >
        {routeStatusMessage}
      </div>
      <JourneyContext.Provider value={journey}>
      <div className="j-rooms">
      <div className="j-track" id="tour-start">
      <section className="astrid-landing-grid" ref={landingGridRef} aria-labelledby="astrid-hero-title">
        <div className="j-intro">
          <div className="astrid-hero-copy" ref={heroCopyRef}>
            <div className="astrid-brand">
              <button
                type="button"
                className="astrid-brand-mink-button"
                aria-label="Watch a day go by"
                data-pose={minkPose}
                onClick={playSkyDay}
              >
                {minkPose === 'focus' && <span className="astrid-brand-mink-psychic" aria-hidden="true" />}
                <span className="astrid-brand-mink-frame">
                  <img className="astrid-brand-mink" src={minkSrc} alt="" />
                  {minkPose === 'profile' && <img className="astrid-brand-mink astrid-brand-mink-glint" src="/astrid-mink-glint.png" alt="" />}
                </span>
              </button>
              <span className="astrid-brand-name">Astrid</span>
              <span className="astrid-visually-hidden">Version {version}</span>
              <span className="astrid-beta-anchor">
                <a className="astrid-beta" href={VISION_PATH} aria-label="Vision" {...visionLink}>
                  <span className="astrid-beta-tag" aria-hidden="true">{version}</span>
                  <span className="astrid-beta-link">
                    <span className="astrid-beta-link-text">Vision</span>
                    <ArrowUpRight size={10} strokeWidth={2.2} aria-hidden="true" />
                  </span>
                </a>
              </span>
            </div>
            <div className="j-sheet">
              <nav className="astrid-audience-switch" aria-label="Explore Astrid">
                {AUDIENCE_CHOICES.map(({ audience, label }) => (
                  <button
                    key={audience}
                    type="button"
                    data-audience={audience}
                    aria-label={label}
                    aria-pressed={state.audience === audience}
                    onClick={() => updateState({ audience })}
                  >
                    {label}
                  </button>
                ))}
              </nav>
              <h1 id="astrid-hero-title">Push local AI to its <span className="astrid-hero-emphasis">creative limits.</span></h1>
              <div className="astrid-hero-detail">
                <HeroSubtitle audience={state.audience} phone={environment.phone} onSwitch={(audience) => updateState({ audience })} />
                <div className="astrid-hero-actions">
                  <PublicAstridHeroCta active={visualActive} />
                </div>
              </div>
            </div>
            <div className="astrid-hero-note">
              <PublicAstridSocialLinks />
            </div>
          </div>
        </div>
        <section className="astrid-showcase" aria-label={atHero ? (appView ? 'App' : 'Agent') : undefined}>
          <div
            className="astrid-editor-stage"
            {...heroControls}
            aria-hidden={!atHero}
            ref={editorStageRef}
            data-astrid-surface-owner={ACTIVE_PUBLIC_ASTRID_EXAMPLE_METADATA.id}
            data-editor-load-state={editorLoadStatus}
            data-astrid-readiness={readiness.phase}
            data-astrid-readiness-attempt={readiness.attempt}
            data-astrid-media-ready={readiness.mediaReady}
            style={{ '--astrid-preview-poster': `url("${ACTIVE_PUBLIC_ASTRID_EXAMPLE_METADATA.posterUrl}")` } as CSSProperties}
            data-astrid-inspector-ready={readiness.inspectorReady}
            data-astrid-timeline-ready={readiness.timelineReady}
            data-revealed={editorRevealed}
            data-journey-ready={journeyReady}
            data-audience={state.audience}
            role="group"
            aria-label={`${ACTIVE_PUBLIC_ASTRID_EXAMPLE_METADATA.title} editor preview`}
            tabIndex={-1}
            onClick={onStageClick}
            onFocusCapture={(event) => {
              // Keyboard navigation takes precedence over the initial stagger.
              if (directEntry && event.target.closest('.astrid-callout') && event.target.matches(':focus-visible')) {
                setDirectEntryAudience(null);
              }
            }}
            onKeyDown={(event) => {
              if (!atHero || !agentView || event.key !== 'Escape' || event.defaultPrevented) return;
              if (event.currentTarget.querySelector('.astrid-callout[data-open="true"]')) return;
              event.preventDefault();
              updateState({ audience: 'app' });
            }}
            onTransitionEnd={(event) => {
              const page = mainRef.current;
              if (!page?.hasAttribute('data-journey-fold') || !(event.target instanceof Element)
                || !event.target.matches('.astrid-chat-surface')) return;
              // Only wait for a returning messenger if it actually left the corner.
              if (!atHero && event.propertyName === 'visibility') page.dataset.journeyFold = 'docked';
              if (atHero && event.propertyName === 'scale') page.removeAttribute('data-journey-fold');
            }}
          >
            {atHero && editorLoadStatus !== 'failed' && (
              <div className="astrid-phone-skeleton" aria-hidden="true">
                <i className="astrid-ghost-chip" />
                <i className="astrid-ghost-chip" />
                <i className="astrid-ghost-chip" />
                <div className="astrid-ghost-editor">
                  {appView ? (
                    <>
                      <div className="astrid-ghost-tabs"><i /><i /><i /><i /></div>
                      <div className="astrid-ghost-track"><i /><i /><i /></div>
                      <div className="astrid-ghost-launcher" />
                    </>
                  ) : (
                    <div className="astrid-ghost-conversation"><i /><i /><i /><i /></div>
                  )}
                </div>
              </div>
            )}
            {!editorRevealed && editorLoadStatus !== 'failed' && editorLoadStatus !== 'loading' && (
              <div className="astrid-editor-loading" data-audience={state.audience} role="status">
                {visualActive && atHero && agentView && <MinkCircle reducedMotion={prefersReducedMotion} />}
                <span className="astrid-visually-hidden">Loading the shared editor, preview and timeline…</span>
              </div>
            )}
            <EditorChunkBoundary
              attempt={editorAttempt}
              onChunkFailure={onEditorChunkFailure}
              fallback={openingFrame}
            >
              <Suspense fallback={openingFrame}>
                <LazyPublicAstridMountedEditor
                  audience={state.audience}
                  timelineRowHeight={timelineRowHeight}
                  filmLoader={filmLoader}
                  attempt={editorAttempt}
                  active={visualActive}
                  transportOutlet={transportOutlet}
                  onTransportOutletChange={setTransportOutlet}
                  playerRef={playerRef}
                  inspectorRef={inspectorRef}
                  timelineRef={timelineRef}
                  chatRef={chatRef}
                  transportRef={transportRef}
                  onConversationReady={onConversationReady}
                  onInspectorReady={onEditorInspectorReady}
                  onTimelineReady={onEditorTimelineReady}
                  onOpenVerifiedResult={openVerifiedResult}
                  preloadConversation={editorRevealed}
                  conversationHeaderAction={agentView && (
                    <div className="astrid-conversation-actions">
                      <button
                        type="button"
                        className="astrid-minimize"
                        aria-label="Minimize conversation"
                        onClick={() => updateState({ audience: 'app' })}
                      >
                        <ChevronDown size={18} aria-hidden="true" />
                      </button>
                    </div>
                  )}
                  conversationActive={visualActive && atHero && agentView && editorRevealed}
                />
                <EditorChunkReady attempt={editorAttempt} active={visualActive} onReady={onEditorChunkReady} />
              </Suspense>
            </EditorChunkBoundary>

            {(editorLoadStatus === 'loading' || editorLoadStatus === 'failed') && (
              <div
                className="astrid-editor-load-failure"
                ref={editorFailurePanelRef}
                data-load-state={editorLoadStatus}
                role="status"
                aria-live="polite"
                aria-atomic="true"
              >
                <div className="astrid-editor-load-failure-card">
                  <strong>
                    {editorLoadStatus === 'loading' ? 'Loading editor…' : 'Editor preview couldn’t load'}
                  </strong>
                  <span>
                    {editorLoadStatus === 'loading'
                      ? 'The page is still available while the editor reloads.'
                      : editorReloadFollowup
                        ? 'The editor is still unavailable. Please try again later.'
                        : 'The page is still available. Try loading the editor again.'}
                  </span>
                  <button
                    className="astrid-editor-load-retry"
                    type="button"
                    aria-disabled={editorLoadStatus === 'loading'}
                    onClick={retryEditorChunk}
                  >
                    Retry editor
                  </button>
                  {editorLoadStatus === 'failed' && editorRetryCount > 0 && (
                    <button
                      className="astrid-editor-load-reload"
                      type="button"
                      onClick={reloadEditorPage}
                    >
                      Reload page
                    </button>
                  )}
                </div>
              </div>
            )}

            {appView && editorRevealed && (
              <button
                className="astrid-agent-launcher"
                type="button"
                data-astrid-agent-launcher
                data-returning={motionClockRef.current?.from.audience === 'agent' || undefined}
                aria-label="Open Agent"
                aria-description={unreadLabel(count)}
                title="Open Agent conversation"
                onClick={() => {
                  setHasViewedAgent(true);
                  updateState({ audience: 'agent' });
                }}
              >
                <img src="/astrid-mink-provisional.webp" alt="" />
                {count > 0 && <span aria-hidden="true">{count}</span>}
              </button>
            )}

            {editorRevealed && (
              <PublicAstridCallouts
                stageRef={editorStageRef}
                audience={state.audience}
                reducedMotion={prefersReducedMotion}
                active={visualActive && atHero}
              />
            )}
          </div>
          <JourneyStage director={journey}>
            {!journeyReady && journey.section !== 1 && <PendingEditor section={journey.section} />}
          </JourneyStage>
        </section>
        {atHero && (
          <a
            className="j-discover"
            href={'#' + chapterIds[0]}
            {...discoverLink}
          >
            Scroll to explore <PixelDownIcon />
          </a>
        )}
      </section>
      <JourneyStory
        director={journey}
        onPlayDay={!atHero && !atFinale ? playSkyDay : undefined}
        ready={journeyReady}
        retry={editorLoadStatus === 'failed' ? retryEditorChunk : undefined}
        agentSeen={hasViewedAgent}
        onAgentRead={setHasViewedAgent}
      />
      </div>
      <JourneyFinale
        onOpenVision={onOpenVision}
        onPlayDay={atFinale ? playSkyDay : undefined}
        copyRef={finaleCopyRef}
        phone={environment.phone}
      />
      </div>
      </JourneyContext.Provider>
      {/* Mount after the copy so its ref exists when the sky registers
          the reading mask. Editor mutations don't affect this geometry. */}
      {visualActive && <PublicAstridSky
        session={skySession}
        active={visualActive}
        geometryRoot={atFinale ? finaleCopyRef : heroCopyRef}
        quietAfterScroll={atFinale}
        geometryOwner="home"
        offloadRaster={!prefersReducedMotion}
        reducedMotion={prefersReducedMotion}
        quietBehind={atHero ? "h1, .astrid-hero-subtitle" : atFinale ? ".j-eyebrow, h2, p, a" : undefined}
      />}
    </main>
  );
}
