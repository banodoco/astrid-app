import { describe, expect, it, vi } from 'vitest';

import { AstridLocalTaskRoutes } from './taskRoutes';
import type { AstridBridgeTransport } from './transport';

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
      { projectSlug: 'demo' },
    );

    await expect(routes.events('task/1', { cursor: 'cursor/opaque', limit: 12 }))
      .resolves.toMatchObject({ items: [event], next_cursor: 'cursor-2' });
    expect(requestJson).toHaveBeenCalledWith(
      '/v1/events?aggregate_id=task%2F1&limit=12&cursor=cursor%2Fopaque',
      {}, expect.anything(), 'task events',
    );
  });

  it('rejects an unbounded or invalid event limit before transport', async () => {
    const requestJson = vi.fn();
    const routes = new AstridLocalTaskRoutes(
      { requestJson } as unknown as AstridBridgeTransport,
      { projectSlug: 'demo' },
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
    const routes = new AstridLocalTaskRoutes({ requestJson } as unknown as AstridBridgeTransport, { projectSlug: 'demo' });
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
    const routes = new AstridLocalTaskRoutes({ requestJson } as unknown as AstridBridgeTransport, { projectSlug: 'demo' });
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
