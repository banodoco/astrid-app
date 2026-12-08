import { describe, expect, it, vi } from 'vitest';
import { clipCopyFailure, clipCopySelection, createClipCopyClient } from './clipCopyClient.ts';
import { clipCopyFixtureResult } from '../compositions/fixtures/clipCopy.ts';
import type { AstridRuntimeClient } from '@/integrations/runtime/client.ts';
import type { ResolvedTimelineConfig } from '../types/index.ts';

const selection = { project: 'project', revision: 'revision-1', clip: 'clip' };
const signal = () => new AbortController().signal;
function fixture(value: unknown = { data: clipCopyFixtureResult(), receipt: {} }, status = 200) {
  const runtime = {
    baseUrl: '/api/runtime', ensureSession: vi.fn().mockResolvedValue({}), readStatus: vi.fn().mockResolvedValue({}),
    objectContentUrl: (id: string) => `/api/runtime/v1/objects/${encodeURIComponent(id)}`,
  };
  const fetcher = vi.fn().mockImplementation(async () => new Response(JSON.stringify(value), { status }));
  return { runtime, fetcher, client: createClipCopyClient(runtime as unknown as AstridRuntimeClient, fetcher) };
}

describe('CR-5 clip copy client', () => {
  it.each(['lookup', 'render'] as const)('sends only the saved selector through the %s route and keeps the supplied request key', async mode => {
    const { client, runtime, fetcher } = fixture();
    const abort = signal();
    await client[mode](selection, 'one-operation', abort);
    await client[mode](selection, 'one-operation', abort);
    expect(runtime.ensureSession).toHaveBeenCalledTimes(2);
    expect(runtime.readStatus).toHaveBeenCalledTimes(2);
    expect(fetcher).toHaveBeenCalledTimes(2);
    for (const [url, init] of fetcher.mock.calls) {
      expect(url).toBe(`/api/runtime/v1/clip-renders${mode === 'lookup' ? '/lookup' : ''}`);
      expect(init).toMatchObject({ method: 'POST', signal: abort, redirect: 'error', cache: 'no-store',
        headers: { 'Idempotency-Key': 'one-operation', 'Content-Type': 'application/json' } });
      expect(JSON.parse(init.body)).toEqual(selection);
    }
    expect(runtime.readStatus.mock.invocationCallOrder[0]).toBeLessThan(fetcher.mock.invocationCallOrder[0]);
    expect(client.objectUrl('object/id')).toBe('/api/runtime/v1/objects/object%2Fid');
  });

  it('uses the server currentness and admits no browser-supplied snapshot fields', async () => {
    const { client, fetcher } = fixture({ data: clipCopyFixtureResult({ current: false }), receipt: {} });
    const result = await client.lookup({ ...selection, current: true, snapshot: {} } as typeof selection, 'key', signal());
    expect(result.copy?.current).toBe(false);
    expect(JSON.parse(fetcher.mock.calls[0][1].body)).toEqual(selection);
  });

  it.each(['project_id', 'revision_id', 'clip'] as const)('refuses a response for another %s', async field => {
    const { client } = fixture({ data: { ...clipCopyFixtureResult(), [field]: 'foreign' }, receipt: {} });
    await expect(client.lookup(selection, 'key', signal())).rejects.toThrow('different saved clip');
  });

  it('refuses an uncommitted response and missing managed output identities', async () => {
    await expect(fixture({ data: clipCopyFixtureResult() }).client.lookup(selection, 'key', signal())).rejects.toThrow('committed receipt');
    const data = clipCopyFixtureResult();
    data.copy!.outputs.contact_sheet.object_id = '';
    await expect(fixture({ data, receipt: {} }).client.lookup(selection, 'key', signal())).rejects.toThrow('verified managed media');
  });

  it('preserves a stale-revision refusal', async () => {
    const { client } = fixture({ code: 'conflict', message: 'Save the current revision', details: { reason: 'stale_head' } }, 409);
    await expect(client.render(selection, 'key', signal())).rejects.toMatchObject({ status: 409, details: { reason: 'stale_head' } });
  });

  it('never sends a mutation after an identity fence or cancellation', async () => {
    const { client, runtime, fetcher } = fixture();
    runtime.readStatus.mockRejectedValue(new Error('Runtime instance changed'));
    await expect(client.render(selection, 'key', signal())).rejects.toThrow('Runtime instance changed');
    const controller = new AbortController(); controller.abort();
    await expect(client.render(selection, 'key', controller.signal)).rejects.toThrow();
    expect(fetcher).not.toHaveBeenCalled();
  });

  it('requires a saved revision for the selected project', () => {
    const config: ResolvedTimelineConfig = { output: { resolution: '320x180', fps: 12, file: 'film.mp4' }, registry: {}, tracks: [], clips: [],
      app: { canonicalComposition: { projectId: 'project', headRevisionId: 'revision-1' } } };
    expect(clipCopySelection(config, 'project', 'clip')).toEqual(selection);
    expect(clipCopySelection(config, 'other', 'clip')).toBeNull();
    expect(clipCopySelection({ ...config, app: {} }, 'project', 'clip')).toBeNull();
  });

  it('surfaces terminal task errors and cancellation', () => {
    expect(clipCopyFailure(clipCopyFixtureResult({ state: 'running' }))).toBeNull();
    expect(clipCopyFailure(clipCopyFixtureResult({ state: 'failed', error: 'Renderer unavailable' }))).toBe('Renderer unavailable');
    expect(clipCopyFailure(clipCopyFixtureResult({ state: 'cancelled' }))).toBe('Clip render cancelled.');
  });
});
