import { AstridRuntimeClient } from '@/integrations/runtime/client.ts';
import { ApiError, type ManagedOutput, type Task } from '@/integrations/runtime/generated.ts';
import type { ResolvedTimelineConfig } from '../types/index.ts';

/** CR-3d accepts only a saved selector; the host owns snapshots and currentness. */
export type ClipCopySelection = { project: string; revision: string; clip: string };
export type ClipCopyResult = {
  project_id: string;
  timeline_id: string;
  revision_id: string;
  clip: string;
  phase: 'check' | 'copy' | 'complete';
  task: Task;
  copy: {
    task_id: string;
    attempt_id: string;
    current: boolean;
    render_identity: string;
    outputs: { clip_copy: ManagedOutput; contact_sheet: ManagedOutput };
  } | null;
};

export interface ClipCopyClient {
  lookup(selection: ClipCopySelection, key: string, signal: AbortSignal): Promise<ClipCopyResult>;
  render(selection: ClipCopySelection, key: string, signal: AbortSignal): Promise<ClipCopyResult>;
  objectUrl(objectId: string): string;
}

const record = (value: unknown): value is Record<string, unknown> => (
  value !== null && typeof value === 'object' && !Array.isArray(value)
);
const nonempty = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;

export function clipCopySelection(
  config: ResolvedTimelineConfig,
  projectId: string | null | undefined,
  clipId: string,
): ClipCopySelection | null {
  const saved = config.app?.canonicalComposition;
  if (!record(saved) || !projectId || saved.projectId !== projectId || !nonempty(saved.headRevisionId)) return null;
  return { project: projectId, revision: saved.headRevisionId, clip: clipId };
}

function parseResult(value: unknown, selection: ClipCopySelection): ClipCopyResult {
  if (!record(value) || !record(value.receipt) || !record(value.data)) {
    throw new Error('Clip preview returned no committed receipt. Check the render again.');
  }
  const data = value.data;
  if (data.project_id !== selection.project || data.revision_id !== selection.revision || data.clip !== selection.clip
    || !nonempty(data.timeline_id) || !['check', 'copy', 'complete'].includes(String(data.phase))
    || !record(data.task) || !nonempty(data.task.task_id) || !nonempty(data.task.state)) {
    throw new Error('Clip preview belongs to a different saved clip. Reload the timeline.');
  }
  if (data.copy !== null) {
    const copy = data.copy;
    if (!record(copy) || typeof copy.current !== 'boolean' || !nonempty(copy.task_id)
      || !nonempty(copy.attempt_id) || !nonempty(copy.render_identity) || !record(copy.outputs)
      || !record(copy.outputs.clip_copy) || !nonempty(copy.outputs.clip_copy.object_id)
      || !record(copy.outputs.contact_sheet) || !nonempty(copy.outputs.contact_sheet.object_id)) {
      throw new Error('Clip preview has no verified managed media. Check the render again.');
    }
  }
  return data as unknown as ClipCopyResult;
}

/**
 * Small browser client for CR-3d. Use the existing session and pre-write instance
 * check; credentials remain with the Runtime proxy. No generated files change.
 */
export function createClipCopyClient(
  runtime: Pick<AstridRuntimeClient, 'ensureSession' | 'readStatus' | 'baseUrl' | 'objectContentUrl'> = new AstridRuntimeClient(),
  fetchImpl: typeof fetch = globalThis.fetch.bind(globalThis),
): ClipCopyClient {
  const post = async (path: string, selection: ClipCopySelection, key: string, signal: AbortSignal) => {
    if (!nonempty(selection.project) || !nonempty(selection.revision) || !nonempty(selection.clip) || !nonempty(key)) {
      throw new Error('Save the timeline before rendering this clip.');
    }
    signal.throwIfAborted();
    const base = runtime.baseUrl.replace(/\/+$/, '');
    await runtime.ensureSession();
    await runtime.readStatus();
    signal.throwIfAborted();
    if (runtime.baseUrl.replace(/\/+$/, '') !== base) throw new Error('The Runtime connection changed. Reload the timeline.');
    const response = await fetchImpl(`${base}${path}`, {
      method: 'POST', credentials: 'same-origin', cache: 'no-store', redirect: 'error', signal,
      headers: { Accept: 'application/json', 'Content-Type': 'application/json', 'Idempotency-Key': key },
      body: JSON.stringify({ project: selection.project, revision: selection.revision, clip: selection.clip }),
    });
    const value: unknown = await response.json();
    signal.throwIfAborted();
    if (response.status !== 200 || response.redirected) {
      const error = record(value) ? value : {};
      throw new ApiError(response.status, nonempty(error.code) ? error.code : 'http_error',
        nonempty(error.message) ? error.message : 'Clip preview request failed', '', record(error.details) ? error.details : {});
    }
    return parseResult(value, selection);
  };
  return {
    lookup: (selection, key, signal) => post('/v1/clip-renders/lookup', selection, key, signal),
    render: (selection, key, signal) => post('/v1/clip-renders', selection, key, signal),
    objectUrl: objectId => runtime.objectContentUrl(objectId),
  };
}

export const clipCopyRequestKey = () => `clip-preview-${globalThis.crypto.randomUUID()}`;

export function clipCopyFailure(result: ClipCopyResult): string | null {
  if (!['failed', 'cancelled', 'cancel_requested'].includes(result.task.state)) return null;
  const detail = result.task.result;
  const error = record(detail) && record(detail.error) ? detail.error : detail;
  return record(error) && nonempty(error.message) ? error.message
    : result.task.state === 'failed' ? 'Clip render failed. Try rendering again.' : 'Clip render cancelled.';
}
