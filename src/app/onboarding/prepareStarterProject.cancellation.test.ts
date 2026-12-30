import { describe, expect, it, vi } from 'vitest';
import { prepareStarterProject, type StarterProjectSelection } from './prepareStarterProject.ts';
import { BINDING, project, runtimeWorkspace } from './starterRuntimeFixture.ts';

describe('prepareStarterProject cancellation', () => {
  it('recovers a committed create whose attempt was aborted, without a second project', async () => {
    const workspace = runtimeWorkspace();
    const { client, methods, projects } = workspace;
    const commit = methods.createProject.getMockImplementation()!;
    let answer!: () => void;
    const answered = new Promise<void>(resolve => { answer = resolve; });
    methods.createProject.mockImplementationOnce(async (...args) => {
      const created = await commit(...args);
      await answered;
      return created;
    });
    const controller = new AbortController();
    const first = prepareStarterProject({ client, binding: BINDING, signal: controller.signal });
    await vi.waitFor(() => expect(projects).toHaveLength(1)); // Committed, though its response is still pending.
    controller.abort();
    const firstRejected = expect(first).rejects.toThrow();

    const recovered = await prepareStarterProject({ client, binding: BINDING }) as StarterProjectSelection;
    answer();
    await firstRejected;

    expect(recovered).toEqual({ projectId: 'project-1', timelineId: expect.any(String) });
    expect(projects).toHaveLength(1);
    expect(methods.createProject).toHaveBeenCalledOnce();
    // The aborted attempt wrote nothing after its create.
    expect(methods.createTimeline).toHaveBeenCalledOnce();
  });

  it.each([
    ['discovery of an empty workspace', 'listProjects', []],
    ['discovery of existing projects', 'listProjects', [project('existing')]],
    ['the selection read', 'currentWorkspaceProjectId', [project('existing')]],
  ] as const)('writes nothing when aborted during %s', async (_name, method, initial) => {
    const workspace = runtimeWorkspace([...initial]);
    const { client, methods } = workspace;
    const controller = new AbortController();
    const read = methods[method].getMockImplementation() as () => Promise<never>;
    methods[method].mockImplementationOnce((async () => {
      const result = await read();
      controller.abort();
      return result;
    }) as never);
    const onMutate = vi.fn();
    await expect(prepareStarterProject({ client, binding: BINDING, signal: controller.signal, onMutate }))
      .rejects.toThrow(expect.objectContaining({ name: 'AbortError' }));
    expect(onMutate).not.toHaveBeenCalled();
    expect(methods.createProject).not.toHaveBeenCalled();
    expect(methods.createTimeline).not.toHaveBeenCalled();
  });
});
