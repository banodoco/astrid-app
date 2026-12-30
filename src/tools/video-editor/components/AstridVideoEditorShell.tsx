import { memo, useCallback, type ReactNode } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useHomeNavigation } from '@/shared/hooks/useHomeNavigation.ts';
import { usePanesStore } from '@/shared/state/panesStore.ts';
import { GenerationsPane } from '@/features/gallery/components/GenerationsPane/GenerationsPane.tsx';
import { CompactPreview } from '@/tools/video-editor/components/CompactPreview.tsx';
import { TimelineEditorShellCore } from '@/tools/video-editor/components/TimelineEditorShellCore.tsx';
import type { AppHeaderNavigationMode } from '@/shared/components/AppHeader.tsx';

/**
 * Plan 24 `LW-4` — the editor's second creative domain. The App composes the
 * Generation gallery into the editor shell as a panel body, exactly as it
 * composes the timeline and preview bodies: the shell owns the panel, its
 * placement and its lifecycle, the App owns which view fills it. Declared at
 * module scope so the identity is stable across renders and the shell's panel
 * registry is never rebuilt.
 *
 * The shell hosts the gallery's *lifecycle* (one instance, hide/show/remove,
 * move); the pane keeps the app's one sliding-pane geometry — fixed to the
 * viewport bottom in the strip `LayoutMainContent` reserves for it, with its
 * control tab on that strip's top edge — exactly as the Tasks pane does on the
 * right. Hosting does not give it a second, box-relative geometry: the tab, the
 * reserved strip and the open/close hover logic are all viewport-relative.
 */
const renderGallery = () => <GenerationsPane />;

interface AstridVideoEditorShellProps {
  mode: 'full' | 'compact';
  timelineId?: string | null;
  onCreateTimeline?: () => void;
  /** Project controls rendered once in the app/editor header. */
  headerNavigationControls?: ReactNode;
  /** Timeline controls rendered once in the preview context row. */
  previewNavigationControls?: ReactNode;
  /** @deprecated Use the explicit placement props. Legacy controls stay preview-only. */
  navigationControls?: ReactNode;
  navigationMode?: AppHeaderNavigationMode;
  showHeader?: boolean;
}

function AstridVideoEditorShellComponent({
  mode,
  timelineId,
  onCreateTimeline,
  headerNavigationControls,
  previewNavigationControls,
  navigationControls,
  navigationMode,
  showHeader = true,
}: AstridVideoEditorShellProps) {
  const { navigateHome } = useHomeNavigation();
  const isEditorPaneLocked = usePanesStore((state) => state.isEditorPaneLocked);
  const isGenerationsPaneLocked = usePanesStore((state) => state.isGenerationsPaneLocked);
  const isGenerationsPaneOpen = usePanesStore((state) => state.isGenerationsPaneOpen);
  const setIsGenerationsPaneLocked = usePanesStore((state) => state.setIsGenerationsPaneLocked);
  const location = useLocation();
  const navigate = useNavigate();
  const isOnEditorPage = location.pathname.startsWith('/tools/video-editor');
  const openEditorRoute = useCallback((nextTimelineId: string) => {
    navigate(`/tools/video-editor?timeline=${nextTimelineId}`);
  }, [navigate]);

  if (!timelineId) {
    if (mode === 'compact') {
      return <CompactPreview timelineId={timelineId} onCreateTimeline={onCreateTimeline} />;
    }
    return null;
  }

  return (
    <TimelineEditorShellCore
      timelineId={timelineId}
      renderGallery={renderGallery}
      forceCondensed={mode === 'compact'}
      isOnEditorPage={isOnEditorPage}
      isEditorPaneLocked={isEditorPaneLocked}
      isGenerationsPaneLocked={isGenerationsPaneLocked}
      isGenerationsPaneOpen={isGenerationsPaneOpen}
      onSetGenerationsPaneLocked={setIsGenerationsPaneLocked}
      onNavigateHome={navigateHome}
      onOpenEditorRoute={openEditorRoute}
      headerNavigationControls={headerNavigationControls}
      previewNavigationControls={previewNavigationControls}
      navigationControls={navigationControls}
      navigationMode={navigationMode}
      showHeader={showHeader}
    />
  );
}

export const AstridVideoEditorShell = memo(AstridVideoEditorShellComponent);
