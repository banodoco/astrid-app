// @vitest-environment jsdom
import React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, useNavigate, useSearchParams } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { RUNTIME_REQUEST_WAIT_MS } from '@/integrations/runtime/useRuntimeRequestWait.ts';
import VideoEditorPage from './VideoEditorPage.tsx';
import { setRecoveryCardShowing } from '@/integrations/runtime/recoveryCard.ts';
import { RUNTIME_CONNECTION_COPY as COPY } from '@/shared/components/RuntimeConnection/copy.ts';
import { assertNativeEditorConnection } from '@/integrations/astrid/nativeEditorConnection.ts';

const harness = vi.hoisted(() => ({
  origin: '',
  mode: 'projects' as 'projects' | 'timelines',
  projectsPending: true,
  projectsError: null as Error | null,
  timelinesPending: false,
  timelinesError: null as Error | null,
  projects: undefined as Array<Record<string, unknown>> | undefined,
  timelines: undefined as Array<Record<string, unknown>> | undefined,
  reconnect: vi.fn(),
  selectProject: vi.fn(async () => undefined),
  disabledIds: new Set<string>(),
  /** What each project lists, when it differs from the shared `timelines`. */
  timelinesByProject: {} as Record<string, Array<Record<string, unknown>>>,
  /** Projects whose timeline listing has not answered yet, or has been refused. */
  pendingProjects: new Set<string>(),
  errorsByProject: {} as Record<string, Error>,
  /** The latest props the mounted editor provider was given: a test drives its save and extension state through them. */
  provider: null as null | {
    onSaveStatusChange: (status: string) => void;
    onPendingWorkChange: (state: { writing: boolean; unsaved: boolean }) => void;
    onTimelineEdited: () => void;
    projectId: string | null;
    timelineId: string;
  },
  toastError: vi.fn(),
}));

vi.mock('@/tools/video-editor/hooks/useRuntimeEditorDiscovery.ts', async () => {
  const ReactModule = await import('react');
  return {
    chooseRuntimeTimeline: (_project: unknown, rows: Array<Record<string, unknown>>) => rows[0],
    useRuntimeEditorDiscovery: ({ projectId }: { projectId: string | null }) => {
      const [, refresh] = ReactModule.useState(0);
      const project = harness.projects?.find((row) => row.project_id === projectId) ?? null;
      const timelinesPending = harness.timelinesPending || (!!projectId && harness.pendingProjects.has(projectId));
      const timelinesError = (projectId ? harness.errorsByProject[projectId] : undefined) ?? harness.timelinesError;
      const timelinesData = (projectId ? harness.timelinesByProject[projectId] : undefined) ?? harness.timelines;
      const reconnect = async () => {
        harness.reconnect();
        harness.projectsError = null;
        if (harness.mode === 'projects') {
          harness.projectsPending = false;
          harness.projects = [];
        } else {
          harness.timelinesPending = false;
          harness.timelines = [{ timeline_id: 'timeline-1', name: 'Main', slug: 'main' }];
        }
        refresh((value) => value + 1);
      };
      return {
        project,
        projectsQuery: {
          data: harness.projectsPending ? undefined : harness.projects,
          isSuccess: !harness.projectsPending,
          isLoading: harness.projectsPending,
          isFetching: harness.projectsPending,
          error: harness.projectsError,
          refetch: vi.fn(),
        },
        timelinesQuery: {
          data: project && !timelinesPending && !timelinesError ? timelinesData : undefined,
          isSuccess: !!project && !timelinesPending,
          isLoading: !!project && timelinesPending,
          isFetching: !!project && timelinesPending,
          error: timelinesError,
          refetch: vi.fn(),
        },
        timelineEditQueries: [],
        reconnect,
      };
    },
  };
});

vi.mock('@/tools/video-editor/hooks/useNativeEditorRecovery.ts', () => ({
  useNativeEditorRecovery: () => ({
    retrying: false,
    beginManualAttempt: () => ({ scope: 'test' }),
    completeRecovery: vi.fn(),
    reportFailure: vi.fn(),
  }),
}));
vi.mock('@/integrations/astrid/nativeEditorConnection.ts', () => ({ assertNativeEditorConnection: vi.fn(async () => undefined) }));
vi.mock('@/shared/hooks/useHomeNavigation.ts', () => ({ useHomeNavigation: () => ({ targetPath: '/tools/video-editor', navigateHome: vi.fn() }) }));
vi.mock('@/shared/lib/tooling/homeNavigation.ts', () => ({ isHomeToolPathActive: () => false }));
vi.mock('@/shared/contexts/AgentChatContext.tsx', () => ({ useOptionalAgentChatRegistry: () => null }));
vi.mock('@/shared/contexts/ToolPageHeaderContext.tsx', () => ({ useOptionalGlobalHeaderSlot: () => ({ hasProvider: false, setGlobalHeaderContent: vi.fn(), clearGlobalHeaderContent: vi.fn() }) }));
vi.mock('@/tools/video-editor/runtime/useExtensionLoaderWiring', () => ({ useExtensionLoaderWiring: () => ({ resolvedExtensions: [], diagnostics: {} }) }));
vi.mock('@/tools/video-editor/runtime/builtInExtensionEnablement.ts', () => ({
  getSnapshot: () => harness.disabledIds,
  subscribe: () => () => undefined,
  setBuiltInExtensionEnabled: vi.fn(),
}));
vi.mock('@/tools/video-editor/dev/localExtensions.ts', () => ({ devLocalExtensions: [] }));
vi.mock('@/tools/video-editor/dev/transcript-lane/fixtureProvider.ts', () => ({ TRANSCRIPT_LANE_FIXTURE_PARAM: 'transcriptLaneFixture', withTranscriptFixture: (value: unknown) => value }));
vi.mock('@/tools/video-editor/runtime/extensionReleaseControls.ts', () => ({ selectReviewedExtensions: (items: unknown[]) => items }));
vi.mock('@/app/localTestRuntime.ts', () => ({ publishLocalTestExtensionDiagnostics: vi.fn() }));
vi.mock('@/shared/state/editorTourStore.ts', () => ({
  useEditorTour: (selector: (state: { runId: number }) => unknown) => selector({ runId: 0 }),
  useEditorTourRunning: () => false,
}));
vi.mock('@/tools/video-editor/tour/runner/useEditorTourHost.ts', () => ({ useEditorTourHost: vi.fn() }));
vi.mock('@/tools/video-editor/tour/timeline/editorTourSlot.tsx', () => ({ EditorTourSlot: () => null }));
vi.mock('@/tools/video-editor/tour/timeline/EditorTourTimelineDriver.tsx', () => ({ EditorTourTimelineDriver: () => null }));
vi.mock('@/tools/video-editor/tour/timeline/tourDataProvider.ts', () => ({ createEditorTourDataProvider: () => ({}) }));
vi.mock('@/tools/video-editor/tour/timeline/tourStages.ts', () => ({ EDITOR_TOUR_PROJECT_NAME: 'Tour', EDITOR_TOUR_TIMELINE_ID: 'tour-timeline', EDITOR_TOUR_TIMELINE_NAME: 'Tour' }));
vi.mock('@/integrations/runtime/dataProvider.ts', () => ({ RuntimeDataProvider: class { kind = 'runtime'; reconnect = vi.fn(async () => undefined); } }));
vi.mock('@/tools/video-editor/contexts/VideoEditorProvider.tsx', () => ({
  VideoEditorProvider: (props: NonNullable<typeof harness.provider> & { children: React.ReactNode }) => {
    harness.provider = props;
    return <div data-testid="video-editor-provider">{props.children}</div>;
  },
}));
vi.mock('@/tools/video-editor/components/AstridVideoEditorShell.tsx', () => ({
  AstridVideoEditorShell: ({ headerNavigationControls, previewNavigationControls }: {
    headerNavigationControls?: React.ReactNode;
    previewNavigationControls?: React.ReactNode;
  }) => <>
    {headerNavigationControls}
    {previewNavigationControls}
    <div>Editor mounted</div>
  </>,
}));
vi.mock('@/shared/components/AppHeader.tsx', () => ({ AppHeader: () => <header /> }));
vi.mock('@/shared/components/ProjectTimelineSelectors.tsx', () => ({
  ProjectTimelinePicker: ({ onOpenChange, onSelectProject, onSelectTimeline, projectId, projectName, timelineName }: {
    projectId?: string | null;
    projectName?: string | null;
    timelineName?: string | null;
    onOpenChange?: (open: boolean) => void;
    onSelectProject?: (id: string) => void;
    onSelectTimeline?: (id: string) => void;
  }) => <>
    <span data-testid="picker-header">{`${projectId ?? ''}|${projectName ?? ''}|${timelineName ?? ''}`}</span>
    <button onClick={() => onOpenChange?.(true)}>Open project picker</button>
    <button onClick={() => onSelectProject?.('project-2')}>Choose project two</button>
    <button onClick={() => onSelectTimeline?.('timeline-2')}>Choose timeline two</button>
  </>,
}));
vi.mock('@/shared/components/ProjectHeaderActions.tsx', () => ({ ProjectHeaderActions: () => null }));
vi.mock('@/shared/components/RuntimeConnection/EmptyWorkspaceGuidance.tsx', () => ({ EmptyWorkspaceGuidance: () => <div>Empty workspace help</div> }));
vi.mock('@/shared/components/RuntimeConnection/RuntimeConnectorRecoveryBanner.tsx', () => ({
  RuntimeConnectorRecoveryBanner: ({ onRetry }: { onRetry: () => void }) => <button onClick={onRetry}>Retry Runtime connection</button>,
}));
vi.mock('@/integrations/runtime/client.ts', () => ({ AstridRuntimeClient: class { selectProject = harness.selectProject; }, RuntimeUnavailableError: class extends Error {}, RuntimeAuthenticationError: class extends Error {} }));
vi.mock('@/integrations/runtime/createDefaultTimeline.ts', () => ({ ensureProjectHasTimeline: vi.fn(), createCanonicalTimeline: vi.fn() }));
vi.mock('@/integrations/runtime/generated.ts', () => ({ ApiError: class extends Error {} }));
vi.mock('@/integrations/runtime/connection.ts', () => ({ runtimeOrigin: () => harness.origin }));
vi.mock('@/shared/lib/taskCreation/ids.ts', () => ({ generateUUID: () => 'generated-id' }));
vi.mock('@/shared/components/ui/toast.tsx', () => ({ toast: { success: vi.fn(), error: (...args: unknown[]) => harness.toastError(...args) } }));

function PageHarness({ entry }: { entry: string }) {
  return <MemoryRouter initialEntries={[entry]} future={{ v7_startTransition: true, v7_relativeSplatPath: true }}>
    <PageWithProjectSwitch />
  </MemoryRouter>;
}

function PageWithProjectSwitch() {
  const [, setRenderCount] = React.useState(0);
  const navigate = useNavigate();
  const [searchParams, updateSearchParams] = useSearchParams();
  return <>
    <output data-testid="search-params">{searchParams.toString()}</output>
    <button onClick={() => setRenderCount(value => value + 1)}>Rerender</button>
    <button onClick={() => navigate(-1)}>Back</button>
    <button onClick={() => updateSearchParams(current => {
      const next = new URLSearchParams(current);
      next.set('project', searchParams.get('project') === 'project-1' ? 'project-2' : 'project-1');
      return next;
    }, { replace: true })}>Switch project</button>
    <VideoEditorPage />
  </>;
}

describe('VideoEditorPage workspace settling', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    harness.origin = '';
    setRecoveryCardShowing(false);
    harness.mode = 'projects';
    harness.projectsPending = true;
    harness.projectsError = null;
    harness.timelinesPending = false;
    harness.timelinesError = null;
    harness.projects = undefined;
    harness.timelines = undefined;
    harness.timelinesByProject = {};
    harness.pendingProjects = new Set();
    harness.errorsByProject = {};
    harness.provider = null;
    harness.toastError.mockClear();
    harness.reconnect.mockClear();
    harness.selectProject.mockReset();
    harness.selectProject.mockResolvedValue(undefined);
    vi.mocked(assertNativeEditorConnection).mockClear();
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    setRecoveryCardShowing(false);
    vi.useRealTimers();
  });

  it('releases the boot hold after stalled project discovery and retries into authoritative empty workspace', async () => {
    render(<PageHarness entry="/tools/video-editor" />);

    expect(document.querySelector('[data-boot-hold]')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Opening your workspace…' })).toBeInTheDocument();
    expect(screen.queryByText('No projects yet')).toBeNull();
    act(() => vi.advanceTimersByTime(RUNTIME_REQUEST_WAIT_MS));
    expect(screen.getByRole('heading', { name: 'Still waiting for your workspace' })).toBeInTheDocument();
    expect(document.querySelector('[data-boot-hold]')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(harness.reconnect).toHaveBeenCalledOnce();
    expect(screen.getByText('No projects yet')).toBeInTheDocument();
    expect(screen.getByText('Empty workspace help')).toBeInTheDocument();
    expect(document.querySelector('[data-boot-hold]')).toBeNull();
  });

  it('releases the boot hold for stalled timeline discovery and retry mounts the verified editor', async () => {
    harness.mode = 'timelines';
    harness.projectsPending = false;
    harness.projects = [{ project_id: 'project-1', slug: 'project-1', name: 'Project One', metadata: {} }];
    harness.timelinesPending = true;
    render(<PageHarness entry="/tools/video-editor?project=project-1&timeline=timeline-1" />);

    expect(screen.getByRole('heading', { name: 'Opening your workspace…' })).toBeInTheDocument();
    expect(screen.queryByText('No timeline yet')).toBeNull();
    act(() => vi.advanceTimersByTime(RUNTIME_REQUEST_WAIT_MS));
    expect(screen.getByRole('heading', { name: 'Still waiting for your workspace' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(harness.reconnect).toHaveBeenCalledOnce();
    expect(screen.getByTestId('video-editor-provider')).toBeInTheDocument();
    expect(screen.getByText('Editor mounted')).toBeInTheDocument();
    expect(document.querySelector('[data-boot-hold]')).toBeNull();
  });

  it('keeps the mounted editor through a project switch and swaps to the new timeline without the workspace splash', async () => {
    harness.mode = 'timelines';
    harness.projectsPending = false;
    harness.projects = [
      { project_id: 'project-1', slug: 'project-1', name: 'Project One', metadata: {} },
      { project_id: 'project-2', slug: 'project-2', name: 'Project Two', metadata: {} },
    ];
    harness.timelines = [{ timeline_id: 'timeline-1', name: 'Main', slug: 'main' }];
    render(<PageHarness entry="/tools/video-editor?project=project-1&timeline=timeline-1" />);
    const open = screen.getByTestId('video-editor-provider');
    expect(screen.getByText('Editor mounted')).toBeInTheDocument();

    // Project two's timelines are a cache miss: they are still being listed while the page picks its timeline.
    harness.timelinesPending = true;
    fireEvent.click(screen.getAllByRole('button', { name: 'Choose project two' })[0]);

    // The editor stays up: the splash and its boot hold belong to a workspace that never opened a document.
    expect(screen.getByTestId('video-editor-provider')).toBe(open);
    expect(screen.getByText('Editor mounted')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'Opening your workspace…' })).toBeNull();
    expect(screen.queryByRole('heading', { name: 'Still waiting for your workspace' })).toBeNull();
    expect(document.querySelector('[data-boot-hold]')).toBeNull();

    // The new project's timelines resolve: the page swaps to the new document rather than staying on the old one.
    harness.timelinesPending = false;
    harness.timelines = [{ timeline_id: 'timeline-2', name: 'Rough cut', slug: 'rough-cut' }];
    fireEvent.click(screen.getByRole('button', { name: 'Rerender' }));
    await act(async () => { await Promise.resolve(); });

    expect(screen.getByTestId('search-params')).toHaveTextContent('project=project-2');
    expect(screen.getByTestId('search-params')).toHaveTextContent('timeline=timeline-2');
    expect(screen.getByTestId('video-editor-provider')).not.toBe(open);
    expect(screen.getByText('Editor mounted')).toBeInTheDocument();
  });

  it('leaves the mounted editor for the timeline error card when the new project cannot list its timelines', () => {
    harness.mode = 'timelines';
    harness.projectsPending = false;
    harness.projects = [
      { project_id: 'project-1', slug: 'project-1', name: 'Project One', metadata: {} },
      { project_id: 'project-2', slug: 'project-2', name: 'Project Two', metadata: {} },
    ];
    harness.timelines = [{ timeline_id: 'timeline-1', name: 'Main', slug: 'main' }];
    render(<PageHarness entry="/tools/video-editor?project=project-1&timeline=timeline-1" />);
    expect(screen.getByText('Editor mounted')).toBeInTheDocument();

    harness.timelines = undefined;
    harness.timelinesError = new Error('Timelines refused');
    fireEvent.click(screen.getAllByRole('button', { name: 'Choose project two' })[0]);

    // The wait ended without a document: the page hands the failure to the card it already had.
    expect(screen.queryByTestId('video-editor-provider')).toBeNull();
    expect(screen.getByRole('heading', { name: 'Timelines unavailable' })).toBeInTheDocument();
    expect(screen.getByText('Timelines refused')).toBeInTheDocument();
  });

  it('selects a verified editor project once with workspace scope and selects again after switching projects', async () => {
    harness.mode = 'timelines';
    harness.projectsPending = false;
    harness.projects = [
      { project_id: 'project-1', slug: 'project-1', name: 'Project One', metadata: {} },
      { project_id: 'project-2', slug: 'project-2', name: 'Project Two', metadata: {} },
    ];
    harness.timelines = [{ timeline_id: 'timeline-1', name: 'Main', slug: 'main' }];
    render(<PageHarness entry="/tools/video-editor?project=project-1&timeline=timeline-1" />);

    act(() => vi.advanceTimersByTime(500));
    await act(async () => Promise.resolve());
    expect(harness.selectProject).toHaveBeenCalledOnce();
    expect(harness.selectProject).toHaveBeenLastCalledWith('project-1', 'workspace');
    fireEvent.click(screen.getByRole('button', { name: 'Rerender' }));
    act(() => vi.advanceTimersByTime(500));
    expect(harness.selectProject).toHaveBeenCalledOnce();

    fireEvent.click(screen.getByRole('button', { name: 'Switch project' }));
    act(() => vi.advanceTimersByTime(500));
    await act(async () => Promise.resolve());
    expect(harness.selectProject).toHaveBeenCalledTimes(2);
    expect(harness.selectProject).toHaveBeenLastCalledWith('project-2', 'workspace');
  });

  it('keeps the editor working when runtime project selection fails', async () => {
    harness.mode = 'timelines';
    harness.projectsPending = false;
    harness.projects = [{ project_id: 'project-1', slug: 'project-1', name: 'Project One', metadata: {} }];
    harness.timelines = [{ timeline_id: 'timeline-1', name: 'Main', slug: 'main' }];
    harness.selectProject.mockRejectedValueOnce(new Error('runtime unavailable'));
    render(<PageHarness entry="/tools/video-editor?project=project-1&timeline=timeline-1" />);

    act(() => vi.advanceTimersByTime(500));
    await act(async () => Promise.resolve());
    expect(harness.selectProject).toHaveBeenCalledOnce();
    expect(screen.getByText('Editor mounted')).toBeInTheDocument();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('retries runtime project selection once when the picker is opened after failure', async () => {
    harness.mode = 'timelines';
    harness.projectsPending = false;
    harness.projects = [{ project_id: 'project-1', slug: 'project-1', name: 'Project One', metadata: {} }];
    harness.timelines = [{ timeline_id: 'timeline-1', name: 'Main', slug: 'main' }];
    harness.selectProject.mockRejectedValueOnce(new Error('runtime unavailable'));
    render(<PageHarness entry="/tools/video-editor?project=project-1&timeline=timeline-1" />);

    act(() => vi.advanceTimersByTime(500));
    await act(async () => Promise.resolve());
    expect(harness.selectProject).toHaveBeenCalledOnce();

    fireEvent.click(screen.getAllByRole('button', { name: 'Open project picker' })[0]);
    act(() => vi.advanceTimersByTime(500));
    await act(async () => Promise.resolve());
    expect(harness.selectProject).toHaveBeenCalledTimes(2);
    expect(screen.getByText('Editor mounted')).toBeInTheDocument();
  });

  it('auto-selects a project when the URL contains only a timeline', async () => {
    harness.projectsPending = false;
    harness.projects = [{ project_id: 'project-1', slug: 'project-1', name: 'Project One', metadata: {} }];
    harness.timelines = [{ timeline_id: 'timeline-1', name: 'Main', slug: 'main' }];
    render(<PageHarness entry="/tools/video-editor?timeline=timeline-1" />);

    expect(screen.getByTestId('search-params')).toHaveTextContent('project=project-1');
    expect(screen.getByTestId('search-params')).toHaveTextContent('timeline=timeline-1');
  });

  it('keeps user project and timeline switches in browser history', () => {
    harness.mode = 'timelines';
    harness.projectsPending = false;
    harness.projects = [
      { project_id: 'project-1', slug: 'project-1', name: 'Project One' },
      { project_id: 'project-2', slug: 'project-2', name: 'Project Two' },
    ];
    harness.timelines = [
      { timeline_id: 'timeline-1', name: 'Main', slug: 'main' },
      { timeline_id: 'timeline-2', name: 'Alt', slug: 'alt' },
    ];
    render(<PageHarness entry="/tools/video-editor?project=project-1&timeline=timeline-1" />);

    fireEvent.click(screen.getAllByRole('button', { name: 'Choose project two' })[0]);
    expect(screen.getByTestId('search-params')).toHaveTextContent('project=project-2');
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(screen.getByTestId('search-params')).toHaveTextContent('project=project-1');
    expect(screen.getByTestId('search-params')).toHaveTextContent('timeline=timeline-1');

    fireEvent.click(screen.getAllByRole('button', { name: 'Choose timeline two' })[1]);
    expect(screen.getByTestId('search-params')).toHaveTextContent('timeline=timeline-2');
    fireEvent.click(screen.getByRole('button', { name: 'Back' }));
    expect(screen.getByTestId('search-params')).toHaveTextContent('timeline=timeline-1');
  });

  it('routes a discovery-error banner retry through cancellable discovery', async () => {
    harness.projectsPending = false;
    harness.projectsError = new Error('Workspace did not answer');
    render(<PageHarness entry="/tools/video-editor" />);

    fireEvent.click(screen.getByRole('button', { name: 'Retry Runtime connection' }));
    expect(harness.reconnect).toHaveBeenCalledOnce();
    expect(assertNativeEditorConnection).not.toHaveBeenCalled();
    expect(screen.getByText('No projects yet')).toBeInTheDocument();
  });

  it('uses loadFailed copy for hosted discovery errors before the editor mounts', () => {
    harness.origin = 'http://127.0.0.1:17340';
    harness.projectsPending = false;
    harness.projectsError = new Error('raw discovery diagnostic');
    render(<PageHarness entry="/tools/video-editor" />);
    expect(screen.getByRole('heading', { name: COPY.loadFailed.title })).toBeInTheDocument();
    expect(screen.getByText(COPY.loadFailed.sentence)).toBeInTheDocument();
    expect(screen.queryByText('raw discovery diagnostic')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: COPY.loadFailed.button }));
    expect(harness.reconnect).toHaveBeenCalledOnce();
  });

  it.each([true, false])('defers the hosted fallback to recovery while discovery is pending=%s', (pending) => {
    harness.origin = 'http://127.0.0.1:17340';
    harness.projectsPending = pending;
    harness.projectsError = pending ? null : new Error('raw discovery diagnostic');
    setRecoveryCardShowing(true);
    render(<PageHarness entry="/tools/video-editor" />);
    expect(screen.queryByRole('heading')).toBeNull();
    expect(screen.queryByText('raw discovery diagnostic')).toBeNull();
    expect(document.querySelector('[data-boot-hold]')).toBeNull();
    act(() => setRecoveryCardShowing(false));
    expect(screen.getByRole('heading', { name: pending ? 'Opening your workspace…' : COPY.loadFailed.title })).toBeInTheDocument();
  });

  describe('a project switch whose documents are still loading', () => {
    const two = [
      { project_id: 'project-1', slug: 'project-1', name: 'Project One', metadata: {} },
      { project_id: 'project-2', slug: 'project-2', name: 'Project Two', metadata: {} },
    ];
    const params = () => screen.getByTestId('search-params');
    const rerender = async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Rerender' }));
      await act(async () => { await Promise.resolve(); });
    };

    /** Project one is open; project two was just chosen and is still listing its timelines. */
    function openProjectOneAndChooseTwo() {
      harness.mode = 'timelines';
      harness.projectsPending = false;
      harness.projects = two;
      harness.timelinesByProject = {
        'project-1': [{ timeline_id: 'timeline-1', name: 'Main', slug: 'main' }],
        'project-2': [{ timeline_id: 'timeline-2', name: 'Rough cut', slug: 'rough-cut' }],
      };
      render(<PageHarness entry="/tools/video-editor?project=project-1&timeline=timeline-1" />);
      const open = screen.getByTestId('video-editor-provider');
      harness.pendingProjects = new Set(['project-2']);
      fireEvent.click(screen.getAllByRole('button', { name: 'Choose project two' })[0]);
      expect(screen.getByTestId('video-editor-provider')).toBe(open);
      return open;
    }
    const resolveProjectTwo = async () => { harness.pendingProjects = new Set(); await rerender(); };
    const stayedOn = (open: HTMLElement) => {
      expect(screen.getByTestId('video-editor-provider')).toBe(open);
      expect(screen.getByText('Editor mounted')).toBeInTheDocument();
      expect(params()).toHaveTextContent('project=project-1');
      expect(params()).toHaveTextContent('timeline=timeline-1');
      expect(harness.provider).toMatchObject({ projectId: 'project-1', timelineId: 'timeline-1' });
      expect(screen.queryByRole('heading', { name: 'Opening your workspace…' })).toBeNull();
      expect(harness.toastError).toHaveBeenCalledOnce();
    };

    it.each([
      ['a save starts', () => harness.provider!.onSaveStatusChange('saving')],
      ['a transport retry is scheduled', () => harness.provider!.onSaveStatusChange('retrying')],
      ['an extension write starts', () => harness.provider!.onPendingWorkChange({ writing: true, unsaved: false })],
    ])('keeps the open editor and puts the URL back when %s after the project was chosen and before its timelines answer', async (_name, begin) => {
      const open = openProjectOneAndChooseTwo();
      act(begin);

      await resolveProjectTwo();

      stayedOn(open);
      // Nothing else was started for the project that was never opened.
      expect(harness.selectProject).not.toHaveBeenCalledWith('project-2', 'workspace');
    });

    it.each([
      ['a save', () => harness.provider!.onSaveStatusChange('saving')],
      ['an extension write', () => harness.provider!.onPendingWorkChange({ writing: true, unsaved: false })],
    ])('keeps the open editor when %s began before project two could list its timelines and the listing is refused', async (_name, begin) => {
      const open = openProjectOneAndChooseTwo();
      act(begin);

      harness.pendingProjects = new Set();
      harness.errorsByProject = { 'project-2': new Error('Timelines refused') };
      await rerender();

      stayedOn(open);
      expect(screen.queryByRole('heading', { name: 'Timelines unavailable' })).toBeNull();
    });

    it('keeps the open editor when work began before project two turned out to have no timelines', async () => {
      const open = openProjectOneAndChooseTwo();
      act(() => harness.provider!.onSaveStatusChange('retrying'));

      harness.pendingProjects = new Set();
      harness.timelinesByProject['project-2'] = [];
      await rerender();

      stayedOn(open);
      expect(screen.queryByText('No timeline yet')).toBeNull();
    });

    it('lets the old editor go for the error and empty-project cards when nothing is pending', async () => {
      const open = openProjectOneAndChooseTwo();
      harness.pendingProjects = new Set();
      harness.errorsByProject = { 'project-2': new Error('Timelines refused') };
      await rerender();
      expect(screen.queryByTestId('video-editor-provider')).toBeNull();
      expect(screen.getByRole('heading', { name: 'Timelines unavailable' })).toBeInTheDocument();
      expect(open).not.toBeInTheDocument();
      expect(harness.toastError).not.toHaveBeenCalled();
    });

    it('asks again only when the new work is something the person has not already agreed to give up', async () => {
      const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
      const open = openProjectOneAndChooseTwo();
      // Unsaved changes made after the project was chosen: not covered by any earlier answer.
      act(() => harness.provider!.onSaveStatusChange('dirty'));
      confirm.mockReturnValueOnce(false);

      await resolveProjectTwo();

      expect(confirm).toHaveBeenCalledWith('You have unsaved timeline changes. Switch editors and discard them?');
      stayedOn(open);
    });

    it('opens the new project when the person accepts discarding changes made during the wait, once', async () => {
      const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
      const open = openProjectOneAndChooseTwo();
      act(() => harness.provider!.onSaveStatusChange('dirty'));

      await resolveProjectTwo();

      expect(confirm).toHaveBeenCalledOnce();
      expect(screen.getByTestId('video-editor-provider')).not.toBe(open);
      expect(params()).toHaveTextContent('project=project-2');
      expect(params()).toHaveTextContent('timeline=timeline-2');
      expect(harness.toastError).not.toHaveBeenCalled();
    });

    it('does not ask a second time about changes the person already agreed to discard when they chose the project', async () => {
      const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
      harness.mode = 'timelines';
      harness.projectsPending = false;
      harness.projects = two;
      harness.timelinesByProject = {
        'project-1': [{ timeline_id: 'timeline-1', name: 'Main', slug: 'main' }],
        'project-2': [{ timeline_id: 'timeline-2', name: 'Rough cut', slug: 'rough-cut' }],
      };
      render(<PageHarness entry="/tools/video-editor?project=project-1&timeline=timeline-1" />);
      const open = screen.getByTestId('video-editor-provider');
      act(() => harness.provider!.onSaveStatusChange('dirty'));
      harness.pendingProjects = new Set(['project-2']);
      fireEvent.click(screen.getAllByRole('button', { name: 'Choose project two' })[0]);
      expect(confirm).toHaveBeenCalledOnce();

      await resolveProjectTwo();

      expect(confirm).toHaveBeenCalledOnce();
      expect(screen.getByTestId('video-editor-provider')).not.toBe(open);
      expect(params()).toHaveTextContent('project=project-2');
    });

    it('opens the new project when the editor is idle at the end of the wait', async () => {
      const open = openProjectOneAndChooseTwo();
      await resolveProjectTwo();
      expect(screen.getByTestId('video-editor-provider')).not.toBe(open);
      expect(harness.provider).toMatchObject({ projectId: 'project-2', timelineId: 'timeline-2' });
      expect(harness.toastError).not.toHaveBeenCalled();
    });

    it('can switch again to the same project after a refused switch', async () => {
      const open = openProjectOneAndChooseTwo();
      act(() => harness.provider!.onSaveStatusChange('saving'));
      await resolveProjectTwo();
      stayedOn(open);

      // The save finished; the person chooses project two again.
      act(() => harness.provider!.onSaveStatusChange('saved'));
      harness.toastError.mockClear();
      harness.pendingProjects = new Set(['project-2']);
      fireEvent.click(screen.getAllByRole('button', { name: 'Choose project two' })[0]);
      act(() => harness.provider!.onSaveStatusChange('retrying'));
      await resolveProjectTwo();

      // The second attempt is checked afresh, not waved through by the first one's outcome.
      stayedOn(open);
    });
  });

  describe('consent is bound to the work it was given for', () => {
    const two = [
      { project_id: 'project-1', slug: 'project-1', name: 'Project One', metadata: {} },
      { project_id: 'project-2', slug: 'project-2', name: 'Project Two', metadata: {} },
    ];
    const params = () => screen.getByTestId('search-params');
    const rerender = async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Rerender' }));
      await act(async () => { await Promise.resolve(); });
    };
    /** Project one is open and dirty; the person chose project two (and agreed to discard) while it lists its timelines. */
    function chooseTwoWhileDirty() {
      const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
      harness.mode = 'timelines';
      harness.projectsPending = false;
      harness.projects = two;
      harness.timelinesByProject = {
        'project-1': [{ timeline_id: 'timeline-1', name: 'Main', slug: 'main' }],
        'project-2': [{ timeline_id: 'timeline-2', name: 'Rough cut', slug: 'rough-cut' }],
      };
      render(<PageHarness entry="/tools/video-editor?project=project-1&timeline=timeline-1" />);
      const open = screen.getByTestId('video-editor-provider');
      act(() => harness.provider!.onSaveStatusChange('dirty'));
      harness.pendingProjects = new Set(['project-2']);
      fireEvent.click(screen.getAllByRole('button', { name: 'Choose project two' })[0]);
      expect(confirm).toHaveBeenCalledOnce();
      return { confirm, open };
    }
    const resolveTwo = async () => { harness.pendingProjects = new Set(); await rerender(); };

    it('asks again when the editor was saved and then edited again during the wait (dirty, saved, dirty)', async () => {
      const { confirm, open } = chooseTwoWhileDirty();
      act(() => harness.provider!.onSaveStatusChange('saved'));
      act(() => harness.provider!.onSaveStatusChange('dirty'));
      confirm.mockReturnValueOnce(false);

      await resolveTwo();

      expect(confirm).toHaveBeenCalledTimes(2);
      expect(confirm).toHaveBeenLastCalledWith('You have unsaved timeline changes. Switch editors and discard them?');
      expect(screen.getByTestId('video-editor-provider')).toBe(open);
      expect(params()).toHaveTextContent('project=project-1');
      expect(harness.toastError).toHaveBeenCalledOnce();
    });

    it('asks again when more edits were made while the editor stayed dirty during the wait', async () => {
      const { confirm, open } = chooseTwoWhileDirty();
      act(() => harness.provider!.onTimelineEdited());
      confirm.mockReturnValueOnce(false);

      await resolveTwo();

      expect(confirm).toHaveBeenCalledTimes(2);
      expect(screen.getByTestId('video-editor-provider')).toBe(open);
      expect(params()).toHaveTextContent('project=project-1');
    });

    it('does not ask again when nothing changed since the person agreed', async () => {
      const { confirm, open } = chooseTwoWhileDirty();

      await resolveTwo();

      expect(confirm).toHaveBeenCalledOnce();
      expect(screen.getByTestId('video-editor-provider')).not.toBe(open);
      expect(params()).toHaveTextContent('project=project-2');
    });
  });

  describe('a project that was only chosen does not take over before it is accepted', () => {
    const two = [
      { project_id: 'project-1', slug: 'project-1', name: 'Project One', metadata: {} },
      { project_id: 'project-2', slug: 'project-2', name: 'Project Two', metadata: {} },
    ];
    const header = () => screen.getAllByTestId('picker-header').map((node) => node.textContent);
    const rerender = async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Rerender' }));
      await act(async () => { await Promise.resolve(); });
    };
    function openOneAndChooseTwo() {
      harness.mode = 'timelines';
      harness.projectsPending = false;
      harness.projects = two;
      harness.timelinesByProject = {
        'project-1': [{ timeline_id: 'timeline-1', name: 'Main', slug: 'main' }],
        'project-2': [{ timeline_id: 'timeline-2', name: 'Rough cut', slug: 'rough-cut' }],
      };
      render(<PageHarness entry="/tools/video-editor?project=project-1&timeline=timeline-1" />);
      act(() => vi.advanceTimersByTime(500));
      expect(harness.selectProject).toHaveBeenCalledOnce();
      expect(harness.selectProject).toHaveBeenLastCalledWith('project-1', 'workspace');
      harness.selectProject.mockClear();
      harness.pendingProjects = new Set(['project-2']);
      fireEvent.click(screen.getAllByRole('button', { name: 'Choose project two' })[0]);
    }

    it('keeps the header and the workspace selection on the open project past the selection delay, until the switch is accepted', async () => {
      openOneAndChooseTwo();

      // The URL already names project two, but its timelines have not answered: project one is still the open document.
      expect(screen.getByTestId('search-params')).toHaveTextContent('project=project-2');
      act(() => vi.advanceTimersByTime(5_000));
      await act(async () => { await Promise.resolve(); });
      expect(harness.selectProject).not.toHaveBeenCalled();
      expect(header()).toEqual(expect.arrayContaining(['project-1|Project One|Main']));
      expect(header().some((value) => value?.startsWith('project-2'))).toBe(false);

      harness.pendingProjects = new Set();
      await rerender();
      expect(harness.provider).toMatchObject({ projectId: 'project-2', timelineId: 'timeline-2' });
      expect(header().some((value) => value?.startsWith('project-1'))).toBe(false);
      expect(header()).toEqual(expect.arrayContaining([expect.stringMatching(/^project-2\|Project Two\|/)]));
      act(() => vi.advanceTimersByTime(500));
      await act(async () => { await Promise.resolve(); });
      expect(harness.selectProject).toHaveBeenCalledOnce();
      expect(harness.selectProject).toHaveBeenLastCalledWith('project-2', 'workspace');
    });

    it('never selects the chosen project when the switch is refused', async () => {
      openOneAndChooseTwo();
      act(() => harness.provider!.onSaveStatusChange('saving'));
      act(() => vi.advanceTimersByTime(5_000));
      await act(async () => { await Promise.resolve(); });
      expect(harness.selectProject).not.toHaveBeenCalled();

      harness.pendingProjects = new Set();
      await rerender();
      act(() => vi.advanceTimersByTime(5_000));
      await act(async () => { await Promise.resolve(); });

      expect(screen.getByTestId('search-params')).toHaveTextContent('project=project-1');
      expect(harness.selectProject).not.toHaveBeenCalled();
      expect(header()).toEqual(expect.arrayContaining(['project-1|Project One|Main']));
    });
  });

  describe('a timeline that stops being openable', () => {
    const one = [{ project_id: 'project-1', slug: 'project-1', name: 'Project One', metadata: {} }];
    const main = { timeline_id: 'timeline-1', name: 'Main', slug: 'main' };
    const other = { timeline_id: 'timeline-3', name: 'Other', slug: 'other' };
    const rerender = async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Rerender' }));
      await act(async () => { await Promise.resolve(); });
    };
    /** The editor shows timeline one; a later metadata poll no longer lists it, because it was archived. */
    function archiveOpenTimeline() { harness.timelinesByProject['project-1'] = [other]; return rerender(); }
    function openTimelineOne() {
      harness.mode = 'timelines';
      harness.projectsPending = false;
      harness.projects = one;
      harness.timelinesByProject = { 'project-1': [main, other] };
      render(<PageHarness entry="/tools/video-editor?project=project-1&timeline=timeline-1" />);
      return screen.getByTestId('video-editor-provider');
    }

    it('rejects a cold archived URL without ever mounting a provider', () => {
      harness.mode = 'timelines';
      harness.projectsPending = false;
      harness.projects = one;
      harness.timelinesByProject = { 'project-1': [other] };

      render(<PageHarness entry="/tools/video-editor?project=project-1&timeline=timeline-1" />);

      expect(screen.getByRole('heading', { name: 'Timeline not found' })).toBeInTheDocument();
      expect(screen.queryByTestId('video-editor-provider')).toBeNull();
      expect(harness.provider).toBeNull();
    });

    it('rejects Back onto an archived URL when that document is not the mounted one, once the mounted work is safe', async () => {
      harness.mode = 'timelines';
      harness.projectsPending = false;
      harness.projects = one;
      harness.timelinesByProject = { 'project-1': [other] };
      render(<MemoryRouter initialEntries={['/tools/video-editor?project=project-1&timeline=timeline-1', '/tools/video-editor?project=project-1&timeline=timeline-3']} initialIndex={1}>
        <PageWithProjectSwitch />
      </MemoryRouter>);
      expect(harness.provider).toMatchObject({ timelineId: 'timeline-3' });

      fireEvent.click(screen.getByRole('button', { name: 'Back' }));
      await act(async () => { await Promise.resolve(); });

      expect(screen.getByRole('heading', { name: 'Timeline not found' })).toBeInTheDocument();
      expect(screen.queryByTestId('video-editor-provider')).toBeNull();
      expect(harness.provider).toMatchObject({ timelineId: 'timeline-3' });
    });

    it('puts the URL back when Back onto an archived timeline would abandon a save in flight', async () => {
      harness.mode = 'timelines';
      harness.projectsPending = false;
      harness.projects = one;
      harness.timelinesByProject = { 'project-1': [other] };
      render(<MemoryRouter initialEntries={['/tools/video-editor?project=project-1&timeline=timeline-1', '/tools/video-editor?project=project-1&timeline=timeline-3']} initialIndex={1}>
        <PageWithProjectSwitch />
      </MemoryRouter>);
      const open = screen.getByTestId('video-editor-provider');
      act(() => harness.provider!.onSaveStatusChange('saving'));

      fireEvent.click(screen.getByRole('button', { name: 'Back' }));
      await act(async () => { await Promise.resolve(); });

      expect(screen.getByTestId('video-editor-provider')).toBe(open);
      expect(screen.getByTestId('search-params')).toHaveTextContent('timeline=timeline-3');
      expect(screen.queryByRole('heading', { name: 'Timeline not found' })).toBeNull();
    });

    it.each([
      ['a save is running', () => harness.provider!.onSaveStatusChange('saving')],
      ['a transport retry is scheduled', () => harness.provider!.onSaveStatusChange('retrying')],
      ['an extension write is running', () => harness.provider!.onPendingWorkChange({ writing: true, unsaved: false })],
    ])('keeps the mounted document while %s after a poll archived it, and lets it go once that work ends', async (_name, begin) => {
      const open = openTimelineOne();
      act(begin);

      await archiveOpenTimeline();

      expect(screen.getByTestId('video-editor-provider')).toBe(open);
      expect(screen.getByText('Editor mounted')).toBeInTheDocument();
      expect(screen.queryByRole('heading', { name: 'Timeline not found' })).toBeNull();
      expect(harness.toastError).toHaveBeenCalledOnce();
      // The work keeps being held through further renders, and the person is told once.
      await rerender();
      expect(screen.getByTestId('video-editor-provider')).toBe(open);
      expect(harness.toastError).toHaveBeenCalledOnce();

      act(() => {
        harness.provider!.onSaveStatusChange('saved');
        harness.provider!.onPendingWorkChange({ writing: false, unsaved: false });
      });

      expect(screen.queryByTestId('video-editor-provider')).toBeNull();
      expect(screen.getByRole('heading', { name: 'Timeline not found' })).toBeInTheDocument();
    });

    it('lets an idle archived document go at once', async () => {
      openTimelineOne();

      await archiveOpenTimeline();

      expect(screen.queryByTestId('video-editor-provider')).toBeNull();
      expect(screen.getByRole('heading', { name: 'Timeline not found' })).toBeInTheDocument();
      expect(harness.toastError).not.toHaveBeenCalled();
    });

    it('asks before letting an archived document with unsaved changes go, and keeps it when declined', async () => {
      const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
      const open = openTimelineOne();
      act(() => harness.provider!.onSaveStatusChange('dirty'));

      await archiveOpenTimeline();

      expect(confirm).toHaveBeenCalledWith('You have unsaved timeline changes. Switch editors and discard them?');
      expect(screen.getByTestId('video-editor-provider')).toBe(open);

      confirm.mockReturnValue(true);
      act(() => harness.provider!.onSaveStatusChange('error'));
      act(() => harness.provider!.onSaveStatusChange('dirty'));
      expect(screen.queryByTestId('video-editor-provider')).toBeNull();
      expect(screen.getByRole('heading', { name: 'Timeline not found' })).toBeInTheDocument();
    });
  });

});
