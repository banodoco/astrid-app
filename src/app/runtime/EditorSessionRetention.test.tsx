// @vitest-environment-options {"url":"http://127.0.0.1:5180/tools/video-editor?view=a"}
import React, { useEffect, useState } from 'react';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Outlet, Route, Routes, useLocation } from 'react-router-dom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { setRuntimeOrigin } from '@/integrations/runtime/connection.ts';
import { RUNTIME_SCHEMA_DIGEST } from '@/integrations/runtime/contract-metadata.ts';
import { LOCAL_WORKSPACE_ORIGIN_HEADER } from '@/integrations/runtime/workspaceRuntimeConfig.ts';
import { LOCAL_WORKSPACE_ENTRY_META_NAME } from '@/app/localWorkspaceWitness.ts';
import { AuthProvider } from '@/shared/contexts/AuthContext.tsx';
import { AuthGate } from '@/shared/auth/components/AuthGate.tsx';
import { useRenderDiagnostic } from '@/tools/video-editor/hooks/usePerfDiagnostics.ts';
import { Layout } from '@/app/Layout.tsx';
import { RuntimeDocumentBoundary } from './RuntimeDocumentBoundary.tsx';

// The shell's own panes and hooks are not what is under test: the real auth provider, gate, layout and route outlet are.
vi.mock('@/app/hooks/useVideoEditorRouteState', () => ({
  isVideoEditorRoute: (pathname: string) => pathname === '/tools/video-editor',
  useVideoEditorRouteState: () => ({ isEditorRoute: true, timelineId: null, isVideoEditorShellActive: true }),
}));
vi.mock('@/shared/state/panesStore', () => ({
  usePanesStore: (selector: (s: unknown) => unknown) => selector({
    isTasksPaneLocked: false, tasksPaneWidth: 320, isShotsPaneLocked: false, shotsPaneWidth: 280,
    isGenerationsPaneLocked: false, generationsPaneHeight: 320,
  }),
}));
vi.mock('@/features/editor/components/EditorPaneTab', () => ({ EditorPane: () => null }));
vi.mock('@/features/tasks/components/TasksPane/TasksPane', () => ({ TasksPane: () => null }));
vi.mock('@/shared/components/ToolsPane/ToolsPane', () => ({ ToolsPane: () => null }));
vi.mock('@/features/gallery/components/GenerationsPane/GenerationsPane', () => ({ GenerationsPane: () => null }));
vi.mock('@/shared/components/SettingsModal/SettingsModal', () => ({ SettingsModal: () => null }));
vi.mock('@/shared/components/AstridLoading', () => ({ AstridLoading: () => <div data-testid="astrid-loading" /> }));
vi.mock('@/app/components/SocialIcons', () => ({ SocialIcons: () => null }));
vi.mock('@/app/components/AppFrame', () => ({ AppFrame: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }));
vi.mock('@/app/components/LayoutMainContent', () => ({ LayoutMainContent: () => <Outlet /> }));
vi.mock('@/app/hooks/useSplitViewScroll', () => ({ useSplitViewScroll: () => ({ splitViewWrapperRef: { current: null } }) }));
vi.mock('@/app/hooks/useGlobalPaneShortcuts', () => ({ useGlobalPaneShortcuts: () => undefined }));
vi.mock('@/app/hooks/useSettingsModal', () => ({
  useSettingsModal: () => ({ isSettingsModalOpen: false, setIsSettingsModalOpen: vi.fn(), settingsInitialTab: undefined, handleOpenSettings: vi.fn() }),
}));
vi.mock('@/app/hooks/useReplayEditorTour', () => ({ useReplayEditorTour: () => undefined }));
vi.mock('@/app/hooks/useResetCurrentShotOnRouteChange', () => ({ useResetCurrentShotOnRouteChange: () => undefined }));
vi.mock('@/shared/hooks/mobile', () => ({ useIsMobile: () => false, useIsTablet: () => false }));
vi.mock('@/shared/state/paneControlsHost', () => ({ useGalleryPaneHosted: () => false }));

let editorMounts = 0;
let lastLocation = '';
const ownStorage = Object.getOwnPropertyDescriptor(window, 'localStorage');

/** An editor with work to lose: its draft, its DOM node and its mount count are the evidence an outage must not cost. */
function Editor() {
  useRenderDiagnostic('Editor');
  const [draft, setDraft] = useState('');
  useEffect(() => { editorMounts += 1; }, []);
  return <div data-testid="editor"><input aria-label="draft" value={draft} onChange={(event) => setDraft(event.currentTarget.value)} /></div>;
}

function LocationProbe() {
  const { pathname, search, hash } = useLocation();
  lastLocation = `${pathname}${search}${hash}`;
  return null;
}

function fakeLocalWorkspace() {
  const declared = { actorId: 'actor-a', realmId: 'realm-a', runtimeInstanceId: 'instance-1' };
  const served = { health: true };
  const json = (body: unknown, headers: Record<string, string> = {}) =>
    new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json', ...headers } });
  const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.endsWith('/runtime-config/v1/workspace.json')) {
      return json({ schemaVersion: 1, ...declared, endpoint: 'http://127.0.0.1:17340' }, { [LOCAL_WORKSPACE_ORIGIN_HEADER]: window.location.origin });
    }
    if (url.endsWith('/v1/health')) {
      if (!served.health) throw new TypeError('Failed to fetch');
      return json({ status: 'ok', protocol: 'workspace.v1', schema_digest: RUNTIME_SCHEMA_DIGEST, runtime_instance_id: declared.runtimeInstanceId });
    }
    if (url.endsWith('/v1/realm')) return json({ realm_id: declared.realmId, display_name: 'Local workspace' });
    throw new Error(`unexpected request ${url}`);
  });
  return { declared, served, fetchImpl };
}

function renderApp() {
  return render(
    <MemoryRouter initialEntries={['/tools/video-editor?view=a']}>
      <AuthProvider>
        <AuthGate>
          <RuntimeDocumentBoundary>
            <LocationProbe />
            <Routes>
              <Route element={<Layout />}>
                <Route path="/tools/video-editor" element={<Editor />} />
              </Route>
              <Route path="/home" element={<div data-testid="home" />} />
            </Routes>
          </RuntimeDocumentBoundary>
        </AuthGate>
      </AuthProvider>
    </MemoryRouter>,
  );
}

/** Both transports a returning tab uses to notice the launcher again, in place of waiting out the three-second poll. */
async function recheck() {
  await act(async () => { window.dispatchEvent(new Event('focus')); });
}

const editorNode = () => screen.getByTestId('editor');
const draftValue = () => (screen.getByLabelText('draft') as HTMLInputElement).value;
const gatePanel = () => screen.queryByTestId('runtime-not-connected');

beforeEach(() => {
  setRuntimeOrigin({});
  editorMounts = 0;
  lastLocation = '';
  const meta = document.createElement('meta');
  meta.name = LOCAL_WORKSPACE_ENTRY_META_NAME;
  meta.content = '1';
  document.head.append(meta);
  vi.spyOn(navigator, 'userAgent', 'get').mockReturnValue(
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
  );
  vi.spyOn(navigator, 'platform', 'get').mockReturnValue('MacIntel');
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  if (ownStorage) Object.defineProperty(window, 'localStorage', ownStorage);
  else Reflect.deleteProperty(window, 'localStorage');
  document.head.querySelector(`meta[name="${LOCAL_WORKSPACE_ENTRY_META_NAME}"]`)?.remove();
});

describe.each([
  ['available', () => undefined],
  ['blocked', () => {
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      get() { throw new DOMException('denied', 'SecurityError'); },
    });
  }],
] as const)('the real auth session, layout and route across a local outage (browser storage %s)', (_name, arrange) => {
  beforeEach(() => {
    arrange();
  });

  it('keeps the very same editor, its draft and its URL mounted through the outage and resumes it on the same binding', async () => {
    const workspace = fakeLocalWorkspace();
    vi.stubGlobal('fetch', workspace.fetchImpl);
    renderApp();

    await waitFor(() => expect(editorNode()).toBeInTheDocument(), { timeout: 5000 });
    await waitFor(() => expect(gatePanel()).toBeNull(), { timeout: 5000 });
    const editor = editorNode();
    fireEvent.change(screen.getByLabelText('draft'), { target: { value: 'typed draft' } });
    expect(lastLocation).toBe('/tools/video-editor?view=a');

    workspace.served.health = false;
    await recheck();
    await waitFor(() => expect(gatePanel()).not.toBeNull());
    // The session is still the person's: no redirect to the landing page, no remount, the draft and the URL intact.
    expect(screen.queryByTestId('home')).toBeNull();
    expect(editorNode()).toBe(editor);
    expect(draftValue()).toBe('typed draft');
    expect(lastLocation).toBe('/tools/video-editor?view=a');
    expect(editor.closest('[inert]')).not.toBeNull();
    expect(editorMounts).toBe(1);

    workspace.served.health = true;
    await recheck();
    await waitFor(() => expect(gatePanel()).toBeNull(), { timeout: 5000 });
    expect(editorNode()).toBe(editor);
    expect(draftValue()).toBe('typed draft');
    expect(lastLocation).toBe('/tools/video-editor?view=a');
    expect(editor.closest('[inert]')).toBeNull();
    expect(editorMounts).toBe(1);
  }, 20_000);

  it('keeps the editor mounted, inert, behind an identity fence', async () => {
    const workspace = fakeLocalWorkspace();
    vi.stubGlobal('fetch', workspace.fetchImpl);
    renderApp();

    await waitFor(() => expect(gatePanel()).toBeNull(), { timeout: 5000 });
    await waitFor(() => expect(editorNode()).toBeInTheDocument());
    const editor = editorNode();
    fireEvent.change(screen.getByLabelText('draft'), { target: { value: 'kept work' } });

    workspace.declared.runtimeInstanceId = 'instance-2';
    await recheck();
    await waitFor(() => expect(gatePanel()).not.toBeNull());
    expect(screen.queryByTestId('home')).toBeNull();
    expect(editorNode()).toBe(editor);
    expect(draftValue()).toBe('kept work');
    expect(editor.closest('[inert]')).not.toBeNull();
    expect(editorMounts).toBe(1);
  }, 20_000);
});
