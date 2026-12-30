import { useDataLanes } from '@/tools/video-editor/data-kinds/useDataLanes.ts';
import { EDITOR_TOUR_ANCHOR_ATTRIBUTE, EDITOR_TOUR_ANCHORS } from '@/tools/video-editor/tour/anchors';
import { useDataKindRegistrySnapshot } from '@/tools/video-editor/data-kinds/DataKindRegistryContext.tsx';
// Layer map & invariants: docs/structure_detail/tool_video_editor.md
import { memo, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type CSSProperties, type MouseEvent as ReactMouseEvent, type PointerEvent as ReactPointerEvent, type ReactNode, type RefObject } from 'react';
import { CommandPalette } from '@/tools/video-editor/components/CommandPalette/CommandPalette.tsx';
import { GripVertical, Images, Loader2, Maximize2, Sparkles } from 'lucide-react';
import { VIDEO_EDITOR_THEME_VARS } from '@/tools/video-editor/lib/themeTokens.ts';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/shared/components/ui/dialog.tsx';
import { SaveBar } from './SaveBar.tsx';
import { TimelineSaveNotice } from './TimelineSaveNotice.tsx';
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/shared/components/ui/alert-dialog.tsx';
import { Button } from '@/shared/components/ui/button.tsx';
import { cn } from '@/shared/components/ui/contracts/cn.ts';
import { COARSE_TOUCH_TARGET } from '@/shared/components/ui/contracts/touchTarget.ts';
import { safeAreaCalc } from '@/shared/lib/safeArea.ts';
import { dispatchAppEvent } from '@/shared/lib/typedEvents.ts';
import { acquireGalleryPaneHost, acquirePaneControlsHost } from '@/shared/state/paneControlsHost.ts';
import { Slider } from '@/shared/components/ui/slider.tsx';
import { activateTimelineClipData, editorReplaceTimelineSelection } from '@/shared/state/selectionStore.ts';
import { usePanesStore } from '@/shared/state/panesStore.ts';
import { useAgentChatActions, useOptionalAgentChatBridge } from '@/shared/contexts/AgentChatContext.tsx';
import { PreviewPanel } from '@/tools/video-editor/components/PreviewPanel/PreviewPanel.tsx';
import { usePreviewPanelMetadata } from '@/tools/video-editor/components/PreviewPanel/useVideoEditorPreviewSurface.tsx';
import type { PreviewHandle } from '@/tools/video-editor/components/PreviewPanel/RemotionPreview.tsx';
import { PropertiesPanel } from '@/tools/video-editor/components/PropertiesPanel/PropertiesPanel.tsx';
import { ExtensionManager } from '@/tools/video-editor/components/ExtensionManager';
import {
  HOST_PROPERTIES_PANEL_KEY,
  VideoEditorRightPanelDock,
  type VideoEditorRightPanelTab,
} from '@/tools/video-editor/components/PropertiesPanel/VideoEditorRightPanelDock.tsx';
import { TimelineEditor } from '@/tools/video-editor/components/TimelineEditor/TimelineEditor.tsx';
import { CREATE_ANIMATION_PROMPT } from '@/tools/video-editor/components/TimelineEditor/TimelineCreateTools.tsx';
import { TimelineErrorBoundary } from '@/tools/video-editor/components/TimelineEditor/TimelineErrorBoundary.tsx';
import { useTimelineStoreApiSafe } from '@/tools/video-editor/hooks/timelineStore.ts';
import { useTimelineChromeContext,
  useTimelineEditorData,
  useTimelineEditorOps,
  useTimelinePlaybackSelector,
  useProposalRuntimeFromStoreSafe,
  useProposalImportDiagnosticsFromStoreSafe,
} from '@/tools/video-editor/hooks/timelineStore.ts';
import { NO_PREVIEW_REF, useFocusedPreviewHandle } from '@/tools/video-editor/hooks/useFocusedPreviewHandle.ts';
import {
  APP_PREVIEW_PANEL_IDS,
  ASTRID_GALLERY,
  ASTRID_INSPECTOR,
  ASTRID_PREVIEW_OVERLAY,
  ASTRID_PREVIEW_PLAYER,
  ASTRID_PREVIEW_STAGE,
  ASTRID_TIMELINE,
  PANEL_BINDING_GALLERY,
  PANEL_BINDING_INSPECTOR,
  PANEL_BINDING_OVERLAY,
  PANEL_BINDING_PREVIEW,
  PANEL_BINDING_STAGE,
  PANEL_BINDING_TIMELINE,
  PANEL_GALLERY,
  PANEL_INSPECTOR,
  PANEL_PREVIEW_MAIN,
  PANEL_PREVIEW_OVERLAY,
  PANEL_PREVIEW_SIDE,
  PANEL_PREVIEW_STAGE,
  PANEL_TIMELINE,
  createPanelSlotRegistry,
  type PanelSlotRegistryApi,
} from '@/tools/video-editor/runtime/panelSlotRegistry.ts';
import { PanelRegistryProvider, usePanelIdsFrom, usePanelSlotFrom, usePanelSnapshotsFrom } from '@/tools/video-editor/runtime/PanelRegistryProvider.tsx';
import { LayoutEscapeBinding, LayoutOperationsProvider, LayoutUtteranceToolBinding, SavedLayoutsControl, useLayoutOperations, useOptionalLayoutOperations } from '@/tools/video-editor/runtime/LayoutOperationsProvider.tsx';
import { usePanelChromeDrag } from '@/tools/video-editor/runtime/panelDragOperations.ts';
import { browserSavedLayoutStorage } from '@/tools/video-editor/runtime/savedLayouts.ts';
import { createLayoutOperations, useFullScreenPanelId } from '@/tools/video-editor/runtime/layoutOperations.ts';
import { measurePanelBox } from '@/tools/video-editor/runtime/panelAdaptiveSize.ts';
import type { PanelSizeBox } from '@/tools/video-editor/runtime/panelAdaptiveSize.ts';
import { PreviewPanelHost } from '@/tools/video-editor/runtime/PreviewPanelHost.tsx';
import { PanelSlotHost } from '@/tools/video-editor/runtime/PanelSlotHost.tsx';
import { usePanelAdaptiveSize } from '@/tools/video-editor/runtime/usePanelAdaptiveSize.ts';
import { TimelineSeekTargetBridge } from '@/tools/video-editor/runtime/TimelineSeekTargetBridge.tsx';
import { HostContributionErrorBoundary } from '@/tools/video-editor/runtime/ContributionErrorBoundary.tsx';
import { isEditorKeyboardEvent, useKeyboardShortcuts } from '@/tools/video-editor/hooks/useKeyboardShortcuts.ts';
import { useEditorBrowserDefaults } from '@/tools/video-editor/hooks/useEditorBrowserDefaults.ts';
import { useTimelineRealtime } from '@/tools/video-editor/hooks/useTimelineRealtime.ts';
import { getTimelineDurationInFrames, parseResolution } from '@/tools/video-editor/lib/config-utils.ts';
import { buildKeyboardDeleteMutation } from '@/tools/video-editor/lib/keyboard-delete.ts';
import { buildKeyboardTimeNudgeMutation } from '@/tools/video-editor/lib/keyboard-nudge.ts';
import {
  areTimelineInteractionTargetsEqual,
  getDefaultInteractionMode,
  resolveArmedTouchGesture,
  type TimelineInspectorTarget,
} from '@/tools/video-editor/lib/mobile-interaction-model.ts';
import { bootDiagnostics, MemoryPressureDetector } from '@/tools/video-editor/lib/perf-diagnostics.ts';
import { CLIP_ACTION_CLASS, CLIP_SELECTED_ATTR, SHELL_REGION_ATTR, TRACK_LABEL_ATTR, shellRegionAttrs } from '@/tools/video-editor/lib/timeline-dom.ts';
import { useRenderDiagnostic } from '@/tools/video-editor/hooks/usePerfDiagnostics.ts';
import { useElementWidth } from '@/shared/hooks/layout/useElementWidth.ts';
import { projectOutputTimelineConfig } from '@/tools/video-editor/data/timelineOutputProjection.ts';
import { ExtensionActivityRegion, type ExtensionStatusEvent } from '@/tools/video-editor/components/ExtensionActivityRegion';
import { ProposalPanel } from '@/tools/video-editor/components/ProposalPanel/ProposalPanel.tsx';
import { TimelineEditorShellToolbar, TimelineUndoRedo } from './TimelineEditorShellToolbar.tsx';
import { TimelineExportMenu } from './TimelineExportMenu.tsx';
import { TimelineLoadErrorCard } from './TimelineLoadErrorCard.tsx';
import { useOnRecoveryCardCleared, useRecoveryCardShowing } from '@/integrations/runtime/recoveryCard.ts';
import { TimelineRenderControls } from './TimelineRenderControls.tsx';
import { VideoEditorPanelDisplayControl, useRightPanelLayout } from './PropertiesPanel/VideoEditorPanelDisplayControl.tsx';
import { useEditorTourRunning } from '@/shared/state/editorTourStore.ts';
import {
  CHROME_OVERHEAD,
  MIN_PREVIEW_HEIGHT,
  useTimelineShellDividerDrag,
} from './useTimelineShellDividerDrag.ts';
import { useVideoEditorShellSlots } from './useVideoEditorShellSlots.tsx';
import { useVideoEditorRuntime } from '@/tools/video-editor/contexts/VideoEditorRuntimeContext.tsx';
import {
  AppHeader,
  type AppHeaderNavigationMode,
} from '@/shared/components/AppHeader.tsx';

/** The thumb bar's round buttons: 44px, quiet until pressed. */
const THUMB_BAR_CIRCLE_CLASS = 'h-11 w-11 shrink-0 rounded-full border-border bg-card/95 text-muted-foreground shadow-sm hover:text-foreground';

/**
 * R1.3/R1.2 — the desktop stack's grid rows, with each panel's own recorded box
 * as its real track. `fallbackRows` is the divider's own template (its drag
 * state, or its maximized form); it stays in force for every panel that has no
 * recorded box, so a layout nobody resized is byte-for-byte what it was, and a
 * panel that was resized holds the height it was given instead of only
 * reporting a size class. The first track is the stack's top region and the last
 * is its bottom region, in the registry order the shell reads `topHeight` and
 * `bottomHeight` from; the middle tracks are the divider and any activity region.
 */
export function panelSplitRows(
  hasActivityRegion: boolean,
  fallbackRows: string,
  topHeight: number | null,
  bottomHeight: number | null,
): string {
  if (topHeight === null && bottomHeight === null) return fallbackRows;
  const tracks = fallbackRows.split(' ').filter((track) => track.length > 0);
  const bottomIndex = hasActivityRegion ? 3 : 2;
  if (topHeight !== null) tracks[0] = `${topHeight}px`;
  if (bottomHeight !== null) tracks[bottomIndex] = `${bottomHeight}px`;
  return tracks.join(' ');
}

/**
 * R2.1 — the workspace regions the Full Screen surface actually lives in, read
 * from the panel's own host node rather than from a second table of where a
 * panel "should" be: its own region and every region above it. A nested surface
 * (the overlay row inside the stage, the gallery inside the timeline) therefore
 * keeps its region and that region's own frame displayed, and a panel an artist
 * dragged into another region is read from where it really is.
 *
 * `null` means "no Full Screen — or one whose surface could not be located": the
 * workspace then keeps the arrangement it has, because an arrangement nobody can
 * place must never blank the editor.
 */
function useFullScreenRegions(registry: PanelSlotRegistryApi, panelId: string | null): readonly string[] | null {
  const [regions, setRegions] = useState<readonly string[] | null>(null);
  useLayoutEffect(() => {
    const host = panelId === null
      ? null
      : registry.getSnapshot().panels.find((panel) => panel.panelId === panelId)?.hostNode ?? null;
    const names: string[] = [];
    for (let node: HTMLElement | null = host?.parentElement ?? null; node; node = node.parentElement) {
      // A region names itself either way: the drop-target regions carry
      // `data-panel-region`, the shell's own bands carry `shellRegionAttrs`.
      const name = node.getAttribute('data-panel-region') ?? node.getAttribute(SHELL_REGION_ATTR);
      if (name && !names.includes(name)) names.push(name);
    }
    setRegions(names.length > 0 ? names : null);
  }, [panelId, registry]);
  return regions;
}

/**
 * R1.2 — the desktop stack's participating region panels, in their default
 * order. The desktop grid reads them back in registry order (`panelIds`), so a
 * `movePanel` reorder — a region drag or an agent utterance — rearranges the
 * visible stack, not only the registry Map. The gallery and inspector join the
 * stack in a later slice.
 */
const DESKTOP_STACK_PANEL_IDS: readonly string[] = Object.freeze([
  PANEL_PREVIEW_STAGE,
  PANEL_TIMELINE,
]);

/** Shared copy for the conflict dialog and its inline save bar. */
const TIMELINE_CONFLICT_SENTENCE = 'Keep your changes, or switch to the latest version.';
const TIMELINE_CONFLICT_USE_LATEST = 'Use latest version';
const TIMELINE_CONFLICT_KEEP_MINE = 'Keep my changes';

/**
 * R1.2 — a region's own drag grip. A release over another region runs the same
 * `movePanel` an utterance and a Full Screen command run, so a region grip is
 * not a second movement path; the four region boxes below are its drop targets.
 */
function PanelRegionGrip({ panelId }: { panelId: string }) {
  const operations = useOptionalLayoutOperations();
  const { dragging, onPointerDown } = usePanelChromeDrag(panelId, operations);
  if (!operations) return null;
  return (
    <button
      type="button"
      aria-label={`Move ${panelId}`}
      title="Drag to move this region"
      data-testid={`region-grip-${panelId}`}
      data-dragging={dragging ? 'true' : undefined}
      className="pointer-events-auto absolute right-1.5 top-1.5 z-20 flex h-6 w-6 touch-none cursor-grab items-center justify-center rounded-md border border-border/60 bg-card/90 text-muted-foreground shadow-sm backdrop-blur-sm active:cursor-grabbing"
      onPointerDown={onPointerDown}
    >
      <GripVertical className="h-3.5 w-3.5" aria-hidden="true" />
    </button>
  );
}

/** Show the time a recovered draft was last written. */
function formatDraftTime(updatedAt: number | string | Date): string {
  return new Date(updatedAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' });
}
function PlaybackTimecode() {
  const currentTime = useTimelinePlaybackSelector((playback) => playback.currentTime);
  const formatTime = useTimelinePlaybackSelector((playback) => playback.formatTime);
  return <>{formatTime(currentTime)}</>;
}

/**
 * The playhead control under the picture.
 *
 * It moves the playhead of the panel it sits under — the shell's main preview —
 * rather than asking the store for a live command target. On a phone the dock's
 * Inspector or Extensions tab hides that panel through the registry (`RS1.10`)
 * and the store's focus and playable target are cleared with it (`R1.15`), but
 * this row still belongs to that picture, and scrubbing is what brings it back
 * (`onUserSeek`): a gesture on the playhead must reach its player in the same
 * press that restores it, never be dropped as a command to "nobody".
 */
function PlaybackSlider({ max, onUserSeek, previewRef }: {
  max: number;
  onUserSeek?: () => void;
  previewRef?: RefObject<PreviewHandle>;
}) {
  const currentTime = useTimelinePlaybackSelector((playback) => playback.currentTime);

  return (
    <Slider
      value={[currentTime]}
      min={0}
      max={max}
      step={0.05}
      // The slider reports only the person's drags and keys, never playback moving `value`.
      onValueChange={(value) => {
        onUserSeek?.();
        previewRef?.current?.seek(value);
      }}
    />
  );
}

/**
 * The touch shell's grid, for phones and tablets alike. It stacks the document
 * row, the picture, the timeline and the Astrid bar. A short landscape screen
 * (a phone on its side, under 500px tall) has no height to stack, so it puts the
 * picture and the bar beside the document row and the timeline. A tablet in
 * landscape has the height, and its timeline wants the full width: it stacks.
 * The variant is spelled out in full on each class (`[@media(orientation:landscape)_and_(max-height:500px)]:`)
 * because Tailwind only sees literal class names.
 */
const TOUCH_GRID = [
  "grid-cols-1 grid-rows-[auto_auto_minmax(120px,1fr)_auto] [grid-template-areas:'toolbar'_'preview'_'timeline'_'agent']",
  "[@media(orientation:landscape)_and_(max-height:500px)]:grid-cols-2 [@media(orientation:landscape)_and_(max-height:500px)]:grid-rows-[auto_minmax(0,1fr)_auto] [@media(orientation:landscape)_and_(max-height:500px)]:[grid-template-areas:'preview_toolbar'_'preview_timeline'_'agent_timeline']",
].join(' ');
const TOUCH_GRID_WITH_ACTIVITY = [
  "grid-cols-1 grid-rows-[auto_auto_auto_minmax(120px,1fr)_auto] [grid-template-areas:'toolbar'_'activity'_'preview'_'timeline'_'agent']",
  "[@media(orientation:landscape)_and_(max-height:500px)]:grid-cols-2 [@media(orientation:landscape)_and_(max-height:500px)]:grid-rows-[auto_auto_minmax(0,1fr)_auto] [@media(orientation:landscape)_and_(max-height:500px)]:[grid-template-areas:'preview_toolbar'_'preview_activity'_'preview_timeline'_'agent_timeline']",
].join(' ');

export interface TimelineEditorShellCoreProps {
  timelineId: string;
  /** Replace the app-specific timeline body while retaining the shared editor shell. */
  renderTimeline?: (actions: TimelineEditorRenderActions) => ReactNode;
  /** Replace the inspector panel body; the panel itself stays shell-scope. */
  renderInspector?: () => ReactNode;
  /** Replace the preview overlay row; the panel itself stays shell-scope. */
  renderPreviewOverlay?: () => ReactNode;
  /**
   * The second creative domain's panel body (Plan 24 `LW-4`): the App's
   * Generation gallery. Supplying it is what makes the gallery a panel of this
   * workspace — registered through the same component/slot contract, moved with
   * the branches and lifecycle-managed exactly like the timeline, the players
   * and the inspector. The shell never imports the domain view: the App composes
   * it, as it does for `renderTimeline`/`renderInspector`/`renderPreviewOverlay`,
   * and a shell mounted without it (the demo surface, the onboarding tour) simply
   * has no gallery panel.
   */
  renderGallery?: () => ReactNode;
  forceCondensed?: boolean;
  isOnEditorPage?: boolean;
  isEditorPaneLocked?: boolean;
  isGenerationsPaneLocked?: boolean;
  isGenerationsPaneOpen?: boolean;
  onSetGenerationsPaneLocked?: (locked: boolean) => void;
  onNavigateHome?: () => void;
  onOpenEditorRoute?: (timelineId: string) => void;
  /** Project controls rendered once in the app/editor header. */
  headerNavigationControls?: ReactNode;
  /** Timeline controls rendered once in the preview context row. */
  previewNavigationControls?: ReactNode;
  /** @deprecated Use the explicit placement props. Legacy controls stay preview-only. */
  navigationControls?: ReactNode;
  navigationMode?: AppHeaderNavigationMode;
  showHeader?: boolean;
}

export interface TimelineEditorRenderActions {
  readonly onOpenSequenceCreator: () => void;
  readonly onOpenElementCreationPrompt: (prompt: string) => void;
  readonly onOpenExtensionManager: () => void;
}

// The preview row's timeline picker keeps at least 160px before Render drops to its icon:
// the row's gutters and gap (32px) and the full-screen button with the "Render" label (150px) are the rest.
const PICKER_MIN_PX = 160;
const PREVIEW_ROW_CHROME_PX = 32 + 150;
const RENDER_ICON_ONLY_BELOW_PX = PICKER_MIN_PX + PREVIEW_ROW_CHROME_PX;

/**
 * Kinds whose LIVE target owns the inspector until the user picks real
 * content (groken round-4 LIVE-1): extension dispatches (`dataItem` /
 * `dataLane`) and host preview/shader/overlay targets must not be snapped
 * back to the selection-derived placeholder when the selection is empty.
 */
const INSPECTOR_HOST_OWNED_KINDS: ReadonlySet<string> = new Set([
  'dataItem',
  'dataLane',
  'shader',
  'preview',
  'overlay',
  'shotOccurrence',
]);
/**
 * Pane geometry animates only in response to the person: the first layout, and every change while
 * the timeline, panels and preferences arrive, lands at its final size. Ends at the first pointer
 * or key input anywhere in the page.
 */
/** The longest the boot screen (or the connection panel on its way out) waits for the first timeline load; past it the
 *  editor shows its own loading panes rather than keeping the page covered. */
const FIRST_LOAD_HOLD_MAX_MS = 6000;

/** Whether the editor still holds the boot screen over itself: until its first load answers, at most for a while. */
function useFirstLoadHold(answered: boolean): boolean {
  const [expired, setExpired] = useState(false);
  useEffect(() => {
    const timer = window.setTimeout(() => setExpired(true), FIRST_LOAD_HOLD_MAX_MS);
    return () => window.clearTimeout(timer);
  }, []);
  return !answered && !expired;
}

function useLayoutSettlingUntilInput(): boolean {
  const [settling, setSettling] = useState(true);
  useEffect(() => {
    if (!settling) return undefined;
    const settle = () => setSettling(false);
    window.addEventListener('pointerdown', settle, { capture: true });
    window.addEventListener('keydown', settle, { capture: true });
    return () => {
      window.removeEventListener('pointerdown', settle, { capture: true });
      window.removeEventListener('keydown', settle, { capture: true });
    };
  }, [settling]);
  return settling;
}

/**
 * True while index.html's boot layer still covers the page. Its dissolve then reveals the shell
 * together with the header, so the shell skips its own entrance fade (a second fade would lag
 * the cards behind the header). Later mounts (switching project or timeline) keep the fade.
 */
const isBootLayerUp = (): boolean => (
  typeof document !== 'undefined' && document.querySelector('#boot:not(.boot-done):not(.boot-flying)') !== null
);

function getInspectorTargetForSelection(
  selectedClipIds: string[],
  selectedTrackId: string | null,
  dataItems: readonly import('@/shared/state/selectionStore.ts').TimelineDataItemRef[] = [],
): TimelineInspectorTarget {
  if (dataItems.length) {
    if (dataItems.length + selectedClipIds.length > 1) return { kind: 'selection', clipIds: selectedClipIds, dataItems };
    return { kind: 'dataItem', ...dataItems[0] };
  }
  if (selectedClipIds.length > 1) {
    return { kind: 'selection', clipIds: selectedClipIds };
  }

  if (selectedClipIds.length === 1) {
    return { kind: 'clip', clipId: selectedClipIds[0] };
  }

  if (selectedTrackId) {
    return { kind: 'track', trackId: selectedTrackId };
  }

  return { kind: 'timeline' };
}

/**
 * Everything `useKeyboardShortcuts` needs except the three whole-player commands,
 * which resolve their target from inside the registry provider.
 */
interface ShellKeyboardShortcutBindings {
  hasSelectedClip: boolean;
  canMoveSelectedClipToTrack: boolean;
  selectedClipIds: ReadonlySet<string>;
  moveSelectedClipsToTrack: (direction: 'up' | 'down', selectedClipIds: ReadonlySet<string>) => void;
  nudgeSelectedClipsInTime: (deltaSeconds: number) => void;
  undo: () => void;
  redo: () => void;
  selectAllClips: () => void;
  toggleMute: () => void;
  splitSelectedClip: () => void;
  deleteSelectedClip: () => void;
  clearSelection: () => void;
}

/**
 * The editor's keyboard bindings, mounted *inside* the panel registry provider.
 *
 * React context flows down, never up: `useFocusedPreviewHandle()` called in the
 * shell body — above the provider the shell itself returns — reads no registry,
 * so play/pause, Full Screen and the relative seeks would all command
 * `NO_PREVIEW_REF` and be silent no-ops while the shell looked healthy. This
 * child sits inside the provider, so those callbacks command the focused
 * panel's real player handle.
 */
function ShellKeyboardShortcuts({
  hasSelectedClip,
  canMoveSelectedClipToTrack,
  selectedClipIds,
  moveSelectedClipsToTrack,
  nudgeSelectedClipsInTime,
  undo,
  redo,
  selectAllClips,
  toggleMute,
  splitSelectedClip,
  deleteSelectedClip,
  clearSelection,
}: ShellKeyboardShortcutBindings): null {
  const focusedPreview = useFocusedPreviewHandle();
  const previewRef = focusedPreview?.previewRef ?? NO_PREVIEW_REF;
  // Plan 24 `R1.8` — `F` is the panel's Full Screen, and there is exactly one
  // such operation: the hide-every-sibling layout operation this provider owns,
  // the same one the drag, the toolbar and an agent utterance drive. The player
  // handle's own browser-fullscreen toggle is not a second, competing Full
  // Screen, so the shell's key path never calls it.
  const layoutOperations = useLayoutOperations();

  useKeyboardShortcuts({
    hasSelectedClip,
    canMoveSelectedClipToTrack,
    selectedClipIds,
    moveSelectedClipsToTrack,
    nudgeSelectedClipsInTime,
    undo,
    redo,
    selectAllClips,
    toggleMute,
    splitSelectedClip,
    deleteSelectedClip,
    clearSelection,
    togglePlayPause: () => previewRef.current?.togglePlayPause(),
    // Plan 24 `R1.8` — a panel already Full Screen exits; otherwise the panel
    // the artist is working in becomes the Full Screen one, which is also the
    // operation that focuses it (`onFocusPanel`).
    toggleFullscreen: () => {
      if (layoutOperations.fullScreenPanelId() !== null) {
        layoutOperations.exitFullScreen();
        return;
      }
      if (focusedPreview) layoutOperations.enterFullScreen(focusedPreview.panelId);
    },
    // Plan 24 `R1.17` — a relative seek is relative to the focused player's own
    // position. The shared clock advances only for the target panel and is
    // throttled, so reading it here seeked the focused player from whichever
    // panel held the clock before the focus change.
    seekRelative: (deltaSeconds) => {
      const preview = previewRef.current;
      if (!preview) return;
      preview.seek(Math.max(0, preview.getCurrentTime() + deltaSeconds));
    },
  });
  return null;
}

function TimelineEditorShellCoreComponent({
  timelineId,
  renderTimeline,
  renderInspector,
  renderPreviewOverlay,
  renderGallery,
  forceCondensed = false,
  isOnEditorPage = false,
  isEditorPaneLocked = false,
  isGenerationsPaneLocked = false,
  isGenerationsPaneOpen = false,
  onSetGenerationsPaneLocked,
  onNavigateHome,
  onOpenEditorRoute,
  headerNavigationControls,
  previewNavigationControls,
  navigationControls,
  navigationMode,
  showHeader = true,
}: TimelineEditorShellCoreProps) {
  const previewControls = previewNavigationControls ?? navigationControls;
  const touring = useEditorTourRunning();
  useRenderDiagnostic('TimelineEditorShellCore');
  const [previewRowRef, previewRowWidth] = useElementWidth<HTMLDivElement>();
  const renderIconOnly = previewRowWidth !== null && previewRowWidth < RENDER_ICON_ONLY_BELOW_PX;
  const runtime = useVideoEditorRuntime();
  // R1.5 — the App-local durable store the named layouts this workspace saves are
  // written to and reopened from. `localStorage` is one object per window, so the
  // identity is stable across renders; `timelineId` scopes it to this
  // workspace/editor, so reopening the same workspace lists the same layouts.
  const savedLayoutsStorage = useMemo(() => browserSavedLayoutStorage(), []);
  const editorData = useTimelineEditorData();
  const editorOps = useTimelineEditorOps();
  const chrome = useTimelineChromeContext();
  /** Phones and tablets share one touch editor; only desktop differs. */
  const touchChrome = editorData.deviceClass !== 'desktop';
  /** Extension activity region status events (placeholder state). */
  const [activityEvents, setActivityEvents] = useState<readonly ExtensionStatusEvent[]>([]);
  /** Proposal runtime and import diagnostics from timelineStore. */
  const proposalRuntime = useProposalRuntimeFromStoreSafe();
  const proposalImportDiagnostics = useProposalImportDiagnosticsFromStoreSafe();
  const hasProposals = proposalRuntime !== null && proposalRuntime.list().length > 0;
  const hasDiagnostics = proposalImportDiagnostics !== null && (
    proposalImportDiagnostics.diagnostics.length > 0 ||
    proposalImportDiagnostics.imported > 0 ||
    proposalImportDiagnostics.skipped > 0 ||
    proposalImportDiagnostics.rejected > 0
  );
  const showProposalPanel = proposalRuntime !== null && (hasProposals || hasDiagnostics);
  const hasActivityRegion = activityEvents.length > 0 || showProposalPanel;
  const {
    containerRef,
    dividerRef,
    timelineRef,
    isTimelineMaximized,
    setIsTimelineMaximized,
    onDividerPointerDown,
    onDividerPointerMove,
    onDividerPointerUp,
    onDividerPointerCancel,
    onDividerLostPointerCapture,
    gridTemplateRows: dividerGridTemplateRows,
  } = useTimelineShellDividerDrag(hasActivityRegion);
  const [condensedRightPanel, setCondensedRightPanel] = useState<VideoEditorRightPanelTab>('video');
  const [isCommandPaletteOpen, setIsCommandPaletteOpen] = useState(false);
  const [isExtensionManagerOpen, setIsExtensionManagerOpen] = useState(false);
  const openExtensionManager = useCallback(() => setIsExtensionManagerOpen(true), []);
  const agentChatBridge = useOptionalAgentChatBridge();
  const requestComposerPrompt = agentChatBridge?.requestComposerPrompt;
  // Opens the chat locked, the same as the lock button: a temporary open would leave the lock icon, layout push and
  // hover-close out of step with the pane.
  const setIsTasksPaneLocked = usePanesStore((state) => state.setIsTasksPaneLocked);
  const openElementCreationPrompt = useCallback((prompt: string) => {
    runtime.agentChat?.activateTimeline?.();
    if (runtime.agentSelectionOwner) activateTimelineClipData(runtime.agentSelectionOwner);
    requestComposerPrompt?.(prompt);
    setIsTasksPaneLocked(true);
  }, [requestComposerPrompt, setIsTasksPaneLocked, runtime.agentChat, runtime.agentSelectionOwner]);
  const handleActivityDismiss = useCallback((eventId: string) => {
    setActivityEvents((prev) => prev.filter((e) => e.id !== eventId));
  }, []);

  // A refetch that fails keeps the last loaded timeline (and the local draft on top of it). While the Astrid stopped /
  // restarted card is up, that timeline stays mounted behind it: the card says the changes are kept, so they stay in view.
  const hasLoadedTimeline = Boolean(editorData.resolvedConfig);
  const holdsBoot = useFirstLoadHold(hasLoadedTimeline || Boolean(chrome.loadError));
  const recoveryCardShowing = useRecoveryCardShowing();
  // Astrid answering again clears the card. What failed while it was stopped is retried here, so the page carries on as
  // the card promised ("Your changes are kept"): a timeline read that failed is read again, and an edit that was never
  // saved is saved now, without waiting for another edit.
  useOnRecoveryCardCleared(() => {
    if (chrome.loadError) chrome.retryLoad();
    if (chrome.saveStatus === 'error' || chrome.saveStatus === 'dirty') chrome.retryPendingSave();
  });
  const guardedConflict = chrome.saveBar?.guardedConflict === true;
  const keepTimelineConflict = guardedConflict ? chrome.tryAgain : chrome.retrySaveAfterConflict;
  const discardTimelineConflict = guardedConflict ? chrome.discardUnsaved
    : () => chrome.reloadFromServer({ discardRefusedSave: true });
  const conflict = useTimelineRealtime({
    timelineId,
    conflictExhausted: !chrome.permanentSaveRejection && (guardedConflict || (!chrome.saveBar && chrome.isConflictExhausted)),
    onKeepLocalChanges: keepTimelineConflict,
    onDiscardRemoteChanges: discardTimelineConflict,
  });
  const showConflictDialog = conflict.isOpen && !chrome.permanentSaveRejection && (guardedConflict || !chrome.saveBar);

  useEffect(() => {
    bootDiagnostics();
    MemoryPressureDetector.start();
    return MemoryPressureDetector.stop;
  }, []);

  // Host-reserved command palette keyboard shortcut (CtrlOrCmd+Shift+P).
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      // Don't trigger when the palette is already open — the cmdk dialog
      // owns keyboard handling in that case.
      if (isCommandPaletteOpen) return;
      if (runtime.shellRootRef && !isEditorKeyboardEvent(event, runtime.shellRootRef.current)) return;

      const isModifierPressed = event.metaKey || event.ctrlKey;
      if (isModifierPressed && event.shiftKey && event.key.toLowerCase() === 'p') {
        event.preventDefault();
        event.stopPropagation();
        setIsCommandPaletteOpen(true);
      }
    };

    window.addEventListener('keydown', onKeyDown, { capture: true });
    return () => window.removeEventListener('keydown', onKeyDown, { capture: true });
  }, [isCommandPaletteOpen, runtime.shellRootRef]);

  const handleKeyboardDelete = useCallback(() => {
    if (editorData.selectedDataItems?.length) return;
    const mutation = buildKeyboardDeleteMutation(editorData.dataRef.current, editorData.selectedClipIds);
    if (mutation) {
      editorOps.applyEdit(mutation, { semantic: true });
      return;
    }

    editorOps.handleDeleteClips([...editorData.selectedClipIds]);
  }, [editorData.dataRef, editorData.selectedClipIds, editorData.selectedDataItems, editorOps]);

  const handleKeyboardTimeNudge = useCallback((deltaSeconds: number) => {
    if (editorData.selectedDataItems?.length) return;
    const mutation = buildKeyboardTimeNudgeMutation(
      editorData.dataRef.current,
      editorData.selectedClipIds,
      deltaSeconds,
      runtime.timelineEditability,
    );
    if (mutation) {
      editorOps.applyEdit(mutation, { semantic: true });
    }
  }, [editorData.dataRef, editorData.selectedClipIds, editorData.selectedDataItems, editorOps]);

  const outputResolution = editorData.resolvedConfig?.output?.resolution;
  const aspectRatio = useMemo(() => {
    if (!outputResolution) {
      return 16 / 9;
    }

    const { width, height } = parseResolution(outputResolution);
    if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
      return 16 / 9;
    }

    return width / height;
  }, [outputResolution]);
  const [tooSmall, setTooSmall] = useState(false);
  const outerRef = useRef<HTMLDivElement | null>(null);
  const [shellRootNode, setShellRootNode] = useState<HTMLDivElement | null>(null);
  const setShellRoot = useCallback((node: HTMLDivElement | null) => {
    if (runtime.shellRootRef && (node || runtime.shellRootRef.current === outerRef.current)) {
      runtime.shellRootRef.current = node;
    }
    outerRef.current = node;
    setShellRootNode(node);
  }, [runtime.shellRootRef]);
  useEditorBrowserDefaults({
    shellRoot: shellRootNode,
    saveStatus: chrome.saveStatus,
    flushPendingSave: chrome.flushPendingSave,
    preserveTimelineDraftForReload: chrome.preserveTimelineDraftForReload,
    isTimelineDraftDurableForReload: chrome.isTimelineDraftDurableForReload,
    isTimelineSavePending: chrome.isTimelineSavePending,
  });
  const activateInstance = useCallback(() => {
    runtime.agentChat?.activateTimeline?.();
    if (runtime.agentSelectionOwner) activateTimelineClipData(runtime.agentSelectionOwner);
  }, [runtime.agentChat, runtime.agentSelectionOwner]);
  // R1.18 — the activation capture the shell root and the portal band below
  // both run. RS1.9 hosts the App's panels as React *siblings* of the shell
  // root, and portal events follow the React tree rather than their physical
  // slot ancestry, so the band needs its own copy: without it an interaction
  // with the portalled timeline, preview or inspector never activates this
  // editor, and its chat/selection ownership stays stale.
  const captureInstanceActivation = useCallback(() => {
    activateInstance();
    if (!outerRef.current?.contains(document.activeElement)) outerRef.current?.focus({ preventScroll: true });
  }, [activateInstance]);
  const selectedClipIdsList = useMemo(() => [...editorData.selectedClipIds], [editorData.selectedClipIds]);
  const lanePlane = useDataLanes({ base: editorData.data });
  const kindRecords = useDataKindRegistrySnapshot();
  const inspectorTarget = useMemo(() => {
    const target = getInspectorTargetForSelection(selectedClipIdsList, editorData.selectedTrackId, editorData.selectedDataItems);
    if (target?.kind === 'dataItem') {
      const lane = lanePlane?.dataLanes.find((candidate) => candidate.laneId === target.laneId);
      const record = lane?.kindId ? kindRecords.get(lane.kindId) : undefined;
      return { ...target, extensionId: record?.ownerExtensionId, contributionId: record?.contributionId };
    }
    return target;
  }, [editorData.selectedTrackId, editorData.selectedDataItems, selectedClipIdsList, lanePlane, kindRecords]);

  useEffect(() => {
    const el = outerRef.current;
    if (!el || forceCondensed) return;

    const observer = new ResizeObserver(([entry]) => {
      const minPreviewHeight = isTimelineMaximized
        ? MIN_PREVIEW_HEIGHT
        : Math.max(MIN_PREVIEW_HEIGHT, Math.min(360, entry.contentRect.width * 0.35) / aspectRatio);
      setTooSmall(entry.contentRect.height < minPreviewHeight + CHROME_OVERHEAD);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [forceCondensed, aspectRatio, isTimelineMaximized]);

  const mobileSinglePane = touchChrome;
  // Give the timeline the available height and move Video into the sidebar
  // when the generations pane is pinned or there isn't room to stack both.
  const condensed = forceCondensed || tooSmall || (isGenerationsPaneOpen && isGenerationsPaneLocked) || mobileSinglePane || (isOnEditorPage && isEditorPaneLocked);
  // Touch controls match the header: 36px with a 44px touch target. On the desktop
  // picture they match the timeline picker beside them: 32px, 12px type.
  const previewActionButtonClass = touchChrome
    ? cn('h-9 min-w-9 px-3 text-xs', COARSE_TOUCH_TARGET)
    : 'h-8 px-3 text-xs';
  const interactionStatusLabel = [
    `Timeline mode ${editorData.interactionMode}.`,
    editorData.gestureOwner === 'preview'
      ? 'Preview transform active.'
      : (touchChrome ? 'Touch controls are available for shell, timeline, and preview actions.' : 'Desktop pointer controls are active.'),
  ].join(' ');

  useEffect(() => {
    // groken LIVE-1: when a host-owned target (extension dataItem/dataLane,
    // shader, preview, overlay) is live, an empty selection's derived
    // `{kind:'timeline'}` placeholder must NOT overwrite it. Real content
    // picks (clip/selection/track) still write through.
    const liveKind = editorData.inspectorTarget?.kind;
    if (
      liveKind === 'shotOccurrence'
      && selectedClipIdsList.length === 0
      && editorData.inspectorTarget?.trackId === editorData.selectedTrackId
    ) {
      return;
    }
    if (
      typeof liveKind === 'string'
      && INSPECTOR_HOST_OWNED_KINDS.has(liveKind)
      && inspectorTarget?.kind === 'timeline'
    ) {
      return;
    }
    if (!areTimelineInteractionTargetsEqual(editorData.inspectorTarget, inspectorTarget)) {
      editorOps.setInspectorTarget(inspectorTarget);
      if (editorData.selectedDataItems?.length) editorOps.setContextTarget(inspectorTarget);
    }
  }, [editorData.inspectorTarget, editorData.selectedTrackId, editorData.selectedDataItems, editorOps, inspectorTarget, selectedClipIdsList]);

  useEffect(() => {
    if (condensed && !touchChrome) setCondensedRightPanel('video');
  }, [condensed, touchChrome, isGenerationsPaneOpen, isGenerationsPaneLocked]);

  // Touch: Inspector shows what was picked. Once nothing is (the clip was closed or
  // deleted), the picture comes back rather than an empty Inspector.
  const inspectorKind = inspectorTarget?.kind ?? 'timeline';
  const previousInspectorKindRef = useRef(inspectorKind);
  useEffect(() => {
    const previous = previousInspectorKindRef.current;
    previousInspectorKindRef.current = inspectorKind;
    if (touchChrome && inspectorKind === 'timeline' && previous !== 'timeline') {
      setCondensedRightPanel((current) => (current === 'inspector' ? 'video' : current));
    }
  }, [inspectorKind, touchChrome]);

  // Touch: moving the playhead by hand brings the picture back, so the frame is in
  // view. The hand's ways are the scrubber and the timeline ruler (a ruler gesture
  // owns the pointer); playback and agent edits move the playhead without either.
  // Jump to beginning sits on the picture, so Video is already showing there.
  const showVideoForUserSeek = useCallback(() => {
    if (touchChrome) setCondensedRightPanel('video');
  }, [touchChrome]);
  const rulerGesture = editorData.gestureOwner === 'ruler';
  useEffect(() => {
    if (rulerGesture) showVideoForUserSeek();
  }, [rulerGesture, showVideoForUserSeek]);

  // LW-4 — does this workspace have a second creative domain? The App supplies
  // the gallery panel's body; a shell mounted without one (the demo surface, the
  // onboarding tour) has no gallery panel at all, and therefore never suppresses
  // the app shell's own floating gallery.
  const hasGallery = renderGallery != null;
  // Amendment 3 — the registry owns panel instances, the shell owns the layout.
  // Created here (App-local, owner Move C) and never joined to the provider store.
  const panelRegistry = useMemo(() => {
    const registry = createPanelSlotRegistry();
    // LW-2 hosts one preview panel; LW-3 adds side-by-side panels to this list.
    // RS1.1 — bound through the App's declared component contract, not a bare
    // id: the panel id is the instance identity, so a move, a resize and Full
    // Screen keep the same instance, definition and local state.
    registry.register(PANEL_PREVIEW_MAIN, {
      componentId: ASTRID_PREVIEW_PLAYER.componentId,
      version: ASTRID_PREVIEW_PLAYER.version,
      binding: PANEL_BINDING_PREVIEW,
    });
    // RS1.9 — the shell's other three surfaces are panels too: the complete
    // preview (frame + overlay editor), the preview's overlay row and the
    // inspector. Each is one instance for the whole session, bound through its
    // own binding so none is mistaken for a preview player (RS1.6). Their host
    // nodes are materialised here, before any subscriber exists, so the first
    // host render finds them instead of creating them (and notifying) mid-render.
    // R1.2 — the registration order is the desktop stack's default order, so the
    // preview stage is declared before the timeline: a panel moved later (by a
    // drag or an utterance) then swaps the two grid rows.
    registry.register(PANEL_PREVIEW_STAGE, {
      componentId: ASTRID_PREVIEW_STAGE.componentId,
      version: ASTRID_PREVIEW_STAGE.version,
      binding: PANEL_BINDING_STAGE,
    });
    registry.register(PANEL_TIMELINE, {
      componentId: ASTRID_TIMELINE.componentId,
      version: ASTRID_TIMELINE.version,
      binding: PANEL_BINDING_TIMELINE,
    });
    registry.register(PANEL_PREVIEW_OVERLAY, {
      componentId: ASTRID_PREVIEW_OVERLAY.componentId,
      version: ASTRID_PREVIEW_OVERLAY.version,
      binding: PANEL_BINDING_OVERLAY,
    });
    registry.register(PANEL_INSPECTOR, {
      componentId: ASTRID_INSPECTOR.componentId,
      version: ASTRID_INSPECTOR.version,
      binding: PANEL_BINDING_INSPECTOR,
    });
    // LW-4 — the second creative domain: the App's Generation gallery, hosted by
    // the editor as a panel instead of only as the app shell's floating pane.
    // Its definition is declared into this registry through the same catalog path
    // the App's base definitions use, bound through its own `gallery` binding so
    // no host mistakes it for a player panel (RS1.6).
    if (hasGallery) {
      registry.defineComponent(ASTRID_GALLERY);
      registry.register(PANEL_GALLERY, {
        componentId: ASTRID_GALLERY.componentId,
        version: ASTRID_GALLERY.version,
        binding: PANEL_BINDING_GALLERY,
      });
    }
    // R1.21 — `register` materialises each panel's host node, so the first host
    // render only reads it: no render-phase notification, and no panel the shell
    // never declared.
    return registry;
  }, [hasGallery]);
  // Reactive: a panel registered or unregistered later mounts/unmounts its
  // shell-scope host (Plan 24 LW-2 §1.4 finding — the list must subscribe).
  const panelIds = usePanelIdsFrom(panelRegistry);
  // R1.3 — the shell owns the one operations instance and hands it to the
  // provider below, because the shell's own resize control commits through the
  // same vocabulary an agent command runs. `resizePanel` records a real box on
  // the panel (registry `setPanelSizeBox`), which is what the tracks and boxes
  // in this layout are derived from: a resize moves the mounted panel instead of
  // only re-classifying it. The focus seam is the provider's own, unchanged.
  const timelineStoreApi = useTimelineStoreApiSafe();
  // LW-2/LW-4 — the App's *second* preview player is mounted on demand, by the
  // shell's own arrangement code rather than by a test: the default arrangement
  // is one player, and a layout request in the App's take vocabulary (*"put
  // takes A and B side by side"*) creates the second one here, through the same
  // panel contract as the first (same definition, same `preview` binding, its own
  // instance and player handles). It is created hidden, so the request is what
  // displays it and the one step `Esc` reverses is the arrangement the creator
  // already had.
  const ensurePreviewPanel = useCallback((panelId: string): boolean => {
    if (!APP_PREVIEW_PANEL_IDS.includes(panelId)) return false;
    if (!panelRegistry.has(panelId)) {
      panelRegistry.register(panelId, {
        componentId: ASTRID_PREVIEW_PLAYER.componentId,
        version: ASTRID_PREVIEW_PLAYER.version,
        binding: PANEL_BINDING_PREVIEW,
      });
      panelRegistry.setLifecycle(panelId, 'hidden');
    }
    return panelRegistry.has(panelId);
  }, [panelRegistry]);
  const layoutOperations = useMemo(
    () => createLayoutOperations(panelRegistry, (panelId) => {
      timelineStoreApi?.getState().setFocusedPanelId(panelId);
    }, { ensurePanel: ensurePreviewPanel }),
    [panelRegistry, timelineStoreApi, ensurePreviewPanel],
  );
  // R1.3 — each panel's own recorded box (a resize operation's result), which
  // the layout below renders as a real dimension: the preview and timeline rows,
  // the inspector's column and the gallery's box. A panel with no recorded box
  // is sized by the layout exactly as it was before.
  const panelSnapshots = usePanelSnapshotsFrom(panelRegistry);
  const panelSizeBox = useCallback((panelId: string): PanelSizeBox | null => (
    panelSnapshots.find((panel) => panel.panelId === panelId)?.sizeBox ?? null
  ), [panelSnapshots]);
  const inspectorBox = panelSizeBox(PANEL_INSPECTOR);
  const galleryBox = panelSizeBox(PANEL_GALLERY);
  // R1.3 — a resized gallery's recorded box lands on its own mount point. The
  // pane drawn inside keeps the app's viewport-fixed geometry (below), so this
  // box sizes the region (its drop target and grip), not the pane.
  const galleryBoxStyle = galleryBox
    ? { width: galleryBox.width, height: galleryBox.height }
    : undefined;
  // R1.2 — the desktop stack in registry order. The participating region panels
  // (preview stage, timeline) are read in the order the registry holds them, so a
  // `movePanel` reorder moves a region between the top and the bottom stack row,
  // not only the registry Map.
  const desktopStackOrder = useMemo(
    () => panelIds.filter((id) => DESKTOP_STACK_PANEL_IDS.includes(id)),
    [panelIds],
  );
  const topStackPanelId = desktopStackOrder[0] ?? PANEL_PREVIEW_STAGE;
  const bottomStackPanelId = desktopStackOrder[desktopStackOrder.length - 1] ?? PANEL_TIMELINE;
  // The two rows a stack region can occupy, in DOM order, with the divider (and
  // any activity region) fixed between them.
  const desktopStackRows = useMemo(
    () => (hasActivityRegion ? [1, 4] : [1, 3]),
    [hasActivityRegion],
  );
  /** The grid row a stack region occupies, in registry order; `fallback` for a
   *  panel the stack never declared. */
  const stackRowFor = (panelId: string, fallback: number): number => {
    const index = desktopStackOrder.indexOf(panelId);
    return index >= 0 && index < desktopStackRows.length ? desktopStackRows[index] : fallback;
  };
  // R1.3/R1.2 — the desktop grid rows, with a recorded panel box as its real
  // track in stack order: the top region's box is the template's first track and
  // the bottom region's is its last. A region with no recorded box keeps the
  // fluid track the divider's own state produced; while the timeline is
  // maximized the divider's own template stays in force and no recorded box pins
  // a track that arrangement owns.
  const shellGridRows = panelSplitRows(
    hasActivityRegion,
    dividerGridTemplateRows,
    isTimelineMaximized ? null : panelSizeBox(topStackPanelId)?.height ?? null,
    isTimelineMaximized ? null : panelSizeBox(bottomStackPanelId)?.height ?? null,
  );
  // RS1.6 — a preview host belongs only to a panel bound through the App's
  // `preview` binding. An entry another surface lazily created (the timeline
  // canvas reads its own handles) is not a player panel: hosting it would mount
  // a second, unattachable preview player and could overwrite the demo capture.
  const previewPanelIds = useMemo(
    () => panelIds.filter((id) => panelRegistry.bindingOf(id) === PANEL_BINDING_PREVIEW),
    [panelIds, panelRegistry],
  );
  // Metadata only: the portal is owned by the shell-scope `PreviewPanelHost`
  // below, so the shell must not resolve the composition or subscribe to
  // `currentTime` a second time just to discard the portal.
  const previewSurface = usePreviewPanelMetadata({
    panelId: PANEL_PREVIEW_MAIN,
    registry: panelRegistry,
  });
  // LW-2/LW-4 — the App's second player, when the arrangement has mounted it.
  // Its card is placed beside the first one below; its portal is owned by the
  // shell-scope `PreviewPanelHost` this panel id already gets from
  // `previewPanelIds`, so no test has to supply a host, a slot or a player.
  const sidePreviewLive = panelIds.includes(PANEL_PREVIEW_SIDE);
  const sidePreviewSurface = usePreviewPanelMetadata({
    panelId: PANEL_PREVIEW_SIDE,
    registry: panelRegistry,
  });
  // RS1.9 — the other three panels' mount points, one per layout branch. Each
  // branch renders one; the host node moves between them, so a branch switch
  // never unmounts the canvas, the overlay editor, the overlay row or the
  // inspector (and never discards an inspector draft).
  const timelinePanel = usePanelSlotFrom(panelRegistry, PANEL_TIMELINE);
  const stagePanel = usePanelSlotFrom(panelRegistry, PANEL_PREVIEW_STAGE);
  const overlayPanel = usePanelSlotFrom(panelRegistry, PANEL_PREVIEW_OVERLAY);
  const inspectorPanel = usePanelSlotFrom(panelRegistry, PANEL_INSPECTOR);
  // LW-4 — the gallery panel's mount point, placed with the timeline's in every
  // branch, so the second domain view is hosted by this shell and moves with it.
  const galleryPanel = usePanelSlotFrom(panelRegistry, PANEL_GALLERY);
  // R1.24 — the gallery's mount point is a real, positioned box (the branches
  // below) and the panel is classified from it against its own declared
  // constraints, exactly as the players are (RS1.2). What is hosted in it is the
  // pane's *lifecycle*; the pane itself is the app's one sliding bottom pane —
  // viewport-fixed, in the strip `LayoutMainContent` reserves, with its control
  // tab on that strip's edge — so it is never drawn inside this box (a pane
  // filling the timeline's box left the reserved strip empty, put the tab
  // outside the pane, and sat under the timeline's own z-layers). The box is
  // hit-transparent, so an empty mount point (a removed or hidden panel) never
  // swallows a click meant for the timeline behind it; the pane and its tab
  // re-enable their own events (`pointer-events-auto`).
  const galleryBoxRef = useRef<HTMLDivElement | null>(null);
  const gallerySlotRef = galleryPanel?.slotRef;
  const galleryMountRef = useCallback((node: HTMLDivElement | null) => {
    galleryBoxRef.current = node;
    gallerySlotRef?.(node);
  }, [gallerySlotRef]);
  const gallerySizeClass = usePanelAdaptiveSize({
    panelId: PANEL_GALLERY,
    registry: panelRegistry,
    containerRef: galleryBoxRef,
    condensed,
  });

  const {
    compileOnlyExportFormats,
    renderDependentExportFormats,
    hasAnyExportFormat,
    headerSlot,
    toolbarSlot,
    inspectorPanelSlot,
    timelineFooterSlot,
    statusBarSlot,
    leftPanelSlot,
    rightPanelSlot,
    codePanelSlot,
    writingPanelSlot,
    stagePanelSlot,
    dialogsSlot,
  } = useVideoEditorShellSlots();

  const savedPanelId = editorData.preferences?.selectedRightPanelId === undefined
    ? HOST_PROPERTIES_PANEL_KEY
    : editorData.preferences.selectedRightPanelId;
  // Only "Closed" (null) closes the pane. A selected extension panel that is not
  // registered (disabled in the Extension Manager, or not activated yet on boot)
  // keeps the pane open on the Extensions tab; the dock falls back to another panel.
  const rightPanelOpen = savedPanelId !== null;
  const rightPanelLayoutSlots = editorData.preferences?.rightPanelLayoutSlotsByPanelId ?? {};
  // The host slot is the shared placement for the whole right-panel surface.
  // Per-panel values remain as a migration fallback for older saved settings,
  // but switching between Inspector and Extensions must not change the mode.
  const rightPanelLayout = useRightPanelLayout(rightPanelLayoutSlots, savedPanelId);
  const hasCustomRightPanelSlot = Boolean(rightPanelSlot || inspectorPanelSlot);
  const hostPaneClosed = !hasCustomRightPanelSlot && !rightPanelOpen;
  const showFullHeightHostDock = !hasCustomRightPanelSlot
    && rightPanelOpen
    && rightPanelLayout === 'dock';
  const showCompactHostDock = !hasCustomRightPanelSlot
    && !condensed
    && !mobileSinglePane
    && rightPanelOpen
    && rightPanelLayout === 'compact';
  const workAreaGridColumn = leftPanelSlot ? '2 / span 2' : '1 / span 2';
  const hostPanelInset = showFullHeightHostDock
    ? 'calc(min(360px, 32vw, calc(100vw - 24px)) + 12px)'
    : '0px';
  // R2.1 — the Full Screen arrangement, as the workspace renders it: the panel
  // the artist took Full Screen, and the regions that really hold its surface.
  // The workspace then draws one track and only those regions, so the surface
  // fills it instead of sharing it with the tracks of the panels that went out
  // of view — a panel that stops being displayed keeps its instance, host node,
  // frame and drafts, and simply stops being arranged.
  const fullScreenPanelId = useFullScreenPanelId(layoutOperations);
  const fullScreenRegions = useFullScreenRegions(panelRegistry, fullScreenPanelId);
  const fullScreen = fullScreenPanelId !== null && fullScreenRegions !== null
    ? { panelId: fullScreenPanelId, regions: fullScreenRegions }
    : null;
  /**
   * One workspace region's placement: off Full Screen exactly the placement its
   * branch always drew, on it the whole workspace (`gridRow`/`gridColumn` 1 of
   * the single track) for the region that holds the surface, and `display:none`
   * for a region that does not hold it. A region taken out this way keeps its
   * children mounted — the panel instance, its host node, its frame, its
   * gestures and its drafts — and simply stops being displayed, exactly as
   * `hidden` means for one panel (RS1.10).
   */
  const regionStyle = (name: string, placement: CSSProperties): CSSProperties => {
    if (fullScreen === null) return placement;
    return fullScreen.regions.includes(name)
      ? { ...placement, gridRow: 1, gridColumn: 1 }
      : { ...placement, display: 'none' };
  };
  /**
   * R2.1 — the column the right-panel dock claims for itself (`gridColumn` 2, or
   * 3 beside a left panel — see `VideoEditorRightPanelDock`), or null while the
   * surface is not inside it. The dock places itself instead of taking a
   * placement from the shell, so a surface inside it takes the workspace by
   * keeping that column and emptying the tracks in front of it.
   */
  const fullScreenDockColumn = fullScreen !== null && !hasCustomRightPanelSlot && fullScreen.regions.includes('rightPanel')
    ? (leftPanelSlot ? 3 : 2)
    : null;
  /** The workspace's own columns in Full Screen: the surface's, and nothing else. */
  const fullScreenColumns = fullScreenDockColumn === null
    ? 'minmax(0,1fr)'
    : `${'0px '.repeat(fullScreenDockColumn - 1)}minmax(0,1fr)`;
  const previewAreaRef = useRef<HTMLDivElement>(null);
  const layoutSettling = useLayoutSettlingUntilInput();
  const [revealedByBoot] = useState(isBootLayerUp);
  const shellEntrance = revealedByBoot ? '' : 'animate-in fade-in';
  const [panelHeights, setPanelHeights] = useState({ compact: 0, full: 0 });
  useLayoutEffect(() => {
    if (condensed || mobileSinglePane || hasCustomRightPanelSlot) return;
    const container = containerRef.current;
    const preview = previewAreaRef.current;
    if (!container || !preview) return;
    const measure = () => {
      const style = getComputedStyle(container);
      const compact = preview.getBoundingClientRect().height;
      const full = Math.max(0, container.clientHeight - (parseFloat(style.paddingTop) || 0) - (parseFloat(style.paddingBottom) || 0));
      setPanelHeights((previous) => Math.abs(previous.compact - compact) < 0.5 && Math.abs(previous.full - full) < 0.5
        ? previous : { compact, full });
    };
    measure();
    const observer = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(measure);
    observer?.observe(container);
    observer?.observe(preview);
    return () => observer?.disconnect();
  }, [condensed, mobileSinglePane, hasCustomRightPanelSlot, containerRef, hasActivityRegion, dividerGridTemplateRows]);

  const totalSeconds = useMemo(() => {
    if (!editorData.resolvedConfig) return 1;
    const outputConfig = projectOutputTimelineConfig(editorData.resolvedConfig).config;
    return getTimelineDurationInFrames(outputConfig, outputConfig.output.fps) / outputConfig.output.fps;
  }, [editorData.resolvedConfig]);

  // The condensed desktop/tablet layout hosts Video in the right dock, whose
  // tabs replace the overlay's Inspector button and panel reopen control.
  const sidebarVideo = condensed && !mobileSinglePane;
  // Expand returns Video to the main area: unlock the pinned gallery on the
  // editor page, or open the editor from elsewhere. Otherwise there's no bigger view.
  const expandsByUnlocking = Boolean(isOnEditorPage && isGenerationsPaneLocked && onSetGenerationsPaneLocked);
  const showExpandVideo = sidebarVideo && (expandsByUnlocking || (!isOnEditorPage && Boolean(onOpenEditorRoute)));
  const expandVideoLabel = expandsByUnlocking ? 'Expand video' : 'Open editor';

  /** Touch has no mode switcher: a clip's Move/Trim arms the gesture and Done releases it. */
  const armedGesture = resolveArmedTouchGesture(editorData.deviceClass, editorData.interactionMode);
  const releaseArmedGesture = useCallback(() => {
    editorOps.setInteractionMode(getDefaultInteractionMode(editorData.deviceClass));
  }, [editorData.deviceClass, editorOps]);

  // The touch shell carries chat and the gallery in its own bottom bar, so the app's
  // floating pane tabs step aside instead of covering the picture and the timeline.
  useEffect(() => (mobileSinglePane ? acquirePaneControlsHost() : undefined), [mobileSinglePane]);
  // R1.24 — while this shell's registry holds the gallery panel, the app shell's
  // floating mount steps aside: one gallery, one `panesStore`, whichever
  // placement the app has mounted. The takeover lasts exactly as long as the
  // panel does — `removed` destroys the instance (the panel contract's own
  // state), and the app's floating mount must come back at that moment rather
  // than the page being left with no gallery at all. A shell the App gave no
  // gallery panel (the demo surface, the onboarding tour) leaves it alone.
  const galleryPanelPresent = panelIds.includes(PANEL_GALLERY);
  useEffect(() => (galleryPanelPresent ? acquireGalleryPaneHost() : undefined), [galleryPanelPresent]);
  const openAgentComposer = useCallback(() => {
    runtime.agentChat?.activateTimeline?.();
    if (runtime.agentSelectionOwner) activateTimelineClipData(runtime.agentSelectionOwner);
    dispatchAppEvent('openAgentComposer');
  }, [runtime.agentChat, runtime.agentSelectionOwner]);
  const agentWorking = useAgentChatActions()?.isAgentWorking ?? false;
  // Touch picks open the shared Inspector, including a repeat tap on the same
  // clip/track. Controls inside a clip keep their own action. While Move/Trim
  // is armed, tapping the selected clip releases the gesture.
  const openInspectorFromTap = useCallback((event: ReactMouseEvent<HTMLElement>) => {
    if (!(event.target instanceof Element)) return;
    const clip = event.target.closest(`.${CLIP_ACTION_CLASS}`);
    const track = event.target.closest(`[${TRACK_LABEL_ATTR}]`);
    const control = event.target.closest('button, a, input, textarea, select, [role="menuitem"], [data-no-clip-drag]');
    if ((!clip && !track) || (control && (clip ?? track)?.contains(control))) return;
    if (clip && armedGesture) {
      if (clip.getAttribute(CLIP_SELECTED_ATTR) !== 'true') return;
      releaseArmedGesture();
    }
    setCondensedRightPanel('inspector');
  }, [armedGesture, releaseArmedGesture]);

  /** Desktop's 10px pane grips fit in regular padding; touch uses its own bottom bar. */
  const mainPadding: CSSProperties | undefined = touchChrome
    ? undefined
    : {
      paddingBottom: safeAreaCalc.paddingBottom('12px'),
    };

  const renderControls = (
    <>
      {hasAnyExportFormat && (
        <TimelineExportMenu
          compileOnlyExportFormats={compileOnlyExportFormats}
          renderDependentExportFormats={renderDependentExportFormats}
          previewActionButtonClass={previewActionButtonClass}
        />
      )}
      <TimelineRenderControls
        compact={mobileSinglePane}
        iconOnly={!mobileSinglePane && renderIconOnly}
        previewActionButtonClass={previewActionButtonClass}
        afterRenderControl={!mobileSinglePane && !hasCustomRightPanelSlot && !sidebarVideo ? <VideoEditorPanelDisplayControl visible={hostPaneClosed} className="video-editor-panel-reopen-motion" /> : undefined}
      />
    </>
  );

  // The touch shell names its timeline in the document row, not on the picture:
  // the picker's own 36px chip with a 44px touch ring. New timeline is in its list.
  const touchTimelineControls = previewControls ? (
    <div
      className="flex min-w-0 items-center gap-2"
      data-testid="video-editor-editor-navigation-controls"
    >
      {previewControls}
    </div>
  ) : null;

  /**
   * R1.3 — the preview/timeline divider is the shared resize control. The drag
   * itself still animates the track (it is a local, high-frequency gesture);
   * on release it commits the box the panel really has through the same
   * `resizePanel` operation an agent command runs, so the panel keeps that
   * height, the registry records it, and `Esc` reverses it in one step.
   */
  const commitDividerResize = useCallback(() => {
    const box = measurePanelBox(timelineRef.current);
    if (box) layoutOperations.resizePanel(PANEL_TIMELINE, box);
  }, [layoutOperations, timelineRef]);
  const onPanelDividerPointerUp = useCallback((event: ReactPointerEvent<HTMLElement>) => {
    onDividerPointerUp(event);
    commitDividerResize();
  }, [commitDividerResize, onDividerPointerUp]);
  const onPanelDividerPointerCancel = useCallback((event: ReactPointerEvent<HTMLElement>) => {
    onDividerPointerCancel(event);
    commitDividerResize();
  }, [commitDividerResize, onDividerPointerCancel]);

  const toolbar = (
    <TimelineEditorShellToolbar
      timelineLoaded={Boolean(editorData.data)}
      touchChrome={touchChrome}
      condensed={condensed}
      documentRow={mobileSinglePane}
      armedGesture={armedGesture}
      onReleaseArmedGesture={releaseArmedGesture}
      leading={mobileSinglePane ? touchTimelineControls : undefined}
      trailing={mobileSinglePane ? renderControls : undefined}
      onDividerPointerDown={onDividerPointerDown}
      onDividerPointerMove={onDividerPointerMove}
      onDividerPointerUp={onPanelDividerPointerUp}
      onDividerPointerCancel={onPanelDividerPointerCancel}
      onDividerLostPointerCapture={onDividerLostPointerCapture}
      isTimelineMaximized={isTimelineMaximized}
      setIsTimelineMaximized={setIsTimelineMaximized}
    />
  );

  // R1.5 — the toolbar row also carries the production saved-layouts control, so
  // a creator names the arrangement of real panels they are looking at and
  // applies it back from the editor itself, not from a test capture.
  const toolbarRow = (
    <div className="flex min-w-0 items-center gap-1">
      <div className="min-w-0 flex-1">{toolbarSlot ?? toolbar}</div>
      <SavedLayoutsControl />
    </div>
  );

  /** Mount extension activity only when it has visible content. */
  const activityRegion = hasActivityRegion ? (
    <ExtensionActivityRegion
      statusEvents={activityEvents}
      onDismiss={handleActivityDismiss}
      isExpanded={false}
    >
      {showProposalPanel && proposalRuntime ? (
        <ProposalPanel
          proposalRuntime={proposalRuntime}
          proposalImportDiagnostics={proposalImportDiagnostics}
        />
      ) : null}
    </ExtensionActivityRegion>
  ) : null;

  const reservedSlots = codePanelSlot || writingPanelSlot || stagePanelSlot ? (
    <div
      className="flex max-h-32 w-full min-w-0 max-w-full shrink-0 flex-wrap items-start gap-2 overflow-y-auto border-t border-border/40 px-3 py-2"
      {...shellRegionAttrs('reservedSlots')}
    >
      {codePanelSlot}
      {writingPanelSlot}
      {stagePanelSlot}
    </div>
  ) : null;

  // The touch shell keeps the picture clear: the timeline picker and Render sit in the
  // document row above it, the readout with the scrubber below it.
  const previewOverlayRow = mobileSinglePane ? null : (
    <div
      ref={previewRowRef}
      className={cn(
        'pointer-events-none absolute inset-x-0 top-0 z-20 flex items-start justify-between gap-2 px-3 py-3',
        // The tour's still poster (z-20, later in the DOM) would otherwise cover this row on the land beats.
        touring && 'z-30',
        // Keep Render clear of the app's pane tab in the touch sidebar.
        sidebarVideo && touchChrome && 'pr-10',
      )}
      data-shell-interaction="true"
    >
      {/* The tour's header band: the tour's picture is a still or a scene, so the row gets a quiet scrim in the panel's own colour, so it reads as a header in either theme. */}
      {touring && <div aria-hidden data-testid="video-editor-tour-header-scrim" className="pointer-events-none absolute inset-0 -z-10 bg-gradient-to-b from-card/75 via-card/30 to-transparent" />}
      <div className="pointer-events-auto flex min-w-0 max-w-[min(75%,32rem)] flex-col items-start gap-1">
        {previewControls && (
          <div
            // The tour's picker is disabled (it opens nothing), but it is part of the lit picture: full contrast, not dimmed.
            className={cn('flex min-w-0 max-w-full items-center gap-2', touring && '[&_button:disabled]:opacity-100')}
            data-testid="video-editor-editor-navigation-controls"
          >
            {previewControls}
          </div>
        )}
        {/* The picker's own surface, quieter: a readout, not a control. */}
        <span className="shrink-0 rounded-md border border-border/70 bg-card/90 px-1.5 py-0.5 font-mono text-[11px] tabular-nums tracking-[0.08em] text-muted-foreground backdrop-blur-md">
          <PlaybackTimecode />
        </span>
      </div>
      <div className="pointer-events-auto flex shrink-0 items-center justify-end gap-1">
        {showExpandVideo && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            aria-label={expandVideoLabel}
            title={expandVideoLabel}
            className={cn(previewActionButtonClass, 'aspect-square px-0')}
            onClick={() => {
              if (expandsByUnlocking) {
                onSetGenerationsPaneLocked?.(false);
              } else {
                onOpenEditorRoute?.(timelineId);
              }
            }}
          >
            <Maximize2 className="h-3.5 w-3.5" />
          </Button>
        )}
        {renderControls}
      </div>
    </div>
  );

  /** RS1.9 — the three panels the shell hosts exactly once, at shell scope, and
   *  portals into whichever layout branch is mounted. Their content is fixed
   *  here, outside every branch, so a desktop <-> condensed <-> touch switch
   *  moves each panel's host node instead of unmounting it:
   *
   *  - the complete preview panel (frame, status strip and overlay editor), so
   *    an overlay gesture in progress survives the switch;
   *  - the preview's overlay row, a sibling surface of the player;
   *  - the inspector, so an in-progress draft survives the switch.
   *
   *  The player itself stays a nested panel inside the preview panel: one
   *  `RemotionPreview`, portalled by `PreviewPanelHost` into the preview's own
   *  slot, never a second instance. */
  const stagePanelChrome = mobileSinglePane || condensed;
  // LW-2/LW-4 — one player is the default arrangement, and the wrapper is
  // `display: contents` for it, so the single-player DOM is exactly what it was.
  // When the App's second player is mounted the two cards sit side by side in the
  // preview area, beside the timeline and the inspector.
  const previewStagePanel = (
    <div className={sidePreviewLive ? 'flex h-full min-h-0 w-full min-w-0 gap-3' : 'contents'}>
      <PreviewPanel
        surface={previewSurface}
        panelClassName={cn(
          sidePreviewLive && 'min-w-0 flex-1',
          stagePanelChrome ? 'rounded-none border-0 bg-transparent' : undefined,
        )}
        surfaceClassName={stagePanelChrome ? 'bg-[var(--video-editor-stage-bg)]' : undefined}
      />
      {sidePreviewLive && (
        <PreviewPanel
          surface={sidePreviewSurface}
          panelClassName={cn(
            'min-w-0 flex-1',
            stagePanelChrome ? 'rounded-none border-0 bg-transparent' : undefined,
          )}
          surfaceClassName={stagePanelChrome ? 'bg-[var(--video-editor-stage-bg)]' : undefined}
        />
      )}
    </div>
  );
  const previewOverlayPanel = renderPreviewOverlay ? renderPreviewOverlay() : previewOverlayRow;
  /* R1.19 — the shell hosts the inspector panel, so it (not the dock) must tell
     the panel whether it is on screen: `PropertiesPanel`'s touch reopen
     transition fires on a false→true `visible`, and the dock's equivalent
     condition in a `video` surface is `open && tab === 'inspector'`. */
  const inspectorPanelContent = renderInspector ? renderInspector() : (
    <PropertiesPanel visible={condensedRightPanel === 'inspector'} />
  );
  /** A branch places this where the inspector belongs; the panel never moves
   *  with it. */
  const inspectorSlotNode = (
    <div
      data-panel-region="inspector"
      data-panel-drop-id={PANEL_INSPECTOR}
      // R1.2 — a real box, not `display: contents`: the region measures empty
      // otherwise, so a release could only fall back to the nearest centre. It
      // is sized to the dock's own allocation (its inspector body), so the box
      // resolvePanelDropSlot reads is the region the artist sees.
      className="relative h-full w-full min-h-0 min-w-0"
    >
      <PanelRegionGrip panelId={PANEL_INSPECTOR} />
      <div ref={inspectorPanel?.slotRef} className="contents" />
    </div>
  );

  /** R1.2 (Slice 3) — the gallery is a region in its own right, not a bare mount
   *  point nested inside the timeline's box: it carries its own drop id and grip,
   *  so the second domain view is dragged between regions in every branch just as
   *  the stage and the timeline are. The box is hit-transparent, so an empty
   *  mount point never swallows a click meant for the timeline behind it; the
   *  grip re-enables its own events (`pointer-events-auto`). */
  const galleryRegionNode = hasGallery ? (
    <div
      ref={galleryMountRef}
      data-panel-region="gallery"
      data-panel-drop-id={PANEL_GALLERY}
      data-panel-size-class={gallerySizeClass}
      data-panel-size={galleryBox ? `${galleryBox.width}x${galleryBox.height}` : undefined}
      className="pointer-events-none absolute inset-0"
      style={galleryBoxStyle}
    >
      <PanelRegionGrip panelId={PANEL_GALLERY} />
    </div>
  ) : null;

  /** R1.2 (Slice 3) — the preview's overlay row is its own region too, so it is a
   *  drop target and a draggable panel rather than an anonymous mount point
   *  inside the stage's box. The wrapper is `absolute inset-0`, the stage content
   *  div's own box, so the overlay row keeps the exact rectangle it had when its
   *  mount was `display: contents`. */
  const overlayRegionNode = (
    <div
      data-panel-region="overlay"
      data-panel-drop-id={PANEL_PREVIEW_OVERLAY}
      className="pointer-events-none absolute inset-0"
    >
      <PanelRegionGrip panelId={PANEL_PREVIEW_OVERLAY} />
      <div ref={overlayPanel?.slotRef} className="contents" />
    </div>
  );

  /** Write-ack watchdog banner: an edit went unacknowledged (or was dropped on
   *  the null-data path). Persistent and actionable — never a silent badge. */
  const watchdogBanner = chrome.watchdogTripped && !chrome.saveBar && !chrome.permanentSaveRejection ? (
    <SaveBar bar={{ kind: 'waiting', headline: chrome.watchdogReason === 'lost-edit'
      ? 'Your edits could not be applied — the timeline is not loaded yet. Reload the timeline before editing.'
      : 'Your changes have not been saved: the save never got a confirmation.', action: 'watchdog' }}
      className="border-destructive/40 bg-destructive/10 text-destructive"
      actions={<Button type="button" size="sm" variant="outline" onClick={chrome.retryWatchdog}>
        {chrome.watchdogReason === 'lost-edit' ? 'Dismiss' : 'Retry save'}
      </Button>} />
  ) : null;

  /** Diverged banner (B4): a 409 means the document changed elsewhere. No
   *  silent overwrite — explicit Reload or Save as copy. */
  // A save conflict is a choice between two versions, not an error: neutral, not destructive red.
  // The dialog and this bar offer the same two buttons: the dialog is the one place while it is open, and this bar is
  // the way back to the choice once it was dismissed.
  const conflictActions = (
    <div className="flex items-center gap-2">
      <Button type="button" size="sm" variant="outline" onClick={() => void discardTimelineConflict()}>
        {TIMELINE_CONFLICT_USE_LATEST}
      </Button>
      <Button type="button" size="sm" onClick={keepTimelineConflict}>
        {TIMELINE_CONFLICT_KEEP_MINE}
      </Button>
    </div>
  );
  const conflictBanner = !chrome.permanentSaveRejection && (guardedConflict || (chrome.isConflictExhausted && !chrome.saveBar))
    ? <SaveBar bar={{ kind: 'refused', headline: TIMELINE_CONFLICT_SENTENCE, action: 'conflict' }}
        actions={conflictActions} className="border-border bg-muted/40 text-foreground" />
    : null;

  /** Schema rejection banner: the server could not validate the payload.
   *  Freeze autosave until the user explicitly adopts the server version. */
  const incompatibleBanner = chrome.schemaIncompatible && !chrome.saveBar && !chrome.permanentSaveRejection ? (
    <SaveBar bar={{ kind: 'refused', headline: 'The timeline could not be saved because the payload is incompatible with the server schema.', action: 'pending' }}
      className="border-destructive/40 bg-destructive/10 text-destructive"
      children={<span>
        The timeline could not be saved because the payload is incompatible with the server schema.
        {chrome.schemaIncompatible.length > 0 && (
          <span className="ml-2 text-xs opacity-80">
            {chrome.schemaIncompatible.map((issue) => {
              const location = issue.pointer ? ` at ${issue.pointer}` : '';
              const detail = issue.message ? `: ${issue.message}` : '';
              return `${issue.code ?? 'schema_error'}${location}${detail}`;
            }).join('; ')}
          </span>
        )}
      </span>}
      actions={<Button type="button" size="sm" variant="outline" onClick={() => void chrome.reloadFromServer()}>Reload</Button>} />
  ) : null;

  /** A previous session left an unsaved edit in the IndexedDB recovery slot. */
  const recoveryBanner = chrome.recoveryDraft && !chrome.permanentSaveRejection && !conflict.isOpen && !chrome.isConflictExhausted && !chrome.saveBar ? (
    <SaveBar bar={{ kind: 'recovered', headline: `You have unsaved changes from ${formatDraftTime(chrome.recoveryDraft.updatedAt)}.`, action: chrome.recoveryDraft.retryAllowed === false ? 'none' : 'draft' }}
      className="border-amber-500/40 bg-amber-500/10"
      children={<span>
        You have unsaved changes from {formatDraftTime(chrome.recoveryDraft.updatedAt)}.
        {chrome.recoveryDraft.retryAllowed === false && ' The original editing head is unknown. This draft is preserved; discard it or resolve it explicitly before saving.'}
      </span>}
      actions={<div className="flex items-center gap-2">
        <Button type="button" size="sm" variant="outline" disabled={chrome.recoveryDraft.retryAllowed === false} onClick={() => void chrome.retryRecoveredDraft()}>
          Save them
        </Button>
        <Button type="button" size="sm" variant="outline" onClick={() => void chrome.discardRecoveredDraft()}>
          Discard
        </Button>
      </div>} />
  ) : null;

  const renderSaveSurface = (): ReactNode => {
    if (chrome.permanentSaveRejection) return <TimelineSaveNotice />;
    if (showConflictDialog) return null;
    if (guardedConflict) return conflictBanner;
    if (chrome.recoveryRestoreAllowed && chrome.recoveryDraft) {
      return <SaveBar bar={{ kind: 'recovered', headline: 'We kept your unsaved edit.', action: 'draft' }}
        onTryAgain={chrome.retryRecoveredDraft} onDiscard={chrome.discardRecoveredDraft} restore />;
    }
    if (chrome.saveBar) {
      return <SaveBar bar={chrome.saveBar} onTryAgain={chrome.tryAgain} onDiscard={chrome.discardUnsaved}
        className={chrome.isConflictExhausted ? 'border-border bg-muted/40 text-foreground' : undefined} />;
    }
    // Preserve the narrow fallback surfaces for callers that provide raw chrome fields only.
    return conflictBanner ?? incompatibleBanner ?? watchdogBanner ?? recoveryBanner;
  };
  const saveSurface = renderSaveSurface();

  /** The timeline region — the complete timeline panel: the save and conflict
   *  surfaces, the load-failure card and the canvas under its own error
   *  boundary.
   *
   *  It is rendered exactly once, by the shell-scope `TimelinePanelHost` below,
   *  which portals it into whichever layout branch is mounted. Registry identity
   *  is the identity of this whole panel, so a desktop <-> condensed <-> touch
   *  switch only moves the panel's host node: the same subtree — and with it the
   *  canvas store, its scroll position and its selection — survives the switch
   *  instead of being unmounted and rebuilt.
   *
   *  The error boundary is per-panel, not per-branch: it keeps the toolbar (and
   *  therefore undo) alive when the timeline throws, and only `Reload editor`
   *  re-mounts the canvas.
   *
   *  A *load* failure cannot reach that boundary (it happens before the first
   *  render, so nothing throws during rendering); it takes the explicit branch
   *  below, which is the only thing standing between a malformed backend
   *  payload and a blank editor whose badge claims `saved`. */
  const timelineRegion = (
    <>
      {chrome.parkedDrops?.map((drop) => (
        <SaveBar key={drop.id} bar={{ kind: 'refused', headline: `${drop.fileName} was not added: ${drop.reason}`, action: 'pending' }}
          onTryAgain={drop.tryAgain} onDiscard={drop.discard} />
      ))}
      {saveSurface}
      {!saveSurface && !showConflictDialog && !chrome.saveBar && !chrome.permanentSaveRejection ? <TimelineSaveNotice /> : null}
      <AlertDialog open={showConflictDialog} onOpenChange={(open) => { if (!open) conflict.setOpen(false); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>This timeline changed somewhere else</AlertDialogTitle>
            <AlertDialogDescription>{TIMELINE_CONFLICT_SENTENCE}</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel onClick={conflict.discardAndReload}>{TIMELINE_CONFLICT_USE_LATEST}</AlertDialogCancel>
            <AlertDialogAction onClick={conflict.keepLocalChanges}>{TIMELINE_CONFLICT_KEEP_MINE}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      {chrome.loadError && !(recoveryCardShowing && hasLoadedTimeline) ? (
        // The hosted build's "Astrid stopped" / "restarted" card already says what to do about the same failure.
        recoveryCardShowing ? null : <TimelineLoadErrorCard message={chrome.loadError.message} onRetry={chrome.retryLoad} />
      ) : (
        <TimelineErrorBoundary>
          {renderTimeline
            ? renderTimeline({
              onOpenSequenceCreator: () => openElementCreationPrompt(CREATE_ANIMATION_PROMPT),
              onOpenElementCreationPrompt: openElementCreationPrompt,
              onOpenExtensionManager: openExtensionManager,
            })
            : <TimelineEditor
              onOpenSequenceCreator={() => openElementCreationPrompt(CREATE_ANIMATION_PROMPT)}
              onOpenElementCreationPrompt={openElementCreationPrompt}
              onOpenExtensionManager={openExtensionManager}
            />}
        </TimelineErrorBoundary>
      )}
    </>
  );


  return (
    <PanelRegistryProvider registry={panelRegistry}>
    <LayoutOperationsProvider
      registry={panelRegistry}
      operations={layoutOperations}
      takePanelIds={APP_PREVIEW_PANEL_IDS}
      savedLayoutsStorage={savedLayoutsStorage}
      savedLayoutsScope={timelineId}
    >
      <>
      {/* Mounted inside the provider on purpose: the transport shortcuts resolve
          the focused panel's player from the registry context this provider owns. */}
      <ShellKeyboardShortcuts
        hasSelectedClip={!editorData.selectedDataItems?.length && editorData.selectedClipIds.size > 0}
        canMoveSelectedClipToTrack={!editorData.selectedDataItems?.length && editorData.selectedClipIds.size >= 1}
        selectedClipIds={editorData.selectedClipIds}
        moveSelectedClipsToTrack={editorOps.moveSelectedClipsToTrack}
        nudgeSelectedClipsInTime={handleKeyboardTimeNudge}
        undo={chrome.undo}
        redo={chrome.redo}
        selectAllClips={() => editorReplaceTimelineSelection(Object.keys(editorData.data?.meta ?? {}), runtime.agentSelectionOwner)}
        toggleMute={() => { if (!editorData.selectedDataItems?.length) editorOps.handleToggleMuteClips([...editorData.selectedClipIds]); }}
        splitSelectedClip={() => { if (!editorData.selectedDataItems?.length) editorOps.handleSplitSelectedClip(); }}
        deleteSelectedClip={handleKeyboardDelete}
        clearSelection={editorOps.clearSelection}
      />
      {/* Plan 24 LW-3 — Esc is the one stackless reverse: leave Full Screen or
          snap back a conversational rearrangement in one step, and stand aside
          (so clear-selection runs) once the layout is at rest. */}
      <LayoutEscapeBinding />
      {/* Plan 24 LW-3 — register the conversational driver as the agent chat's
          layout tool, so an agent turn ("show me that full screen") reaches the
          same `movePanel`/`enterFullScreen` a drag and the Esc binding run. */}
      <LayoutUtteranceToolBinding />
      {/* Plan 24 RS1.5 — same reason as the shortcuts above: the timeline seek
          resolver reads the registry from this provider's context. */}
      <TimelineSeekTargetBridge />
      <div ref={setShellRoot} data-video-editor-instance={runtime.instanceScope?.instanceId ?? ''} tabIndex={-1} onFocusCapture={activateInstance} onPointerDownCapture={captureInstanceActivation} className={cn(
        'relative flex h-full w-full min-h-0 min-w-0 max-w-full flex-col overflow-hidden bg-transparent text-foreground',
        // The page draws edge to edge (viewport-fit=cover): keep touch chrome clear of the notch and rounded corners.
        mobileSinglePane && 'pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)] pt-[env(safe-area-inset-top)]',
      )}>
        <div className="sr-only" aria-live="polite" aria-atomic="true">
          {interactionStatusLabel}
        </div>
        {/* Until the first load answers, the boot screen (or the connection panel on its way out) stays over the
            editor, so it opens on the timeline rather than on empty panes (`bootLayer.ts`). */}
        {holdsBoot && <span data-boot-hold="" hidden />}
        {headerSlot ?? (showHeader ? (
          <AppHeader
            navigationMode={navigationMode}
            onNavigate={onNavigateHome}
            navigationControls={headerNavigationControls}
          />
        ) : null)}

        {mobileSinglePane ? (
          <main
            data-layout-settling={layoutSettling ? '' : undefined}
            data-shell-layout="touch"
            className={cn(
              'relative grid h-full w-full min-h-0 min-w-0 max-w-full flex-1 duration-200 motion-reduce:animate-none motion-reduce:transition-none gap-3 overflow-x-clip p-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] transition-opacity [@media(orientation:landscape)_and_(max-height:500px)]:gap-2',
              shellEntrance,
              hasActivityRegion ? TOUCH_GRID_WITH_ACTIVITY : TOUCH_GRID,
            )}
            /* R2.1 — Full Screen draws one track here too, so the surface takes
               the workspace instead of the leftover of the panels that went out
               of view. */
            style={fullScreen ? { gridTemplateRows: 'minmax(0,1fr)', gridTemplateColumns: 'minmax(0,1fr)', rowGap: 0, columnGap: 0, paddingTop: 0, paddingRight: 0, paddingBottom: 0, paddingLeft: 0 } : undefined}
          >
            <div className="min-w-0 [grid-area:toolbar]" style={regionStyle('toolbar', {})}>
              {toolbarRow}
            </div>

            {/* Extension activity region — only mounted when it has content. */}
            {hasActivityRegion && (
              <div className="min-w-0 [grid-area:activity]" data-panel-region="activity" style={regionStyle('activity', {})}>{activityRegion}</div>
            )}

            <div className="flex min-h-0 min-w-0 flex-col gap-2 [grid-area:preview]" data-panel-region="previewArea" style={regionStyle('previewArea', {})}>
              {/* The shared Video | Inspector | Extensions surface occupies the picture area.
                  Its retained Video slot keeps the portalled player mounted. Stacked: the tab
                  row sits above a box in the film's own shape (see the dock's `touch`), as wide
                  as the column allows while at most 42dvh tall, centred; never narrower than
                  20rem, so a tall film still leaves room for the tabs and the Inspector.
                  Short landscape: fills the column beside the timeline. */}
              <div
                className="relative mx-auto w-[min(100%,max(20rem,calc(42dvh*var(--film-aspect))))] [@media(orientation:landscape)_and_(max-height:500px)]:min-h-0 [@media(orientation:landscape)_and_(max-height:500px)]:w-full [@media(orientation:landscape)_and_(max-height:500px)]:flex-1"
                style={{ '--film-aspect': String(aspectRatio) } as CSSProperties}
              >
                <VideoEditorRightPanelDock
                  leftPanelPresent={false}
                  touch
                  /* RS1.9 — the inspector panel is hosted at shell scope; the
                     dock only places its mount point. */
                  inspector={inspectorSlotNode}
                  video={{
                    activeTab: condensedRightPanel,
                    onTabChange: setCondensedRightPanel,
                    panelId: PANEL_PREVIEW_MAIN,
                    content: <div className="relative min-h-0 flex-1" style={VIDEO_EDITOR_THEME_VARS} {...shellRegionAttrs('preview')} data-panel-region="stage" data-panel-drop-id={PANEL_PREVIEW_STAGE}>
                      <PanelRegionGrip panelId={PANEL_PREVIEW_STAGE} />
                      {/* RS1.9 — the overlay row and the complete preview panel
                          are both hosted at shell scope; this branch only places
                          their mount points. The touch shell's row content is
                          empty by design (the readout lives under the picture),
                          so the host stays parked here instead of unmounting. */}
                      {overlayRegionNode}
                      <div ref={stagePanel?.slotRef} className="contents" />
                    </div>,
                  }}
                  onOpenExtensionManager={openExtensionManager}
                  extensionManagerOpen={isExtensionManagerOpen}
                />
              </div>
              {/* Undo, redo, the readout and the scrubber, under the picture they change. */}
              <div className="-ml-3 flex min-h-11 min-w-0 items-center gap-1" data-testid="touch-playback-row">
                <TimelineUndoRedo buttonClassName="h-11 w-11 shrink-0 text-muted-foreground" iconClassName="h-4 w-4" />
                <span className="shrink-0 pl-1 font-mono text-[11px] tabular-nums tracking-[0.08em] text-muted-foreground">
                  <PlaybackTimecode />
                </span>
                <div className="min-w-0 flex-1 px-3">
                  <PlaybackSlider
                    max={Math.max(1, totalSeconds)}
                    onUserSeek={showVideoForUserSeek}
                    previewRef={previewSurface.previewRef}
                  />
                </div>
              </div>
            </div>

            <div className="relative min-h-0 min-w-0 overflow-hidden [grid-area:timeline]" style={regionStyle('timeline', {})} data-panel-region="timeline" data-panel-drop-id={PANEL_TIMELINE}>
              <PanelRegionGrip panelId={PANEL_TIMELINE} />
              {/* The timeline panel's mount point. The panel itself is hosted at
                  shell scope (RS1.9); this branch only places it. */}
              <div ref={timelinePanel?.slotRef} className="contents" />
              {/* LW-4 — the gallery panel's mount point, beside the timeline's:
                  the second domain view moves with the branch, never unmounts. */}
              {/* R1.21 — no gallery panel, no mount point: a shell without
                  `renderGallery` (the demo surface, the tour) must not bring a
                  gallery entry into existence by placing one. */}
              {hasGallery && galleryRegionNode}
            </div>

            {/* The touch shell's way to Astrid and to what goes into the film (gallery
                media): a bar at the thumb, in place of the app's floating pane tabs
                (see paneControlsHost). While Astrid answers, the bar says so. */}
            <div className="flex min-w-0 items-center gap-2 [grid-area:agent]" data-testid="touch-agent-bar" style={regionStyle('agent', {})}>
              <Button
                type="button"
                variant="outline"
                size="icon"
                className={THUMB_BAR_CIRCLE_CLASS}
                onClick={() => dispatchAppEvent('openGenerationsPane')}
                aria-label="Open gallery"
                title="Gallery"
              >
                <Images className="h-4 w-4" />
              </Button>
              <button
                type="button"
                className="flex h-11 min-w-0 flex-1 items-center gap-2 rounded-full border border-border bg-card/95 px-4 text-left text-sm text-muted-foreground shadow-sm transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                onClick={openAgentComposer}
              >
                {agentWorking ? (
                  <>
                    <Loader2 className="h-4 w-4 shrink-0 animate-spin text-primary motion-reduce:animate-none" aria-hidden="true" />
                    <span className="truncate text-foreground" role="status">Astrid is working…</span>
                  </>
                ) : (
                  <>
                    <Sparkles className="h-4 w-4 shrink-0 text-primary" aria-hidden="true" />
                    <span className="truncate">Ask Astrid…</span>
                  </>
                )}
              </button>
            </div>
          </main>
        ) : condensed ? (
          <main
            data-layout-settling={layoutSettling ? '' : undefined}
            className={cn(
              'relative grid h-full w-full min-h-0 min-w-0 max-w-full flex-1 duration-200 motion-reduce:animate-none motion-reduce:transition-none gap-y-3 overflow-x-clip p-3 transition-opacity',
              shellEntrance,
              hasActivityRegion ? 'grid-rows-[auto_auto_minmax(0,1fr)]' : 'grid-rows-[auto_minmax(0,1fr)]',
            )}
            style={{
              ...mainPadding,
              // R2.1 — Full Screen here too: the surface's own column takes the
              // workspace and the tracks the panels that went out of view held
              // are emptied rather than kept.
              gridTemplateRows: fullScreen ? 'minmax(0,1fr)' : undefined,
              gridTemplateColumns: fullScreen
                ? fullScreenColumns
                : 'minmax(0,1fr) minmax(0, calc(min(360px, 32vw, calc(100vw - 24px)) + 12px))',
              ...(fullScreen ? { rowGap: 0, paddingTop: 0, paddingRight: 0, paddingBottom: 0, paddingLeft: 0 } : undefined),
            }}
          >
            <div style={regionStyle('toolbar', { gridColumn: 1, gridRow: 1 })}>
              {toolbarSlot ?? toolbar}
            </div>

            {/* Extension activity region — only mounted when it has content. */}
            {hasActivityRegion && (
              <div data-panel-region="activity" style={regionStyle('activity', { gridColumn: 1, gridRow: 2 })}>{activityRegion}</div>
            )}

            <div className="relative min-h-0 min-w-0 overflow-hidden" {...shellRegionAttrs('timeline')} data-panel-region="timeline" data-panel-drop-id={PANEL_TIMELINE} style={regionStyle('timeline', { gridColumn: 1, gridRow: hasActivityRegion ? 3 : 2 })}>
              <PanelRegionGrip panelId={PANEL_TIMELINE} />
              {/* The timeline panel's mount point (RS1.9): the panel is hosted
                  at shell scope and moves in here. */}
              <div ref={timelinePanel?.slotRef} className="contents" />
              {/* LW-4 — the gallery panel moves with the branch too. */}
              {hasGallery && galleryRegionNode}
              {timelineFooterSlot}
            </div>

            {/* The dock claims its own placement in the workspace (`gridColumn`,
                full row span, its own 12px gutter). This wrapper only decides
                whether that region is displayed at all, and is transparent
                (`display: contents`) whenever it is. It carries the dock's own
                key: the dock is reconciled by that key across layout branches,
                so its state (a selected extension, a draft) survives leaving
                one for another. */}
            <div key="video-editor-right-panel-dock" style={regionStyle('rightPanel', { display: 'contents' })} {...shellRegionAttrs('rightPanel')}>
            <VideoEditorRightPanelDock
              leftPanelPresent={false}
              /* RS1.9 — the inspector panel is hosted at shell scope; the dock
                 only places its mount point, so a branch switch never discards
                 a draft. */
              inspector={inspectorSlotNode}
              video={{
                activeTab: condensedRightPanel,
                onTabChange: setCondensedRightPanel,
                panelId: PANEL_PREVIEW_MAIN,
                content: <>
                  {/* One continuous stage: letterbox bars share the frame's
                      black instead of showing slivers of panel. */}
                  <div className="relative min-h-0 flex-1 bg-[var(--video-editor-stage-bg)]" style={VIDEO_EDITOR_THEME_VARS} {...shellRegionAttrs('preview')} data-panel-region="stage" data-panel-drop-id={PANEL_PREVIEW_STAGE} {...{ [EDITOR_TOUR_ANCHOR_ATTRIBUTE]: EDITOR_TOUR_ANCHORS.preview }}>
                    <PanelRegionGrip panelId={PANEL_PREVIEW_STAGE} />
                    {/* RS1.9 — the overlay row and the complete preview panel
                        are hosted at shell scope; this branch only places their
                        mount points. The preview panel carries the RS1.10 hide
                        itself, so a hidden panel keeps its host (and frame)
                        attached but is not displayed. */}
                    {overlayRegionNode}
                    <div ref={stagePanel?.slotRef} className="contents" />
                  </div>
                  {/* Pointer layouts scrub on the adjacent timeline, as the
                      main preview does; touch keeps a larger scrub target. */}
                  {touchChrome && <div className="shrink-0 border-t border-border px-3 py-2">
                    <PlaybackSlider max={Math.max(1, totalSeconds)} previewRef={previewSurface.previewRef} />
                  </div>}
                </>,
              }}
              onOpenExtensionManager={openExtensionManager}
              extensionManagerOpen={isExtensionManagerOpen}
            />
            </div>

          </main>
        ) : (
          <main
            data-layout-settling={layoutSettling ? '' : undefined}
            ref={containerRef}
            className={`video-editor-panel-grid relative grid h-full min-h-0 flex-1 ${shellEntrance} motion-reduce:animate-none motion-reduce:transition-none gap-3 p-3 transition-[grid-template-columns,grid-template-rows] duration-200 ease-out`}
            style={{
              // R2.1 — Full Screen draws one track, with no gap or padding of
              // its own, and the surface's own region takes it: the panel the
              // artist asked for is the whole workspace, not the leftover of the
              // tracks the panels that went out of view used to hold.
              gridTemplateRows: fullScreen ? 'minmax(0,1fr)' : shellGridRows,
              gridTemplateColumns: fullScreen
                ? fullScreenColumns
                : hasCustomRightPanelSlot
                  ? (leftPanelSlot ? 'auto minmax(0,1fr) 360px' : 'minmax(0,1fr) 360px')
                  : `${leftPanelSlot ? 'auto ' : ''}minmax(0,1fr) ${inspectorBox
                    ? `${inspectorBox.width}px`
                    : showFullHeightHostDock || showCompactHostDock
                      ? 'minmax(0, calc(min(360px, 32vw, calc(100vw - 24px)) + 12px))'
                      : 'minmax(0, 0px)'}`,
              // Keep the trailing track in both states so CSS can interpolate
              // its width. Its 12px gutter is inside the track, not a phantom
              // column gap left behind when the track reaches zero.
              columnGap: fullScreen ? 0 : (hasCustomRightPanelSlot ? undefined : 0),
              ...mainPadding,
              // Spelled as longhands: React warns when a shorthand and one of
              // its longhands (`mainPadding`'s `paddingBottom`) meet in one style
              // object, and the gutter classes (`gap-3 p-3`) are what these 0s
              // override.
              ...(fullScreen ? { rowGap: 0, paddingTop: 0, paddingRight: 0, paddingBottom: 0, paddingLeft: 0 } : undefined),
            }}
          >
            {/* Left panel surface slot — host-owned placement */}
            {leftPanelSlot && (
              <div
                className="row-span-2 min-h-0 w-14 overflow-hidden"
                style={regionStyle('leftPanel', { marginInlineEnd: hasCustomRightPanelSlot ? undefined : 12 })}
                {...shellRegionAttrs('leftPanel')}
              >
                {leftPanelSlot}
              </div>
            )}

            <div ref={previewAreaRef} className="relative min-h-0" {...shellRegionAttrs('preview')} data-panel-region="stage" data-panel-drop-id={PANEL_PREVIEW_STAGE} style={regionStyle('stage', { gridColumn: leftPanelSlot ? '2' : '1', gridRow: `${stackRowFor(PANEL_PREVIEW_STAGE, 1)}` })}>
              <PanelRegionGrip panelId={PANEL_PREVIEW_STAGE} />
              {/* RS1.9 — the preview overlay row and the preview panel are
                  hosted at shell scope; this branch only places them. */}
              {overlayRegionNode}
              <div ref={stagePanel?.slotRef} className="contents" />
            </div>

            {hasCustomRightPanelSlot && (
              <div className="row-span-2 min-h-0 overflow-hidden" style={regionStyle('rightPanel', {})} {...shellRegionAttrs('rightPanel')}>
                {rightPanelSlot ?? inspectorPanelSlot ?? inspectorSlotNode}
              </div>
            )}

            {/* `toolbar` and `activity` are workspace regions no panel is placed
                in by name, so Full Screen only ever takes them out. */}
            <div ref={dividerRef} className="video-editor-panel-work-area min-w-0" style={regionStyle('toolbar', { gridRow: 2, gridColumn: hasCustomRightPanelSlot ? (leftPanelSlot ? '2' : '1') : workAreaGridColumn, marginInlineEnd: hasCustomRightPanelSlot ? undefined : hostPanelInset })}>
              {toolbarRow}
            </div>

            {/* Extension activity region — between toolbar and timeline */}
              {hasActivityRegion && (
              <div className="video-editor-panel-work-area min-w-0" data-panel-region="activity" style={regionStyle('activity', { gridRow: 3, gridColumn: workAreaGridColumn, marginInlineEnd: hasCustomRightPanelSlot ? undefined : hostPanelInset })}>
                {activityRegion}
              </div>
            )}

            <div ref={timelineRef} className="video-editor-panel-work-area relative min-h-0 min-w-0 overflow-hidden" {...shellRegionAttrs('timeline')} data-panel-region="timeline" data-panel-drop-id={PANEL_TIMELINE} style={regionStyle('timeline', { gridRow: `${stackRowFor(PANEL_TIMELINE, hasActivityRegion ? 4 : 3)}`, gridColumn: workAreaGridColumn, marginInlineEnd: hasCustomRightPanelSlot ? undefined : hostPanelInset })}>
              <PanelRegionGrip panelId={PANEL_TIMELINE} />
              {/* The timeline panel's mount point (RS1.9): the panel is hosted
                  at shell scope and moves in here. */}
              <div ref={timelinePanel?.slotRef} className="contents" />
              {/* LW-4 — the gallery panel moves with the branch too. */}
              {hasGallery && galleryRegionNode}
              {timelineFooterSlot}
            </div>

            {/* The dock claims its own placement in the workspace (`gridColumn`,
                full row span, its own 12px gutter). This wrapper only decides
                whether that region is displayed at all, and is transparent
                (`display: contents`) whenever it is. It carries the dock's own
                key: the dock is reconciled by that key across layout branches,
                so its state (a selected extension, a draft) survives leaving
                one for another. */}
            <div key="video-editor-right-panel-dock" style={regionStyle('rightPanel', { display: 'contents' })} {...shellRegionAttrs('rightPanel')}>
            <VideoEditorRightPanelDock
              leftPanelPresent={Boolean(leftPanelSlot)}
              enabled={!hasCustomRightPanelSlot}
              /* RS1.9 — the inspector panel is hosted at shell scope (see the
                 hosts below); the dock only places its mount point. A custom
                 right-panel slot owns that place instead, so the dock then
                 renders nothing and never takes a second slot node. */
              inspector={hasCustomRightPanelSlot ? undefined : inspectorSlotNode}
              compactDock={rightPanelLayout === 'compact'}
              measuredHeight={rightPanelLayout === 'compact' ? panelHeights.compact : panelHeights.full}
              onOpenExtensionManager={openExtensionManager}
              extensionManagerOpen={isExtensionManagerOpen}
            />
            </div>

          </main>
        )}
        {/* Extension strips remain desktop surfaces; touch panels live in Extensions. */}
        {!mobileSinglePane && statusBarSlot}

        {!mobileSinglePane && reservedSlots}
      </div>
      {/* R1.18 — the shell-owned portals are React siblings of the shell root
          above, so the root's own capture never sees an interaction with the
          portalled timeline, preview or inspector. This band carries the same
          activation capture the root does. */}
      <div className="contents" onFocusCapture={activateInstance} onPointerDownCapture={captureInstanceActivation}>
      {/* Shell-owned portals, one per preview panel (Plan 24 LW-2 §1.3/§1.4). */}
      {previewPanelIds.map((id) => (
        // RS1.2 — `condensed` is only this shell's hint. Each host classifies
        // its own panel's container against that panel's declared constraints,
        // so two panels in differently sized containers adapt independently.
        <PreviewPanelHost key={id} panelId={id} compact={condensed} touchChrome={touchChrome} />
      ))}
      {/* RS1.9 — the App's four panels, each hosted once at shell scope and
          portalled into whichever layout branch is mounted. Their call sites are
          outside every branch, so a layout switch moves each panel's host node
          instead of unmounting it. Every one of them moves through the same
          registry primitive: there is no second movement path.

          The touch shell's pick-to-inspect belongs to the timeline panel, not
          to the branch that used to draw it, so it travels with the portalled
          content (React events do not bubble through a portal to the branch). */}
      <PanelSlotHost registry={panelRegistry} panelId={PANEL_TIMELINE}>
        <div className="contents" onClick={mobileSinglePane ? openInspectorFromTap : undefined}>
          {timelineRegion}
        </div>
      </PanelSlotHost>
      {/* The complete preview panel: frame, status strip and overlay editor.
          The player (one `RemotionPreview`) stays a nested panel inside it, so a
          switch never interrupts an overlay gesture. */}
      <PanelSlotHost registry={panelRegistry} panelId={PANEL_PREVIEW_STAGE}>
        {previewStagePanel}
      </PanelSlotHost>
      {/* The preview's overlay row, a sibling surface of the player. */}
      <PanelSlotHost registry={panelRegistry} panelId={PANEL_PREVIEW_OVERLAY}>
        {previewOverlayPanel}
      </PanelSlotHost>
      {/* The inspector: an in-progress draft survives every layout switch. */}
      <PanelSlotHost registry={panelRegistry} panelId={PANEL_INSPECTOR}>
        {inspectorPanelContent}
      </PanelSlotHost>
      {/* LW-4 — the second creative domain (the App's Generation gallery),
          hosted by this shell through the same panel contract as the timeline
          and the players, and portalled into whichever branch places its mount
          point. Exactly one gallery exists: while this host is up, the app
          shell's floating mount steps aside (`acquireGalleryPaneHost`). A
          `hidden` panel keeps the live gallery and its state, only stopping its
          display; `removed` is what destroys the instance. */}
      {renderGallery && (
        <PanelSlotHost registry={panelRegistry} panelId={PANEL_GALLERY}>
          {/* A domain view that cannot mount (no Runtime on the page, a surface
              the browser refuses) is a failing *panel*, not a failing editor: it
              is contained exactly as a failing player or extension panel is, and
              the shell, the timeline and every sibling keep working. This
              boundary already sits inside `PanelSlotHost`'s portal, so the
              fallback renders in the gallery's own box (Plan 24 `R1.25`); the
              built-in gallery has no owning extension, so the host owns its
              bounded, debounced recovery control. */}
          <HostContributionErrorBoundary contributionId={PANEL_GALLERY} kind="panel" hostRecovery>
            <div
              hidden={galleryPanel?.hidden === true}
              style={galleryPanel?.hidden === true ? { display: 'none' } : undefined}
            >
              {renderGallery()}
            </div>
          </HostContributionErrorBoundary>
        </PanelSlotHost>
      )}
      </div>
      {/* Extension-contributed dialog slot */}
      {dialogsSlot}
      <Dialog open={isExtensionManagerOpen} onOpenChange={setIsExtensionManagerOpen}>
        <DialogContent className="max-h-[85dvh] overflow-auto">
          <DialogHeader><DialogTitle>Extensions</DialogTitle></DialogHeader>
          <ExtensionManager />
        </DialogContent>
      </Dialog>

      {/* Host command palette overlay — only mount when open to avoid
          unnecessary context lookups that break in tests without providers. */}
      {isCommandPaletteOpen && (
        <CommandPalette
          open={isCommandPaletteOpen}
          onOpenChange={setIsCommandPaletteOpen}
        />
      )}
      </>
    </LayoutOperationsProvider>
    </PanelRegistryProvider>
  );
}

export const TimelineEditorShellCore = memo(TimelineEditorShellCoreComponent);
