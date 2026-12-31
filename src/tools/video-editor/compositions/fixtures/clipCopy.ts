import type { ManagedOutput, Task } from '@/integrations/runtime/generated.ts';
import { CLIP_COPY_CONTRACT, type ClipCopyResult, type ClipCopyStatus, type DeclaredClipCopy } from '../../lib/clipCopyClient.ts';

/** The digest of the Agent's pinned approved-copy bytes (`approved-clip-copy`). */
export const CLIP_COPY_DIGEST = 'sha256:c002fca6817cb46c11dd7f2803aef57fea3a8436a9e3debac2313d4ecb038ab3';
export const CLIP_COPY_IDENTITY = 'a'.repeat(64);

/** The two alpha proxy formats Plan 125 EA-3b locks: VP9 alpha in WebM, which Chromium and
 *  Firefox decode, and HEVC alpha in MOV, which only Safari decodes. Each candidate carries its
 *  declared media type and the object id the witness page serves it under, so one page can be
 *  pointed at either format against the same underlay.
 *
 *  The media types are repeated here only because this branch is cut from `release/19/plan-125`,
 *  which predates EA-2h's production table `CLIP_COPY_PROXY_MEDIA_TYPES` in `lib/clipCopyClient.ts`.
 *  Once EA-2h lands, take them from there and leave only the encoded-file names to the fixture. */
export const CLIP_COPY_FORMATS = {
  webm: { media_type: 'video/webm', object_id: 'copy.webm' },
  mov: { media_type: 'video/quicktime', object_id: 'copy.mov' },
} as const;
export type ClipCopyFormat = keyof typeof CLIP_COPY_FORMATS;

/** The payload the Agent's `declare_clip_copy` emits, in the shape the Agent tests pin. */
export function declaredClipCopyFixture(options: {
  identity?: string;
  revision?: string;
  clip?: string;
  digest?: string;
  format?: ClipCopyFormat;
} = {}): DeclaredClipCopy {
  const digest = options.digest ?? CLIP_COPY_DIGEST;
  return {
    media_id: digest, type: 'video', media_type: CLIP_COPY_FORMATS[options.format ?? 'webm'].media_type,
    managedCopy: { digest, entry: `media/${digest.slice('sha256:'.length)}` },
    copyBinding: {
      contract: CLIP_COPY_CONTRACT, identity: options.identity ?? CLIP_COPY_IDENTITY,
      timeline: 'timeline', revision: options.revision ?? 'revision-1', clip: options.clip ?? 'clip',
      copy: digest, task_id: 'copy-task', attempt_id: 'attempt',
    },
  };
}

export const clipCopyFixtureResult = (options: {
  current?: boolean;
  copy?: boolean;
  phase?: ClipCopyResult['phase'];
  state?: Task['state'];
  revision?: string;
  clip?: string;
  error?: string;
  status?: ClipCopyStatus;
  identity?: string;
  declared?: DeclaredClipCopy;
  format?: ClipCopyFormat;
} = {}): ClipCopyResult => {
  const format = CLIP_COPY_FORMATS[options.format ?? 'webm'];
  const task = {
    task_id: 'copy-task', run_id: 'run', project_id: 'project', state: options.state ?? 'succeeded',
    version: 1, capability_id: 'rendering.clip_copy', capability_digest: 'digest', idempotency_key: 'key',
    created_at: '2026-12-08T00:00:00Z', updated_at: '2026-12-08T00:00:00Z', attempt_id: 'attempt',
    runtime_epoch: 1, input_object_ids: [], spec: {}, result: options.error ? { message: options.error } : null,
  } satisfies Task;
  const output = (name: string, mediaType: string): ManagedOutput => ({
    association_id: name, project_id: 'project', run_id: 'run', task_id: task.task_id, attempt_id: 'attempt',
    output_port: name, group_key: '', variant_key: '', selector: { group_key: '', variant_key: '' },
    object_id: name, digest: 'digest', manifest_ref: null, size: 1, filename: name, media_type: mediaType,
    ordinal: 0, role: 'result', producer: {}, provenance: {}, durability: 'durable', state: 'available',
    version: 1, lifecycle: {},
  });
  return {
    project_id: 'project', timeline_id: 'timeline', revision_id: options.revision ?? 'revision-1',
    clip: options.clip ?? 'clip', phase: options.phase ?? 'complete', task,
    copy: options.copy === false ? null : {
      task_id: task.task_id, attempt_id: 'attempt', current: options.current ?? true,
      render_identity: options.identity ?? CLIP_COPY_IDENTITY,
      copy_status: options.status ?? (options.current === false ? 'stale' : 'current'),
      managed_copy: options.declared
        ?? declaredClipCopyFixture({ identity: options.identity, revision: options.revision, clip: options.clip, format: options.format }),
      outputs: { clip_copy: output(format.object_id, format.media_type), contact_sheet: output('sheet.png', 'image/png') },
    },
  };
};
