import { describe, expect, it, vi } from 'vitest';
import type { Project } from '@/integrations/runtime/generated.ts';
import { prepareStarterProject, STARTER_PROJECT_INTENT_METADATA, type StarterProjectSelection } from './prepareStarterProject.ts';
import { BINDING, IDEMPOTENCY_KEY, project, runtimeWorkspace, starterProject, type RuntimeWorkspace } from './starterRuntimeFixture.ts';

const ready = async (input: Parameters<typeof prepareStarterProject>[0]) => (
  await prepareStarterProject(input) as StarterProjectSelection
);

async function creationKey(binding: typeof BINDING | null) {
  const { client, methods } = runtimeWorkspace();
  await prepareStarterProject({ client, binding });
  return methods.createProject.mock.calls[0][1];
}

function expectNoWrites({ methods }: RuntimeWorkspace) {
  expect(methods.createProject).not.toHaveBeenCalled();
  expect(methods.createTimeline).not.toHaveBeenCalled();
  expect(methods.updateProject).not.toHaveBeenCalled();
}

describe('prepareStarterProject in an empty workspace', () => {
  it('creates one blank project and canonical Main timeline, telling the caller the intent first', async () => {
    const workspace = runtimeWorkspace();
    const { client, methods } = workspace;
    const onMutate = vi.fn((_intentId: string) => expect(methods.createProject).not.toHaveBeenCalled());
    const result = await ready({ client, binding: BINDING, onMutate });
    const [intentId] = onMutate.mock.calls[0];
    expect(intentId).toMatch(/^[0-9a-f]{36}$/);
    expect(methods.createProject).toHaveBeenCalledExactlyOnceWith('My first project', `astrid-onboarding-project-${intentId}`,
      `my-first-project-${intentId.slice(0, 8)}`, { aspect_ratio: '16:9', [STARTER_PROJECT_INTENT_METADATA]: intentId });
    expect(result.projectId).toBe('project-1');
    expect(result.timelineId).toMatch(/^[0-9a-f-]{36}$/);
    expect(methods.createTimeline).toHaveBeenCalledExactlyOnceWith('project-1', result.timelineId,
      'astrid-first-timeline-project-1', 'Main');
    expect(workspace.timelineCount()).toBe(1);
  });

  it('derives one Runtime-valid key from realm and actor, whatever the Runtime instance', async () => {
    const key = await creationKey(BINDING);
    expect(key).toMatch(IDEMPOTENCY_KEY);
    expect(await creationKey({ ...BINDING, runtimeInstanceId: 'instance-2' })).toBe(key);
    // A gate without a declared binding reads the same identity from the client's session.
    expect(await creationKey(null)).toBe(key);
    expect(await creationKey({ ...BINDING, actorId: 'someone-else' })).not.toBe(key);
    expect(await creationKey({ ...BINDING, realmId: 'another-realm' })).not.toBe(key);
  });

  it('gives two simultaneous first visits one project and one timeline', async () => {
    const workspace = runtimeWorkspace();
    const { client, methods, projects } = workspace;
    const results = await Promise.all([ready({ client, binding: BINDING }), ready({ client, binding: BINDING })]);
    expect(methods.createProject).toHaveBeenCalledTimes(2);
    expect(results[0]).toEqual(results[1]);
    expect(projects).toHaveLength(1);
    expect(workspace.timelineCount()).toBe(1);
    expect(projects[0].metadata.default_timeline_id).toBe(results[0].timelineId);
  });

  it('finishes a project another tab has created but not yet given a timeline', async () => {
    const workspace = runtimeWorkspace();
    const { client, methods, projects } = workspace;
    methods.createTimeline.mockRejectedValueOnce(new Error('first tab stalled'));
    await expect(prepareStarterProject({ client, binding: BINDING })).rejects.toThrow('first tab stalled');
    // The second tab has no pending token at all (blocked storage): the workspace intent is enough.
    const result = await ready({ client, binding: BINDING });
    expect(result.projectId).toBe('project-1');
    expect(result.timelineId).toBeTruthy();
    expect(projects).toHaveLength(1);
    expect(methods.createProject).toHaveBeenCalledOnce();
    expect(workspace.timelineCount()).toBe(1);
  });

  it.each(['createProject', 'createTimeline'] as const)('resumes the committed work after a lost %s acknowledgement', async method => {
    const workspace = runtimeWorkspace();
    const { client, methods, projects } = workspace;
    const commit = methods[method].getMockImplementation() as (...args: unknown[]) => Promise<never>;
    methods[method].mockImplementationOnce((async (...args: unknown[]) => {
      await commit(...args);
      throw new Error('response lost');
    }) as never);
    await expect(prepareStarterProject({ client, binding: BINDING })).rejects.toThrow('response lost');
    const recovered = await ready({ client, binding: BINDING });
    expect(recovered).toEqual({ projectId: 'project-1', timelineId: projects[0].metadata.default_timeline_id });
    expect(projects).toHaveLength(1);
    expect(workspace.timelineCount()).toBe(1);
  });

  it('never interprets failed discovery as an empty workspace', async () => {
    const workspace = runtimeWorkspace();
    workspace.methods.listProjects.mockRejectedValue(new Error('offline'));
    await expect(prepareStarterProject({ client: workspace.client, binding: BINDING })).rejects.toThrow('offline');
    expectNoWrites(workspace);
  });

  it('does not create a timeline in an unconfirmed project after a malformed create response', async () => {
    const { client, methods } = runtimeWorkspace();
    methods.createProject.mockResolvedValue({ name: 'My first project' } as Project);
    await expect(prepareStarterProject({ client, binding: BINDING })).rejects.toThrow('did not confirm');
    expect(methods.createTimeline).not.toHaveBeenCalled();
  });
});

describe('prepareStarterProject with existing projects', () => {
  const newer = { created_at: '2026-10-20T00:00:00Z' };

  it('reopens the project the Runtime has open and its chosen timeline without mutating existing work', async () => {
    const workspace = runtimeWorkspace([
      project('last', { metadata: { default_timeline_id: 'chosen-alias' } }),
      project('newest', newer),
    ], 'last');
    workspace.timelines.set('last', [{ timeline_id: 'chosen', timeline_ulid: 'chosen-alias', head_revision_id: 'head' }]);
    expect(await prepareStarterProject({ client: workspace.client, pendingIntentId: 'intent-1' }))
      .toEqual({ projectId: 'last', timelineId: 'chosen' });
    expectNoWrites(workspace);
  });

  it('prefers a newer Runtime selection to the project an interrupted create left behind', async () => {
    const workspace = runtimeWorkspace([starterProject('interrupted', 'intent-1', newer), project('opened-elsewhere')],
      'opened-elsewhere');
    expect(await prepareStarterProject({ client: workspace.client, pendingIntentId: 'intent-1' }))
      .toEqual({ projectId: 'opened-elsewhere', timelineId: null });
    expectNoWrites(workspace);
  });

  it('finishes its own project when that project is the selected one', async () => {
    const workspace = runtimeWorkspace([starterProject('mine', 'intent-1')], 'mine');
    const result = await ready({ client: workspace.client, pendingIntentId: 'intent-1' });
    expect(result.timelineId).toBeTruthy();
    expect(workspace.methods.createProject).not.toHaveBeenCalled();
  });

  it('recovers its own unfinished project when nothing is selected', async () => {
    const workspace = runtimeWorkspace([starterProject('mine', 'intent-1'), project('other', newer)]);
    const result = await ready({ client: workspace.client, pendingIntentId: 'intent-1' });
    expect(result.projectId).toBe('mine');
    expect(result.timelineId).toBeTruthy();
    expect(workspace.methods.createProject).not.toHaveBeenCalled();
  });

  it('stops preferring its own project once setup finished it', async () => {
    const workspace = runtimeWorkspace([
      starterProject('mine', 'intent-1', { metadata: { [STARTER_PROJECT_INTENT_METADATA]: 'intent-1', default_timeline_id: 't' } }),
      project('other', newer),
    ]);
    expect(await prepareStarterProject({ client: workspace.client, pendingIntentId: 'intent-1' }))
      .toEqual({ projectId: 'other', timelineId: null });
    expectNoWrites(workspace);
  });

  it('falls back to the newest project when the open project is absent', async () => {
    const workspace = runtimeWorkspace([project('old'), project('new', newer)], 'missing');
    expect(await prepareStarterProject({ client: workspace.client })).toEqual({ projectId: 'new', timelineId: null });
    expectNoWrites(workspace);
  });

  it('opens the newest project when the selection read fails', async () => {
    const workspace = runtimeWorkspace([project('old'), project('new', newer)]);
    workspace.methods.currentWorkspaceProjectId.mockRejectedValue(new Error('selection unavailable'));
    expect(await prepareStarterProject({ client: workspace.client })).toEqual({ projectId: 'new', timelineId: null });
    expectNoWrites(workspace);
  });

  it('never adopts its own unfinished project on a failed selection read, then honours the authoritative selection on retry', async () => {
    const workspace = runtimeWorkspace([
      starterProject('stale', 'intent-1', newer),
      project('older', { created_at: '2026-10-10T00:00:00Z' }),
      project('chosen', { created_at: '2026-10-05T00:00:00Z' }),
    ]);
    workspace.methods.currentWorkspaceProjectId.mockRejectedValueOnce(new Error('selection unavailable'));
    // The stale project is the newest and holds the pending token, yet an unreadable selection promotes neither.
    expect(await prepareStarterProject({ client: workspace.client, pendingIntentId: 'intent-1' }))
      .toEqual({ projectId: 'older', timelineId: null });
    expectNoWrites(workspace);

    workspace.methods.currentWorkspaceProjectId.mockResolvedValueOnce('chosen');
    expect(await prepareStarterProject({ client: workspace.client, pendingIntentId: 'intent-1' }))
      .toEqual({ projectId: 'chosen', timelineId: null });
    expectNoWrites(workspace);
  });

  it('fails the attempt instead of opening setup\'s own unfinished project when nothing else can be chosen', async () => {
    const workspace = runtimeWorkspace([starterProject('stale', 'intent-1')]);
    workspace.methods.currentWorkspaceProjectId.mockRejectedValueOnce(new Error('selection unavailable'));
    await expect(prepareStarterProject({ client: workspace.client, pendingIntentId: 'intent-1' })).rejects.toThrow('could not tell which project is open');
    expectNoWrites(workspace);
    // The Runtime answering "no selection" is an answer, and finishes it.
    workspace.methods.currentWorkspaceProjectId.mockResolvedValueOnce(null);
    expect((await ready({ client: workspace.client, pendingIntentId: 'intent-1' })).projectId).toBe('stale');
  });

  it('does not replace existing work when its timeline discovery fails', async () => {
    const workspace = runtimeWorkspace([project('existing')]);
    workspace.methods.listTimelines.mockRejectedValue(new Error('timeline read failed'));
    await expect(prepareStarterProject({ client: workspace.client })).rejects.toThrow('timeline read failed');
    expectNoWrites(workspace);
  });
});

describe('prepareStarterProject when only rediscovering', () => {
  it('reports an empty workspace without creating anything', async () => {
    const workspace = runtimeWorkspace();
    expect(await prepareStarterProject({ client: workspace.client, binding: BINDING, rediscoveryOnly: true }))
      .toEqual({ emptyWorkspace: true });
    expectNoWrites(workspace);
  });

  it('still recovers a project that was committed before the connection was lost', async () => {
    const workspace = runtimeWorkspace([starterProject('mine', 'intent-1')]);
    const result = await ready({ client: workspace.client, binding: BINDING, rediscoveryOnly: true, pendingIntentId: 'intent-1' });
    expect(result.projectId).toBe('mine');
    expect(result.timelineId).toBeTruthy();
    expect(workspace.methods.createProject).not.toHaveBeenCalled();
  });

  it('creates on the person\'s explicit request even then', async () => {
    const workspace = runtimeWorkspace();
    const result = await ready({ client: workspace.client, binding: BINDING, rediscoveryOnly: true, createIntentId: 'asked-1' });
    expect(result.projectId).toBe('project-1');
    expect(workspace.methods.createProject).toHaveBeenCalledOnce();
  });
});

describe('prepareStarterProject in an archived-only workspace', () => {
  const archived = (id: string) => starterProject(id, `intent-${id}`, { archived: true });

  it.each([
    ['one archived project', [archived('a')], undefined],
    ['one archived project carrying the pending intent', [archived('a')], 'intent-a'],
    ['several archived projects', [archived('a'), archived('b')], undefined],
    ['several archived projects and a matching pending intent', [archived('a'), archived('b')], 'intent-b'],
  ])('reports %s without writing', async (_name, initial, pendingIntentId) => {
    const workspace = runtimeWorkspace(initial);
    expect(await prepareStarterProject({ client: workspace.client, binding: BINDING, pendingIntentId }))
      .toEqual({ archivedProjects: initial });
    expectNoWrites(workspace);
  });

  it('creates a separate project once for an explicit request, even when its answer is lost', async () => {
    const workspace = runtimeWorkspace([project('a', { archived: true })]);
    const { client, methods, projects } = workspace;
    methods.createTimeline.mockRejectedValueOnce(new Error('response lost'));
    await expect(prepareStarterProject({ client, createIntentId: 'explicit-1' })).rejects.toThrow('response lost');
    const result = await ready({ client, createIntentId: 'explicit-1' });
    expect(result).toEqual({ projectId: 'project-2', timelineId: expect.any(String) });
    expect(projects.map(row => row.name)).toEqual(['a', 'New project']);
    expect(methods.createProject).toHaveBeenCalledOnce();
    expect(workspace.timelineCount()).toBe(1);
  });
});
