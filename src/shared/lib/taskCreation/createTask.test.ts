import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from 'vitest';

vi.mock('@/shared/lib/errorHandling/runtimeError', () => ({
  normalizeAndPresentAndRethrow: (error: unknown) => {
    throw error;
  },
}));

import { createTask, ingestProjectInput, ingestProjectInputFromUrl } from './createTask';
import { createFakeRuntimeRouter, type FakeRuntimeRouter } from '@/test/fakeRuntimeRouter.ts';
import {
  bridgeTaskAdmissionRequestSchema,
  type RuntimeCapability,
} from '@/tools/video-editor/data/bridgeContract.ts';

const FAKE_ORIGIN = 'http://bridge.fake';

let router: FakeRuntimeRouter;
let fetchMock: Mock;

beforeEach(() => {
  router = createFakeRuntimeRouter();
  fetchMock = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input), FAKE_ORIGIN);
    return await router.handle(new Request(`${FAKE_ORIGIN}${url.pathname}${url.search}`, init));
  });
  vi.stubGlobal('fetch', fetchMock);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function lastAdmitCall(): { url: string; init: RequestInit } {
  const admissionCalls = fetchMock.mock.calls.filter(([input, init]) => {
    const url = new URL(input instanceof Request ? input.url : String(input), FAKE_ORIGIN);
    return url.pathname.endsWith('/tasks') && (init as RequestInit | undefined)?.method === 'POST';
  });
  expect(admissionCalls.length).toBeGreaterThan(0);
  const [input, init] = admissionCalls[admissionCalls.length - 1] as [RequestInfo | URL, RequestInit];
  const url = new URL(input instanceof Request ? input.url : String(input), FAKE_ORIGIN);
  return { url: url.pathname, init };
}

function lastAdmitBody(): Record<string, unknown> {
  const { init } = lastAdmitCall();
  return JSON.parse(init.body as string) as Record<string, unknown>;
}

function admissionParams(overrides: Record<string, unknown> = {}) {
  return {
    project: 'demo-project',
    capability_id: 'astrid.image_generation',
    capability_digest: `sha256:${'a'.repeat(64)}`,
    schema_version: '1' as const,
    input_object_ids: [],
    spec: {
      family: 'image_generation',
      params: { prompt: 'hi' },
      output_policy: {},
    },
    storage_estimate: {
      scratch_bytes: 0,
      output_bytes: 0,
    },
    settlement_effect: {},
    ...overrides,
  };
}

function catalogCapability(overrides: Partial<RuntimeCapability> = {}): RuntimeCapability {
  return {
    capability_id: 'astrid.image_generation',
    definition_digest: `sha256:${'a'.repeat(64)}`,
    status: 'ready',
    required_resource_keys: [],
    estimated_scratch_bytes: 0,
    estimated_output_bytes: 0,
    ...overrides,
  };
}

function stubCapabilityCatalog(
  pages: Array<{ items: RuntimeCapability[]; next_cursor: string | null }>,
): Mock {
  const bridgeFetch = fetchMock;
  let pageIndex = 0;
  const fetchWithCatalog = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input), FAKE_ORIGIN);
    if (url.pathname.endsWith('/v1/capabilities') && (init?.method ?? 'GET') === 'GET') {
      const page = pages[Math.min(pageIndex++, pages.length - 1)];
      return new Response(JSON.stringify(page), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return await bridgeFetch(input, init);
  });
  vi.stubGlobal('fetch', fetchWithCatalog);
  return fetchWithCatalog;
}

function hasAdmissionPost(fetchCalls: Mock['mock']['calls']): boolean {
  return fetchCalls.some(([input, init]) => {
    const url = new URL(input instanceof Request ? input.url : String(input), FAKE_ORIGIN);
    return url.pathname.endsWith('/tasks') && (init as RequestInit | undefined)?.method === 'POST';
  });
}

describe('createTask R1 admission over the fake bridge router', () => {
  it('rejects legacy family envelopes before any Runtime request', async () => {
    await expect(createTask({
      project_id: 'demo-project',
      family: 'travel_between_images',
      input: { prompt: 'legacy' },
    })).rejects.toThrow('Legacy task family travel_between_images is unsupported');
    expect(router.state.admissions).toBe(0);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('admits with a per-call Idempotency-Key header and maps the response', async () => {
    const result = await createTask({
      ...admissionParams(),
    });

    const { url, init } = lastAdmitCall();
    // Neutral Runtime admission route + required receipt header.
    expect(url).toBe('/api/astrid/v1/tasks');
    const headers = init.headers as Record<string, string>;
    expect(headers['Idempotency-Key']).toEqual(expect.any(String));
    expect(headers['Idempotency-Key'].length).toBeGreaterThan(0);

    expect(result.task_id).toBeTruthy();
    expect(result.status).toBe('Queued');
  });

  it('admits the atomic generation variant append effect through the bridge schema', async () => {
    const request = admissionParams({
      settlement_effect: {
        effect_type: 'generation.variant.append',
        target_id: 'generation-1',
        expected_version: 3,
        payload: {
          source_variant_id: 'variant-1',
          source_object_id: `sha256:${'1'.repeat(64)}`,
          variant_type: 'magic_edit',
          output_name: 'generated_images',
          output_ordinal: 0,
          primary_policy: 'preserve',
        },
      },
    });

    await expect(createTask(request)).resolves.toEqual(expect.objectContaining({ task_id: expect.any(String) }));
    expect(lastAdmitBody()).toEqual(request);
  });

  it('admits the Runtime-owned new-generation settlement effect through the bridge schema', async () => {
    const request = admissionParams({
      settlement_effect: {
        effect_type: 'generation.create_with_variant',
        target_id: 'project-1',
        payload: {
          generation_type: 'video',
          metadata: {
            params: {
              tool_type: 'character-animate',
              content_type: 'video',
            },
          },
          variant_type: 'character_animation',
          output_name: 'animated_video',
          output_ordinal: 0,
          primary_policy: 'preserve',
        },
      },
    });

    await expect(createTask(request)).resolves.toEqual(expect.objectContaining({ task_id: expect.any(String) }));
    expect(lastAdmitBody()).toEqual(request);
  });

  it('forwards producer GEN intent and typed generation publication unchanged', async () => {
    const request = admissionParams({
      generation_intent: {
        version: 1,
        modality: 'video',
        partial_success_policy: 'allow',
        groups: [{
          group_key: 'main',
          selectors: [{ selector: 'video', ordinal: 0, variant_key: 'original' }],
        }],
      },
      settlement_effect: {
        effect_type: 'generation.publish_v1',
        target_id: 'project-1',
        payload: {
          version: 1,
          modality: 'video',
          generation_type: 'multi_output_render',
          metadata: { prompt: 'bounded publish' },
          partial_success_policy: 'allow',
          groups: [{
            group_key: 'main',
            selectors: [{
              selector: 'video',
              ordinal: 0,
              variant_key: 'original',
              output_port: 'video',
            }],
          }],
        },
      },
    });

    await expect(createTask(request)).resolves.toEqual(expect.objectContaining({ task_id: expect.any(String) }));
    expect(lastAdmitBody()).toEqual(request);
  });

  it('ingests producer bytes into project CAS without turning locators into IDs', async () => {
    const input = new Blob([new Uint8Array([7, 0, 255])], { type: 'image/png' });
    const committed = await ingestProjectInput('demo-project', input);
    expect(committed.object_id).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect([...router.state.runtimeObjectBodies.get(committed.object_id)!]).toEqual([7, 0, 255]);
  });

  it('fetches URL bytes before CAS ingest and preserves the verified media type', async () => {
    const sourceBytes = new Uint8Array([1, 2, 3, 4]);
    const runtimeFetch = fetchMock;
    const sourceFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(input instanceof Request ? input.url : String(input), 'http://bridge.fake');
      if (url.pathname === '/source.png') {
        return new Response(sourceBytes, {
          status: 200,
          headers: { 'content-type': 'image/png' },
        });
      }
      return await runtimeFetch(input, init);
    });
    vi.stubGlobal('fetch', sourceFetch);

    const committed = await ingestProjectInputFromUrl(
      'demo-project',
      'http://bridge.fake/source.png',
    );

    expect(committed.object_id).toBe(`sha256:${await (async () => {
      const digest = await crypto.subtle.digest('SHA-256', sourceBytes);
      return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
    })()}`);
    expect(committed.media_type).toBe('image/png');
    expect(committed.size).toBe(sourceBytes.byteLength);
    expect(committed.filename).toBe('source.png');
  });

  it('rejects corrupt image bytes before project CAS ingest', async () => {
    const sourceFetch = vi.fn(async () => new Response(new Uint8Array([1, 2, 3, 4]), {
      status: 200,
      headers: { 'content-type': 'image/png' },
    }));
    vi.stubGlobal('fetch', sourceFetch);

    await expect(ingestProjectInputFromUrl(
      'demo-project',
      'http://bridge.fake/source.png',
      { maxBytes: 512_000, requireImage: true },
    )).rejects.toThrow('do not match');
    expect(router.state.runtimeObjectBodies.size).toBe(0);
  });

  it('rejects locator-shaped input IDs before catalog or admission', async () => {
    await expect(createTask(admissionParams({
      input_object_ids: ['https://example.com/image.png'],
    }))).rejects.toThrow('canonical HC-04');
    expect(router.state.admissions).toBe(0);
  });

  it('accepts ordered unique input IDs and rejects duplicate IDs at admission validation', () => {
    const first = `sha256:${'1'.repeat(64)}`;
    const second = `sha256:${'2'.repeat(64)}`;

    expect(bridgeTaskAdmissionRequestSchema.safeParse(admissionParams({
      input_object_ids: [first, second],
    })).success).toBe(true);
    expect(bridgeTaskAdmissionRequestSchema.safeParse(admissionParams({
      input_object_ids: [first, first],
    })).success).toBe(false);
  });

  it('fails closed on a catalog digest mismatch before admission', async () => {
    await expect(createTask(admissionParams({
      capability_digest: `sha256:${'b'.repeat(64)}`,
    }))).rejects.toThrow('digest mismatch');
    expect(router.state.admissions).toBe(0);
  });

  it('rejects a non-ready catalog capability through createTask before admission', async () => {
    const fetchWithCatalog = stubCapabilityCatalog([{
      items: [catalogCapability({ status: 'unavailable', unavailable_reason: 'model_missing' })],
      next_cursor: null,
    }]);

    await expect(createTask(admissionParams())).rejects.toThrow('capability is not ready');
    expect(router.state.admissions).toBe(0);
    expect(hasAdmissionPost(fetchWithCatalog.mock.calls)).toBe(false);
  });

  it('rejects duplicate catalog capability IDs through createTask before admission', async () => {
    const duplicate = catalogCapability();
    const fetchWithCatalog = stubCapabilityCatalog([
      { items: [duplicate], next_cursor: 'page-2' },
      { items: [duplicate], next_cursor: null },
    ]);

    await expect(createTask(admissionParams())).rejects.toThrow('duplicate ID');
    expect(router.state.admissions).toBe(0);
    expect(hasAdmissionPost(fetchWithCatalog.mock.calls)).toBe(false);
  });

  it('rejects a catalog cursor cycle through createTask before admission', async () => {
    const fetchWithCatalog = stubCapabilityCatalog([
      { items: [catalogCapability()], next_cursor: 'page-2' },
      { items: [], next_cursor: 'page-2' },
    ]);

    await expect(createTask(admissionParams())).rejects.toThrow('cursor cycle detected');
    expect(router.state.admissions).toBe(0);
    expect(hasAdmissionPost(fetchWithCatalog.mock.calls)).toBe(false);
  });

  it('rejects a project object not authorized by the Runtime catalog before admission', async () => {
    const foreignObjectId = `sha256:${'9'.repeat(64)}`;

    await expect(createTask(admissionParams({
      input_object_ids: [foreignObjectId],
    }))).rejects.toThrow('not authorized for project');
    expect(router.state.admissions).toBe(0);
    expect(fetchMock.mock.calls.some(([input, init]) => {
      const url = new URL(input instanceof Request ? input.url : String(input), FAKE_ORIGIN);
      return url.pathname.endsWith('/tasks') && (init as RequestInit | undefined)?.method === 'POST';
    })).toBe(false);
  });

  it('keeps one idempotency key across the transport retry of the same admission', async () => {
    let admissionCalls = 0;
    const idempotencyKeys: string[] = [];
    const admissionBodies: unknown[] = [];
    const flakyFetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(input instanceof Request ? input.url : String(input), FAKE_ORIGIN);
      const isAdmission = url.pathname.endsWith('/tasks') && init?.method === 'POST';
      if (isAdmission) {
        admissionCalls += 1;
        const headers = (init?.headers ?? {}) as Record<string, string>;
        idempotencyKeys.push(headers['Idempotency-Key']);
        admissionBodies.push(init?.body);
        if (admissionCalls === 1) {
          throw new Error('connection reset');
        }
      }
      return await router.handle(new Request(`${FAKE_ORIGIN}${url.pathname}${url.search}`, init));
    });
    vi.stubGlobal('fetch', flakyFetch);

    await createTask({
      ...admissionParams({ spec: {
        family: 'image_generation',
        params: { prompt: 'retry' },
        output_policy: {},
        producer_origin: 'astrid-app.edit-images.v1',
      } }),
    });

    // Both attempts carried the SAME receipt key; only one task committed.
    expect(idempotencyKeys.length).toBe(2);
    expect(idempotencyKeys[0]).toBe(idempotencyKeys[1]);
    expect(admissionBodies[0]).toBe(admissionBodies[1]);
    expect(JSON.parse(admissionBodies[0] as string).spec.producer_origin).toBe('astrid-app.edit-images.v1');
    expect(router.state.admissions).toBe(1);
  });

  it('uses a distinct receipt key for each deliberate new admission', async () => {
    await createTask(admissionParams({
      spec: {
        family: 'image_generation',
        params: { prompt: 'first deliberate generation' },
        output_policy: {},
      },
    }));
    const firstKey = (lastAdmitCall().init.headers as Record<string, string>)['Idempotency-Key'];

    await createTask(admissionParams({
      spec: {
        family: 'image_generation',
        params: { prompt: 'second deliberate generation' },
        output_policy: {},
      },
    }));
    const secondKey = (lastAdmitCall().init.headers as Record<string, string>)['Idempotency-Key'];

    expect(firstKey).toEqual(expect.any(String));
    expect(secondKey).toEqual(expect.any(String));
    expect(secondKey).not.toBe(firstKey);
    expect(router.state.admissions).toBe(2);
  });

  it('serializes the canonical ordered CAS admission without legacy fields', async () => {
    const request = admissionParams({
      input_object_ids: [`sha256:${'1'.repeat(64)}`, `sha256:${'2'.repeat(64)}`],
    });

    await createTask(request);

    expect(lastAdmitBody()).toEqual(request);
    expect(lastAdmitBody()).not.toHaveProperty('project_id');
    expect(lastAdmitBody()).not.toHaveProperty('family');
    expect(lastAdmitBody()).not.toHaveProperty('input');
    expect(lastAdmitBody()).not.toHaveProperty('materialized_inputs');
    expect(lastAdmitBody()).not.toHaveProperty('idempotency_key');
  });

  it('preserves only the producer classification on the inner spec through canonical admission', async () => {
    const request = admissionParams();
    await createTask(request);
    const untagged = lastAdmitCall().init.body;
    expect(untagged).toBe(JSON.stringify(request));
    const tagged = { ...request, spec: { ...request.spec, producer_origin: 'astrid-app.edit-images.v1' as const } };
    await createTask(tagged);
    expect(lastAdmitCall().init.body).toBe(JSON.stringify(tagged));
    expect(lastAdmitBody()).toEqual(tagged);
    expect(router.state.admissions).toBe(2);
  });

  it('rejects wrong, null, flat, and authority-like producer fields at strict admission', async () => {
    const request = admissionParams();
    const invalid = [
      { ...request, spec: { ...request.spec, producer_origin: 'astrid-app.lightbox.v1' } },
      { ...request, spec: { ...request.spec, producer_origin: null } },
      { ...request, producer_origin: 'astrid-app.edit-images.v1' },
      { ...request, spec: { ...request.spec, producer_origin: 'astrid-app.edit-images.v1', actor_id: 'alice' } },
    ];
    for (const candidate of invalid) {
      expect(bridgeTaskAdmissionRequestSchema.safeParse(candidate).success).toBe(false);
      await expect(createTask(candidate as never)).rejects.toThrow();
    }
    expect(fetchMock).not.toHaveBeenCalled();
    expect(router.state.admissions).toBe(0);
  });
});
