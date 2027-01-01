import { AstridRuntimeClient } from '@/integrations/runtime/client.ts';
import { ApiError } from '@/integrations/runtime/generated.ts';
import {
  CLIP_COPY_CONTRACT,
  CLIP_COPY_QUALITIES,
  CLIP_COPY_STATUSES,
  isCopyRecord as record,
  isCopyString as nonempty,
  type ClipCopyClient,
  type ClipCopyResult,
  type ClipCopySelection,
  type DeclaredClipCopy,
} from './clipCopyPreview';

// Keep the existing client module API for installed hosts.
export * from './clipCopyPreview';

const SHA256_DIGEST = /^sha256:[0-9a-f]{64}$/;
const CLIP_IDENTITY = /^[0-9a-f]{64}$/;

/**
 * Whether a copy carries the intact `astrid.clip-copy.v1` declaration: `media_id`, the archive
 * member and the binding all name one content digest, and the binding names its identity, saved
 * revision and clip. The same invariants the Agent refuses a copy without.
 */
function isDeclaredClipCopy(value: unknown): value is DeclaredClipCopy {
  if (!record(value) || !record(value.managedCopy) || !record(value.copyBinding)) return false;
  const digest = value.managedCopy.digest;
  if (!nonempty(digest) || !SHA256_DIGEST.test(digest)) return false;
  const binding = value.copyBinding;
  return value.managedCopy.entry === `media/${digest.slice('sha256:'.length)}` && value.media_id === digest
    && nonempty(value.type) && nonempty(value.media_type)
    && binding.contract === CLIP_COPY_CONTRACT
    && nonempty(binding.identity) && CLIP_IDENTITY.test(binding.identity)
    && nonempty(binding.timeline) && nonempty(binding.revision) && nonempty(binding.clip)
    && binding.copy === digest && nonempty(binding.task_id)
    && (binding.attempt_id === null || nonempty(binding.attempt_id));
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
    // The status is the server's to report; the App only checks the declaration is intact and
    // names this clip, never derives currentness from the identity or the bound revision.
    if (!isDeclaredClipCopy(copy.managed_copy) || !(CLIP_COPY_STATUSES as readonly unknown[]).includes(copy.copy_status)
      || copy.managed_copy.copyBinding.clip !== data.clip
      // The declaration must describe this very copy: the task and attempt that rendered it and
      // the media type of the output it declares. A declaration lent from another render is refused.
      || copy.managed_copy.copyBinding.task_id !== copy.task_id
      || copy.managed_copy.copyBinding.attempt_id !== copy.attempt_id
      || copy.managed_copy.media_type !== copy.outputs.clip_copy.media_type) {
      throw new Error('Clip preview carries no declared approved copy for this clip. Check the render again.');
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
    if (!nonempty(selection.project) || !nonempty(selection.revision) || !nonempty(selection.clip) || !nonempty(key)
      || !(CLIP_COPY_QUALITIES as readonly string[]).includes(selection.quality)) {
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
      body: JSON.stringify({
        project: selection.project, revision: selection.revision, clip: selection.clip, quality: selection.quality,
      }),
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
