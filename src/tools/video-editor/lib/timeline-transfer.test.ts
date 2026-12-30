import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createHash } from 'node:crypto';
import React from 'react';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { classifyPairedRoute } from '../../../../config/vite/pairedRoutePolicy.ts';
import { readStoredZip, writeStoredZip } from './timeline-transfer-zip.ts';
import { backupShareChoice, deriveShareSelection, exportTimelineArchive, importTimelineArchive, initialShareChoice, shareChoiceDocumentIds, shareChoiceEntries, shareSelectionFingerprint, uniqueTimelineName, type ShareSelectionChoice, type ShareSelectionSummary } from './timeline-transfer.ts';

const download = vi.hoisted(() => vi.fn());
vi.mock('@/shared/runtime/browserDownloadRuntime.ts', () => ({ downloadBlobAsFile: download }));
beforeEach(() => download.mockClear());

// SHA-256 of the 12-byte "media-stream" payload the export tests serve.
const mediaSha = 'dd78e962e96c55a0ca2a1f16bfcda82991de1f31b699c3839cf8d1121fce18c8';
// SHA-256 of the 18-byte "tiny media payload" the import archives carry.
const importSha = '1259712effce7c4944e9b98ffea25d90f722a1acc85b2eb714f1f2c572b9dbe7';
const artifactDigest = 'sha256:' + 'a'.repeat(64);

function preparedJson(media = true) {
  return { timeline_id: 'prepared-id', publication: { dependency_manifest: { media: media ? [{ media_id: `sha256:${importSha}` }] : [] }, shot_revisions: [] }, transcripts: [], text_bindings: [] };
}

async function archiveBlob(media = true, extraEntries: Array<{ name: string; value: string }> = [], mediaType = 'video/mp4', transcript?: { name: string; value: string }): Promise<Blob> {
  const mediaBytes = new TextEncoder().encode('tiny media payload');
  const manifest = {
    format: 'astrid.timeline/1', name: 'Imported Cut', elements: [],
    media: media ? [{ sha256: importSha, size: mediaBytes.byteLength, media_type: mediaType, original_name: 'clip.mp4' }] : [],
    transcripts: transcript ? [transcript.name] : [],
  };
  const values = [
    { name: 'manifest.json', value: JSON.stringify(manifest) },
    { name: 'timeline.json', value: JSON.stringify({ project_id: 'source-project', timeline_id: 'source-timeline' }) },
    ...(media ? [{ name: `media/${importSha}`, value: 'tiny media payload' }] : []),
    ...(transcript ? [transcript] : []),
    ...extraEntries,
  ];
  const chunks: Uint8Array[] = [];
  await writeStoredZip(values.map(({ name, value }) => {
    const bytes = new TextEncoder().encode(value);
    return { name, size: bytes.length, stream: () => new ReadableStream({ start(c) { c.enqueue(bytes); c.close(); } }) };
  }), new WritableStream({ write(chunk) { chunks.push(chunk.slice()); } }));
  return new Blob(chunks);
}

function fakeClient(options: { checkFails?: boolean; existingMedia?: boolean; missing?: string[]; different?: string[] } = {}) {
  const admissions: Array<Record<string, unknown>> = [];
  const admissionKeys: string[] = [];
  const uploads: Array<{ digest: string; blob: Blob; url: string; mediaType: string; expectedDigest: string; idempotencyKey: string }> = [];
  const commits: unknown[] = [];
  const commitKeys: string[] = [];
  const client = {
    listCapabilities: vi.fn(async () => ({ items: [{ capability_id: 'rendering.timeline_prepare_import', definition_digest: 'sha256:capability', status: 'ready', estimated_scratch_bytes: 10, estimated_output_bytes: 20 }], next_cursor: null })),
    admitTask: vi.fn(async (input: Record<string, unknown>, idempotencyKey: string) => {
      admissions.push(input);
      admissionKeys.push(idempotencyKey);
      const params = ((input.spec as { inputs: Record<string, unknown> }).inputs);
      const fail = params.check_only === true && options.checkFails;
      const taskId = params.check_only === true ? 'check-task' : 'prepare-task';
      return { task_id: taskId, state: fail ? 'failed' : 'succeeded', result: fail ? { error: { message: 'stale pin: am-callout' } } : null };
    }),
    getTask: vi.fn(async () => { throw new Error('completed tasks must not be polled'); }),
    listManagedOutputs: vi.fn(async (taskId: string) => {
      if (taskId === 'check-task' && options.checkFails) return { items: [], next_cursor: null };
      const port = taskId === 'check-task' ? 'result' : 'prepared';
      return { items: [{ output_port: port, digest: artifactDigest }], next_cursor: null };
    }),
    ingestProjectObject: vi.fn(async (_project: string, _body: Blob) => ({ object_id: `sha256:${'c'.repeat(64)}` })),
    listProjectObjects: vi.fn(async () => ({ items: [{ object_id: `sha256:${importSha}`, digest: `sha256:${importSha}`, relation: options.existingMedia ? 'managed' : 'available' }], next_cursor: null })),
    importTimeline: vi.fn(async (_project: string, prepared: Record<string, unknown>, idempotencyKey: string) => {
      commits.push(prepared);
      commitKeys.push(idempotencyKey);
      return { timeline_id: 'new-timeline', name: 'Imported Cut', transcript_conflicts: [{ media_id: 'sha256:conflict', message: 'kept project version' }] };
    }),
  };
  return { client, admissions, admissionKeys, uploads, commits, commitKeys };
}

function xhrFactory(uploaded: Array<{ digest: string; blob: Blob; url: string; mediaType: string; expectedDigest: string; idempotencyKey: string }>) {
  return () => {
    const headers: Record<string, string> = {};
    const xhr = {
      upload: {} as XMLHttpRequestUpload,
      status: 201,
      open: vi.fn((_method: string, url: string) => { xhr.url = url; }),
      setRequestHeader: vi.fn((key: string, value: string) => { headers[key] = value; }),
      send: vi.fn((blob: Blob) => {
        uploaded.push({ digest: headers['X-Expected-Digest']!, expectedDigest: headers['X-Expected-Digest']!, blob, url: xhr.url, mediaType: headers['Content-Type']!, idempotencyKey: headers['Idempotency-Key']! });
        xhr.onload?.(new ProgressEvent('load'));
      }),
      onerror: null as ((event: ProgressEvent) => void) | null,
      onabort: null as ((event: ProgressEvent) => void) | null,
      onload: null as ((event: ProgressEvent) => void) | null,
      url: '',
    } as unknown as XMLHttpRequest;
    return xhr;
  };
}

function actionFetch(json: unknown) {
  return vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    expect(String(input)).toContain('/v1/objects/');
    expect(init?.credentials).toBe('omit');
    const body = JSON.stringify(json);
    return new Response(body, { status: 200, headers: { 'Content-Type': 'application/json', 'Content-Length': String(new TextEncoder().encode(body).length) } });
  }) as typeof fetch;
}

afterEach(() => {
  delete (globalThis as typeof globalThis & { showSaveFilePicker?: unknown }).showSaveFilePicker;
});

describe('timeline transfer workflows', () => {
  it('discovers default Runtime actions through the paired Astrid catalog route', async () => {
    const paths: string[] = [];
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
      const url = new URL(input instanceof Request ? input.url : String(input), 'http://localhost');
      paths.push(url.pathname + url.search);
      expect(classifyPairedRoute(url.pathname + url.search, 'GET')?.service).toBe('astrid');
      const body = JSON.stringify({
        items: [{ capability_id: 'rendering.timeline_export_plan', definition_digest: artifactDigest, status: 'ready', required_resource_keys: [], estimated_scratch_bytes: 0, estimated_output_bytes: 0 }],
        next_cursor: null,
      });
      return new Response(body, { status: 200, headers: { 'Content-Type': 'application/json' } });
    }));
    (globalThis as typeof globalThis & { showSaveFilePicker?: unknown }).showSaveFilePicker = vi.fn(async () => ({ createWritable: async () => new WritableStream<Uint8Array>() }));
    const plan = { manifest: { format: 'astrid.timeline/1', elements: [], media: [], transcripts: [] }, timeline: {}, transcripts: {}, media: [] };
    const client = {
      admitTask: vi.fn(async () => ({ task_id: 'task', state: 'succeeded' })),
      getTask: vi.fn(),
      listManagedOutputs: vi.fn(async () => ({ items: [{ output_port: 'plan', digest: artifactDigest }], next_cursor: null })),
      ingestProjectObject: vi.fn(), listProjectObjects: vi.fn(), importTimeline: vi.fn(),
    };
    await exportTimelineArchive(
      { projectId: 'catalog-route-test', timelineId: 'timeline', timelineName: 'Catalog route', flushPendingSave: async () => undefined },
      { client: client as never, fetchImpl: actionFetch(plan) },
    );
    expect(download).toHaveBeenCalledWith(expect.any(Blob), 'Catalog route.astrid');
    expect((globalThis as typeof globalThis & { showSaveFilePicker?: unknown }).showSaveFilePicker).not.toHaveBeenCalled();
    expect(paths).toEqual(['/api/astrid/v1/capabilities?limit=100']);
    expect(paths.some((path) => path === '/api/runtime/v1/capabilities')).toBe(false);
  });

  it('acquires the save handle in the click call before flushing and streams the returned plan artifact', async () => {
    const writes: Uint8Array[] = [];
    const order: string[] = [];
    const errors: string[] = [];
    (globalThis as typeof globalThis & { showSaveFilePicker?: unknown }).showSaveFilePicker = vi.fn(async () => {
      order.push('picker');
      return { createWritable: async () => new WritableStream({ write(chunk) { writes.push(chunk.slice()); } }) };
    });
    const mediaBytes = new TextEncoder().encode('media-stream');
    const plan = { manifest: { format: 'astrid.timeline/1', name: 'Timeline', media: [{ sha256: mediaSha, size: mediaBytes.length }], elements: [], transcripts: [] }, timeline: { timeline_id: 't' }, transcripts: {}, media: [{ sha256: mediaSha, size: mediaBytes.length, original_name: 'clip.mp4' }] };
    const client = {
      listCapabilities: vi.fn(async () => ({ items: [{ capability_id: 'rendering.timeline_export_plan', definition_digest: 'sha256:cap', status: 'ready', estimated_scratch_bytes: 0, estimated_output_bytes: 1 }], next_cursor: null })),
      admitTask: vi.fn(async (input: Record<string, unknown>) => { order.push('admit'); expect(input.spec).toEqual({ capability_id: 'rendering.timeline_export_plan', kind: 'action', inputs: { project: 'p', timeline: 't' }, outputs: {}, extra_pack_roots: [] }); return { task_id: 'export-task', state: 'succeeded' }; }),
      getTask: vi.fn(),
      listManagedOutputs: vi.fn(async () => ({ items: [{ output_port: 'plan', digest: artifactDigest, size: new TextEncoder().encode(JSON.stringify(plan)).length }], next_cursor: null })),
      ingestProjectObject: vi.fn(), listProjectObjects: vi.fn(), importProjectMedia: vi.fn(), importTimeline: vi.fn(),
    };
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(init?.credentials).toBe('omit');
      return String(input).endsWith(mediaSha)
        ? new Response(mediaBytes)
        : new Response(JSON.stringify(plan), { status: 200 });
    }) as typeof fetch;
    await exportTimelineArchive({ projectId: 'p', timelineId: 't', timelineName: 'Timeline', flushPendingSave: async () => { order.push('flush'); } }, { saveAs: true, client: client as never, fetchImpl, toast: { loading: () => 'x', update: () => undefined, success: () => undefined, warning: () => undefined, error: (message, _id, description) => errors.push(`${message}: ${description}`) } });
    expect(order).toEqual(['picker', 'flush', 'admit']);
    expect(errors).toEqual([]);
    expect(writes.length).toBeGreaterThan(0);
    const archive = new Blob(writes);
    const exported = await readStoredZip(archive);
    expect(exported.map((entry) => entry.name)).toEqual(['manifest.json', 'timeline.json', `media/${mediaSha}`]);
    expect(await exported[2]!.blob.text()).toBe('media-stream');
  });

  it('cancels the live object response when the save destination fails under backpressure', async () => {
    let cancelled = false;
    let pulls = 0;
    let writeCount = 0;
    const bytes = new Uint8Array([1, 2, 3, 4]);
    const plan = { manifest: { format: 'astrid.timeline/1', media: [{ sha256: mediaSha, size: bytes.length }], elements: [], transcripts: [] }, timeline: {}, transcripts: {}, media: [{ sha256: mediaSha, size: bytes.length }] };
    const mediaBody = new ReadableStream<Uint8Array>({
      pull(controller) { pulls += 1; controller.enqueue(bytes); },
      cancel() { cancelled = true; },
    });
    (globalThis as typeof globalThis & { showSaveFilePicker?: unknown }).showSaveFilePicker = vi.fn(async () => ({
      createWritable: async () => new WritableStream<Uint8Array>({ write() { if (++writeCount === 8) throw new Error('disk full'); } }),
    }));
    const client = {
      listCapabilities: vi.fn(async () => ({ items: [{ capability_id: 'rendering.timeline_export_plan', definition_digest: 'sha256:cap', status: 'ready', estimated_scratch_bytes: 0, estimated_output_bytes: 0 }], next_cursor: null })),
      admitTask: vi.fn(async () => ({ task_id: 'export-task', state: 'succeeded' })),
      getTask: vi.fn(),
      listManagedOutputs: vi.fn(async () => ({ items: [{ output_port: 'plan', digest: artifactDigest, size: new TextEncoder().encode(JSON.stringify(plan)).length }], next_cursor: null })),
      ingestProjectObject: vi.fn(), listProjectObjects: vi.fn(), importTimeline: vi.fn(),
    };
    const errors: string[] = [];
    const fetchImpl = vi.fn(async (url: RequestInfo | URL) => String(url).endsWith(mediaSha)
      ? new Response(mediaBody)
      : new Response(JSON.stringify(plan))) as typeof fetch;
    await exportTimelineArchive({ projectId: 'p', timelineId: 't', timelineName: 'T', flushPendingSave: async () => undefined }, {
      saveAs: true, client: client as never, fetchImpl, toast: { loading: () => 'toast', update: () => undefined, success: () => undefined, warning: () => undefined, error: (message, _id, description) => errors.push(`${message}: ${description}`) },
    });
    expect(errors).toContain("Couldn't export T: disk full");
    expect(cancelled).toBe(true);
    expect(pulls).toBeLessThanOrEqual(3);
  });

  function servedMediaPlan(sha = mediaSha, size = 12) {
    return { manifest: { format: 'astrid.timeline/1', media: [{ sha256: sha, size }], elements: [], transcripts: [] }, timeline: {}, transcripts: {}, media: [{ sha256: sha, size }] };
  }

  function streamedMediaClient() {
    return {
      listCapabilities: vi.fn(async () => ({ items: [{ capability_id: 'rendering.timeline_export_plan', definition_digest: 'sha256:cap', status: 'ready', estimated_scratch_bytes: 0, estimated_output_bytes: 1 }], next_cursor: null })),
      admitTask: vi.fn(async () => ({ task_id: 'export-task', state: 'succeeded' })),
      getTask: vi.fn(),
      listManagedOutputs: vi.fn(async () => ({ items: [{ output_port: 'plan', digest: artifactDigest }], next_cursor: null })),
      ingestProjectObject: vi.fn(), listProjectObjects: vi.fn(), importTimeline: vi.fn(),
    };
  }

  function streamedMediaFetch(plan: Record<string, unknown>, sha: string, chunks: Uint8Array[]) {
    return vi.fn(async (input: RequestInfo | URL) => String(input).endsWith(sha)
      ? new Response(new ReadableStream<Uint8Array>({ start(controller) { for (const chunk of chunks) controller.enqueue(chunk); controller.close(); } }))
      : new Response(JSON.stringify(plan))) as typeof fetch;
  }

  const mediaToast = (errors: string[]) => ({ loading: () => 'toast', update: () => undefined, success: () => undefined, warning: () => undefined, error: (_message: string, _id: unknown, description?: string) => errors.push(description ?? '') });

  it('refuses same-size substituted media bytes before downloading', async () => {
    const errors: string[] = [];
    // "substituted!" is 12 bytes, the plan's declared size, with different contents.
    await exportTimelineArchive({ projectId: 'p', timelineId: 't', timelineName: 'T', flushPendingSave: async () => undefined }, {
      client: streamedMediaClient() as never,
      fetchImpl: streamedMediaFetch(servedMediaPlan(), mediaSha, [new TextEncoder().encode('substituted!')]),
      toast: mediaToast(errors),
    });
    expect(errors.join(' ')).toContain('Media object SHA-256 digest did not match its export plan.');
    expect(download).not.toHaveBeenCalled();
  });

  it('aborts the save destination without closing it when streamed media digest differs', async () => {
    let aborted = false;
    let closed = false;
    (globalThis as typeof globalThis & { showSaveFilePicker?: unknown }).showSaveFilePicker = vi.fn(async () => ({
      createWritable: async () => new WritableStream<Uint8Array>({ write() { return undefined; }, abort() { aborted = true; }, close() { closed = true; } }),
    }));
    const errors: string[] = [];
    await exportTimelineArchive({ projectId: 'p', timelineId: 't', timelineName: 'T', flushPendingSave: async () => undefined }, {
      saveAs: true, client: streamedMediaClient() as never,
      fetchImpl: streamedMediaFetch(servedMediaPlan(), mediaSha, [new TextEncoder().encode('substituted!')]),
      toast: mediaToast(errors),
    });
    expect(errors.join(' ')).toContain('Media object SHA-256 digest did not match its export plan.');
    expect(aborted).toBe(true);
    expect(closed).toBe(false);
    expect(download).not.toHaveBeenCalled();
  });

  it('refuses truncated streamed media before downloading', async () => {
    const errors: string[] = [];
    await exportTimelineArchive({ projectId: 'p', timelineId: 't', timelineName: 'T', flushPendingSave: async () => undefined }, {
      client: streamedMediaClient() as never,
      fetchImpl: streamedMediaFetch(servedMediaPlan(), mediaSha, [new TextEncoder().encode('media-')]),
      toast: mediaToast(errors),
    });
    expect(errors.join(' ')).toContain('Media object size did not match its export plan.');
    expect(download).not.toHaveBeenCalled();
  });

  it('verifies streamed media delivered in chunks unaligned to the digest block', async () => {
    const payload = new TextEncoder().encode('streamed-media-'.repeat(14));
    const sha = createHash('sha256').update(payload).digest('hex');
    const plan = servedMediaPlan(sha, payload.byteLength);
    const chunks = [payload.subarray(0, 63), payload.subarray(63, 64), payload.subarray(64, 129), payload.subarray(129)];
    const errors: string[] = [];
    await exportTimelineArchive({ projectId: 'p', timelineId: 't', timelineName: 'T', flushPendingSave: async () => undefined }, {
      client: streamedMediaClient() as never,
      fetchImpl: streamedMediaFetch(plan, sha, chunks),
      toast: mediaToast(errors),
    });
    expect(errors).toEqual([]);
    expect(download).toHaveBeenCalledTimes(1);
    const exported = await readStoredZip(download.mock.calls[0]![0] as Blob);
    expect(await exported.find((entry) => entry.name === `media/${sha}`)!.blob.text()).toBe(new TextDecoder().decode(payload));
  });

  it('does not export after a save failure and applies the named large-archive fallback rule', async () => {
    const picker = vi.fn(async () => ({ createWritable: async () => new WritableStream<Uint8Array>() }));
    (globalThis as typeof globalThis & { showSaveFilePicker?: unknown }).showSaveFilePicker = picker;
    const client = { listCapabilities: vi.fn(), admitTask: vi.fn(), getTask: vi.fn(), listManagedOutputs: vi.fn(), ingestProjectObject: vi.fn(), listProjectObjects: vi.fn(), importProjectMedia: vi.fn(), importTimeline: vi.fn() };
    await exportTimelineArchive({ projectId: 'p', timelineId: 't', timelineName: 'T', flushPendingSave: async () => { throw new Error('save failed'); } }, { client: client as never });
    expect(client.admitTask).not.toHaveBeenCalled();
    expect(picker).not.toHaveBeenCalled();

    delete (globalThis as typeof globalThis & { showSaveFilePicker?: unknown }).showSaveFilePicker;
    const largePlan = { manifest: { format: 'astrid.timeline/1', name: 'Large', elements: [], media: [{ sha256: mediaSha, size: 1024 * 1024 * 1024 }], transcripts: [] }, timeline: {}, transcripts: {}, media: [{ sha256: mediaSha, size: 1024 * 1024 * 1024 }] };
    const largeClient = {
      listCapabilities: vi.fn(async () => ({ items: [{ capability_id: 'rendering.timeline_export_plan', definition_digest: 'd', status: 'ready', estimated_scratch_bytes: 0, estimated_output_bytes: 0 }], next_cursor: null })),
      admitTask: vi.fn(async () => ({ task_id: 'large', state: 'succeeded' })), getTask: vi.fn(),
      listManagedOutputs: vi.fn(async () => ({ items: [{ output_port: 'plan', digest: artifactDigest }], next_cursor: null })),
      ingestProjectObject: vi.fn(), getProjectObjectLocation: vi.fn(), importProjectMedia: vi.fn(), importTimeline: vi.fn(),
    };
    const errors: string[] = [];
    await exportTimelineArchive({ projectId: 'p', timelineId: 't', timelineName: 'Large', flushPendingSave: async () => undefined }, { client: largeClient as never, fetchImpl: actionFetch(largePlan), toast: { loading: () => 'x', update: () => undefined, success: () => undefined, warning: () => undefined, error: (message, _id, description) => errors.push(`${message}: ${description}`) } });
    expect(errors.join(' ')).toContain('Choose Save timeline as…');
  });

  it('preflights before uploads, sends expected digests, and commits the prepared artifact', async () => {
    const { client, admissions, admissionKeys, uploads, commits, commitKeys } = fakeClient();
    const fetchImpl = actionFetch({ format: 'astrid.timeline/1', elements: [] });
    let actionIndex = 0;
    fetchImpl.mockImplementation(async (_input, init) => {
      expect(init?.credentials).toBe('omit');
      actionIndex += 1;
      const body = JSON.stringify(actionIndex === 1
        ? { check_only: true, name: 'Imported Cut', missing_effects: ['am-callout'], different_effects: [] }
        : preparedJson());
      return new Response(body, { status: 200, headers: { 'Content-Length': String(new TextEncoder().encode(body).length) } });
    });
    const imported = await importTimelineArchive(new File([await archiveBlob()], 'timeline.astrid'), 'target-project', {
      client: client as never, fetchImpl, xhrFactory: xhrFactory(uploads),
    });
    expect(admissions).toHaveLength(2);
    expect((admissions[0]!.spec as { inputs: Record<string, unknown> }).inputs).toEqual({ project: 'target-project', manifest: { format: 'astrid.timeline/1', elements: [] }, check_only: true });
    expect((admissions[1]!.input_object_ids as string[])).toContain(`sha256:${'c'.repeat(64)}`);
    expect((admissions[1]!.spec as { input_digests: Array<{ name: string; digest: string }> }).input_digests).toContainEqual({ name: 'payload', digest: `sha256:${'c'.repeat(64)}` });
    expect(uploads).toEqual([{ digest: `sha256:${importSha}`, expectedDigest: `sha256:${importSha}`, blob: expect.any(Blob), url: expect.stringContaining('/v1/projects/target-project/objects'), mediaType: 'video/mp4', idempotencyKey: expect.stringMatching(/^[A-Za-z0-9][A-Za-z0-9._~-]{0,255}$/) }]);
    expect(admissionKeys).toHaveLength(2);
    admissionKeys.forEach((key) => expect(key).toMatch(/^[A-Za-z0-9][A-Za-z0-9._~-]{0,255}$/));
    expect(client.listProjectObjects).toHaveBeenCalledWith('target-project', undefined, 100);
    expect(commits).toHaveLength(1);
    expect(commits[0]).toMatchObject({ source: { via: 'app' }, timeline_id: 'prepared-id' });
    expect(commitKeys).toHaveLength(1);
    commitKeys.forEach((key) => expect(key).toMatch(/^[A-Za-z0-9][A-Za-z0-9._~-]{0,255}$/));
    expect(imported.timeline_id).toBe('new-timeline');
    expect((client.ingestProjectObject as unknown as ReturnType<typeof vi.fn>)).toHaveBeenCalled();
  });

  it('marks an oversized prepared object commit as an App import', async () => {
    const { client, commits, uploads } = fakeClient();
    let actionIndex = 0;
    const fetchImpl = actionFetch({});
    fetchImpl.mockImplementation(async () => {
      actionIndex += 1;
      const value = actionIndex === 1
        ? { check_only: true, missing_effects: [], different_effects: [] }
        : { ...preparedJson(), padding: 'x'.repeat(800 * 1024) };
      return new Response(JSON.stringify(value), { status: 200 });
    });
    await importTimelineArchive(new File([await archiveBlob()], 'timeline.astrid'), 'target-project', {
      client: client as never, fetchImpl, xhrFactory: xhrFactory(uploads),
    });
    expect(commits).toHaveLength(1);
    expect(commits[0]).toMatchObject({ prepared_object_id: `sha256:${'c'.repeat(64)}`, source: { via: 'app' } });
    expect(commits[0]).not.toHaveProperty('timeline_id');
    const staged = JSON.parse(await client.ingestProjectObject.mock.calls.at(-1)![1].text());
    expect(staged.timeline_id).toBe('prepared-id');
    // Runtime validates the prepared object separately from request provenance.
    expect(staged).not.toHaveProperty('source');
  });

  it('numbers a taken timeline name like "Timeline N"', () => {
    expect(uniqueTimelineName('Cut', ['Other'])).toBe('Cut');
    expect(uniqueTimelineName('Cut', ['cut'])).toBe('Cut 2');
    expect(uniqueTimelineName('Cut', ['Cut', 'Cut 2'])).toBe('Cut 3');
  });

  it('names a duplicate import and, when the user moved away, says where to open it', async () => {
    const { client, admissions, uploads } = fakeClient();
    const fetchImpl = actionFetch({ format: 'astrid.timeline/1', elements: [] });
    let actionIndex = 0;
    fetchImpl.mockImplementation(async () => {
      actionIndex += 1;
      const body = JSON.stringify(actionIndex === 1 ? { check_only: true, name: 'Imported Cut', missing_effects: [], different_effects: [] } : preparedJson());
      return new Response(body, { status: 200, headers: { 'Content-Length': String(new TextEncoder().encode(body).length) } });
    });
    const results: string[] = [];
    const onImported = vi.fn(async () => false);
    await importTimelineArchive(new File([await archiveBlob()], 'Cut.astrid'), 'target-project', {
      client: client as never, fetchImpl, xhrFactory: xhrFactory(uploads), existingNames: ['Imported Cut'], onImported,
      toast: { loading: () => 'toast', update: () => undefined, success: (m, _id, d) => results.push(`success ${m} ${d ?? ''}`), warning: (m, _id, d) => results.push(`warning ${m} ${d ?? ''}`), error: () => undefined },
    });
    expect((admissions[1]!.spec as { inputs: Record<string, unknown> }).inputs.name).toBe('Imported Cut 2');
    expect(onImported).toHaveBeenCalledWith('new-timeline');
    expect(results.join('\n')).toContain('Open it from the Timeline menu.');
  });

  it('stops on a failed manifest preflight before media upload', async () => {
    const { client, uploads } = fakeClient({ checkFails: true });
    await expect(importTimelineArchive(new File([await archiveBlob()], 'timeline.astrid'), 'target-project', {
      client: client as never, fetchImpl: actionFetch({}), xhrFactory: xhrFactory(uploads),
    })).rejects.toThrow('stale pin');
    expect(client.listProjectObjects).not.toHaveBeenCalled();
    expect(uploads).toHaveLength(0);
  });

  it('rejects unlisted archive entries before preflight or uploads', async () => {
    const { client, uploads } = fakeClient();
    const result = importTimelineArchive(new File([await archiveBlob(true, [{ name: `transcripts/${'d'.repeat(64)}.whisper.json`, value: '{}' }])], 'timeline.astrid'), 'target-project', {
      client: client as never, fetchImpl: actionFetch({}), xhrFactory: xhrFactory(uploads),
    });
    await expect(result).rejects.toThrow('unlisted entry');
    expect(client.admitTask).not.toHaveBeenCalled();
    expect(uploads).toHaveLength(0);
  });

  it('rejects incomplete manifest arrays before invoking Runtime preflight', async () => {
    const incomplete = { format: 'astrid.timeline/1', name: 'Broken', media: [], elements: [] };
    const bytes = new TextEncoder().encode(JSON.stringify(incomplete));
    const chunks: Uint8Array[] = [];
    await writeStoredZip([
      { name: 'manifest.json', size: bytes.length, stream: () => new ReadableStream({ start(controller) { controller.enqueue(bytes); controller.close(); } }) },
      { name: 'timeline.json', size: 2, stream: () => new ReadableStream({ start(controller) { controller.enqueue(new TextEncoder().encode('{}')); controller.close(); } }) },
    ], new WritableStream({ write(chunk) { chunks.push(chunk.slice()); } }));
    const { client, uploads } = fakeClient();
    await expect(importTimelineArchive(new File(chunks, 'broken.astrid'), 'target-project', { client: client as never, fetchImpl: actionFetch({}), xhrFactory: xhrFactory(uploads) })).rejects.toThrow('must be arrays');
    expect(client.admitTask).not.toHaveBeenCalled();
  });

  it('rejects transcript entries whose filename identity disagrees with their content', async () => {
    const name = `transcripts/${importSha}.whisper.json`;
    const transcript = { name, value: JSON.stringify({ schema: 'media.transcript/v1', media_id: `sha256:${importSha}`, source_id: 'different-source' }) };
    const { client } = fakeClient();
    await expect(importTimelineArchive(new File([await archiveBlob(true, [], 'video/mp4', transcript)], 'timeline.astrid'), 'target-project', { client: client as never, fetchImpl: actionFetch({}) })).rejects.toThrow('does not match its media and source identity');
    expect(client.admitTask).not.toHaveBeenCalled();
  });

  it('uploads text binding bytes as a target-managed raw CAS object', async () => {
    const { client, uploads } = fakeClient();
    let actionIndex = 0;
    const fetchImpl = actionFetch({});
    fetchImpl.mockImplementation(async () => new Response(JSON.stringify(++actionIndex === 1
      ? { check_only: true, missing_effects: [], different_effects: [] }
      : preparedJson()), { status: 200 }));
    await importTimelineArchive(new File([await archiveBlob(true, [], 'text/plain; charset=utf-8')], 'timeline.astrid'), 'target-project', {
      client: client as never, fetchImpl, xhrFactory: xhrFactory(uploads),
    });
    expect(uploads).toHaveLength(1);
    expect(uploads[0]).toMatchObject({ url: expect.stringContaining('/v1/projects/target-project/objects'), mediaType: 'text/plain; charset=utf-8', expectedDigest: `sha256:${importSha}` });
  });

  it('refuses a prepared publication whose dependency media differs from the archive', async () => {
    const { client, uploads, commits } = fakeClient();
    let actionIndex = 0;
    const fetchImpl = actionFetch({});
    fetchImpl.mockImplementation(async () => new Response(JSON.stringify(++actionIndex === 1
      ? { check_only: true, missing_effects: [], different_effects: [] }
      : preparedJson(false)), { status: 200 }));
    await expect(importTimelineArchive(new File([await archiveBlob()], 'timeline.astrid'), 'target-project', {
      client: client as never, fetchImpl, xhrFactory: xhrFactory(uploads),
    })).rejects.toThrow('does not match the archive media manifest');
    // The closure is refused before any media reaches the Runtime.
    expect(uploads).toHaveLength(0);
    expect(commits).toHaveLength(0);
  });

  it('skips a target-project managed object but reuploads a same-CAS nonmanaged relation', async () => {
    const managed = fakeClient({ existingMedia: true });
    let actionIndex = 0;
    const fetchImpl = actionFetch({});
    fetchImpl.mockImplementation(async () => new Response(JSON.stringify(++actionIndex === 1
      ? { check_only: true, missing_effects: [], different_effects: [] }
      : preparedJson()), { status: 200 }));
    await importTimelineArchive(new File([await archiveBlob()], 'timeline.astrid'), 'target-project', { client: managed.client as never, fetchImpl, xhrFactory: xhrFactory(managed.uploads) });
    expect(managed.uploads).toHaveLength(0);

    const shared = fakeClient({ existingMedia: false });
    actionIndex = 0;
    await importTimelineArchive(new File([await archiveBlob()], 'timeline.astrid'), 'target-project', { client: shared.client as never, fetchImpl, xhrFactory: xhrFactory(shared.uploads) });
    expect(shared.uploads).toHaveLength(1);
  });

  const productionEntry = `transcripts/${mediaSha}.production.json`;
  const draftEntry = `transcripts/${mediaSha}.draft.json`;

  /** Python's json.dumps(sort_keys=True, separators=(",", ":")), as the Agent's _canonical writes it. */
  function canonical(value: unknown): string {
    if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
    if (value && typeof value === 'object') {
      return `{${Object.keys(value as Record<string, unknown>).sort().map((key) => `${JSON.stringify(key)}:${canonical((value as Record<string, unknown>)[key])}`).join(',')}}`;
    }
    return JSON.stringify(value);
  }
  const sha256Hex = (value: unknown) => createHash('sha256').update(canonical(value)).digest('hex');

  type SharePlanOptions = { marker?: string; exportedAt?: string; referenced?: string[]; mediaName?: string; snapshotReferenced?: string[] };

  /** An unselected ARC-3 export_plan: a complete backup carrying every matching transcript, with its plan-only `selection` block. */
  function sharePlan({ marker = 'production-body', exportedAt = '2026-01-01T00:00:00Z', referenced = ['doc-production'], mediaName = 'clip.mp4', snapshotReferenced }: SharePlanOptions = {}) {
    const timeline = {
      parent: {
        revision_id: 'parent-1',
        config: { bundle: { transcriptReferences: { schema: 'media.transcript.references/v1', associations: [{ assetId: 'asset-a', documentId: 'doc-production' }] } } },
        clips: [],
      },
      extensions: { 'urn:arc2:examples:opaque': { transcriptReferences: { associations: [{ documentId: 'doc-draft' }] } } },
      shots: {},
    };
    const transcripts = {
      [productionEntry]: { document_id: 'doc-production', kind: 'media.transcript', content: { schema: 'media.transcript/v1', media_id: `sha256:${mediaSha}`, source_id: 'production', marker } },
      [draftEntry]: { document_id: 'doc-draft', kind: 'media.transcript', content: { schema: 'media.transcript/v1', media_id: `sha256:${mediaSha}`, source_id: 'draft', marker: 'draft-body' } },
    };
    return {
      manifest: {
        format: 'astrid.timeline/1', name: 'Film', exported_at: exportedAt,
        elements: [{ id: 'am-callout' }],
        media: [{ sha256: mediaSha, size: 12 }],
        transcripts: [draftEntry, productionEntry],
      },
      timeline,
      transcripts,
      media: [{ sha256: mediaSha, size: 12, original_name: mediaName }],
      selection: {
        mode: 'backup', referenced, extra: [], excluded: [],
        snapshot: {
          timeline: sha256Hex(timeline),
          referenced: sha256Hex(snapshotReferenced ?? referenced),
          transcripts: Object.fromEntries(Object.entries(transcripts).sort(([a], [b]) => a.localeCompare(b)).map(([name, row]) => [name, sha256Hex(row.content)])),
        },
      } as Record<string, unknown>,
    };
  }

  function shareFetch(plans: Array<Record<string, unknown>>) {
    let index = 0;
    return vi.fn(async (input: RequestInfo | URL) => {
      if (String(input).endsWith(mediaSha)) return new Response(new TextEncoder().encode('media-stream'));
      const body = JSON.stringify(plans[Math.min(index++, plans.length - 1)]);
      return new Response(body, { status: 200, headers: { 'Content-Length': String(new TextEncoder().encode(body).length) } });
    }) as typeof fetch;
  }

  function shareClient() {
    return {
      listCapabilities: vi.fn(async () => ({ items: [{ capability_id: 'rendering.timeline_export_plan', definition_digest: 'sha256:cap', status: 'ready', estimated_scratch_bytes: 0, estimated_output_bytes: 1 }], next_cursor: null })),
      admitTask: vi.fn(async () => ({ task_id: 'export-task', state: 'succeeded' })),
      getTask: vi.fn(),
      listManagedOutputs: vi.fn(async () => ({ items: [{ output_port: 'plan', digest: artifactDigest }], next_cursor: null })),
      ingestProjectObject: vi.fn(), listProjectObjects: vi.fn(), importTimeline: vi.fn(),
    };
  }

  function sharePicker(writes: Uint8Array[]) {
    (globalThis as typeof globalThis & { showSaveFilePicker?: unknown }).showSaveFilePicker = vi.fn(async () => ({
      createWritable: async () => new WritableStream({ write(chunk: Uint8Array) { writes.push(chunk.slice()); } }),
    }));
  }

  function shareToast(errors: string[], dismissed: unknown[]) {
    return {
      loading: () => 'toast', update: () => undefined, success: () => undefined, warning: () => undefined,
      error: (message: string, _id: unknown, description?: string) => errors.push(`${message}: ${description}`),
      dismiss: (id: unknown) => dismissed.push(id),
    };
  }

  async function shareExport(plans: Array<Record<string, unknown>>, confirm: (summary: ShareSelectionSummary) => Promise<ShareSelectionChoice | null>) {
    const writes: Uint8Array[] = [];
    sharePicker(writes);
    const errors: string[] = [];
    const client = shareClient();
    await exportTimelineArchive(
      { projectId: 'p', timelineId: 't', timelineName: 'Film', flushPendingSave: async () => undefined },
      { saveAs: true, client: client as never, fetchImpl: shareFetch(plans), toast: shareToast(errors, []), confirmShareSelection: confirm },
    );
    return { writes, errors, client };
  }

  it('derives the referenced-only share selection with counted matching exclusions', () => {
    const plan = sharePlan();
    const summary = deriveShareSelection(plan, 'Film');
    expect(summary).toMatchObject({ timelineName: 'Film', revisionId: 'parent-1', planMode: 'backup', referencedDocumentIds: ['doc-production'], planExcludedDocumentIds: [], mediaCount: 1, mediaBytes: 12, elementCount: 1, includedTranscriptCount: 1, excludedMatchingCount: 1 });
    expect(summary.media).toEqual([{ entry: `media/${mediaSha}`, sha256: mediaSha, size: 12, name: 'clip.mp4' }]);
    expect(summary.transcripts).toEqual([
      { entry: draftEntry, documentId: 'doc-draft', sourceId: 'draft', mediaSha256: mediaSha, referenced: false, selectedByDefault: false },
      { entry: productionEntry, documentId: 'doc-production', sourceId: 'production', mediaSha256: mediaSha, referenced: true, selectedByDefault: true },
    ]);
    expect(shareChoiceEntries(summary, initialShareChoice())).toEqual(['manifest.json', 'timeline.json', productionEntry, `media/${mediaSha}`]);
    expect(shareChoiceEntries(summary, backupShareChoice())).toEqual(['manifest.json', 'timeline.json', draftEntry, productionEntry, `media/${mediaSha}`]);
    expect(shareSelectionFingerprint(sharePlan({ exportedAt: '2026-01-02T00:00:00Z' }))).toBe(shareSelectionFingerprint(plan));
    expect(shareSelectionFingerprint(sharePlan({ marker: 'changed-body' }))).not.toBe(shareSelectionFingerprint(plan));
  });

  it('opens a backup-mode plan with an empty excluded list with only the referenced documents checked', () => {
    const plan = sharePlan();
    expect(plan.selection).toMatchObject({ mode: 'backup', excluded: [], extra: [] });
    const summary = deriveShareSelection(plan, 'Film');
    expect(summary.transcripts.filter((row) => row.selectedByDefault).map((row) => row.documentId)).toEqual(['doc-production']);
    expect(shareChoiceDocumentIds(summary, initialShareChoice())).toEqual(['doc-production']);
    // The referenced list comes from the plan alone, not from the timeline's own fields.
    const none = deriveShareSelection(sharePlan({ referenced: [] }), 'Film');
    expect(none.transcripts.map((row) => row.selectedByDefault)).toEqual([false, false]);
    expect(none.excludedMatchingCount).toBe(2);
  });

  it('exports only the reviewed selection after reselection checks, and an explicit add joins it', async () => {
    const seen: Array<{ includedTranscriptCount: number; excludedMatchingCount: number }> = [];
    const { writes, errors, client } = await shareExport([sharePlan(), sharePlan()], async (summary) => {
      seen.push({ includedTranscriptCount: summary.includedTranscriptCount, excludedMatchingCount: summary.excludedMatchingCount });
      return { mode: 'referenced', extra: [] };
    });
    expect(seen).toEqual([{ includedTranscriptCount: 1, excludedMatchingCount: 1 }]);
    expect(errors).toEqual([]);
    const exported = await readStoredZip(new Blob(writes));
    expect(exported.map((entry) => entry.name)).toEqual(['manifest.json', 'timeline.json', productionEntry, `media/${mediaSha}`]);
    expect(JSON.parse(await exported[0]!.blob.text()).transcripts).toEqual([productionEntry]);
    // `referenced` and the selection block are plan-only: never in the manifest or any entry.
    const manifest = JSON.parse(await exported[0]!.blob.text());
    expect(manifest).not.toHaveProperty('selection');
    expect(manifest).not.toHaveProperty('referenced');
    for (const entry of exported) expect(await entry.blob.text()).not.toContain('"referenced"');
    // No selection is sent to the action this round: both plan reads are unselected.
    for (const [request] of client.admitTask.mock.calls as unknown as Array<[{ spec: { inputs: Record<string, unknown> } }]>) {
      expect(request.spec.inputs).not.toHaveProperty('selection');
    }

    const withExtra = await shareExport([sharePlan(), sharePlan()], async () => ({ mode: 'referenced', extra: ['doc-draft'] }));
    expect(withExtra.errors).toEqual([]);
    const exportedWithExtra = await readStoredZip(new Blob(withExtra.writes));
    expect(exportedWithExtra.map((entry) => entry.name)).toEqual(['manifest.json', 'timeline.json', productionEntry, draftEntry, `media/${mediaSha}`]);
    expect(JSON.parse(await exportedWithExtra[0]!.blob.text()).transcripts).toEqual([draftEntry, productionEntry]);
  });

  it('cancels at the share selection without writing, downloading or erroring', async () => {
    const writes: Uint8Array[] = [];
    sharePicker(writes);
    const errors: string[] = [];
    const dismissed: unknown[] = [];
    await exportTimelineArchive(
      { projectId: 'p', timelineId: 't', timelineName: 'Film', flushPendingSave: async () => undefined },
      {
        saveAs: true, client: shareClient() as never, fetchImpl: shareFetch([sharePlan()]),
        toast: shareToast(errors, dismissed),
        confirmShareSelection: async () => null,
      },
    );
    expect(writes).toEqual([]);
    expect(download).not.toHaveBeenCalled();
    expect(errors).toEqual([]);
    expect(dismissed).toEqual(['toast']);
  });

  it('refuses a stale plan after review without replacing the destination, and ignores a refreshed timestamp', async () => {
    const stale = await shareExport([sharePlan(), sharePlan({ marker: 'changed-body' })], async () => ({ mode: 'referenced', extra: [] }));
    expect(stale.writes).toEqual([]);
    expect(download).not.toHaveBeenCalled();
    expect(stale.errors.join(' ')).toContain('Timeline changed since you reviewed it. No file was written');
    expect(stale.errors.join(' ')).toContain(`transcript ${productionEntry}`);

    const fresh = await shareExport([sharePlan(), sharePlan({ exportedAt: '2026-01-02T00:00:00Z' })], async () => ({ mode: 'referenced', extra: [] }));
    expect(fresh.errors).toEqual([]);
    expect(fresh.writes.length).toBeGreaterThan(0);
  });

  it('asks for reselection when only the Agent snapshot, the referenced list or the App fingerprint moved', async () => {
    const cases: Array<[Record<string, unknown>, string]> = [
      // Same bodies, but the snapshot's reference digest moved.
      [sharePlan({ snapshotReferenced: ['doc-draft', 'doc-production'] }), 'transcript references'],
      // The timeline now references another document.
      [sharePlan({ referenced: ['doc-draft', 'doc-production'] }), 'transcript references'],
      // Nothing in the Agent snapshot moved, but what the App would write did.
      [sharePlan({ mediaName: 'renamed.mp4' }), 'export plan'],
    ];
    for (const [current, changed] of cases) {
      const result = await shareExport([sharePlan(), current], async () => ({ mode: 'referenced', extra: [] }));
      expect(result.writes).toEqual([]);
      expect(result.errors.join(' ')).toContain('Timeline changed since you reviewed it. No file was written');
      expect(result.errors.join(' ')).toContain(changed);
    }
    expect(download).not.toHaveBeenCalled();
  });

  it('refuses a plan without the Agent selection block, and an extra the plan does not carry, without writing', async () => {
    const { selection: _omitted, ...withoutSelection } = sharePlan();
    const confirm = vi.fn(async () => ({ mode: 'referenced' as const, extra: [] }));
    const missing = await shareExport([withoutSelection], confirm);
    expect(confirm).not.toHaveBeenCalled();
    expect(missing.writes).toEqual([]);
    expect(missing.errors.join(' ')).toContain('without its share selection');

    const unknown = await shareExport([sharePlan(), sharePlan()], async () => ({ mode: 'referenced', extra: ['doc-elsewhere'] }));
    expect(unknown.writes).toEqual([]);
    expect(unknown.errors.join(' ')).toContain('doc-elsewhere');
    expect(download).not.toHaveBeenCalled();
  });

  describe('share selection dialog', () => {
    async function dialogModule() {
      return import('@/tools/video-editor/pages/VideoEditorPage.tsx');
    }

    it('opens with referenced documents checked and lists exactly the entries it writes', async () => {
      const { ShareSelectionDialog } = await dialogModule();
      const summary = deriveShareSelection(sharePlan(), 'Film');
      render(React.createElement(ShareSelectionDialog, { key: 1, request: { id: 1, summary, resolve: () => undefined }, onResolve: () => undefined }));
      expect(screen.getByRole('checkbox', { name: /doc-production/ })).toHaveAttribute('aria-checked', 'true');
      expect(screen.getByRole('checkbox', { name: /doc-draft/ })).toHaveAttribute('aria-checked', 'false');
      expect(screen.getByText(/Only checked transcripts travel in the archive/)).toBeInTheDocument();
      const entries = within(screen.getByRole('list', { name: 'Archive entries' })).getAllByRole('listitem').map((item) => item.textContent);
      expect(entries).toEqual(['manifest.json', 'timeline.json', `${productionEntry} (transcript doc-production, source production)`, `media/${mediaSha} (clip.mp4, 12 B)`]);
      fireEvent.click(screen.getByRole('checkbox', { name: /doc-draft/ }));
      expect(within(screen.getByRole('list', { name: 'Archive entries' })).getAllByRole('listitem')).toHaveLength(5);
    });

    /** Mount the page's own request wiring (useShareSelectionRequests) and expose its confirm callback. */
    async function mountShareRequests() {
      const { useShareSelectionRequests } = await dialogModule();
      const handle: { confirm?: (summary: ShareSelectionSummary) => Promise<ShareSelectionChoice | null> } = {};
      function Harness() {
        const { confirmShareSelection, shareSelectionDialog } = useShareSelectionRequests();
        handle.confirm = confirmShareSelection;
        return shareSelectionDialog;
      }
      render(React.createElement(Harness));
      return (summary: ShareSelectionSummary) => {
        let pending!: Promise<ShareSelectionChoice | null>;
        act(() => { pending = handle.confirm!(summary); });
        return pending;
      };
    }

    it('resets its checkboxes for a second export request through the page request wiring', async () => {
      const confirm = await mountShareRequests();
      const summary = deriveShareSelection(sharePlan(), 'Film');
      const first = confirm(summary);
      fireEvent.click(screen.getByRole('checkbox', { name: /doc-draft/ }));
      expect(screen.getByRole('checkbox', { name: /doc-draft/ })).toHaveAttribute('aria-checked', 'true');
      const second = confirm(summary);
      // The newer request cancels the older one and opens from its own defaults.
      await expect(first).resolves.toBeNull();
      expect(screen.getAllByRole('checkbox', { name: /doc-draft/ })).toHaveLength(1);
      expect(screen.getByRole('checkbox', { name: /doc-draft/ })).toHaveAttribute('aria-checked', 'false');
      expect(screen.getByRole('checkbox', { name: /doc-production/ })).toHaveAttribute('aria-checked', 'true');
      fireEvent.click(screen.getByRole('button', { name: 'Export checked transcripts' }));
      await expect(second).resolves.toEqual({ mode: 'referenced', extra: [] });
      expect(screen.queryByRole('checkbox', { name: /doc-draft/ })).not.toBeInTheDocument();
    });

    it('resolves the request as cancelled when the dialog is closed with Escape', async () => {
      const confirm = await mountShareRequests();
      const pending = confirm(deriveShareSelection(sharePlan(), 'Film'));
      fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
      await expect(pending).resolves.toBeNull();
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    it('cancels a replaced request and clears only the current one', async () => {
      const { replaceShareSelectionRequest, clearShareSelectionRequest } = await dialogModule();
      const summary = deriveShareSelection(sharePlan(), 'Film');
      const older = { id: 1, summary, resolve: vi.fn() };
      const newer = { id: 2, summary, resolve: vi.fn() };
      expect(replaceShareSelectionRequest(null, older)).toBe(older);
      expect(replaceShareSelectionRequest(older, newer)).toBe(newer);
      expect(older.resolve).toHaveBeenCalledWith(null);
      expect(newer.resolve).not.toHaveBeenCalled();
      // The older dialog finishing late must not clear the newer request.
      expect(clearShareSelectionRequest(newer, older.id)).toBe(newer);
      expect(clearShareSelectionRequest(newer, newer.id)).toBeNull();
      expect(clearShareSelectionRequest(null, newer.id)).toBeNull();
    });

    it('exports every matching transcript through the complete-backup route', async () => {
      const { ShareSelectionDialog } = await dialogModule();
      let requestId = 0;
      const { writes, errors } = await shareExport([sharePlan(), sharePlan()], (summary) => new Promise((resolve) => {
        requestId += 1;
        render(React.createElement(ShareSelectionDialog, { key: requestId, request: { id: requestId, summary, resolve }, onResolve: () => undefined }));
        fireEvent.click(screen.getByRole('button', { name: 'Complete backup (all 2 matching transcripts)' }));
      }));
      expect(errors).toEqual([]);
      const exported = await readStoredZip(new Blob(writes));
      expect(exported.map((entry) => entry.name)).toEqual(['manifest.json', 'timeline.json', productionEntry, draftEntry, `media/${mediaSha}`]);
      expect(JSON.parse(await exported[0]!.blob.text()).transcripts).toEqual([draftEntry, productionEntry]);
    });

    it('writes nothing when the dialog is cancelled', async () => {
      const { ShareSelectionDialog } = await dialogModule();
      const { writes, errors } = await shareExport([sharePlan()], (summary) => new Promise((resolve) => {
        render(React.createElement(ShareSelectionDialog, { key: 1, request: { id: 1, summary, resolve }, onResolve: () => undefined }));
        fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
      }));
      expect(writes).toEqual([]);
      expect(errors).toEqual([]);
      expect(download).not.toHaveBeenCalled();
    });
  });
});

describe('live scene archives', () => {
  const sha = (value: string) => createHash('sha256').update(value, 'utf8').digest('hex');
  const bytesOf = (value: string) => new TextEncoder().encode(value);

  /** A scene envelope around raw package JSON text, so tests control the exact spelling of every token. */
  function rawScene(packageBody: string, html: string) {
    const revision = `sha256:${sha(packageBody)}`;
    return { revision, source: { objectId: revision, revision }, packageBody, html };
  }

  type SceneOptions = { formatVersion?: string; size?: string; entryName?: string; entryFilename?: string | null; assets?: string; duration?: string };
  function liveScene(html = '<!doctype html><title>scene</title><p>héllo</p>', options: SceneOptions = {}) {
    const digest = `sha256:${sha(html)}`;
    const filename = options.entryFilename === null ? '' : `,"filename":${JSON.stringify(options.entryFilename ?? 'scene.html')}`;
    const entry = `{"object_id":"${digest}","digest":"${digest}","media_type":"text/html","size":${options.size ?? bytesOf(html).byteLength}${filename}}`;
    return rawScene(`{"manifest":{"formatVersion":${options.formatVersion ?? '1'},"entry":${JSON.stringify(options.entryName ?? 'scene.html')},"duration":${options.duration ?? '4'},"authoredFps":30},"entry":${entry},"assets":${options.assets ?? '[]'}}`, html);
  }

  type Scene = ReturnType<typeof liveScene>;
  const digests = (scene: Scene) => [sha(scene.packageBody), sha(scene.html)];
  const sceneClip = (scene: unknown, id = 'scene-1') => ({ id, clipType: 'haus.astrid.liveScene', app: { liveScene: scene } });

  type TimelineShape = { parent?: unknown[]; shots?: Record<string, unknown[]>; placed?: string[]; extra?: Record<string, unknown> };
  function timelineOf(scene: Scene | undefined, shape: TimelineShape = {}) {
    const parentClips = shape.parent ?? (scene ? [sceneClip(scene)] : []);
    const shots = Object.fromEntries(Object.entries(shape.shots ?? {}).map(([id, clips]) => [id, { internal_timeline: { clips } }]));
    return { project_id: 'source', timeline_id: 'source-timeline', parent: { revision_id: 'parent-1', clips: parentClips }, shots, placements: (shape.placed ?? []).map((shot_id) => ({ shot_id })), ...shape.extra };
  }

  async function sceneArchive(timeline: unknown, scenes: Scene[], options: { declare?: boolean; zipBytes?: Partial<Record<'package' | 'html', string>>; media?: boolean; mediaBytes?: string; timelineBytes?: Uint8Array } = {}): Promise<Blob> {
    const mediaBytes = options.mediaBytes ?? 'tiny media payload';
    const declared = options.declare ? scenes.flatMap((scene) => {
      const [packageDigest, htmlDigest] = digests(scene);
      return [
        { sha256: packageDigest, size: bytesOf(scene.packageBody).byteLength, media_type: 'application/json', original_name: 'scene.package.json', text: options.zipBytes?.package ?? scene.packageBody },
        { sha256: htmlDigest, size: bytesOf(scene.html).byteLength, media_type: 'text/html', original_name: 'scene.html', text: options.zipBytes?.html ?? scene.html },
      ];
    }) : [];
    const unique = [...new Map(declared.map((row) => [row.sha256, row])).values()];
    const manifest = {
      format: 'astrid.timeline/1', name: 'Scene Cut', elements: [], transcripts: [],
      media: [...(options.media === false ? [] : [{ sha256: importSha, size: 18, media_type: 'audio/mpeg', original_name: 'song.mp3' }]), ...unique.map(({ text: _text, ...row }) => row)],
    };
    const values = [
      { name: 'manifest.json', value: JSON.stringify(manifest) },
      { name: 'timeline.json', value: options.timelineBytes ?? JSON.stringify(timeline) },
      ...(options.media === false ? [] : [{ name: `media/${importSha}`, value: mediaBytes }]),
      ...unique.map((row) => ({ name: `media/${row.sha256}`, value: row.text })),
    ];
    const chunks: Uint8Array[] = [];
    await writeStoredZip(values.map(({ name, value }) => {
      const bytes = typeof value === 'string' ? bytesOf(value) : value;
      return { name, size: bytes.length, stream: () => new ReadableStream({ start(c) { c.enqueue(bytes); c.close(); } }) };
    }), new WritableStream({ write(chunk) { chunks.push(chunk.slice()); } }));
    return new Blob(chunks);
  }

  type RuntimeObject = { mediaType: string; text: string };
  type Setup = {
    /** Objects the Runtime already holds, by bare digest: managed in the target project when `managed` is true. */
    runtime?: Record<string, RuntimeObject & { managed?: boolean }>;
    /** The Runtime answers an upload with a relation other than managed. */
    ingestRelation?: string;
    /** The Runtime reads this object back with other bytes than it was given. */
    corruptReadback?: string[];
    /** The publication the Runtime prepares: the scenes its parent composition holds (default: the archive's). */
    preparedScenes?: unknown[];
    preparedMedia?: string[];
  };

  /** A Runtime that keeps one media type per digest across projects (INSERT OR IGNORE) and verifies project-managed objects. */
  function setup(timeline: unknown, scenes: Scene[], options: Setup = {}) {
    const fake = fakeClient({ existingMedia: true });
    const store = new Map<string, RuntimeObject & { managed: boolean }>(Object.entries(options.runtime ?? {}).map(([digest, object]) => [digest, { managed: true, ...object }]));
    const stored: Array<{ filename: string | undefined; mediaType: string; text: string; order: number }> = [];
    (fake.client as { ingestProjectObject: unknown }).ingestProjectObject = vi.fn(async (_project: string, body: Blob, mediaType: string, filename?: string) => {
      const text = await body.text();
      const digest = sha(text);
      stored.push({ filename, mediaType, text, order: stored.length });
      const existing = store.get(digest);
      store.set(digest, { mediaType: existing?.mediaType ?? mediaType, text, managed: true });
      return { object_id: `sha256:${digest}`, digest: `sha256:${digest}`, media_type: store.get(digest)!.mediaType, size: bytesOf(text).byteLength, relation: options.ingestRelation ?? 'managed' };
    });
    (fake.client as { listProjectObjects: unknown }).listProjectObjects = vi.fn(async () => ({
      items: [
        { object_id: `sha256:${importSha}`, digest: `sha256:${importSha}`, relation: 'managed', media_type: 'audio/mpeg' },
        ...[...store].filter(([, object]) => object.managed).map(([digest, object]) => ({ object_id: `sha256:${digest}`, digest: `sha256:${digest}`, relation: 'managed', media_type: object.mediaType })),
      ],
      next_cursor: null,
    }));
    (fake.client as { getProjectObjectLocation: unknown }).getProjectObjectLocation = vi.fn(async (_project: string, objectId: string) => {
      const object = store.get(objectId.replace(/^sha256:/, ''));
      if (!object?.managed) throw Object.assign(new Error('object is not owned by project'), { status: 404 });
      return { object_id: objectId, digest: objectId, size: bytesOf(object.text).byteLength, media_type: object.mediaType, local_path: '/cas', storage: 'runtime_cas', verified: true };
    });
    (fake.client as { getObject: unknown }).getObject = vi.fn(async (objectId: string) => {
      const digest = objectId.replace(/^sha256:/, '');
      const object = store.get(digest)!;
      return { data: bytesOf(options.corruptReadback?.includes(digest) ? `${object.text} ` : object.text), status: 200, headers: {} };
    });
    const prepared = preparedJson();
    prepared.publication.dependency_manifest.media.push(...(options.preparedMedia ?? []).map((digest) => ({ media_id: `sha256:${digest}` })));
    (prepared.publication as Record<string, unknown>).parent_composition = { clips: (options.preparedScenes ?? scenes).map((scene) => sceneClip(scene)) };
    let actionIndex = 0;
    const fetchImpl = actionFetch({});
    (fetchImpl as unknown as ReturnType<typeof vi.fn>).mockImplementation(async () => new Response(JSON.stringify(++actionIndex === 1
      ? { check_only: true, missing_effects: [], different_effects: [] } : prepared), { status: 200 }));
    const uploads: Parameters<typeof xhrFactory>[0] = [];
    return { ...fake, stored, store, fetchImpl, uploads, run: async (blob: Blob) => importTimelineArchive(new File([blob], 'scene.astrid'), 'target-project', {
      client: fake.client as never, fetchImpl, xhrFactory: xhrFactory(uploads),
    }) };
  }

  const sceneIngests = (stored: Array<{ filename: string | undefined; mediaType: string; text: string }>) =>
    stored.filter((item) => item.mediaType === 'application/json' && item.filename === 'scene.package.json' || item.mediaType === 'text/html');
  /** Nothing but the validated JSON payloads may have reached the Runtime. */
  const noObjectWrites = (run: ReturnType<typeof setup>) => {
    expect(sceneIngests(run.stored)).toEqual([]);
    expect(run.uploads).toEqual([]);
    expect(run.commits).toEqual([]);
  };

  it('materializes both exact managed objects of an inline-only archive after the closure is proven and before the head is published', async () => {
    const scene = liveScene();
    const run = setup(timelineOf(scene), [scene]);

    const result = await run.run(await sceneArchive(timelineOf(scene), [scene]));

    expect(sceneIngests(run.stored)).toEqual([
      expect.objectContaining({ filename: 'scene.package.json', mediaType: 'application/json', text: scene.packageBody }),
      expect.objectContaining({ filename: 'scene.html', mediaType: 'text/html', text: scene.html }),
    ]);
    const prepare = (run.client.admitTask as unknown as ReturnType<typeof vi.fn>).mock.invocationCallOrder.at(-1)!;
    const ingests = (run.client.ingestProjectObject as unknown as ReturnType<typeof vi.fn>).mock;
    const sceneIngestOrders = ingests.invocationCallOrder.filter((_order, index) => ingests.calls[index]![2] !== 'application/json' || ingests.calls[index]![3] === 'scene.package.json');
    expect(Math.min(...sceneIngestOrders)).toBeGreaterThan(prepare);
    const commit = (run.client.importTimeline as unknown as ReturnType<typeof vi.fn>).mock.invocationCallOrder[0]!;
    expect(Math.max(...sceneIngestOrders)).toBeLessThan(commit);
    expect(run.commits).toHaveLength(1);
    expect(run.uploads).toEqual([]);
    // Scene objects are counted on their own, never folded into the played-media totals.
    expect(result.uploaded_media_count).toBe(0);
    expect(result.uploaded_media_bytes).toBe(0);
    expect(result.uploaded_scene_object_count).toBe(2);
    expect(result.uploaded_scene_object_bytes).toBe(bytesOf(scene.packageBody).byteLength + bytesOf(scene.html).byteLength);
  });

  it.each([
    ['packageBody', (scene: Scene) => ({ ...scene, packageBody: scene.packageBody.replace('"duration":4', '"duration":5') }), 'packageBody does not match its revision digest'],
    ['html', (scene: Scene) => ({ ...scene, html: `${scene.html}<script>evil()</script>` }), 'entry digest does not match the HTML'],
    ['source', (scene: Scene) => ({ ...scene, source: { objectId: `sha256:${'f'.repeat(64)}`, revision: scene.revision } }), 'source.objectId'],
  ])('rejects a tampered inline %s before anything reaches the Runtime', async (_name, tamper, message) => {
    const scene = tamper(liveScene()) as Scene;
    const run = setup(timelineOf(scene), [scene]);

    await expect(run.run(await sceneArchive(timelineOf(scene), []))).rejects.toThrow(message);

    expect(run.client.admitTask).not.toHaveBeenCalled();
    expect(run.client.ingestProjectObject).not.toHaveBeenCalled();
    noObjectWrites(run);
  });

  const html = '<p>x</p>';
  it.each<[string, Scene, string]>([
    ['assets present', liveScene(html, { assets: `[{"object_id":"sha256:${sha(html)}","digest":"sha256:${sha(html)}","media_type":"text/html","size":8}]` }), 'assets must be an empty array'],
    ['formatVersion spelled 1.0', liveScene(html, { formatVersion: '1.0' }), 'unsupported scene format'],
    ['formatVersion spelled 1e0', liveScene(html, { formatVersion: '1e0' }), 'unsupported scene format'],
    ['formatVersion true', liveScene(html, { formatVersion: 'true' }), 'unsupported scene format'],
    ['formatVersion 2', liveScene(html, { formatVersion: '2' }), 'unsupported scene format'],
    ['entry.size spelled 8.0', liveScene(html, { size: '8.0' }), 'invalid entry metadata'],
    ['entry.size spelled 8e0', liveScene(html, { size: '8e0' }), 'invalid entry metadata'],
    ['entry.size wrong', liveScene(html, { size: '9' }), 'entry size does not match the HTML'],
    ['entry name with a parent segment', liveScene(html, { entryName: '../scene.html' }), 'invalid HTML entry'],
    ['entry name not html', liveScene(html, { entryName: 'scene.htm' }), 'invalid HTML entry'],
    ['entry name with a space', liveScene(html, { entryName: 'my scene.html' }), 'invalid HTML entry'],
    ['empty entry filename', liveScene(html, { entryFilename: '' }), 'invalid entry metadata'],
    ['NaN duration', liveScene(html, { duration: 'NaN' }), 'not valid JSON'],
    ['Infinity duration', liveScene(html, { duration: 'Infinity' }), 'not valid JSON'],
    ['overflowing duration', liveScene(html, { duration: '1e999' }), 'invalid duration'],
    ['zero duration', liveScene(html, { duration: '0' }), 'invalid duration'],
    ['lone surrogate in the HTML', liveScene('<p>\ud800</p>'), 'invalid UTF-8'],
    ['blank HTML', liveScene(' \n\u3000'), 'missing or invalid scene package envelope'],
    ['package that is not JSON', rawScene('{"manifest":', html), 'not valid JSON'],
    ['package with a trailing token', rawScene('{} {}', html), 'not valid JSON'],
  ])('refuses the envelope Runtime would refuse at freeze: %s', async (_name, scene, message) => {
    const run = setup(timelineOf(scene), []);
    await expect(run.run(await sceneArchive(timelineOf(scene), []))).rejects.toThrow(message);
    expect(run.client.admitTask).not.toHaveBeenCalled();
    noObjectWrites(run);
  });

  it('accepts integral float spellings Runtime accepts (duration 4.0, a Unicode entry name) and still imports', async () => {
    const scene = liveScene(html, { duration: '4.0', entryName: 'szene-é.html' });
    const run = setup(timelineOf(scene), [scene]);
    await run.run(await sceneArchive(timelineOf(scene), [scene]));
    expect(run.commits).toHaveLength(1);
  });

  it('refuses a scene object over the 64 MiB managed object limit', async () => {
    const scene = liveScene('a'.repeat(64 * 1024 * 1024 + 1));
    const run = setup(timelineOf(scene), []);
    await expect(run.run(await sceneArchive(timelineOf(scene), []))).rejects.toThrow('64');
    noObjectWrites(run);
  });

  it.each([
    ['a stray continuation byte', [0xff]],
    ['a truncated multi-byte sequence', [0xc3]],
    ['a truncated three-byte sequence', [0xe2, 0x82]],
  ])('refuses malformed UTF-8 (%s) in timeline.json, even when the scene digest matches the replacement-decoded text, before any Runtime action', async (_name, badBytes) => {
    // The scene's HTML holds U+FFFD, and its digest is of exactly that: a lenient decoder yields a self-consistent scene.
    const scene = liveScene('<p>\ufffd</p>');
    const timeline = timelineOf(scene);
    const encoded = bytesOf(JSON.stringify(timeline));
    const replacement = [0xef, 0xbf, 0xbd];
    const at = encoded.findIndex((_byte, index) => replacement.every((byte, offset) => encoded[index + offset] === byte));
    expect(at).toBeGreaterThan(0);
    const damaged = Uint8Array.from([...encoded.slice(0, at), ...badBytes, ...encoded.slice(at + replacement.length)]);
    // The lenient decode is the very text the scene's own digests describe.
    expect(new TextDecoder().decode(damaged)).toBe(JSON.stringify(timeline));
    const run = setup(timeline, [scene]);

    await expect(run.run(await sceneArchive(timeline, [], { timelineBytes: damaged }))).rejects.toThrow('timeline.json is not valid UTF-8');

    expect(run.client.listCapabilities).not.toHaveBeenCalled();
    expect(run.client.admitTask).not.toHaveBeenCalled();
    expect(run.client.ingestProjectObject).not.toHaveBeenCalled();
    noObjectWrites(run);
  });

  it('refuses a leading byte-order mark in timeline.json, as Agent’s strict decoder does', async () => {
    const scene = liveScene();
    const timeline = timelineOf(scene);
    const run = setup(timeline, [scene]);
    const withBom = Uint8Array.from([0xef, 0xbb, 0xbf, ...bytesOf(JSON.stringify(timeline))]);
    await expect(run.run(await sceneArchive(timeline, [], { timelineBytes: withBom }))).rejects.toThrow('timeline.json is invalid JSON');
    expect(run.client.admitTask).not.toHaveBeenCalled();
    noObjectWrites(run);
  });

  it('refuses one digest claimed in two roles or names', async () => {
    const first = liveScene(html);
    const second = liveScene(html, { entryFilename: 'other.html' });
    const timeline = timelineOf(undefined, { parent: [sceneClip(first, 'a'), sceneClip(second, 'b')] });
    const run = setup(timeline, [first]);
    await expect(run.run(await sceneArchive(timeline, []))).rejects.toThrow('contradictory filename');
    noObjectWrites(run);
  });

  it('imports an archive that also declares the scene objects, ingesting them with the Runtime-required type and filename', async () => {
    const scene = liveScene();
    const run = setup(timelineOf(scene), [scene]);

    await run.run(await sceneArchive(timelineOf(scene), [scene], { declare: true }));

    expect(sceneIngests(run.stored).map(({ filename, mediaType, text }) => ({ filename, mediaType, text }))).toEqual([
      { filename: 'scene.package.json', mediaType: 'application/json', text: scene.packageBody },
      { filename: 'scene.html', mediaType: 'text/html', text: scene.html },
    ]);
    // Neither is also sent through the generic media upload.
    expect(run.uploads).toEqual([]);
  });

  it('reuses scene objects the project already manages with the right type, after verifying them', async () => {
    const scene = liveScene();
    const run = setup(timelineOf(scene), [scene], { runtime: {
      [sha(scene.packageBody)]: { mediaType: 'application/json', text: scene.packageBody },
      [sha(scene.html)]: { mediaType: 'text/html', text: scene.html },
    } });
    await run.run(await sceneArchive(timelineOf(scene), [scene], { declare: true }));
    expect(sceneIngests(run.stored)).toEqual([]);
    expect(run.client.getProjectObjectLocation).toHaveBeenCalledTimes(2);
    expect(run.commits).toHaveLength(1);
  });

  it('refuses to publish when the Runtime already holds the HTML under another media type, however it is uploaded', async () => {
    const scene = liveScene();
    // Another project admitted this digest as octet-stream first: the Runtime keeps that type for every project.
    const run = setup(timelineOf(scene), [scene], { runtime: { [sha(scene.html)]: { mediaType: 'application/octet-stream', text: scene.html, managed: false } } });
    await expect(run.run(await sceneArchive(timelineOf(scene), [scene]))).rejects.toThrow('different identity or metadata');
    expect(run.commits).toEqual([]);

    const reused = setup(timelineOf(scene), [scene], { runtime: {
      [sha(scene.packageBody)]: { mediaType: 'application/json', text: scene.packageBody },
      [sha(scene.html)]: { mediaType: 'application/octet-stream', text: scene.html },
    } });
    reused.store.get(sha(scene.html))!.mediaType = 'text/html';
    // The project's listing says text/html, yet the Runtime's own verified location disagrees.
    const location = reused.client.getProjectObjectLocation as unknown as ReturnType<typeof vi.fn>;
    const honest = location.getMockImplementation()!;
    location.mockImplementation(async (project: string, objectId: string) => {
      const found = await honest(project, objectId);
      return objectId === `sha256:${sha(scene.html)}` ? { ...found, media_type: 'application/octet-stream' } : found;
    });
    await expect(reused.run(await sceneArchive(timelineOf(scene), [scene]))).rejects.toThrow('not the text/html');
    expect(reused.commits).toEqual([]);
  });

  it('refuses a scene object the Runtime acknowledges without the managed relation', async () => {
    const scene = liveScene();
    const run = setup(timelineOf(scene), [scene], { ingestRelation: 'available' });
    await expect(run.run(await sceneArchive(timelineOf(scene), [scene]))).rejects.toThrow('different identity or metadata');
    expect(run.commits).toEqual([]);
  });

  it.each(['reused', 'uploaded'] as const)('refuses a %s scene object whose stored bytes read back differently', async (kind) => {
    const scene = liveScene();
    const runtime = kind === 'reused' ? {
      [sha(scene.packageBody)]: { mediaType: 'application/json', text: scene.packageBody },
      [sha(scene.html)]: { mediaType: 'text/html', text: scene.html },
    } : undefined;
    const run = setup(timelineOf(scene), [scene], { runtime, corruptReadback: [sha(scene.html)] });
    await expect(run.run(await sceneArchive(timelineOf(scene), [scene]))).rejects.toThrow('different bytes');
    expect(run.commits).toEqual([]);
  });

  it.each([['package'], ['html']] as const)('refuses a declared %s object whose valid-CRC bytes differ, before any Runtime write', async (which) => {
    const scene = liveScene();
    const original = which === 'package' ? scene.packageBody : scene.html;
    // Same length, different bytes: only the SHA-256 can tell.
    const substitute = original.slice(0, -1) + (original.endsWith('x') ? 'y' : 'x');
    const run = setup(timelineOf(scene), [scene]);

    await expect(run.run(await sceneArchive(timelineOf(scene), [scene], { declare: true, zipBytes: { [which]: substitute } }))).rejects.toThrow('SHA-256 digest does not match');

    expect(run.client.admitTask).not.toHaveBeenCalled();
    expect(run.client.ingestProjectObject).not.toHaveBeenCalled();
    noObjectWrites(run);
  });

  it('refuses substituted ordinary media even when the Runtime already manages that digest, with no Runtime write at all', async () => {
    const scene = liveScene();
    const run = setup(timelineOf(scene), [scene]);
    // Same declared digest and size, other bytes: the ZIP's own CRC is valid, the SHA-256 is not.
    await expect(run.run(await sceneArchive(timelineOf(scene), [scene], { mediaBytes: 'TINY MEDIA PAYLOAD' }))).rejects.toThrow('SHA-256 digest does not match');
    expect(run.client.admitTask).not.toHaveBeenCalled();
    expect(run.client.ingestProjectObject).not.toHaveBeenCalled();
    noObjectWrites(run);
  });

  it('refuses a declared media entry that is missing, or an extra unreferenced one, with no Runtime write', async () => {
    const scene = liveScene();
    const rezip = async (blob: Blob, change: (entries: Array<{ name: string; bytes: Uint8Array }>) => Array<{ name: string; bytes: Uint8Array }>) => {
      const read = await readStoredZip(blob);
      const entries = await Promise.all(read.map(async (entry) => ({ name: entry.name, bytes: new Uint8Array(await entry.blob.arrayBuffer()) })));
      const out: Uint8Array[] = [];
      await writeStoredZip(change(entries).map(({ name, bytes }) => ({ name, size: bytes.length, stream: () => new ReadableStream({ start(c) { c.enqueue(bytes); c.close(); } }) })), new WritableStream({ write(chunk) { out.push(chunk.slice()); } }));
      return new Blob(out);
    };
    const base = await sceneArchive(timelineOf(scene), [scene]);

    const missing = setup(timelineOf(scene), [scene]);
    await expect(missing.run(await rezip(base, (entries) => entries.filter((entry) => !entry.name.startsWith('media/'))))).rejects.toThrow('missing media/');
    expect(missing.client.admitTask).not.toHaveBeenCalled();
    expect(missing.client.ingestProjectObject).not.toHaveBeenCalled();
    noObjectWrites(missing);

    const extra = setup(timelineOf(scene), [scene]);
    await expect(extra.run(await rezip(base, (entries) => [...entries, { name: `media/${'e'.repeat(64)}`, bytes: new Uint8Array([1]) }]))).rejects.toThrow('unlisted entry');
    expect(extra.client.admitTask).not.toHaveBeenCalled();
    expect(extra.client.ingestProjectObject).not.toHaveBeenCalled();
    noObjectWrites(extra);
  });

  it('refuses a prepared publication that adds media beyond the archive and its scene objects, before any media or scene write', async () => {
    const scene = liveScene();
    const run = setup(timelineOf(scene), [scene], { preparedMedia: [sha(scene.packageBody), sha(scene.html), '9'.repeat(64)] });
    await expect(run.run(await sceneArchive(timelineOf(scene), [scene]))).rejects.toThrow('does not match the archive media manifest');
    noObjectWrites(run);
  });

  it.each([
    ['drops the scene', (_scene: Scene) => []],
    ['rewrites the scene', (scene: Scene) => [{ ...scene, packageBody: scene.packageBody.replace('"duration":4', '"duration":4.5') }]],
  ])('refuses a prepared publication that %s, before any media or scene write', async (_name, prepared) => {
    const scene = liveScene();
    const preparedScenes = prepared(scene);
    const run = setup(timelineOf(scene), [scene], { preparedScenes });
    await expect(run.run(await sceneArchive(timelineOf(scene), [scene]))).rejects.toThrow(/changed the embedded live scenes|does not match its revision digest/);
    noObjectWrites(run);
  });

  describe('which clips a scene may come from', () => {
    const malformed = { revision: `sha256:${'1'.repeat(64)}`, source: {}, packageBody: '{', html: '' };

    it('materializes scenes in the parent and in a placed shot, and only those', async () => {
      const parent = liveScene('<p>parent</p>');
      const placed = liveScene('<p>placed</p>');
      const unplaced = liveScene('<p>unplaced</p>');
      const stale = liveScene('<p>stale</p>');
      const opaque = liveScene('<p>opaque</p>');
      const timeline = timelineOf(undefined, {
        parent: [sceneClip(parent, 'p')],
        shots: { 'shot-1': [sceneClip(placed, 's1')], 'shot-2': [sceneClip(unplaced, 's2')] },
        placed: ['shot-1'],
        extra: { base_parent: { clips: [sceneClip(stale)] }, extension: { notes: [sceneClip(opaque)] } },
      });
      const run = setup(timeline, [parent, placed]);
      await run.run(await sceneArchive(timeline, [parent, placed]));
      expect(sceneIngests(run.stored).map((item) => item.text).sort()).toEqual([parent.packageBody, parent.html, placed.packageBody, placed.html].sort());
      expect(run.commits).toHaveLength(1);
    });

    it('is neither authorized nor refused by scene-shaped data outside the reachable clips', async () => {
      const parent = liveScene('<p>parent</p>');
      const timeline = timelineOf(parent, {
        shots: { 'shot-2': [sceneClip(malformed)] },
        extra: { base_parent: { clips: [sceneClip(malformed)] }, extension: { twins: [sceneClip(malformed, 'twin')] } },
      });
      const run = setup(timeline, [parent]);
      await run.run(await sceneArchive(timeline, [parent]));
      expect(sceneIngests(run.stored).map((item) => item.text).sort()).toEqual([parent.packageBody, parent.html].sort());
    });

    it('collects a placed child scene spelled with local_clips and clip_type, as Runtime expands it', async () => {
      const parent = liveScene('<p>parent</p>');
      const aliased = liveScene('<p>aliased</p>');
      const { clipType: _type, ...rest } = sceneClip(aliased, 'alias');
      const timeline = timelineOf(parent, { placed: ['shot-1'] });
      (timeline.shots as Record<string, unknown>)['shot-1'] = { internal_timeline: { local_clips: [{ ...rest, clip_type: 'haus.astrid.liveScene' }] } };
      const run = setup(timeline, [parent, aliased]);
      await run.run(await sceneArchive(timeline, [parent, aliased]));
      expect(sceneIngests(run.stored).map((item) => item.text).sort()).toEqual([parent.packageBody, parent.html, aliased.packageBody, aliased.html].sort());
    });

    it('lets a child clips list win over local_clips, and never reads a child config.clips twin', async () => {
      const parent = liveScene('<p>parent</p>');
      const twin = liveScene('<p>twin</p>');
      const fallback = liveScene('<p>fallback</p>');
      const timeline = timelineOf(parent, { placed: ['shot-1', 'shot-2'] });
      (timeline.shots as Record<string, unknown>)['shot-1'] = { internal_timeline: { clips: [], config: { clips: [sceneClip(twin, 'twin')] } } };
      // `clips` is present (even empty), so Runtime never falls back to local_clips.
      (timeline.shots as Record<string, unknown>)['shot-2'] = { internal_timeline: { clips: [], local_clips: [sceneClip(fallback, 'fb')] } };
      const run = setup(timeline, [parent]);
      await run.run(await sceneArchive(timeline, [parent]));
      expect(sceneIngests(run.stored).map((item) => item.text).sort()).toEqual([parent.packageBody, parent.html].sort());
    });

    it('does not treat a clip_type scene shadowed by clipType as a scene', async () => {
      const parent = liveScene('<p>parent</p>');
      const hidden = liveScene('<p>hidden</p>');
      const timeline = timelineOf(undefined, { parent: [sceneClip(parent, 'p'), { ...sceneClip(hidden, 'h'), clipType: 'media', clip_type: 'haus.astrid.liveScene' }] });
      const run = setup(timeline, [parent]);
      await run.run(await sceneArchive(timeline, [parent]));
      expect(sceneIngests(run.stored).map((item) => item.text).sort()).toEqual([parent.packageBody, parent.html].sort());
    });

    it('refuses a malformed scene in a reachable placed shot, and parent clips that disagree with config.clips', async () => {
      const parent = liveScene('<p>parent</p>');
      const bad = timelineOf(parent, { shots: { 'shot-1': [sceneClip(malformed)] }, placed: ['shot-1'] });
      await expect(setup(bad, [parent]).run(await sceneArchive(bad, [parent]))).rejects.toThrow('shots[shot-1]');

      const split = { ...timelineOf(parent), parent: { revision_id: 'p', clips: [sceneClip(parent)], config: { clips: [{ id: 'other' }] } } };
      await expect(setup(split, [parent]).run(await sceneArchive(split, [parent]))).rejects.toThrow('clips and config.clips disagree');
    });
  });

  it('exports the verified inline bytes of a scene the Runtime has not stored, and a tampered envelope refuses the export', async () => {
    const scene = liveScene();
    const timeline = timelineOf(scene);
    const rows = [{ sha256: sha(scene.packageBody), size: bytesOf(scene.packageBody).byteLength, media_type: 'application/json', original_name: 'scene.package.json' },
      { sha256: sha(scene.html), size: bytesOf(scene.html).byteLength, media_type: 'text/html', original_name: 'scene.html' }];
    const planFor = (value: unknown, media = rows) => ({ manifest: { format: 'astrid.timeline/1', name: 'Scene', media, elements: [], transcripts: [] }, timeline: value, transcripts: {}, media });
    const exportWith = async (plan: unknown) => {
      let written: Blob | undefined;
      download.mockImplementation((blob: Blob) => { written = blob; });
      const errors: string[] = [];
      const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
        // The saved head is inline-only: the Runtime's object store has neither scene object.
        if (String(input).includes(`/v1/objects/sha256%3A${rows[0]!.sha256}`) || String(input).includes(`/v1/objects/sha256%3A${rows[1]!.sha256}`)) return new Response('missing', { status: 404 });
        const body = JSON.stringify(plan);
        return new Response(body, { status: 200, headers: { 'Content-Type': 'application/json', 'Content-Length': String(bytesOf(body).length) } });
      });
      const client = {
        listCapabilities: vi.fn(async () => ({ items: [{ capability_id: 'rendering.timeline_export_plan', definition_digest: 'd', status: 'ready', estimated_scratch_bytes: 0, estimated_output_bytes: 0 }], next_cursor: null })),
        admitTask: vi.fn(async () => ({ task_id: 'plan', state: 'succeeded' })), getTask: vi.fn(),
        listManagedOutputs: vi.fn(async () => ({ items: [{ output_port: 'plan', digest: artifactDigest }], next_cursor: null })),
        ingestProjectObject: vi.fn(), getProjectObjectLocation: vi.fn(), importProjectMedia: vi.fn(), importTimeline: vi.fn(),
      };
      await exportTimelineArchive({ projectId: 'p', timelineId: 't', timelineName: 'Scene', flushPendingSave: async () => undefined }, {
        client: client as never, fetchImpl: fetchImpl as never,
        toast: { loading: () => 'x', update: () => undefined, success: () => undefined, warning: () => undefined, error: (message, _id, description) => errors.push(`${message}: ${description}`) },
      });
      return { written, errors };
    };

    const ok = await exportWith(planFor(timeline));
    expect(ok.errors).toEqual([]);
    const entries = await readStoredZip(ok.written!);
    const byName = new Map(entries.map((entry) => [entry.name, entry]));
    expect(await byName.get(`media/${rows[0]!.sha256}`)!.blob.text()).toBe(scene.packageBody);
    expect(await byName.get(`media/${rows[1]!.sha256}`)!.blob.text()).toBe(scene.html);

    const tampered = await exportWith(planFor(timelineOf({ ...scene, html: `${scene.html}!` })));
    expect(tampered.errors.join(' ')).toContain('entry digest does not match the HTML');
    const wrongSize = await exportWith(planFor(timeline, [{ ...rows[0]!, size: 1 }, rows[1]!]));
    expect(wrongSize.errors.join(' ')).toContain('size that differs');
  });
});
