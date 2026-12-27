import type { LocalReferenceSelection } from '@/integrations/runtime/localReferenceMount.ts';
import { lazy, Suspense } from 'react';
import { Route, Routes } from 'react-router-dom';
import ArtPage from '@/pages/ArtPage';
import PairingPage from '@/pages/PairingPage';

// Main tools: eagerly loaded because lazy() caused blank screens on Safari mobile
// (dynamic import race with TanStack Query hydration — query cache not ready when component mounts)
import ImageGenerationToolPage from '@/tools/image-generation/pages/ImageGenerationToolPage';
import VideoTravelToolPage from '@/tools/travel-between-images/pages/VideoTravelToolPage';
import CharacterAnimatePage from '@/tools/character-animate/pages/CharacterAnimatePage';
import JoinClipsPage from '@/tools/join-clips/pages/JoinClipsPage';
import EditVideoPage from '@/tools/edit-video/pages/EditVideoPage';
import VideoEditorPage from '@/tools/video-editor/pages/VideoEditorPage';
// Dev-only test harness route for extension activity region and manager states
const ExtensionHarnessPage = import.meta.env.DEV
  ? lazy(() => import('@/tools/video-editor/pages/ExtensionHarnessPage'))
  : null;
// Secondary tools: lazy-loaded (not default landing pages, so hydration race is less likely)
const EditImagesPage = lazy(() => import('@/tools/edit-images/pages/EditImagesPage'));
const TrainingDataHelperPage = lazy(() => import('@/tools/training-data-helper/pages/TrainingDataHelperPage'));
const BlogListPage = lazy(() => import('@/pages/Blog/BlogListPage'));
const BlogPostPage = lazy(() => import('@/pages/Blog/BlogPostPage'));
import NotFoundPage from '@/pages/NotFoundPage';
import ShotsPage from '@/pages/ShotsPage';
import { Layout } from './Layout';
import { DefaultToolRedirect } from './DefaultToolRedirect';
import { AstridLoading } from '@/shared/components/AstridLoading';
import { ToolErrorBoundary } from '@/shared/components/ToolErrorBoundary';
import { ToolLaunchBoundary } from '@/shared/components/ToolLaunchBoundary';
import { TOOL_IDS } from '@/shared/lib/tooling/toolIds';
import { HomeDocumentHandoff } from './HomeDocumentHandoff.tsx';

// Loading fallback component for lazy loaded pages
const LazyLoadingFallback = () => (
  <AstridLoading />
);

export function AppRoutes({
  homeDocumentReplacement,
  localReferenceSelection,
}: {
  localReferenceSelection?: LocalReferenceSelection;
  homeDocumentReplacement?: (url: string) => void;
} = {}) {
  return (
    <Routes>
      <Route
        path="/home"
        element={<HomeDocumentHandoff replaceDocument={homeDocumentReplacement} />}
      />

      <Route path="/pairing" element={<PairingPage />} />
      <Route
        path="/blog"
        element={(
          <Suspense fallback={<LazyLoadingFallback />}>
            <BlogListPage />
          </Suspense>
        )}
      />
      <Route
        path="/blog/:slug"
        element={(
          <Suspense fallback={<LazyLoadingFallback />}>
            <BlogPostPage />
          </Suspense>
        )}
      />

      <Route element={<Layout />}>
        <Route path="/" element={<DefaultToolRedirect />} />
        <Route path="/tools" element={<DefaultToolRedirect />} />
        <Route
          path="/tools/image-generation"
          element={<ToolErrorBoundary toolName="Image Generation"><ImageGenerationToolPage /></ToolErrorBoundary>}
        />
        <Route
          path="/tools/travel-between-images"
          element={<ToolErrorBoundary toolName="Video Travel"><VideoTravelToolPage /></ToolErrorBoundary>}
        />
        <Route
          path="/tools/character-animate"
          element={<ToolErrorBoundary toolName="Character Animate"><CharacterAnimatePage /></ToolErrorBoundary>}
        />
        <Route
          path="/tools/join-clips"
          element={<ToolErrorBoundary toolName="Join Clips"><JoinClipsPage /></ToolErrorBoundary>}
        />
        <Route
          path="/tools/edit-images"
          element={(
            <ToolErrorBoundary toolName="Edit Images">
              <Suspense fallback={<LazyLoadingFallback />}>
                <EditImagesPage />
              </Suspense>
            </ToolErrorBoundary>
          )}
        />
        <Route
          path="/tools/edit-video"
          element={<ToolErrorBoundary toolName="Edit Video"><EditVideoPage /></ToolErrorBoundary>}
        />
        <Route
          path="/tools/video-editor"
          element={(
            <ToolLaunchBoundary toolId={TOOL_IDS.VIDEO_EDITOR}>
              <ToolErrorBoundary toolName="Video Editor"><VideoEditorPage localReferenceSelection={localReferenceSelection} /></ToolErrorBoundary>
            </ToolLaunchBoundary>
          )}
        />
        {import.meta.env.DEV && ExtensionHarnessPage ? (
          <Route
            path="/tools/video-editor/harness"
            element={(
              <ToolErrorBoundary toolName="Extension Harness">
                <Suspense fallback={<LazyLoadingFallback />}>
                  <ExtensionHarnessPage />
                </Suspense>
              </ToolErrorBoundary>
            )}
          />
        ) : null}
        <Route
          path="/tools/training-data-helper"
          element={(
            <ToolErrorBoundary toolName="Training Data Helper">
              <Suspense fallback={<LazyLoadingFallback />}>
                <TrainingDataHelperPage />
              </Suspense>
            </ToolErrorBoundary>
          )}
        />
        <Route path="/shots" element={<ShotsPage />} />
        <Route path="/art" element={<ArtPage />} />
      </Route>

      <Route path="*" element={<NotFoundPage />} />
    </Routes>
  );
}
