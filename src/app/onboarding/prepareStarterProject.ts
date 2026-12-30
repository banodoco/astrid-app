import { AstridRuntimeClient } from '@/integrations/runtime/client.ts';
import { ensureProjectHasTimeline } from '@/integrations/runtime/createDefaultTimeline.ts';
import type { Project } from '@/integrations/runtime/generated.ts';
import type { RuntimeBinding } from '@/integrations/runtime/RuntimeConnectionProvider.tsx';
import { chooseRuntimeTimeline, type RuntimeEditorTimeline } from '@/tools/video-editor/hooks/useRuntimeEditorDiscovery.ts';

export interface StarterProjectSelection {
  projectId: string;
  timelineId: string | null;
}

/**
 * A project to open, a workspace whose every project is archived, or an empty workspace found again after the
 * connection was lost: only the person can decide what happens in the last two.
 */
export type StarterProjectOutcome = StarterProjectSelection | { archivedProjects: Project[] } | { emptyWorkspace: true };

export const STARTER_PROJECT_INTENT_METADATA = 'astrid_onboarding_intent';
export const STARTER_INTENT_PATTERN = /^[a-zA-Z0-9-]{1,80}$/;

function validProject(project: Project): boolean {
  return typeof project.project_id === 'string' && project.project_id.length > 0
    && typeof project.slug === 'string' && project.slug.length > 0 && typeof project.name === 'string';
}

function intentOf(project: Project): string | undefined {
  const intent = project.metadata?.[STARTER_PROJECT_INTENT_METADATA];
  return typeof intent === 'string' && intent ? intent : undefined;
}

function newestProject(projects: Project[]): Project {
  return [...projects].sort((left, right) => {
    const leftTime = Date.parse(left.created_at) || 0;
    const rightTime = Date.parse(right.created_at) || 0;
    return rightTime - leftTime || left.slug.localeCompare(right.slug);
  })[0];
}

/**
 * The first-workspace intent of one actor in one realm: every tab, browser and retry derives the same one, so the Runtime
 * deduplicates their creation. It survives a Runtime restart and needs no browser storage. Hex keeps the key built from
 * it inside the Runtime's Idempotency-Key grammar whatever characters the ids contain.
 */
async function firstWorkspaceIntent({ realmId, actorId }: { realmId: string; actorId: string }): Promise<string> {
  const seed = new TextEncoder().encode(`astrid-first-workspace:${JSON.stringify([realmId, actorId])}`);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', seed);
  return Array.from(new Uint8Array(digest, 0, 18), byte => byte.toString(16).padStart(2, '0')).join('');
}

async function readTimelines(client: AstridRuntimeClient, projectId: string): Promise<RuntimeEditorTimeline[]> {
  const rows = await client.listTimelines(projectId);
  if (rows.some(row => typeof row.timeline_id !== 'string' || !row.timeline_id
    || (row.project_id !== undefined && row.project_id !== projectId))) {
    throw new Error('Runtime returned invalid timelines. Retry to refresh the workspace.');
  }
  return rows.filter(row => row.archived !== true).map(row => ({
    ...row,
    timeline_id: row.timeline_id as string,
    is_shot: row.is_shot === true || (typeof row.slug === 'string' && row.slug.startsWith('shot-')),
  }));
}

/**
 * Only called after connecting. Every call discovers the workspace afresh, and the Runtime stays the authority:
 * - its selected project is resumed before any pending intent is consulted;
 * - a pending intent only finishes the project setup itself left without a timeline;
 * - a project is created only in a workspace with no project at all, or on the person's explicit `createIntentId`;
 * - a workspace of archived projects is reported, never written to;
 * - a workspace found empty by `rediscoveryOnly` is reported, never written to.
 */
export async function prepareStarterProject({
  pendingIntentId,
  createIntentId,
  rediscoveryOnly = false,
  binding,
  signal,
  onMutate,
  client = new AstridRuntimeClient({ signal, ...(binding ? { expectedIdentity: binding } : {}) }),
}: {
  /** Left by an attempt whose outcome is unknown. */
  pendingIntentId?: string;
  /** The person asked for a new project. */
  createIntentId?: string;
  /**
   * The first-workspace authorization is spent: this attempt only looks again (after a lost connection). Whatever it
   * finds it opens, but an empty workspace is reported instead of getting its first project automatically.
   */
  rediscoveryOnly?: boolean;
  /**
   * The identity the gate accepted. It is the client's expected identity, so a Runtime that is no longer that one is
   * refused before anything is read or written; read from the client's own session only when the gate declares none.
   */
  binding?: RuntimeBinding | null;
  signal?: AbortSignal;
  /** Called with the intent about to be written, so the caller can keep it until the outcome is known. */
  onMutate?: (intentId: string) => void;
  client?: AstridRuntimeClient;
}): Promise<StarterProjectOutcome> {
  signal?.throwIfAborted();
  if (createIntentId !== undefined && !STARTER_INTENT_PATTERN.test(createIntentId)) {
    throw new Error('Invalid project setup request.');
  }
  // Never convert discovery failure into an empty workspace.
  const discovered = await client.listProjects();
  signal?.throwIfAborted();
  if (discovered.some(project => !validProject(project))) {
    throw new Error('Runtime returned invalid projects. Retry to refresh the workspace.');
  }
  const active = discovered.filter(project => !project.archived);
  const workspaceIntent = async () => firstWorkspaceIntent(binding ?? await client.getRecoverableIdentity());

  const create = async (intentId: string, name: string, slug: string): Promise<Project> => {
    signal?.throwIfAborted();
    onMutate?.(intentId);
    // Every field is derived from the intent: the Runtime refuses a reused key with different input.
    const created: Project = await client.createProject(name, `astrid-onboarding-project-${intentId}`,
      `${slug}-${intentId.slice(0, 8)}`, { aspect_ratio: '16:9', [STARTER_PROJECT_INTENT_METADATA]: intentId });
    signal?.throwIfAborted();
    if (!validProject(created)) throw new Error('Runtime did not confirm the new project. Retry to refresh the workspace.');
    return created;
  };

  let project: Project;
  if (createIntentId !== undefined) {
    project = active.find(item => intentOf(item) === createIntentId)
      ?? await create(createIntentId, 'New project', 'new-project');
  } else if (!discovered.length) {
    if (rediscoveryOnly) return { emptyWorkspace: true };
    project = await create(await workspaceIntent(), 'My first project', 'my-first-project');
  } else if (!active.length) {
    return { archivedProjects: discovered };
  } else {
    // An authoritative absent selection (the Runtime says none is open) is an answer; a failed read is not one. A failed
    // read never blocks setup, but it never lets setup's own unfinished project be adopted or opened either: nothing
    // says it is still the project the person had open.
    let openProjectId: string | null = null;
    let selectionUnknown = false;
    try {
      openProjectId = await client.currentWorkspaceProjectId();
    } catch {
      selectionUnknown = true;
    }
    signal?.throwIfAborted();
    const selected = active.find(item => item.project_id === openProjectId);
    const isUnfinishedStarter = (item: Project) => Boolean(intentOf(item)) && !item.metadata.default_timeline_id;
    // Setup's own projects that never got as far as a timeline; a selection elsewhere supersedes them.
    const unfinished = selectionUnknown ? [] : (selected ? [selected] : active).filter(isUnfinishedStarter);
    let own = unfinished.find(item => intentOf(item) === pendingIntentId);
    if (!own && unfinished.length) {
      const first = await workspaceIntent();
      signal?.throwIfAborted();
      own = unfinished.find(item => intentOf(item) === first);
    }
    if (!own) {
      const fallback = selectionUnknown ? active.filter(item => !isUnfinishedStarter(item)) : active;
      if (!fallback.length) throw new Error('Runtime could not tell which project is open. Retry to refresh the workspace.');
      const resumed = selected ?? newestProject(fallback);
      const timelines = await readTimelines(client, resumed.project_id);
      signal?.throwIfAborted();
      // Existing projects are kept; the editor creates a first timeline when one is missing.
      return { projectId: resumed.project_id, timelineId: chooseRuntimeTimeline(resumed, timelines)?.timeline_id ?? null };
    }
    project = own;
    onMutate?.(intentOf(own)!);
  }

  signal?.throwIfAborted();
  const timelineId = await ensureProjectHasTimeline(project.project_id, client);
  signal?.throwIfAborted();
  const timelines = await readTimelines(client, project.project_id);
  signal?.throwIfAborted();
  if (!timelines.some(timeline => timeline.timeline_id === timelineId && timeline.head_revision_id)) {
    throw new Error('Your project was created, but its timeline is not ready yet. Retry to finish setup.');
  }
  return { projectId: project.project_id, timelineId };
}
