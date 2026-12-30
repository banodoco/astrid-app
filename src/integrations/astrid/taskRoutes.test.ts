import { describe, expect, it, vi } from 'vitest';

import { AstridLocalTaskRoutes } from './taskRoutes';
import type { AstridBridgeTransport } from './transport';

const verified = { actor_id: 'actor-1', realm_id: 'realm-1', runtime_instance_id: 'instance-1', runtime_session_id: 'session-1' };
const authority = async () => verified;

const event = {
  event_id: 'event-1', sequence: 1, cursor: 'cursor-1', event_type: 'core.task.created',
  aggregate_type: 'task', aggregate_id: 'task/1', payload: { state: 'queued' },
  occurred_at: '2026-09-24T10:00:00.000Z',
};

describe('Astrid task event reads', () => {
  it('forwards a bounded limit and opaque cursor as a Runtime read', async () => {
    const requestJson = vi.fn(async () => ({ items: [event], next_cursor: 'cursor-2' }));
    const routes = new AstridLocalTaskRoutes(
      { requestJson } as unknown as AstridBridgeTransport,
      { projectSlug: 'demo', authority },
    );

    await expect(routes.events('task/1', { cursor: 'cursor/opaque', limit: 12, authority: verified }))
      .resolves.toMatchObject({ items: [event], next_cursor: 'cursor-2' });
    expect(requestJson).toHaveBeenCalledWith(
      `/v1/events?aggregate_id=task%2F1&limit=12&cursor=cursor%2Fopaque&expected_authority=${encodeURIComponent(JSON.stringify(verified))}`,
      {}, expect.anything(), 'task events',
    );
  });

  it('binds every event page of a walk to the authority verified before the first, and never sends one unbound', async () => {
    const requestJson = vi.fn(async () => ({ items: [], next_cursor: null }));
    const second = { ...verified, runtime_session_id: 'session-2' };
    const provider = vi.fn(async () => verified).mockResolvedValueOnce(verified).mockResolvedValue(second);
    const routes = new AstridLocalTaskRoutes({ requestJson } as unknown as AstridBridgeTransport, { projectSlug: 'demo', authority: provider });

    const frozen = await provider();
    await routes.events('task-1', { authority: frozen });
    await routes.events('task-1', { cursor: 'c2', authority: frozen });
    for (const [path] of requestJson.mock.calls as unknown as [string][]) {
      expect(JSON.parse(new URL(path, 'http://x').searchParams.get('expected_authority')!)).toEqual(verified);
    }

    requestJson.mockClear();
    const failing = new AstridLocalTaskRoutes({ requestJson } as unknown as AstridBridgeTransport, {
      projectSlug: 'demo', authority: async () => { throw new Error('Runtime authority unavailable'); },
    });
    await expect(failing.events('task-1')).rejects.toThrow('Runtime authority unavailable');
    expect(requestJson).not.toHaveBeenCalled();
  });

  it.each([
    ['whitespace-only', { ...verified, runtime_session_id: '   ' }],
    ['missing member', { actor_id: 'actor-1', realm_id: 'realm-1', runtime_instance_id: 'instance-1' } as never],
  ])('refuses a %s authority before any request', async (_label, bad) => {
    const requestJson = vi.fn();
    const routes = new AstridLocalTaskRoutes({ requestJson } as unknown as AstridBridgeTransport, { projectSlug: 'demo', authority: async () => bad });
    await expect(routes.list()).rejects.toThrow('verified Runtime authority');
    await expect(routes.events('task-1')).rejects.toThrow('verified Runtime authority');
    expect(requestJson).not.toHaveBeenCalled();
  });

  it('rejects an unbounded or invalid event limit before transport', async () => {
    const requestJson = vi.fn();
    const routes = new AstridLocalTaskRoutes(
      { requestJson } as unknown as AstridBridgeTransport,
      { projectSlug: 'demo', authority },
    );
    await expect(routes.events('task-1', { limit: 101 })).rejects.toThrow('1 to 100');
    expect(requestJson).not.toHaveBeenCalled();
  });
});


describe('Astrid task admission producer classification', () => {
  const request = {
    project: 'demo', capability_id: 'generation.generate_image_edit', capability_digest: `sha256:${'a'.repeat(64)}`,
    schema_version: '1' as const, input_object_ids: [],
    spec: { family: 'generation.generate_image_edit', params: { count: 1 }, output_policy: {} },
    storage_estimate: { scratch_bytes: 1, output_bytes: 1 }, settlement_effect: {},
  };

  it.each([undefined, 'astrid-app.edit-images.v1'] as const)('preserves canonical inner spec and reservation bytes for %s', async (producerOrigin) => {
    const stop = new Error('stop after transport capture');
    const requestJson = vi.fn(async () => { throw stop; });
    const routes = new AstridLocalTaskRoutes({ requestJson } as unknown as AstridBridgeTransport, { projectSlug: 'demo', authority });
    const reserve = vi.fn(async () => undefined);
    const assertCurrent = vi.fn();
    const spec = { ...request.spec, ...(producerOrigin === undefined ? {} : { producer_origin: producerOrigin }) };
    // Submit deliberately reordered inner keys.
    const input = { ...request, spec: { ...(producerOrigin === undefined ? {} : { producer_origin: producerOrigin }),
      output_policy: spec.output_policy, params: spec.params, family: spec.family } };
    const body = JSON.stringify({ ...request, spec });
    await expect(routes.admit(input, 'key', { key: 'key', reserve, assertCurrent })).rejects.toBe(stop);
    expect(reserve).toHaveBeenCalledWith({ method: 'POST', path: '/v1/tasks', body, key: 'key' });
    expect(requestJson).toHaveBeenCalledWith('/v1/tasks', {
      method: 'POST', rawBody: body, headers: { 'Content-Type': 'application/json', 'Idempotency-Key': 'key' },
    }, expect.anything(), 'task admission');
    expect(assertCurrent).toHaveBeenCalled();
  });

  it('refuses another producer literal or an actor field before transport and reservation', async () => {
    const requestJson = vi.fn();
    const routes = new AstridLocalTaskRoutes({ requestJson } as unknown as AstridBridgeTransport, { projectSlug: 'demo', authority });
    const reserve = vi.fn(async () => undefined);
    const reservation = { key: 'key', reserve, assertCurrent: vi.fn() };
    for (const spec of [
      { ...request.spec, producer_origin: 'astrid-app.lightbox.v1' },
      { ...request.spec, producer_origin: 'astrid-app.edit-images.v1', actor_id: 'alice' },
    ]) {
      await expect(routes.admit({ ...request, spec } as never, 'key', reservation)).rejects.toThrow();
    }
    expect(reserve).not.toHaveBeenCalled();
    expect(requestJson).not.toHaveBeenCalled();
  });
});

describe('Astrid project task enumeration', () => {
  it('binds the list read to the verified Runtime authority in the Runtime wire shape', async () => {
    const requestJson = vi.fn(async () => ({ items: [], next_cursor: null }));
    const routes = new AstridLocalTaskRoutes({ requestJson } as unknown as AstridBridgeTransport, { projectSlug: 'demo/project', authority });

    await routes.list({ limit: 200, cursor: 'cursor/opaque', authority: verified });

    const [path] = requestJson.mock.calls[0] as unknown as [string];
    const url = new URL(path, 'http://runtime.test');
    expect(url.pathname).toBe('/v1/projects/demo%2Fproject/tasks');
    expect(url.searchParams.get('limit')).toBe('200');
    expect(url.searchParams.get('cursor')).toBe('cursor/opaque');
    expect(url.searchParams.getAll('expected_authority')).toEqual([JSON.stringify(verified)]);
    expect(JSON.parse(url.searchParams.get('expected_authority')!)).toEqual(verified);
  });

  it('sends the authority even when no other filter is given', async () => {
    const requestJson = vi.fn(async () => ({ items: [], next_cursor: null }));
    const routes = new AstridLocalTaskRoutes({ requestJson } as unknown as AstridBridgeTransport, { projectSlug: 'demo', authority });
    await routes.list();
    expect((requestJson.mock.calls[0] as unknown as [string])[0])
      .toBe(`/v1/projects/demo/tasks?${new URLSearchParams({ expected_authority: JSON.stringify(verified) })}`);
  });

  it.each([
    ['an unavailable authority', async () => { throw new Error('Runtime unavailable'); }, 'Runtime unavailable'],
    ['a blank field', async () => ({ ...verified, runtime_session_id: '' }), 'verified Runtime authority'],
    ['a missing field', async () => ({ actor_id: 'a', realm_id: 'r', runtime_instance_id: 'i' }), 'verified Runtime authority'],
  ])('fails before any request with %s', async (_name, provider, message) => {
    const requestJson = vi.fn();
    const routes = new AstridLocalTaskRoutes({ requestJson } as unknown as AstridBridgeTransport, {
      projectSlug: 'demo', authority: provider as never,
    });
    await expect(routes.list()).rejects.toThrow(message);
    expect(requestJson).not.toHaveBeenCalled();
  });
});
