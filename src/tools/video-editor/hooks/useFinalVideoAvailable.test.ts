import { describe, expect, it } from 'vitest';
import type {
  ManagedOutput,
  Task as RuntimeTask,
  Transport,
} from '@/integrations/runtime/generated.ts';
import { RUNTIME_CLIENT_SCOPES, AstridRuntimeClient } from '@/integrations/runtime/client.ts';
import {
  RUNTIME_SCHEMA_DIGEST,
  RUNTIME_TARGETED_EXECUTION_CAPABILITY,
} from '@/integrations/runtime/contract-metadata.ts';
import {
  formatManagedOutputExportReceipt,
  getManagedOutputExportExpectedIdentity,
  readRuntimeFinalVideos,
} from './useFinalVideoAvailable.ts';
import fixture from '@/tools/video-editor/data/shotComposition.fixture.json';
import { createShotCompositionAdapter } from '@/tools/video-editor/data/shotCompositionAdapter.ts';

const PROJECT_ID = 'project-retained-output';
const TASK_ID = 'task-retained-output';
const TIMELINE_ID = 'timeline-retained-output';
const OBJECT_ID = `sha256:${'a'.repeat(64)}`;
const ASSOCIATION_ID = 'managed-output-retained-output';

// The vendored client binds `GET /v1/tasks/<id>` and the project task list to the verified session authority.
const EXPECTED_AUTHORITY_QUERY = `expected_authority=${encodeURIComponent(JSON.stringify({
  actor_id: 'astrid-product-connector',
  realm_id: 'realm-retained-output',
  runtime_instance_id: 'runtime-instance-retained-output',
  runtime_session_id: 'runtime-session-retained-output',
}))}`;

function json(value: unknown): Uint8Array {
  return new TextEncoder().encode(JSON.stringify(value));
}

function task(): RuntimeTask {
  return {
    task_id: TASK_ID,
    run_id: 'run-retained-output',
    project_id: PROJECT_ID,
    state: 'succeeded',
    version: 2,
    capability_id: 'rendering.render',
    capability_digest: `sha256:${'b'.repeat(64)}`,
    idempotency_key: 'astrid.render:retained-output',
    created_at: '2026-09-13T00:00:00Z',
    updated_at: '2026-09-13T00:01:00Z',
    attempt_id: 'attempt-retained-output',
    runtime_epoch: 4,
    input_object_ids: [`sha256:${'c'.repeat(64)}`],
    spec: {
      capability_digest: `sha256:${'b'.repeat(64)}`,
      input_object_ids: [`sha256:${'c'.repeat(64)}`],
      schema_version: '1',
      spec: {
        capability_id: 'rendering.render',
        inputs: {
          selector: 'rendering.remotion',
          timeline_ref: TIMELINE_ID,
        },
        kind: 'executor',
        outputs: {},
      },
      storage_estimate: { scratch_bytes: 280879191, output_bytes: 11183776 },
    },
    result: null,
  };
}

function managedOutput(): ManagedOutput {
  return {
    association_id: ASSOCIATION_ID,
    project_id: PROJECT_ID,
    run_id: 'run-retained-output',
    task_id: TASK_ID,
    attempt_id: 'attempt-retained-output',
    output_port: 'video',
    group_key: 'default',
    variant_key: '0',
    selector: { group_key: 'default', variant_key: '0' },
    object_id: OBJECT_ID,
    digest: OBJECT_ID,
    manifest_ref: null,
    size: 133738,
    filename: 'retained-output.mp4',
    media_type: 'video/mp4',
    ordinal: 0,
    role: 'output',
    producer: { capability_id: 'rendering.render' },
    provenance: {
      task_id: TASK_ID,
      attempt_id: 'attempt-retained-output',
      executor_id: 'astrid-pack-host',
      runtime_epoch: 4,
    },
    durability: 'durable',
    state: 'available',
    version: 1,
    lifecycle: { state: 'available', version: 1 },
  };
}

describe('Runtime final-video hydration boundary', () => {
  it('uses canonical task and managed-output routes for retained video identity', async () => {
    const retainedTask = task();
    const retainedOutput = managedOutput();
    const requests: string[] = [];
    const transport: Transport = async (method, path) => {
      requests.push(`${method} ${path}`);
      if (path === '/v1/health') {
        return { status: 200, headers: {}, body: json({ status: 'ok', protocol: 'workspace.v1', schema_digest: RUNTIME_SCHEMA_DIGEST, runtime_epoch: 4, runtime_instance_id: 'runtime-instance-retained-output', runtime_session_id: 'runtime-session-retained-output' }) };
      }
      if (path === '/v1/handshake') {
        return { status: 200, headers: {}, body: json({ protocol: 'workspace.v1', schema_digest: RUNTIME_SCHEMA_DIGEST, session_id: 'session-retained-output', actor_id: 'astrid-product-connector', realm_id: 'realm-retained-output', scopes: [...RUNTIME_CLIENT_SCOPES], capabilities: [RUNTIME_TARGETED_EXECUTION_CAPABILITY] }) };
      }
      if (path === '/v1/realm') {
        return { status: 200, headers: {}, body: json({ realm_id: 'realm-retained-output', display_name: 'Retained output fixture', version: 1, created_at: '2026-09-13T00:00:00Z' }) };
      }
      if (path === `/v1/projects/${PROJECT_ID}/tasks?limit=200&${EXPECTED_AUTHORITY_QUERY}`) {
        return { status: 200, headers: {}, body: json({ items: [retainedTask], next_cursor: null }) };
      }
      if (path === `/v1/tasks/${TASK_ID}?${EXPECTED_AUTHORITY_QUERY}`) {
        return { status: 200, headers: {}, body: json(retainedTask) };
      }
      if (path === `/v1/tasks/${TASK_ID}/managed-outputs?limit=50`) {
        return { status: 200, headers: {}, body: json({ items: [retainedOutput], next_cursor: null }) };
      }
      throw new Error(`unexpected ${method} ${path}`);
    };

    const client = new AstridRuntimeClient({ baseUrl: '/api/runtime', token: 'fixture-token', transport });
    const videos = await readRuntimeFinalVideos(client, PROJECT_ID);

    expect(videos.get(TIMELINE_ID)).toEqual({
      id: OBJECT_ID,
      location: `/api/runtime/v1/objects/${encodeURIComponent(OBJECT_ID)}`,
      thumbnailUrl: null,
      variantFetchGenerationId: null,
      managedOutput: retainedOutput,
    });
    expect(requests).toEqual([
      'GET /v1/health',
      'POST /v1/handshake',
      'GET /v1/realm',
      // The vendored client re-reads health to fence the instance before each authority-bound read.
      'GET /v1/health',
      `GET /v1/projects/${PROJECT_ID}/tasks?limit=200&${EXPECTED_AUTHORITY_QUERY}`,
      'GET /v1/health',
      `GET /v1/tasks/${TASK_ID}?${EXPECTED_AUTHORITY_QUERY}`,
      `GET /v1/tasks/${TASK_ID}/managed-outputs?limit=50`,
    ]);
  });

  it('builds the Runtime-allow-listed export identity and truthful receipt status', () => {
    const output = managedOutput();
    expect(getManagedOutputExportExpectedIdentity(output)).toEqual({
      project_id: PROJECT_ID,
      run_id: 'run-retained-output',
      task_id: TASK_ID,
      attempt_id: 'attempt-retained-output',
      association_id: ASSOCIATION_ID,
      output_port: 'video',
      role: 'output',
      object_id: OBJECT_ID,
      digest: OBJECT_ID,
      size: 133738,
      filename: 'retained-output.mp4',
      media_type: 'video/mp4',
      executor_id: 'astrid-pack-host',
      runtime_epoch: 4,
    });
    expect(formatManagedOutputExportReceipt({
      export_id: 'export-retained-output',
      association_id: ASSOCIATION_ID,
      project_id: PROJECT_ID,
      run_id: 'run-retained-output',
      task_id: TASK_ID,
      attempt_id: 'attempt-retained-output',
      executor_id: 'astrid-pack-host',
      lease_id: 'lease-retained-output',
      fence: 3,
      runtime_epoch: 4,
      output_port: 'video',
      role: 'output',
      object_id: OBJECT_ID,
      digest: OBJECT_ID,
      size: 133738,
      filename: 'retained-output.mp4',
      media_type: 'video/mp4',
      producer: { capability_id: 'rendering.render' },
      destination: { root: '/runtime/export-root', filename: 'retained-output.mp4' },
      source_provenance: { task_id: TASK_ID, attempt_id: 'attempt-retained-output' },
      exported_at: '2026-09-13T00:02:00Z',
    })).toBe(
      `export_id=export-retained-output · association_id=${ASSOCIATION_ID} · object_id=${OBJECT_ID} · digest=${OBJECT_ID} · bytes=133738 · filename=retained-output.mp4 · runtime_epoch=4`,
    );
  });

  it('projects Runtime managed output by occurrence identity and drops ambiguous linked output', async () => {
    const composition = createShotCompositionAdapter({ load: async () => fixture }).prepare(fixture);
    const canonicalTask = {
      ...task(),
      project_id: 'project-001',
      spec: {
        spec: {
          family: 'rendering.render',
          params: { timeline_ref: 'document-primary', occurrence_id: 'occ-2' },
        },
      },
    } as RuntimeTask;
    const canonicalOutput = {
      ...managedOutput(),
      project_id: 'project-001',
      provenance: { occurrence_id: 'occ-2', output_identity: composition.occurrences[1]!.outputIdentity },
    };
    const client = {
      listProjectTasks: async () => ({ items: [canonicalTask], next_cursor: null }),
      getTask: async () => canonicalTask,
      listManagedOutputs: async () => ({ items: [canonicalOutput], next_cursor: null }),
      objectContentUrl: (objectId: string) => `object:${objectId}`,
    } as unknown as Parameters<typeof readRuntimeFinalVideos>[0];

    const videos = await readRuntimeFinalVideos(client, 'project-001', undefined, composition);
    expect(videos.get('occ-2')).toMatchObject({
      id: OBJECT_ID,
      canonicalOccurrenceId: 'occ-2',
      canonicalOutputIdentity: composition.occurrences[1]!.outputIdentity,
    });
    expect(videos.has('shot-alpha')).toBe(false);
    expect(videos.has('occ-1')).toBe(false);
  });
});
