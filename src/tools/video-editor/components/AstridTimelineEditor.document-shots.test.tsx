import { useContext } from 'react';
import { VideoEditorRuntimeContext } from '@/tools/video-editor/contexts/VideoEditorRuntimeContext.tsx';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { timelineShotsStore, clearTimelineShots } from '@/shared/state/timelineShotsStore';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  toast: { success: vi.fn(), info: vi.fn(), error: vi.fn() },
  createShot: vi.fn(),
  navigate: vi.fn(),
  duplicateShotGroup: vi.fn(async () => ({})),
  promotePrimaryVariant: vi.fn(async () => []),
  reloadFromServer: vi.fn(async () => undefined),
  galleryGet: vi.fn(async () => ({
    generation_id: 'gen-a',
    variants: [
      { id: 'variant-current', is_primary: true },
      { id: 'variant-next', is_primary: false },
    ],
  })),
  canonicalMode: false,
  canonicalOccurrence: {
    projectId: 'project-001',
    occurrenceId: 'occ-1',
    parentDocumentId: 'timeline-1',
    shotId: 'shot-1',
    revisionId: 'rev-1',
    ordinal: 0,
    atMs: 0,
    durationMs: 1000,
    stableDeepLink: 'project/project-001/document/timeline-1/shot/shot-1/revision/rev-1/occurrence/occ-1',
    outputIdentity: 'project/project-001/document/timeline-1/occurrence/occ-1/output/final-video',
    revision: {},
  },
}));

const data = {
  config: {
    output: { resolution: '1280x720', fps: 30, file: 'out.mp4' },
    tracks: [{ id: 'V1', kind: 'visual', label: 'Visual' }],
    clips: [],
    pinnedShotGroups: [],
  },
  configVersion: 13,
  registry: { assets: {} },
  resolvedConfig: { registry: {} },
  rows: [{ id: 'V1', actions: [] }],
  meta: {},
};
const dataRef = { current: data };

vi.mock('@/shared/components/ui/runtime/sonner.tsx', () => ({ toast: mocks.toast }));
vi.mock('@/shared/contexts/ShotsContext.tsx', () => ({ useShots: () => ({ shots: [] }) }));
vi.mock('@/shared/hooks/shotCreation/useShotCreation.ts', () => ({
  useShotCreation: () => ({ createShot: mocks.createShot, isCreating: false }),
}));
vi.mock('@/shared/hooks/shots/useShotNavigation.ts', () => ({ useShotNavigation: () => ({ navigateToShot: vi.fn() }) }));
vi.mock('react-router-dom', () => ({ useNavigate: () => mocks.navigate }));
vi.mock('@/shared/contexts/ProjectContext.tsx', () => ({
  useProjectSelectionContext: () => ({ selectedProjectId: 'astrid-project' }),
}));
const statusMocks = vi.hoisted(() => ({
  applyEdit: vi.fn(),
  flush: vi.fn(async () => 13),
  pending: vi.fn(() => false),
  load: vi.fn(),
  publish: vi.fn(),
  adopt: vi.fn(),
  refetch: vi.fn(),
  adapter: {} as Record<string, unknown>,
  provider: { apiBaseUrl: 'http://bridge.fake' },
  composition: null as Record<string, unknown> | null,
}));
vi.mock('@/tools/video-editor/contexts/VideoEditorRuntimeContext.tsx', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/tools/video-editor/contexts/VideoEditorRuntimeContext.tsx')>(),
  useVideoEditorRuntime: () => ({
    userId: null,
    timelineId: 'active-non-default',
    project: { projectId: 'astrid-project' },
    provider: statusMocks.provider,
    shots: mocks.canonicalMode
      ? {
          canonicalOccurrences: [mocks.canonicalOccurrence],
          shotComposition: statusMocks.adapter,
          canonicalComposition: statusMocks.composition ?? {},
          adoptCanonicalComposition: statusMocks.adopt,
          refetchShots: statusMocks.refetch,
        }
      : undefined,
  }),
}));
vi.mock('@/tools/video-editor/hooks/timelineStore.ts', () => ({
  useTimelineConfigVersion: () => 13,
  useTimelinePlaybackContextSafe: () => null,
  useTimelineDataSelector: (selector: (value: unknown) => unknown) => selector({
    data,
    resolvedConfig: data.resolvedConfig,
    dataRef,
    selectedClipIds: new Set<string>(),
    interactionStateRef: { current: { drag: false, resize: false } },
  }),
  useTimelineOpsSelector: (selector: (value: unknown) => unknown) => selector({
    applyEdit: statusMocks.applyEdit,
    patchRegistry: vi.fn(),
    unpatchRegistry: vi.fn(),
    registerAsset: vi.fn(),
    registerGenerationAsset: vi.fn(),
    reloadFromServer: mocks.reloadFromServer,
  }),
  useTimelineChromeSelector: (selector: (value: unknown) => unknown) => selector({
    reloadFromServer: mocks.reloadFromServer,
    flushPendingSave: statusMocks.flush,
    isTimelineSavePending: statusMocks.pending,
  }),
}));
vi.mock('@/tools/video-editor/hooks/useTimelineCommandsService.ts', () => ({
  useTimelineCommandsService: () => ({ addClip: vi.fn(() => ({ ok: false })) }),
}));
vi.mock('@/tools/video-editor/hooks/usePinnedShotGroups.ts', () => ({
  usePinnedShotGroups: () => ({ pinGroup: vi.fn(), unpinGroup: vi.fn() }),
  usePinnedShotGroupViews: () => [],
  usePinnedGroupSync: vi.fn(),
}));
vi.mock('@/tools/video-editor/hooks/useShotGroups.ts', () => ({
  useShotGroups: () => [{
    shotId: mocks.canonicalMode ? mocks.canonicalOccurrence.shotId : 'shot-a',
    shotName: mocks.canonicalMode ? 'Opening' : 'Shot A',
    rowId: 'V1',
    rowIndex: 0,
    start: 0,
    clipIds: [],
    children: [],
    color: '#fff',
    poolGenerationIds: [],
    variantIdsByGenerationId: { 'gen-a': 'variant-current' },
    ...(mocks.canonicalMode ? { canonicalIdentity: mocks.canonicalOccurrence } : {}),
  }],
  projectCanonicalShotRows: (rows: unknown[]) => rows,
}));
vi.mock('@/tools/video-editor/hooks/useActiveTaskClips.ts', () => ({ useActiveTaskClips: () => ({ activeTaskAssetKeys: new Set() }) }));
vi.mock('@/tools/video-editor/hooks/useFinalVideoAvailable.ts', () => ({
  useFinalVideoAvailable: () => ({ finalVideoMap: new Map(), dismissFinalVideo: vi.fn() }),
}));
vi.mock('@/tools/video-editor/hooks/useSwitchToFinalVideo.ts', () => ({
  useSwitchToFinalVideo: () => ({ switchToFinalVideo: vi.fn(), updateToLatestVideo: vi.fn(), switchToImages: vi.fn() }),
}));
vi.mock('@/tools/video-editor/hooks/useShotGroupHandlers.ts', () => ({
  useShotGroupHandlers: () => ({
    shotGroupClipIds: new Set(), activeTaskClipIds: new Set(), staleShotGroupIds: new Set(),
    handleShotGroupNavigate: vi.fn(), handleShotGroupGenerateVideo: vi.fn(), handleDeleteShotGroup: vi.fn(),
    handleUpdateToLatestVideo: vi.fn(), handleShotGroupUnpin: vi.fn(), handleShotGroupSwitchToFinalVideo: vi.fn(),
    handleShotGroupSwitchToImages: vi.fn(),
  }),
}));
vi.mock('@/tools/video-editor/lib/shot-group-pack-commands.ts', () => ({
  duplicateShotGroup: mocks.duplicateShotGroup,
  promotePrimaryVariant: mocks.promotePrimaryVariant,
}));
vi.mock('@/integrations/astrid/client.ts', () => ({
  AstridLocalClient: class {
    gallery = { get: mocks.galleryGet };
  },
}));
vi.mock('@/tools/video-editor/components/TimelineEditor/TimelineEditorCore.tsx', () => ({
  resolveSelectedGenerationIdsForShotCreation: () => ({ canCreateShot: false, generationIds: [] }),
  TimelineEditorCore: (props: {
    onShotGroupDuplicate?: (locator: { shotId: string; trackId: string }) => void;
    onShotGroupPromotePrimary?: (locator: { shotId: string; trackId: string }) => void;
    onShotGroupNavigate?: unknown;
    onShotGroupGenerateVideo?: unknown;
    onShotGroupOpen?: (occurrence: typeof mocks.canonicalOccurrence) => void;
  }) => {
    const runtime = useContext(VideoEditorRuntimeContext);
    return (
    <div>
      {runtime?.setOccurrenceStatus && <button onClick={() => void runtime.setOccurrenceStatus?.(mocks.canonicalOccurrence, 'x-review', {
        id: 'x-review', label: 'Review', colour: '#123456', renders: false, description: '',
      })}>Declare and set shot status</button>}
      <button onClick={() => props.onShotGroupDuplicate?.({ shotId: 'shot-a', trackId: 'V1' })}>Duplicate document shot</button>
      <button onClick={() => props.onShotGroupPromotePrimary?.({ shotId: 'shot-a', trackId: 'V1' })}>Promote document variant</button>
      {props.onShotGroupOpen && (
        <button onClick={() => props.onShotGroupOpen?.(mocks.canonicalOccurrence)}>Open canonical document shot</button>
      )}
      <output data-testid="relational-actions">{String(Boolean(props.onShotGroupNavigate || props.onShotGroupGenerateVideo))}</output>
    </div>
    );
  },
}));
vi.mock('@/tools/video-editor/lib/generation-utils.ts', () => ({ duplicateGenerationAsset: vi.fn() }));
vi.mock('@/tools/travel-between-images/components/VideoGenerationModal.tsx', () => ({ VideoGenerationModal: () => null }));
vi.mock('@/tools/travel-between-images/pages/LocalTimelineShotBrowser.tsx', () => ({
  LocalTimelineShotBrowser: (props: { shotRef?: string; onClose?: () => void }) => (
    <div data-testid="canonical-shot-editor">
      <output>{props.shotRef}</output>
      <button type="button" onClick={props.onClose}>Close canonical shot editor</button>
    </div>
  ),
}));

import { installRuntimeErrorPresenter } from '@/shared/lib/errorHandling/runtimeErrorPresenter.ts';
import {
  AstridTimelineEditor,
  shouldKeepPublishedCanonicalCompositionOverride,
} from './AstridTimelineEditor.tsx';

describe('AstridTimelineEditor document-derived shot consumer', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.canonicalMode = false;
  });

  it('holds a just-published graph only while the host still reports a known pre-publish head', () => {
    const staleHeads = ['host-before-save', 'expected-head'];
    expect(shouldKeepPublishedCanonicalCompositionOverride('published-head', staleHeads, 'host-before-save')).toBe(true);
    expect(shouldKeepPublishedCanonicalCompositionOverride('published-head', staleHeads, 'expected-head')).toBe(true);
    expect(shouldKeepPublishedCanonicalCompositionOverride('published-head', staleHeads, 'published-head')).toBe(false);
    expect(shouldKeepPublishedCanonicalCompositionOverride('published-head', staleHeads, 'later-head')).toBe(false);
    expect(shouldKeepPublishedCanonicalCompositionOverride('published-head', staleHeads, null)).toBe(true);
  });

  it('targets the active timeline/version, refreshes, and leaves relational shot actions dormant', async () => {
    render(<AstridTimelineEditor />);
    expect(screen.getByTestId('relational-actions')).toHaveTextContent('false');

    fireEvent.click(screen.getByText('Duplicate document shot'));
    await waitFor(() => expect(mocks.duplicateShotGroup).toHaveBeenCalledWith(expect.objectContaining({
      projectSlug: 'astrid-project',
      timelineRef: 'active-non-default',
      configVersion: 13,
      source: { shotId: 'shot-a', trackId: 'V1' },
    })));

    fireEvent.click(screen.getByText('Promote document variant'));
    await waitFor(() => expect(mocks.promotePrimaryVariant).toHaveBeenCalledWith({
      projectSlug: 'astrid-project',
      timelineRef: 'active-non-default',
      configVersion: 13,
      generationId: 'gen-a',
      variantId: 'variant-next',
    }));

    expect(mocks.reloadFromServer).toHaveBeenCalledTimes(2);
    expect(mocks.createShot).not.toHaveBeenCalled();
  });

  it.each([
    {
      action: 'Promote document variant',
      title: 'Failed to promote primary variant',
      success: 'Primary variant promoted',
      fail: () => mocks.galleryGet.mockRejectedValueOnce(new Error('generation was not found')),
    },
    {
      action: 'Duplicate document shot',
      title: 'Failed to duplicate shot',
      success: 'Shot duplicated',
      fail: () => mocks.duplicateShotGroup.mockRejectedValueOnce(new Error('unknown family')),
    },
  ])('$action: a bridge failure shows the error toast, never a success toast, and leaves the document alone', async ({ action, title, success, fail }) => {
    const presenter = vi.fn(() => true);
    installRuntimeErrorPresenter(presenter);
    fail();
    render(<AstridTimelineEditor />);

    fireEvent.click(screen.getByText(action));

    await waitFor(() => expect(presenter).toHaveBeenCalledWith(expect.objectContaining({ message: expect.any(String) }), title));
    expect(mocks.toast.success).not.toHaveBeenCalledWith(success);
    expect(mocks.reloadFromServer).not.toHaveBeenCalled();
    expect(mocks.promotePrimaryVariant).not.toHaveBeenCalled();
  });

  it('publishes the canonical occurrences for the Shots panel and clears them on unmount', () => {
    mocks.canonicalMode = true;
    const { unmount } = render(<AstridTimelineEditor />);
    expect(timelineShotsStore.getState().occurrences).toEqual([mocks.canonicalOccurrence]);
    unmount();
    expect(timelineShotsStore.getState().occurrences).toBeNull();
    clearTimelineShots();
  });

  it('opens a canonical shot editor overlay without reloading the document', () => {
    mocks.canonicalMode = true;
    render(<AstridTimelineEditor />);

    fireEvent.click(screen.getByText('Open canonical document shot'));

    expect(screen.getByTestId('canonical-shot-editor')).toBeInTheDocument();
    expect(screen.getByTestId('canonical-shot-editor')).toHaveTextContent(mocks.canonicalOccurrence.stableDeepLink);
    expect(mocks.navigate).not.toHaveBeenCalled();

    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveClass('max-w-4xl');
    fireEvent.keyDown(dialog, { key: 'Escape' });
    expect(screen.queryByTestId('canonical-shot-editor')).not.toBeInTheDocument();
  });
});

describe('canonical status publication owner', () => {
  it('flushes the ordinary declaration save before using the acknowledged CAS head to write the occurrence', async () => {
    mocks.canonicalMode = true;
    const declaration = { id: 'x-review', label: 'Review', colour: '#123456', renders: false, description: '' };
    const old = { ...data };
    const basis = { projectId: 'project-001', timelineId: 'timeline-1', headRevisionId: 'before', headPublicationId: 'publication-before' };
    const parent = { config: { ...data.config, meta: { astrid: { statuses: [declaration] } } } };
    const graph = { schema_version: 1, project: {}, primary_timeline: {}, shot_revisions: [],
      occurrences: [{ occurrence_id: 'occ-1', shot_id: 'shot-1', revision_id: 'rev-1' },
        { occurrence_id: 'occ-other', shot_id: 'shot-1', revision_id: 'rev-1' }], parent_composition: parent, cases: {} };
    Object.assign(data, { head: basis, resolvedConfig: { ...data.config, registry: {} } });
    statusMocks.composition = { headRevisionId: 'before', contract: graph };
    Object.assign(statusMocks.adapter, { load: statusMocks.load, publish: statusMocks.publish });
    statusMocks.flush.mockImplementationOnce(async () => {
      Object.assign(data, { head: { ...basis, headRevisionId: 'acknowledged', headPublicationId: 'publication-acknowledged' } });
      return 14;
    });
    statusMocks.load.mockResolvedValueOnce({ headRevisionId: 'acknowledged', contract: graph });
    statusMocks.publish.mockResolvedValueOnce({ headRevisionId: 'published', contract: graph, publicationReceipt: { expectedHead: 'acknowledged' } });
    try {
      render(<AstridTimelineEditor />);
      fireEvent.click(screen.getByText('Declare and set shot status'));
      await waitFor(() => expect(statusMocks.adopt).toHaveBeenCalledTimes(1));
      expect(statusMocks.applyEdit).toHaveBeenCalledWith({ type: 'config', resolvedConfig: expect.objectContaining({ meta: { astrid: { statuses: [declaration] } } }) });
      expect(statusMocks.applyEdit.mock.invocationCallOrder[0]).toBeLessThan(statusMocks.flush.mock.invocationCallOrder[0]);
      expect(statusMocks.flush.mock.invocationCallOrder[0]).toBeLessThan(statusMocks.load.mock.invocationCallOrder[0]);
      expect(statusMocks.load.mock.invocationCallOrder[0]).toBeLessThan(statusMocks.publish.mock.invocationCallOrder[0]);
      expect(statusMocks.publish).toHaveBeenCalledWith({
        projectId: 'project-001', parentDocumentId: 'timeline-1', expectedHeadRevisionId: 'acknowledged',
        graph: { ...graph, occurrences: [{ ...graph.occurrences[0], status: 'x-review' }, graph.occurrences[1]] },
      });
    } finally {
      Object.assign(data, old);
      delete (data as typeof data & { head?: unknown }).head;
      statusMocks.composition = null;
      mocks.canonicalMode = false;
    }
  });
});
