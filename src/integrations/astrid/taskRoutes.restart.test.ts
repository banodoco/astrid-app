import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createFakeRuntimeRouter, type FakeRuntimeRouter } from '@/test/fakeRuntimeRouter.ts';
import { AstridLocalTaskRoutes } from './taskRoutes.ts';
import { AstridBridgeTransport } from './transport.ts';
import type { AppStateAuthority } from '@/integrations/runtime/generated';

const ORIGIN = 'http://bridge.fake';
let router: FakeRuntimeRouter;
let routes: AstridLocalTaskRoutes;
/** What the page's verification returns: it follows the Runtime, as a real handshake would. */
let verify: () => Readonly<AppStateAuthority>;

function pushEvents(count: number): void {
  for (let sequence = 1; sequence <= count; sequence += 1) {
    router.state.events.push({
      event_id: String(sequence), sequence, cursor: String(sequence), event_type: 'task.progress',
      aggregate_type: 'task', aggregate_id: 'task-1', payload: {}, occurred_at: '2026-09-06T00:00:00Z',
    });
  }
}

beforeEach(() => {
  router = createFakeRuntimeRouter();
  verify = () => router.authority();
  routes = new AstridLocalTaskRoutes(new AstridBridgeTransport({ baseUrl: ORIGIN }), { projectSlug: 'demo-project', authority: async () => verify() });
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(input instanceof Request ? input.url : String(input), ORIGIN);
    return await router.handle(new Request(`${ORIGIN}${url.pathname}${url.search}`, init));
  }));
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('task reads against a Runtime that checks the bound authority tuple', () => {
  it('answers a read bound to the Runtime\'s own tuple and refuses a stale one with 409', async () => {
    pushEvents(1);
    const first = router.authority();
    await expect(routes.events('task-1', { authority: first })).resolves.toMatchObject({ items: [expect.anything()] });
    router.retarget({ runtime_session_id: 'session-after-restart' });
    await expect(routes.events('task-1', { authority: first })).rejects.toMatchObject({ status: 409 });
    await expect(routes.list({ authority: first })).rejects.toMatchObject({ status: 409 });
    // A fresh first page binds to the Runtime as it is now.
    await expect(routes.events('task-1')).resolves.toMatchObject({ items: [expect.anything()] });
    await expect(routes.list()).resolves.toMatchObject({ tasks: [] });
  });

  it.each([
    ['restarts', { runtime_session_id: 'session-after-restart' }],
    ['is replaced by another instance', { runtime_instance_id: 'instance-elsewhere' }],
    ['is retargeted to another realm', { realm_id: 'realm-elsewhere' }],
    ['is retargeted to another actor', { actor_id: 'actor-elsewhere' }],
  ])('refuses the rest of an event walk when the Runtime %s between pages, and never re-verifies mid-walk', async (_name, change) => {
    pushEvents(3);
    const frozen = router.authority();
    const firstPage = await routes.events('task-1', { limit: 1, authority: frozen });
    expect(firstPage.next_cursor).toBe('p:1');

    router.retarget(change);

    // The continuation keeps the first page's tuple, so the Runtime that answers now refuses it.
    await expect(routes.events('task-1', { limit: 1, cursor: firstPage.next_cursor!, authority: frozen }))
      .rejects.toMatchObject({ status: 409 });
    // A continuation that names no tuple is refused locally: a re-verified one would silently adopt the new Runtime.
    await expect(routes.events('task-1', { limit: 1, cursor: firstPage.next_cursor! })).rejects.toThrow('first page was bound to');
    await expect(routes.list({ cursor: 'p:1' })).rejects.toThrow('first page was bound to');
    // Only the first page and the stale continuation reached the Runtime.
    expect(vi.mocked(fetch)).toHaveBeenCalledTimes(2);
  });

  it('keeps an unrestarted walk going under its first tuple', async () => {
    pushEvents(3);
    const frozen = router.authority();
    const first = await routes.events('task-1', { limit: 1, authority: frozen });
    const second = await routes.events('task-1', { limit: 1, cursor: first.next_cursor!, authority: frozen });
    expect(second.items.map((item) => item.sequence)).toEqual([2]);
  });
});
