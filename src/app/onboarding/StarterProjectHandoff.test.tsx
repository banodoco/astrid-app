import { StrictMode } from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { StarterProjectHandoff, PENDING_STARTER_PROJECT_KEY } from './StarterProjectHandoff.tsx';
import { prepareStarterProject, type StarterProjectOutcome } from './prepareStarterProject.ts';
import type * as Preparation from './prepareStarterProject.ts';
import { gateConnection, project, runtimeWorkspace, starterProject, type RuntimeWorkspace } from './starterRuntimeFixture.ts';

const gate = gateConnection();
vi.mock('@/integrations/runtime/RuntimeConnectionProvider.tsx', () => ({ useRuntimeConnection: () => gate }));
vi.mock('./prepareStarterProject.ts', async importOriginal => ({
  ...await importOriginal<typeof Preparation>(),
  prepareStarterProject: vi.fn(),
}));
const actual = await vi.importActual<typeof Preparation>('./prepareStarterProject.ts');

const selection = { projectId: 'project', timelineId: 'main' };
const prepare = vi.mocked(prepareStarterProject);
const input = (call: number) => prepare.mock.calls[call][0];
const token = () => localStorage.getItem(PENDING_STARTER_PROJECT_KEY);

/** An attempt that has announced its write and whose answer the test controls. */
function pendingAttempt(intentId = 'intent-1') {
  let resolve!: (value: StarterProjectOutcome) => void;
  let reject!: (reason: unknown) => void;
  prepare.mockImplementationOnce(({ onMutate }) => {
    onMutate?.(intentId);
    return new Promise((done, fail) => { resolve = done; reject = fail; });
  });
  return { resolve: (value: StarterProjectOutcome) => act(async () => resolve(value)),
    reject: (reason: unknown) => act(async () => reject(reason)) };
}

/** The real preparation against one shared fake Runtime. */
function useRuntime(workspace: RuntimeWorkspace) {
  prepare.mockImplementation(options => actual.prepareStarterProject({ ...options, client: workspace.client }));
}

beforeEach(() => {
  localStorage.clear();
  gate.reset();
  prepare.mockReset();
});
afterEach(() => vi.restoreAllMocks());

describe('StarterProjectHandoff attempt lifetime', () => {
  it('subscribes to gate loss before discovery, with the accepted binding and no create authority', () => {
    prepare.mockImplementation(() => {
      expect(gate.listeners.size).toBe(1);
      return new Promise(() => {});
    });
    render(<StarterProjectHandoff onReady={vi.fn()} />);
    expect(prepare).toHaveBeenCalledOnce();
    expect(input(0)).toMatchObject({ binding: gate.binding, createIntentId: undefined, pendingIntentId: undefined });
  });

  it('replaces the aborted StrictMode attempt with a live one and completes once', async () => {
    const first = pendingAttempt();
    const second = pendingAttempt();
    const ready = vi.fn();
    render(<StrictMode><StarterProjectHandoff onReady={ready} /></StrictMode>);
    expect(prepare).toHaveBeenCalledTimes(2);
    expect(input(0).signal!.aborted).toBe(true);
    expect(input(1).signal!.aborted).toBe(false);
    expect(gate.listeners.size).toBe(1);
    await first.resolve({ projectId: 'obsolete', timelineId: null });
    await second.resolve(selection);
    expect(ready).toHaveBeenCalledExactlyOnceWith(selection);
    expect(token()).toBeNull();
  });

  it('keeps the pending intent across failure, remount and Retry', async () => {
    prepare.mockImplementation(async ({ onMutate, pendingIntentId }) => {
      onMutate?.(pendingIntentId ?? 'intent-1');
      throw new Error('Runtime disconnected');
    });
    const first = render(<StarterProjectHandoff onReady={vi.fn()} />);
    await screen.findByRole('alert');
    expect(token()).toBe('intent-1');
    first.unmount();
    const ready = vi.fn();
    render(<StarterProjectHandoff onReady={ready} />);
    await screen.findByRole('alert');
    prepare.mockResolvedValue(selection);
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(ready).toHaveBeenCalledWith(selection));
    expect(prepare.mock.calls.map(([options]) => options.pendingIntentId)).toEqual([undefined, 'intent-1', 'intent-1']);
    expect(token()).toBeNull();
  });

  it('aborts on unmount and ignores the late success', async () => {
    const attempt = pendingAttempt();
    const ready = vi.fn();
    const view = render(<StarterProjectHandoff onReady={ready} />);
    view.unmount();
    expect(input(0).signal!.aborted).toBe(true);
    expect(gate.listeners.size).toBe(0);
    await attempt.resolve(selection);
    expect(ready).not.toHaveBeenCalled();
    expect(token()).toBe('intent-1');
  });

  it('aborts synchronously on gate loss while still mounted, then rediscovers on reconnect', async () => {
    const lost = pendingAttempt();
    const ready = vi.fn();
    const view = render(<StarterProjectHandoff onReady={ready} />);
    gate.lose();
    expect(input(0).signal!.aborted).toBe(true);
    // The answer arrives before the disconnected state has even rendered.
    await lost.resolve(selection);
    expect(ready).not.toHaveBeenCalled();
    expect(token()).toBe('intent-1');

    view.rerender(<StarterProjectHandoff onReady={ready} />);
    expect(prepare).toHaveBeenCalledOnce();
    const rediscovery = pendingAttempt();
    gate.isConnected = true;
    view.rerender(<StarterProjectHandoff onReady={ready} />);
    expect(prepare).toHaveBeenCalledTimes(2);
    expect(input(1)).toMatchObject({ pendingIntentId: 'intent-1', createIntentId: undefined });
    expect(input(1).signal!.aborted).toBe(false);
    await rediscovery.resolve(selection);
    expect(ready).toHaveBeenCalledExactlyOnceWith(selection);
    expect(token()).toBeNull();
  });

  it('lets a person open the editor after setup fails without fabricating a selection', async () => {
    const attempt = pendingAttempt();
    const ready = vi.fn();
    const openEditor = vi.fn();
    const view = render(<StarterProjectHandoff onReady={ready} onContinueWithoutProject={openEditor} />);
    await attempt.reject(new Error('Runtime disconnected'));
    fireEvent.click(screen.getByRole('button', { name: 'Open editor' }));
    expect(openEditor).toHaveBeenCalledOnce();
    expect(input(0).signal!.aborted).toBe(true);
    expect(ready).not.toHaveBeenCalled();
    expect(token()).toBe('intent-1');

    // Leaving is final: a reconnect before the document unloads starts nothing.
    gate.lose();
    view.rerender(<StarterProjectHandoff onReady={ready} onContinueWithoutProject={openEditor} />);
    gate.isConnected = true;
    view.rerender(<StarterProjectHandoff onReady={ready} onContinueWithoutProject={openEditor} />);
    expect(prepare).toHaveBeenCalledOnce();
  });
});

describe('StarterProjectHandoff with only archived projects', () => {
  const archivedProjects = [project('a', { name: 'Old film', archived: true }), project('b', { name: 'Older film', archived: true })];

  it('lists them and writes only after the person asks for a new project', async () => {
    prepare.mockResolvedValue({ archivedProjects });
    const ready = vi.fn();
    render(<StarterProjectHandoff onReady={ready} onContinueWithoutProject={vi.fn()} />);
    await screen.findByRole('list', { name: 'Archived projects' });
    expect(screen.getAllByRole('listitem').map(item => item.textContent)).toEqual(['Old film', 'Older film']);
    expect(screen.getByRole('button', { name: 'Open editor' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Try again' })).not.toBeInTheDocument();
    expect(ready).not.toHaveBeenCalled();
    expect(input(0).createIntentId).toBeUndefined();

    prepare.mockResolvedValue(selection);
    fireEvent.click(screen.getByRole('button', { name: 'Create a new project' }));
    await waitFor(() => expect(ready).toHaveBeenCalledExactlyOnceWith(selection));
    expect(input(1).createIntentId).toMatch(/^[a-f0-9-]{36}$/);
  });

  it('keeps one create intent across Retry, and withdraws the authority when the connection is lost', async () => {
    prepare.mockResolvedValueOnce({ archivedProjects });
    const view = render(<StarterProjectHandoff onReady={vi.fn()} />);
    const failed = pendingAttempt('created');
    fireEvent.click(await screen.findByRole('button', { name: 'Create a new project' }));
    await failed.reject(new Error('answer lost'));
    const retried = pendingAttempt('created');
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    const intentId = input(1).createIntentId;
    expect(input(2).createIntentId).toBe(intentId);

    gate.lose();
    view.rerender(<StarterProjectHandoff onReady={vi.fn()} />);
    await retried.resolve(selection);
    prepare.mockResolvedValueOnce({ archivedProjects });
    gate.isConnected = true;
    view.rerender(<StarterProjectHandoff onReady={vi.fn()} />);
    expect(input(3).createIntentId).toBeUndefined();

    prepare.mockReturnValueOnce(new Promise(() => {}));
    fireEvent.click(await screen.findByRole('button', { name: 'Create a new project' }));
    expect(input(4).createIntentId).toBe(intentId);
  });

  it.each([
    [1, false], [1, true], [3, false], [3, true],
  ])('creates nothing for %i archived project(s), matching pending token %s, until asked', async (count, matching) => {
    const workspace = runtimeWorkspace(Array.from({ length: count }, (_, index) => (
      starterProject(`archived-${index}`, `intent-${index}`, { archived: true }))));
    useRuntime(workspace);
    if (matching) localStorage.setItem(PENDING_STARTER_PROJECT_KEY, 'intent-0');
    const ready = vi.fn();
    render(<StarterProjectHandoff onReady={ready} />);
    const create = await screen.findByRole('button', { name: 'Create a new project' });
    expect(screen.getAllByRole('listitem')).toHaveLength(count);
    expect(workspace.methods.createProject).not.toHaveBeenCalled();
    expect(workspace.methods.createTimeline).not.toHaveBeenCalled();
    expect(token()).toBe(matching ? 'intent-0' : null);

    fireEvent.click(create);
    await waitFor(() => expect(ready).toHaveBeenCalledExactlyOnceWith(
      { projectId: `project-${count + 1}`, timelineId: expect.any(String) }));
    expect(workspace.projects).toHaveLength(count + 1);
    expect(workspace.timelineCount()).toBe(1);
    expect(token()).toBeNull();
  });
});

describe('StarterProjectHandoff against one Runtime', () => {
  function blockStorage() {
    for (const method of ['getItem', 'setItem', 'removeItem'] as const) {
      vi.spyOn(Storage.prototype, method).mockImplementation(() => { throw new DOMException('Storage blocked', 'SecurityError'); });
    }
  }

  it.each(['available', 'blocked'])('gives two tabs on an empty workspace one project and timeline (storage %s)', async storage => {
    if (storage === 'blocked') blockStorage();
    const workspace = runtimeWorkspace();
    useRuntime(workspace);
    const ready = vi.fn();
    render(<><StarterProjectHandoff onReady={ready} /><StarterProjectHandoff onReady={ready} /></>);
    await waitFor(() => expect(ready).toHaveBeenCalledTimes(2));
    expect(ready.mock.calls[0][0]).toEqual(ready.mock.calls[1][0]);
    expect(workspace.projects).toHaveLength(1);
    expect(workspace.timelineCount()).toBe(1);
  });

  it('resumes the project committed just before the connection was lost', async () => {
    const workspace = runtimeWorkspace();
    useRuntime(workspace);
    const commit = workspace.methods.createProject.getMockImplementation()!;
    workspace.methods.createProject.mockImplementationOnce(async (...args) => {
      await commit(...args);
      gate.lose();
      throw new Error('connection lost');
    });
    const ready = vi.fn();
    const view = render(<StarterProjectHandoff onReady={ready} />);
    await waitFor(() => expect(gate.isConnected).toBe(false));
    view.rerender(<StarterProjectHandoff onReady={ready} />);
    expect(ready).not.toHaveBeenCalled();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(token()).toBeTruthy();

    gate.isConnected = true;
    view.rerender(<StarterProjectHandoff onReady={ready} />);
    await waitFor(() => expect(ready).toHaveBeenCalledExactlyOnceWith({ projectId: 'project-1', timelineId: expect.any(String) }));
    expect(workspace.methods.createProject).toHaveBeenCalledOnce();
    expect(workspace.timelineCount()).toBe(1);
    expect(token()).toBeNull();
  });

  it('never gives an empty workspace its first project on reconnecting; only the person asking does', async () => {
    const workspace = runtimeWorkspace();
    useRuntime(workspace);
    const discover = workspace.methods.listProjects.getMockImplementation()!;
    // The connection drops while the first attempt is still discovering, before it has created anything.
    workspace.methods.listProjects.mockImplementationOnce(async () => {
      const rows = await discover();
      gate.lose();
      return rows;
    });
    const ready = vi.fn();
    const view = render(<StarterProjectHandoff onReady={ready} />);
    await waitFor(() => expect(gate.isConnected).toBe(false));
    view.rerender(<StarterProjectHandoff onReady={ready} />);
    expect(workspace.methods.createProject).not.toHaveBeenCalled();

    gate.isConnected = true;
    view.rerender(<StarterProjectHandoff onReady={ready} />);
    const create = await screen.findByRole('button', { name: 'Create a new project' });
    expect(screen.getByRole('status')).toHaveTextContent('nothing was created');
    await new Promise(resolve => setTimeout(resolve, 30));
    expect(workspace.methods.createProject).not.toHaveBeenCalled();
    expect(ready).not.toHaveBeenCalled();

    fireEvent.click(create);
    await waitFor(() => expect(ready).toHaveBeenCalledExactlyOnceWith({ projectId: 'project-1', timelineId: expect.any(String) }));
    expect(workspace.methods.createProject).toHaveBeenCalledOnce();
    expect(workspace.projects).toHaveLength(1);
  });

  it('opens the newer Runtime selection after an interrupted create, dropping the stale token', async () => {
    const workspace = runtimeWorkspace([starterProject('interrupted', 'intent-1'), project('opened-elsewhere')], 'opened-elsewhere');
    useRuntime(workspace);
    localStorage.setItem(PENDING_STARTER_PROJECT_KEY, 'intent-1');
    const ready = vi.fn();
    render(<StarterProjectHandoff onReady={ready} />);
    await waitFor(() => expect(ready).toHaveBeenCalledWith({ projectId: 'opened-elsewhere', timelineId: null }));
    expect(workspace.methods.createTimeline).not.toHaveBeenCalled();
    expect(token()).toBeNull();
  });
});
