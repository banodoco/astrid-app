import { vi } from 'vitest';
import type { AstridRuntimeClient } from '@/integrations/runtime/client.ts';
import { ApiError, type Project } from '@/integrations/runtime/generated.ts';
import type { RuntimeBinding, RuntimeGateLoss } from '@/integrations/runtime/RuntimeConnectionProvider.tsx';
import { STARTER_PROJECT_INTENT_METADATA } from './prepareStarterProject.ts';

export const BINDING: RuntimeBinding = { actorId: 'actor:local', realmId: 'realm/local', runtimeInstanceId: 'instance-1' };
/** astrid-runtime `IDEMPOTENCY_KEY_RE`. */
export const IDEMPOTENCY_KEY = /^[A-Za-z0-9][A-Za-z0-9._~-]{0,255}$/;

export function project(id: string, extra: Partial<Project> = {}): Project {
  return { project_id: id, realm_id: BINDING.realmId, slug: id, name: id, metadata: {}, version: 1,
    created_at: '2026-10-01T00:00:00Z', updated_at: '2026-10-01T00:00:00Z', ...extra };
}

export function starterProject(id: string, intentId: string, extra: Partial<Project> = {}): Project {
  return project(id, { metadata: { [STARTER_PROJECT_INTENT_METADATA]: intentId }, ...extra });
}

/** One Runtime shared by every caller, with its idempotency receipts, unique slugs and versioned project writes. */
export function runtimeWorkspace(initial: Project[] = [], openProjectId: string | null = null) {
  const projects = structuredClone(initial);
  const timelines = new Map<string, Record<string, unknown>[]>();
  const receipts = new Map<string, { input: string; result: unknown }>();
  const once = <T>(kind: string, key: string, input: unknown, write: () => T): T => {
    if (!IDEMPOTENCY_KEY.test(key)) throw new ApiError(400, 'invalid_request', `bad Idempotency-Key ${key}`, '', {});
    const receipt = receipts.get(`${kind} ${key}`);
    if (receipt && receipt.input !== JSON.stringify(input)) {
      throw new ApiError(409, 'conflict', 'idempotency key was already used with different input', '', {});
    }
    if (receipt) return structuredClone(receipt.result) as T;
    const result = write();
    receipts.set(`${kind} ${key}`, { input: JSON.stringify(input), result: structuredClone(result) });
    return structuredClone(result);
  };
  const methods = {
    getRecoverableIdentity: vi.fn(async () => ({ actorId: BINDING.actorId, realmId: BINDING.realmId })),
    currentWorkspaceProjectId: vi.fn(async () => openProjectId),
    listProjects: vi.fn(async () => structuredClone(projects)),
    createProject: vi.fn(async (name: string, key: string, slug: string, metadata: Record<string, unknown>) => (
      once('project.create', key, [slug, name, metadata], () => {
        if (projects.some(row => row.slug === slug)) throw new ApiError(409, 'conflict', 'project slug already exists', '', {});
        const created = project(`project-${projects.length + 1}`, { name, slug, metadata });
        projects.push(created);
        return structuredClone(created);
      })
    )),
    listTimelines: vi.fn(async (id: string) => structuredClone(timelines.get(id) ?? [])),
    getProject: vi.fn(async (id: string) => structuredClone(projects.find(row => row.project_id === id)!)),
    createTimeline: vi.fn(async (id: string, timelineId: string, key: string, name?: string) => (
      once('timeline.create', key, [id, timelineId, name ?? null], () => {
        const rows = timelines.get(id) ?? [];
        if (rows.some(row => row.timeline_id === timelineId)) throw new ApiError(409, 'conflict', 'timeline already exists', '', {});
        timelines.set(id, [...rows, { timeline_id: timelineId, project_id: id, head_revision_id: 'head', slug: 'main', name }]);
        return { data: { timeline_id: timelineId } };
      })
    )),
    updateProject: vi.fn(async (id: string, _key: string, version: number, _name: string | undefined, metadata: Record<string, unknown>) => {
      const row = projects.find(item => item.project_id === id)!;
      if (row.version !== version) throw new ApiError(409, 'conflict', 'version changed', '', {});
      row.version += 1;
      row.metadata = metadata;
      return structuredClone(row);
    }),
  };
  const timelineCount = () => [...timelines.values()].reduce((count, rows) => count + rows.length, 0);
  return { methods, projects, timelines, timelineCount, client: methods as unknown as AstridRuntimeClient };
}

export type RuntimeWorkspace = ReturnType<typeof runtimeWorkspace>;

/** The part of the gate's connection value the handoff consumes, with the loss signal fired by hand. */
export function gateConnection() {
  const listeners = new Set<(reason: RuntimeGateLoss) => void>();
  const connection = {
    isConnected: true,
    binding: BINDING as RuntimeBinding | null,
    subscribeGateLoss: vi.fn((listener: (reason: RuntimeGateLoss) => void) => {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    }),
    listeners,
    /** As the provider does: subscribers hear it first, the disconnected state renders afterwards. */
    lose(reason: RuntimeGateLoss = 'unavailable') {
      for (const listener of [...listeners]) listener(reason);
      connection.isConnected = false;
    },
    reset() {
      listeners.clear();
      connection.isConnected = true;
      connection.binding = BINDING;
      connection.subscribeGateLoss.mockClear();
    },
  };
  return connection;
}
