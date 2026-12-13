import { describe, expect, it, vi } from 'vitest';
import { createFakeIndexedDB, resetFakeIndexedDB } from 'fake-indexeddb';
import { RuntimeDataProvider } from '@/integrations/runtime/dataProvider.ts';
import type { RequestBody } from '@/integrations/runtime/generated.ts';
import {
  RUNTIME_SCHEMA_DIGEST,
  RUNTIME_TARGETED_EXECUTION_CAPABILITY,
} from '@/integrations/runtime/contract-metadata.ts';
import { RUNTIME_CLIENT_SCOPES } from '@/integrations/runtime/client.ts';
import { createShotCompositionAdapter } from './shotCompositionAdapter.ts';
import { projectCanonicalComposition } from './shotCompositionProjection.ts';
import { getClipTimelineDuration } from '@/tools/video-editor/lib/config-utils.ts';

vi.stubGlobal('indexedDB', createFakeIndexedDB());

const PROJECT_ID = 'project-001';
const TIMELINE_ID = 'document-primary';
const DIGEST = `sha256:${'a'.repeat(64)}`;
const FPS = 24;

function json(value: unknown): Uint8Array {
  return new TextEncoder().encode(JSON.stringify(value));
}

/**
 * SWN-5 V4 graph at the Runtime boundary: two distinct shot revisions with
 * 3000 ms of content each, occurrence rows of 3000 ms (u1) and 2500 ms (u2),
 * u2 carrying occurrence gain 0.5, plus a standalone parent score clip.
 */
function v4RuntimeState() {
  const scoreClip = { id: 'score', clipType: 'media', track: 'music', at: 0, from: 0, to: 6, asset: 'score-asset' };
  const makeShot = (label: 'u1' | 'u2') => ({
    revision_id: `rev-${label}`,
    project_id: PROJECT_ID,
    shot_id: `shot-${label}`,
    internal_timeline_revision_id: `timeline-${label}`,
    content_digest: DIGEST,
    payload: {
      assets: [
        { asset_id: 'alpha-image', object_id: 'object-alpha-image', media_type: 'image/png', digest: `sha256:${'2'.repeat(64)}`, scope: { project_id: PROJECT_ID, shot_id: `shot-${label}` }, role: 'source' },
        { asset_id: 'alpha-audio', object_id: 'object-alpha-audio', media_type: 'audio/wav', digest: `sha256:${'3'.repeat(64)}`, scope: { project_id: PROJECT_ID, shot_id: `shot-${label}` }, role: 'source' },
      ],
      generation_inputs: [],
      timing: { duration_ms: 3000 },
      dependencies: [],
      provenance: {},
    },
    created_at: '2026-09-19T00:00:00Z',
  });
  const makeInternal = (label: 'u1' | 'u2') => ({
    revision_id: `timeline-${label}`,
    project_id: PROJECT_ID,
    timeline_id: TIMELINE_ID,
    content_digest: DIGEST,
    payload: {
      output: { resolution: '1920x1080', fps: FPS, file: 'output.mp4' },
      tracks: [{ id: 'video', kind: 'visual' }, { id: 'audio', kind: 'audio' }],
      clips: [
        { id: 'alpha-video', clip_type: 'media', track: 'video', at_ms: 0, duration_ms: 3000, asset_id: 'alpha-image' },
        { id: 'alpha-audio', clip_type: 'media', track: 'audio', at_ms: 0, duration_ms: 3000, asset_id: 'alpha-audio' },
      ],
    },
    created_at: '2026-09-19T00:00:00Z',
  });
  const occurrenceRow = (id: string, label: string, atMs: number, durationMs: number, gain: number) => ({
    occurrence_id: id,
    shot_id: `shot-${label}`,
    shot_revision_id: `rev-${label}`,
    placement: { start_ms: atMs },
    source_offset: 0,
    duration_ms: durationMs,
    speed: 1,
    track: 'video',
    transform: {},
    gain,
    mute: false,
    provenance: {},
  });
  const parent = {
    revision_id: 'timeline-rev-2',
    project_id: PROJECT_ID,
    timeline_id: TIMELINE_ID,
    content_digest: DIGEST,
    payload: {
      config: {
        output: { resolution: '1920x1080', fps: FPS, file: 'output.mp4' },
        tracks: [
          { id: 'video', kind: 'visual', label: 'Video' },
          { id: 'music', kind: 'audio', label: 'Music' },
        ],
        clips: [scoreClip],
      },
      registry: {},
      clips: [scoreClip],
      occurrences: [
        occurrenceRow('u1', 'u1', 0, 3000, 1),
        occurrenceRow('u2', 'u2', 3000, 2500, 0.5),
      ],
    },
    created_at: '2026-09-19T00:00:00Z',
  };
  return {
    parent,
    shots: new Map([[`shot-u1\u0000rev-u1`, makeShot('u1')], [`shot-u2\u0000rev-u2`, makeShot('u2')]]),
    internals: new Map([['timeline-u1', makeInternal('u1')], ['timeline-u2', makeInternal('u2')]]),
  };
}

/** Store-keeping Runtime transport: published payloads are what reloads read. */
function storeTransport(state: ReturnType<typeof v4RuntimeState>) {
  const parents = new Map<string, Record<string, unknown>>([[state.parent.revision_id, state.parent]]);
  const shots = new Map<string, Record<string, unknown>>(state.shots);
  const internals = new Map<string, Record<string, unknown>>(state.internals);
  let head: string | null = state.parent.revision_id;
  const transport = async (method: string, path: string, headers: Record<string, string>, body?: RequestBody) => {
    const parsedBody = body
      ? JSON.parse(body instanceof Blob ? await body.text() : new TextDecoder().decode(body)) as Record<string, unknown>
      : undefined;
    if (path === '/v1/health') return { status: 200, headers: {}, body: json({ status: 'ok', protocol: 'workspace.v1', schema_digest: RUNTIME_SCHEMA_DIGEST, runtime_epoch: 1, runtime_instance_id: 'rt' }) };
    if (path === '/v1/handshake') return { status: 200, headers: {}, body: json({ protocol: 'workspace.v1', schema_digest: RUNTIME_SCHEMA_DIGEST, session_id: 's', actor_id: 'a', realm_id: 'realm', scopes: [...RUNTIME_CLIENT_SCOPES], capabilities: [RUNTIME_TARGETED_EXECUTION_CAPABILITY] }) };
    if (path === '/v1/realm') return { status: 200, headers: {}, body: json({ realm_id: 'realm', display_name: 'fixture', version: 1, created_at: '2026-09-19T00:00:00Z' }) };
    if (method === 'POST' && path === `/v1/projects/${PROJECT_ID}/timelines/${TIMELINE_ID}/inspect`) {
      return { status: 200, headers: {}, body: json({
        schema: 'runtime.timeline.declared_inputs/v1', evidence_kind: 'declared_inputs', render_requested: false,
        representation: 'canonical_head', authority: 'runtime_parent_composition',
        project_id: PROJECT_ID, timeline_id: TIMELINE_ID, revision_id: head, head_revision_id: head,
        is_current_head: true, parent_content_digest: DIGEST, head_content_digest: DIGEST,
        snapshot_digest: 'sha256:fixture', selectors: {}, selection_status: 'selected',
        target_count: 2, occurrence_count: 2, parent_clip_count: 1, parent_clip_target_count: 0,
        selected_clip_count: 0, selected: [], selected_parent_clips: [], next_cursor: null,
      }) };
    }
    const parentId = path.match(/\/composition-revisions\/([^/]+)$/)?.[1];
    if (parentId && parents.has(parentId)) return { status: 200, headers: {}, body: json(parents.get(parentId)) };
    if (path.startsWith(`/v1/projects/${PROJECT_ID}/shots/`) && path.includes('/revisions/')) {
      const [, shotId, revisionId] = path.match(/\/shots\/([^/]+)\/revisions\/([^/]+)$/) ?? [];
      return { status: 200, headers: {}, body: json(shots.get(`${shotId}\u0000${revisionId}`)) };
    }
    if (path.startsWith(`/v1/projects/${PROJECT_ID}/timelines/${TIMELINE_ID}/revisions/`)) {
      const revisionId = path.split('/').pop() ?? '';
      return { status: 200, headers: {}, body: json(internals.get(revisionId)) };
    }
    if (method === 'POST' && path === `/v1/projects/${PROJECT_ID}/timelines/${TIMELINE_ID}/composition-revisions`) {
      const parentRevisionId = String(parsedBody?.parent_revision_id);
      const parentComposition = parsedBody?.parent_composition as Record<string, unknown>;
      parents.set(parentRevisionId, {
        revision_id: parentRevisionId, project_id: PROJECT_ID, timeline_id: TIMELINE_ID, content_digest: DIGEST,
        payload: { config: parentComposition.config, registry: parentComposition.registry, clips: parentComposition.clips, occurrences: parentComposition.occurrences },
        created_at: '2026-09-19T00:00:00Z',
      });
      for (const raw of parsedBody?.shot_revisions as Array<Record<string, unknown>>) {
        shots.set(`${String(raw.shot_id)}\u0000${String(raw.revision_id)}`, {
          revision_id: raw.revision_id, project_id: PROJECT_ID, shot_id: raw.shot_id,
          internal_timeline_revision_id: raw.internal_timeline_revision_id, content_digest: DIGEST,
          payload: raw.payload, created_at: '2026-09-19T00:00:00Z',
        });
      }
      for (const raw of parsedBody?.internal_timeline_revisions as Array<Record<string, unknown>>) {
        internals.set(String(raw.revision_id), {
          revision_id: raw.revision_id, project_id: PROJECT_ID, timeline_id: TIMELINE_ID, content_digest: DIGEST,
          payload: raw.payload, created_at: '2026-09-19T00:00:00Z',
        });
      }
      head = parentRevisionId;
      return { status: 200, headers: {}, body: json({
        data: { revision_id: parentRevisionId },
        receipt: {
          receipt_id: 'r1', command_kind: 'parent_composition.publish', idempotency_key: headers['Idempotency-Key'],
          request_hash: 'h', project_id: PROJECT_ID, project_seq: [1, 1], event_ids: ['e1'],
          result: { dependency_manifest: { shots: [{ shot_id: 'shot-u1', revision_id: 'rev-u1', internal_timeline_revision_id: 'timeline-u1', content_digest: DIGEST }, { shot_id: 'shot-u2', revision_id: 'rev-u2', internal_timeline_revision_id: 'timeline-u2', content_digest: DIGEST }], media: [] }, content_digests: {} },
          created_at: '2026-09-19T00:00:00Z',
        },
      }) };
    }
    throw new Error(`unexpected ${method} ${path}`);
  };
  return { transport };
}

function framesOf(
  projection: ReturnType<typeof projectCanonicalComposition>,
  id: string,
): [number, number] {
  const clip = projection.config.clips.find((candidate) => candidate.id === id)!;
  return [Math.round(clip.at * FPS), Math.round((clip.at + getClipTimelineDuration(clip)) * FPS)];
}

describe('SWN-6 V4 audio round trip through RuntimeDataProvider', () => {
  it('keeps u2 audio ending at frame 132 after load, publish, reload and project', async () => {
    resetFakeIndexedDB();
    const { transport } = storeTransport(v4RuntimeState());
    const provider = new RuntimeDataProvider({ projectId: PROJECT_ID, transport });
    const adapter = createShotCompositionAdapter(provider.shotComposition);

    const loaded = await adapter.load({ projectId: PROJECT_ID, parentDocumentId: TIMELINE_ID });
    const before = projectCanonicalComposition(loaded);
    expect(framesOf(before, 'u1:alpha-audio')).toEqual([0, 72]);
    expect(framesOf(before, 'u2:alpha-audio')).toEqual([72, 132]);
    expect(before.config.clips.find((clip) => clip.id === 'u2:alpha-audio')?.volume).toBe(0.5);

    await adapter.publish({
      projectId: PROJECT_ID,
      parentDocumentId: TIMELINE_ID,
      expectedHeadRevisionId: loaded.headRevisionId,
      graph: loaded.contract,
    });

    const reloaded = await createShotCompositionAdapter(
      new RuntimeDataProvider({ projectId: PROJECT_ID, transport }).shotComposition,
    ).load({ projectId: PROJECT_ID, parentDocumentId: TIMELINE_ID });
    const after = projectCanonicalComposition(reloaded);

    expect(framesOf(after, 'u2:alpha-audio')).toEqual([72, 132]);
    expect(after.config.clips.find((clip) => clip.id === 'u2:alpha-audio')).toMatchObject({ volume: 0.5 });
    expect(after.config.clips.filter((clip) => clip.id.startsWith('u1:')))
      .toEqual(before.config.clips.filter((clip) => clip.id.startsWith('u1:')));
    expect(after.config.clips.find((clip) => clip.id === 'score'))
      .toEqual(before.config.clips.find((clip) => clip.id === 'score'));
    expect(after.config.tracks.map((track) => track.id)).toEqual(before.config.tracks.map((track) => track.id));
  });
});
