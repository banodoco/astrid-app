// @vitest-environment jsdom
/**
 * Plan 24 R1.10 — the *shipped* chat reaches the editor's layout operations.
 *
 * The layout vocabulary (`LW-3`) is App-local and the chat renders in another
 * subtree (the tasks pane), so the editor publishes its tool on the app-level
 * `AgentChatContext`. This file drives that wiring the way a creator does: type
 * the request into the real composer and send it. Everything on the path is
 * production code — `AgentChatPanel`'s own `handleSend`, the app-level chat
 * provider and its registry, `LayoutUtteranceToolBinding` with its
 * conversational driver, and the real `LayoutOperations` over a real panel
 * registry. There is no test-only handle into the tool anywhere here.
 *
 * The agent boundary (sessions, transport, models) is stubbed on purpose: a
 * request that names a layout move must be answered without ever reaching it,
 * and an ordinary message must still cross it.
 */
import { useEffect } from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AgentChatPanel as AgentChatPanelWithoutProvider } from './AgentChat.tsx';
import { AgentChatProvider, useAgentChatRegistry } from '@/shared/contexts/AgentChatContext.tsx';
import { RuntimeConnectionProvider } from '@/integrations/runtime/RuntimeConnectionProvider.tsx';
import { PanelRegistryProvider } from '@/tools/video-editor/runtime/PanelRegistryProvider.tsx';
import {
  LayoutOperationsProvider,
  LayoutUtteranceToolBinding,
} from '@/tools/video-editor/runtime/LayoutOperationsProvider.tsx';
import {
  APP_PREVIEW_PANEL_IDS,
  ASTRID_PREVIEW_PLAYER,
  ASTRID_TIMELINE,
  PANEL_BINDING_PREVIEW,
  PANEL_BINDING_TIMELINE,
  PANEL_PREVIEW_MAIN,
  PANEL_PREVIEW_SIDE,
  PANEL_TIMELINE,
  createPanelSlotRegistry,
} from '@/tools/video-editor/runtime/panelSlotRegistry.ts';
import type { PanelComponentDefinition } from '@/tools/video-editor/runtime/panelComponentContract.ts';
import { createLayoutOperations } from '@/tools/video-editor/runtime/layoutOperations.ts';

const mocks = vi.hoisted(() => ({
  useAgentSessions: vi.fn(),
  useProjectChat: vi.fn(),
  useSaveProjectDraft: vi.fn(),
  useSelectProjectSession: vi.fn(),
  useSetMainProjectSession: vi.fn(),
  useRenameProjectSession: vi.fn(),
  useUnassignedProjectSessions: vi.fn(),
  useAssociateProjectSession: vi.fn(),
  useCreateSession: vi.fn(),
  useAgentSession: vi.fn(),
  useSendMessage: vi.fn(),
  useAgentModels: vi.fn(),
  useConfigureAgentSession: vi.fn(),
  useLocalAgents: vi.fn(),
  useCancelSession: vi.fn(),
  useTakeOverSession: vi.fn(),
  useCurrentAttachmentSet: vi.fn(),
  useAgentVoice: vi.fn(),
  panesState: { isTasksPaneLocked: true, setIsTasksPaneLocked: vi.fn() },
}));

// The agent boundary. The chat's own component, the app-level provider that
// carries the layout tool, and every editor-side piece below stay real.
vi.mock('@/tools/video-editor/hooks/useAgentSession', () => ({
  isTimelineAgentSessionsAvailable: () => true,
  useAgentSessions: (...args: unknown[]) => mocks.useAgentSessions(...args),
  useProjectChat: (...args: unknown[]) => mocks.useProjectChat(...args),
  useSaveProjectDraft: (...args: unknown[]) => mocks.useSaveProjectDraft(...args),
  useSelectProjectSession: (...args: unknown[]) => mocks.useSelectProjectSession(...args),
  useSetMainProjectSession: (...args: unknown[]) => mocks.useSetMainProjectSession(...args),
  useRenameProjectSession: (...args: unknown[]) => mocks.useRenameProjectSession(...args),
  useUnassignedProjectSessions: (...args: unknown[]) => mocks.useUnassignedProjectSessions(...args),
  useAssociateProjectSession: (...args: unknown[]) => mocks.useAssociateProjectSession(...args),
  useCreateSession: (...args: unknown[]) => mocks.useCreateSession(...args),
  useAgentSession: (...args: unknown[]) => mocks.useAgentSession(...args),
  useSendMessage: (...args: unknown[]) => mocks.useSendMessage(...args),
  useAgentModels: (...args: unknown[]) => mocks.useAgentModels(...args),
  useConfigureAgentSession: (...args: unknown[]) => mocks.useConfigureAgentSession(...args),
  useLocalAgents: (...args: unknown[]) => mocks.useLocalAgents(...args),
  useCancelSession: (...args: unknown[]) => mocks.useCancelSession(...args),
  useTakeOverSession: (...args: unknown[]) => mocks.useTakeOverSession(...args),
}));

vi.mock('@/shared/state/currentAttachmentSet', () => ({
  useCurrentAttachmentSet: (...args: unknown[]) => mocks.useCurrentAttachmentSet(...args),
}));

vi.mock('@/shared/state/panesStore', () => ({
  usePanesStore: (selector: (state: typeof mocks.panesState) => unknown) => selector(mocks.panesState),
}));

vi.mock('@/tools/video-editor/hooks/useAgentVoice', () => ({
  useAgentVoice: (...args: unknown[]) => mocks.useAgentVoice(...args),
}));

vi.mock('@/tools/video-editor/contexts/VideoEditorRuntimeContext', () => ({
  useVideoEditorRuntime: () => ({}),
  useOptionalVideoEditorRuntime: () => null,
}));

vi.mock('@/shared/hooks/settings/useToolSettings', () => ({
  useToolSettings: () => ({ settings: { lastTimelineId: null } }),
}));

const GATEWAY_MODEL = { modelId: 'openai/gpt-5', name: 'GPT 5' };

/** Every agent-side read the chat makes, over one session in one project. */
function mockShippedChat() {
  const sendMessage = {
    mutateAsync: vi.fn().mockResolvedValue(undefined),
    isPending: false,
    localError: null as string | null,
    error: null as Error | null,
    clearLocalError: vi.fn(),
    checkAcceptedRequest: vi.fn().mockResolvedValue(false),
    retryLastMessage: vi.fn().mockResolvedValue(undefined),
    hasCapturedMessage: vi.fn().mockReturnValue(false),
  };
  mocks.useAgentSessions.mockReturnValue({
    data: [{ id: 'session-1', status: 'waiting_user' }],
    isLoading: false,
  });
  mocks.useProjectChat.mockReturnValue({
    data: {
      project_id: 'project-1',
      scope_key: 'scope-1',
      revision: 1,
      selected_session_id: 'session-1',
      sessions: [{ id: 'session-1' }],
      draft: { text: '', revision: 0, queued_messages: [] },
    },
  });
  const saveDraft = { mutateAsync: vi.fn().mockResolvedValue(undefined) };
  mocks.useSaveProjectDraft.mockReturnValue(saveDraft);
  mocks.useSelectProjectSession.mockReturnValue({ mutateAsync: vi.fn().mockResolvedValue(undefined) });
  mocks.useSetMainProjectSession.mockReturnValue({ isPending: false, mutateAsync: vi.fn().mockResolvedValue(undefined) });
  mocks.useRenameProjectSession.mockReturnValue({ mutateAsync: vi.fn().mockResolvedValue(undefined) });
  mocks.useUnassignedProjectSessions.mockReturnValue({ data: undefined, isLoading: false });
  mocks.useAssociateProjectSession.mockReturnValue({ mutate: vi.fn(), isPending: false });
  mocks.useCreateSession.mockReturnValue({
    isPending: false, error: null, reset: vi.fn(), mutate: vi.fn(),
    mutateAsync: vi.fn().mockResolvedValue({ id: 'session-2' }),
  });
  mocks.useAgentSession.mockReturnValue({
    data: { id: 'session-1', status: 'waiting_user', turns: [] },
    isLoading: false,
    error: null,
  });
  mocks.useSendMessage.mockReturnValue(sendMessage);
  mocks.useAgentModels.mockReturnValue({
    data: { currentModel: null, providers: [], localModels: { currentModelId: GATEWAY_MODEL.modelId, availableModels: [GATEWAY_MODEL] } },
    isLoading: false, error: null, refetch: vi.fn(),
  });
  mocks.useLocalAgents.mockReturnValue({
    data: {
      agents: [{ id: 'astrid', name: 'Astrid', state: 'ready', line: null, models: [GATEWAY_MODEL], defaultModel: GATEWAY_MODEL.modelId }],
      defaultAgent: 'astrid',
    },
    isLoading: false, error: null, refetch: vi.fn(),
  });
  mocks.useCancelSession.mockReturnValue({ mutate: vi.fn(), isPending: false });
  mocks.useTakeOverSession.mockReturnValue({ mutate: vi.fn(), isPending: false, error: null });
  mocks.useCurrentAttachmentSet.mockReturnValue({ clips: [], summary: '' });
  mocks.useAgentVoice.mockReturnValue({
    startRecording: vi.fn(), stopRecording: vi.fn(), cancelRecording: vi.fn(),
    isRecording: false, isProcessing: false, remainingSeconds: 30,
  });
  return { sendMessage, saveDraft };
}

/**
 * The editor's own registration, made through the production registry API the
 * app uses: the chat only sends while a project is in scope.
 */
function HostEditorRegistration(): null {
  const registry = useAgentChatRegistry();
  useEffect(() => registry.register({
    timelineId: 'timeline-1',
    editorContext: {
      tool: 'video-editor',
      projectId: 'project-1',
      projectSlug: 'project-one',
      timelineId: 'timeline-1',
      timelineName: null,
    },
  }, 'test-editor'), [registry]);
  return null;
}

/**
 * Mount the shipped chat over a real editor: the app-level provider, the
 * editor's layout tool with its own panel factory, and the chat panel itself.
 */
function renderShippedChat() {
  const registry = createPanelSlotRegistry();
  const registerPanel = (panelId: string, definition: PanelComponentDefinition, binding: string) => {
    registry.register(panelId, { componentId: definition.componentId, version: definition.version, binding });
  };
  registerPanel(PANEL_PREVIEW_MAIN, ASTRID_PREVIEW_PLAYER, PANEL_BINDING_PREVIEW);
  registerPanel(PANEL_TIMELINE, ASTRID_TIMELINE, PANEL_BINDING_TIMELINE);
  // The shell's own panel factory: a request that names the App's second player
  // mounts it here, through the same contract as the first.
  const operations = createLayoutOperations(registry, undefined, {
    ensurePanel: (panelId) => {
      if (!registry.has(panelId)) registerPanel(panelId, ASTRID_PREVIEW_PLAYER, PANEL_BINDING_PREVIEW);
      return registry.has(panelId);
    },
  });
  const view = render(
    <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })}>
      <RuntimeConnectionProvider gated={false}>
        <AgentChatProvider>
          <HostEditorRegistration />
          <PanelRegistryProvider registry={registry}>
            <LayoutOperationsProvider registry={registry} operations={operations} takePanelIds={APP_PREVIEW_PANEL_IDS}>
              <LayoutUtteranceToolBinding />
            </LayoutOperationsProvider>
          </PanelRegistryProvider>
          <AgentChatPanelWithoutProvider />
        </AgentChatProvider>
      </RuntimeConnectionProvider>
    </QueryClientProvider>,
  );
  return { view, registry };
}

/** Type a request in the composer and press Send, as a creator would. */
async function sendThroughComposer(text: string) {
  // The panel remounts once, when the editor's registration lands and its scope
  // key changes, so the composer is queried after it settles — never a node held
  // across that remount.
  await waitFor(() => expect(screen.getByRole('textbox')).not.toBeDisabled());
  const textbox = screen.getByRole('textbox');
  fireEvent.change(textbox, { target: { value: text } });
  const send = screen.getByRole('button', { name: 'Send' });
  expect(send).toBeEnabled();
  fireEvent.click(send);
}

describe('the shipped chat reaches the editor layout operations (R1.10)', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.panesState.isTasksPaneLocked = true;
  });

  it('runs "show me that full screen" without reaching the agent', async () => {
    const { sendMessage } = mockShippedChat();
    const { registry } = renderShippedChat();

    await sendThroughComposer('show me that full screen');

    // The same operation a drag runs: the named panel takes the screen and its
    // siblings step aside.
    await waitFor(() => expect(registry.isHidden(PANEL_TIMELINE)).toBe(true));
    expect(registry.isHidden(PANEL_PREVIEW_MAIN)).toBe(false);
    // The agent never saw it.
    expect(sendMessage.mutateAsync).not.toHaveBeenCalled();
    // The composer is cleared: the request was answered, not left half-sent.
    await waitFor(() => expect((screen.getByRole('textbox') as HTMLTextAreaElement).value).toBe(''));
  });

  it('runs "put takes A and B side by side", mounting the App\'s second player', async () => {
    const { sendMessage } = mockShippedChat();
    const { registry } = renderShippedChat();

    await sendThroughComposer('put takes A and B side by side');

    await waitFor(() => expect(registry.has(PANEL_PREVIEW_SIDE)).toBe(true));
    expect(registry.isHidden(PANEL_PREVIEW_SIDE)).toBe(false);
    expect(sendMessage.mutateAsync).not.toHaveBeenCalled();
  });

  it('leaves an ordinary message on the normal send path', async () => {
    const { sendMessage, saveDraft } = mockShippedChat();
    const { registry } = renderShippedChat();

    await sendThroughComposer('export this timeline as mp4');
    await new Promise((resolve) => setTimeout(resolve, 100));
    // eslint-disable-next-line no-console
    console.log('DEBUG mutateAsync', sendMessage.mutateAsync.mock.calls.length,
      'checkAccepted', sendMessage.checkAcceptedRequest.mock.calls.length,
      'saveDraft', saveDraft.mutateAsync.mock.calls.length,
      'queueTexts', Array.from(document.querySelectorAll('.line-clamp-2')).map((n) => n.textContent),
      'composerValue', (screen.getByRole('textbox') as HTMLTextAreaElement).value);

    await waitFor(() => expect(sendMessage.mutateAsync).toHaveBeenCalledTimes(1));
    // Nothing in the layout moved.
    expect(registry.isHidden(PANEL_TIMELINE)).toBe(false);
    expect(registry.has(PANEL_PREVIEW_SIDE)).toBe(false);
  });
});
