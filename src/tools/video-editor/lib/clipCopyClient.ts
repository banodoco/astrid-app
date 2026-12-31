import { AstridRuntimeClient } from '@/integrations/runtime/client.ts';
import { ApiError, type ManagedOutput, type Task } from '@/integrations/runtime/generated.ts';
import type { ResolvedTimelineConfig } from '../types/index.ts';

export const CLIP_COPY_QUALITIES = ['full', 'preview'] as const;
/** EA-2f makes the quality part of the copy identity: full and preview output never collide. */
export type ClipCopyQuality = (typeof CLIP_COPY_QUALITIES)[number];
/**
 * The quality the editor asks the Runtime for. The Stage shows one clip's preview, which is the
 * proxy EA-2f renders, and EA-2g's automatic preview task is admitted at this same quality, so a
 * request naming `full` would never see it. Full quality stays the approved-copy/export path.
 */
export const CLIP_PREVIEW_QUALITY: ClipCopyQuality = 'preview';

/** CR-3d accepts only a saved selector; the host owns snapshots and currentness. */
export type ClipCopySelection = { project: string; revision: string; clip: string; quality: ClipCopyQuality };

/**
 * `astrid.clip-copy.v1`: the copy binding the Agent's `declare_clip_copy` emits beside one
 * approved copy. It names the saved revision, the clip and the exact bytes, so the copy can be
 * shown current, stale or reopened without the producer that rendered it.
 */
export const CLIP_COPY_CONTRACT = 'astrid.clip-copy.v1';
export const CLIP_COPY_STATUSES = ['current', 'stale', 'reopened'] as const;
export type ClipCopyStatus = (typeof CLIP_COPY_STATUSES)[number];
export type ClipCopyBinding = {
  contract: typeof CLIP_COPY_CONTRACT;
  /** The checked render identity the copy was rendered and verified under. */
  identity: string;
  timeline: string;
  revision: string;
  clip: string;
  /** The verified content digest of the copy bytes. */
  copy: string;
  task_id: string;
  attempt_id: string | null;
};
/** One managed copy in the registry shape an archive carries: `media_id` and the archive member
 * `managedCopy.entry` are both the declared digest, with the binding that makes it an approved copy. */
export type DeclaredClipCopy = {
  media_id: string;
  type: string;
  media_type: string;
  managedCopy: { digest: string; entry: string };
  copyBinding: ClipCopyBinding;
};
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
    /** The server's status of the declared copy for the requested saved revision. */
    copy_status: ClipCopyStatus;
    managed_copy: DeclaredClipCopy;
    outputs: { clip_copy: ManagedOutput; contact_sheet: ManagedOutput };
  } | null;
};
/** One saved clip's rendered copy as the Stage shows it. `unavailable` when no settled copy exists. */
export type ClipCopyView = {
  status: ClipCopyStatus | 'unavailable';
  /** The output profile the copy was rendered to; null while no copy exists. */
  quality: Pick<DeclaredClipCopy, 'type' | 'media_type'> | null;
  /** The task, attempt, identity and saved revision the copy was approved under; null while no copy exists. */
  provenance: ClipCopyBinding | null;
};

/**
 * The dual proxy format the Release 19 ruling locked from the EA-3b witness
 * (`52246401581`/`161567568925`, real Safari playing a genuine VideoToolbox
 * HEVC-with-alpha MOV over a magenta underlay): VP9-alpha WebM for the Chromium
 * and Firefox decoders CR-5's harness already proved, HEVC-alpha MOV for Safari.
 * CR-5's middle contact-sheet still stays the fallback for every other pair, so
 * no third format and no platform field on the copy request are introduced.
 *
 * Limitation, until the Agent half emits a MOV: the copy request has no way to ask for one and
 * the Agent's `_encode_clip_copy` writes only `clip.webm` (libvpx-vp9), so every managed copy the
 * App obtains today is WebM and WebKit shows it as the middle still. The Safari witness
 * (`ce234a4dd`) played the MOV on a separate video-and-canvas page, not the editor Player; the
 * editor claim for HEVC-alpha MOV rests only on `VisualClip.rendered.browser.test.ts` decoding its
 * frames through the production Player in WebKit on macOS.
 */
export const CLIP_COPY_PROXY_MEDIA_TYPES = { webm: 'video/webm', mov: 'video/quicktime' } as const;
export const CLIP_COPY_PROXY_FORMATS = ['vp9-alpha-webm', 'hevc-alpha-mov', 'unproved'] as const;
/** Which locked alpha proxy a declared copy carries, named by its managed output media type. */
export type ClipCopyProxyFormat = (typeof CLIP_COPY_PROXY_FORMATS)[number];
/** How one declared copy reaches the stage: native alpha video, or CR-5's middle still. */
export type ClipCopyPlayback = 'native-video' | 'still';

/** The proxy format of a declared copy, taken from the managed output's media type alone. */
export function clipCopyProxyFormat(mediaType: string | null | undefined): ClipCopyProxyFormat {
  const normalized = mediaType?.split(';')[0].trim().toLowerCase();
  if (normalized === CLIP_COPY_PROXY_MEDIA_TYPES.webm) return 'vp9-alpha-webm';
  if (normalized === CLIP_COPY_PROXY_MEDIA_TYPES.mov) return 'hevc-alpha-mov';
  return 'unproved';
}

/**
 * Whether this user agent is WebKit without a bundled Blink/Gecko engine, the only
 * decoder the EA-3b witness covers for HEVC-alpha and the one CR-5's harness found
 * cannot decode VP9 alpha. Chrome on iOS reports itself this way and has no VP9
 * alpha either, so it is deliberately counted with Safari.
 */
export function clipCopyWebKitOnly(userAgent: string): boolean {
  return /AppleWebKit/i.test(userAgent) && /Safari\//i.test(userAgent)
    && !/(Chrome|Chromium|Edg|OPR|Firefox)\//i.test(userAgent);
}

/**
 * The playback surface for one declared copy. Only the two pairs the ruling proved with
 * real pixels play natively; a copy declaring neither locked format keeps CR-5's rule and
 * falls back to the middle still only where its proxy could not have played anyway. The MOV
 * branch plays only a copy that actually declares `video/quicktime`; none is obtainable until
 * the Agent emits one, so in practice WebKit stays on the still.
 */
export function clipCopyPlayback(userAgent: string, mediaType: string | null | undefined): ClipCopyPlayback {
  const webKitOnly = clipCopyWebKitOnly(userAgent);
  switch (clipCopyProxyFormat(mediaType)) {
    case 'vp9-alpha-webm': return webKitOnly ? 'still' : 'native-video';
    case 'hevc-alpha-mov': return webKitOnly ? 'native-video' : 'still';
    default: return webKitOnly ? 'still' : 'native-video';
  }
}

/**
 * The object the Stage actually plays for one copy: the alpha proxy, or CR-5's middle contact-sheet
 * still where the browser was not proved for that proxy. The Stage keys both the media element and
 * the decoded size that element reports on this object, so a carried copy keeps its label while its
 * object is unchanged and a replacement never wears the size of the copy it displaced.
 */
export function clipCopyPlaybackObject(
  copy: NonNullable<ClipCopyResult['copy']>,
  playback: ClipCopyPlayback,
): string {
  return playback === 'still' ? copy.outputs.contact_sheet.object_id : copy.outputs.clip_copy.object_id;
}

/** The actual decoded pixel size of a copy, as the media element that played it reports. */
export type ClipCopyDimensions = { width: number; height: number };

const decodedExtent = (value: number | undefined): number | null => (
  typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : null
);

/**
 * The copy's real decoded dimensions, read from the media element that decoded it. A preview copy is
 * the half-resolution proxy EA-2f renders, so the Stage shows what actually decoded rather than the
 * composition's nominal resolution. A video reports `videoWidth`/`videoHeight`; the middle still
 * reports `naturalWidth`/`naturalHeight`. Null until the element has decoded a real size.
 */
export function clipCopyDecodedDimensions(
  media: { videoWidth?: number; videoHeight?: number; naturalWidth?: number; naturalHeight?: number } | null | undefined,
): ClipCopyDimensions | null {
  if (!media) return null;
  const width = decodedExtent(media.videoWidth) ?? decodedExtent(media.naturalWidth);
  const height = decodedExtent(media.videoHeight) ?? decodedExtent(media.naturalHeight);
  return width === null || height === null ? null : { width, height };
}

/**
 * The caption the Stage shows for the copy it plays: the copy's actual decoded dimensions, marked as
 * a preview so a lower-resolution proxy is never read as the delivery resolution. Null until the
 * media has decoded a real size.
 */
export function clipCopyPreviewCaption(
  dimensions: ClipCopyDimensions | null | undefined,
  quality: ClipCopyQuality = CLIP_PREVIEW_QUALITY,
): string | null {
  if (!dimensions || decodedExtent(dimensions.width) === null || decodedExtent(dimensions.height) === null) return null;
  const size = `${Math.round(dimensions.width)}×${Math.round(dimensions.height)}`;
  return quality === 'preview' ? `Preview ${size}` : `Full quality ${size}`;
}

export interface ClipCopyClient {
  lookup(selection: ClipCopySelection, key: string, signal: AbortSignal): Promise<ClipCopyResult>;
  render(selection: ClipCopySelection, key: string, signal: AbortSignal): Promise<ClipCopyResult>;
  objectUrl(objectId: string): string;
}

const record = (value: unknown): value is Record<string, unknown> => (
  value !== null && typeof value === 'object' && !Array.isArray(value)
);
const nonempty = (value: unknown): value is string => typeof value === 'string' && value.trim().length > 0;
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

export function clipCopySelection(
  config: ResolvedTimelineConfig,
  projectId: string | null | undefined,
  clipId: string,
): ClipCopySelection | null {
  const saved = config.app?.canonicalComposition;
  if (!record(saved) || !projectId || saved.projectId !== projectId || !nonempty(saved.headRevisionId)) return null;
  return { project: projectId, revision: saved.headRevisionId, clip: clipId, quality: CLIP_PREVIEW_QUALITY };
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

export const clipCopyRequestKey = () => `clip-preview-${globalThis.crypto.randomUUID()}`;

/**
 * The last verified copy, carried to another saved revision of the same clip. The server judged it
 * under the revision it was approved for, so a different revision can only show it as stale.
 */
export function clipCopyCarriedForward(result: ClipCopyResult): ClipCopyResult {
  const { copy } = result;
  return copy === null ? result : { ...result, copy: { ...copy, current: false, copy_status: 'stale' } };
}

export function clipCopyFailure(result: ClipCopyResult): string | null {
  if (!['failed', 'cancelled', 'cancel_requested'].includes(result.task.state)) return null;
  const detail = result.task.result;
  const error = record(detail) && record(detail.error) ? detail.error : detail;
  return record(error) && nonempty(error.message) ? error.message
    : result.task.state === 'failed' ? 'Clip render failed. Try rendering again.' : 'Clip render cancelled.';
}

/**
 * The copy to show for one saved clip. The status is the server's `copy_status`, consumed as
 * reported: `current` only when the checked render identity equals the bound identity, `stale`
 * for a copy approved under another identity or saved revision, `reopened` for the last approved
 * render when no identity was checked or it belongs to another timeline. A response with no
 * settled copy is `unavailable`.
 */
export function clipCopyView(result: ClipCopyResult): ClipCopyView {
  const { copy } = result;
  if (copy === null) return { status: 'unavailable', quality: null, provenance: null };
  return {
    status: copy.copy_status,
    quality: { type: copy.managed_copy.type, media_type: copy.managed_copy.media_type },
    provenance: copy.managed_copy.copyBinding,
  };
}
