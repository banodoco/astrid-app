import { describe, expect, it, vi } from 'vitest';

import { AstridLocalProjectRoutes } from './projectRoutes';
import { AstridLocalTimelineRoutes } from './timelineRoutes';
import type { AstridBridgeTransport } from './transport';

const verified = { actor_id: 'actor-1', realm_id: 'realm-1', runtime_instance_id: 'instance-1', runtime_session_id: 'session-1' };
const row = (slug: string) => ({
  project_id: `project-${slug}`, slug, name: slug, metadata: {}, version: 1,
  created_at: '2026-01-01T00:00:00Z', updated_at: '2026-01-01T00:00:00Z', archived: false,
});

function boundTo(path: string) {
  return JSON.parse(new URL(path, 'http://x').searchParams.get('expected_authority')!);
}

describe('project and timeline enumerations are bound to the verified Runtime authority', () => {
  it('reads every project page under the authority verified once before the first page', async () => {
    const pages = [{ items: [row('a')], next_cursor: 'c2' }, { items: [row('b')], next_cursor: null }];
    const requestJson = vi.fn(async () => pages.shift());
    const authority = vi.fn(async () => verified);
    const routes = new AstridLocalProjectRoutes({ requestJson } as unknown as AstridBridgeTransport, { authority });

    await expect(routes.list()).resolves.toHaveLength(2);

    expect(authority).toHaveBeenCalledTimes(1);
    const paths = requestJson.mock.calls.map(([path]) => path as string);
    expect(paths).toHaveLength(2);
    for (const path of paths) expect(boundTo(path)).toEqual(verified);
    expect(new URL(paths[1], 'http://x').searchParams.get('cursor')).toBe('c2');
  });

  it('reads every timeline page under one authority and returns them all', async () => {
    const pages = [
      { items: [{ timeline_id: 't1', name: 'One' }], next_cursor: 'c2' },
      { items: [{ timeline_id: 't2', name: 'Two' }], next_cursor: null },
    ];
    const requestJson = vi.fn(async () => pages.shift());
    const authority = vi.fn(async () => verified);
    const routes = new AstridLocalTimelineRoutes({ requestJson } as unknown as AstridBridgeTransport, { projectSlug: 'demo', authority });

    const list = await routes.list();

    expect(list.timelines?.map((timeline) => timeline.timeline_id)).toEqual(['t1', 't2']);
    expect(authority).toHaveBeenCalledTimes(1);
    for (const [path] of requestJson.mock.calls as unknown as [string][]) expect(boundTo(path)).toEqual(verified);
  });

  it('fails closed on a repeated timeline cursor', async () => {
    const requestJson = vi.fn(async () => ({ items: [], next_cursor: 'same' }));
    const routes = new AstridLocalTimelineRoutes({ requestJson } as unknown as AstridBridgeTransport, { projectSlug: 'demo', authority: async () => verified });
    await expect(routes.list()).rejects.toThrow('repeated cursor');
  });

  it.each([
    ['unavailable', async () => { throw new Error('Runtime authority unavailable'); }, 'Runtime authority unavailable'],
    ['whitespace-only', async () => ({ ...verified, actor_id: ' ' }), 'verified Runtime authority'],
  ])('sends no request, and no unbound one, when the authority is %s', async (_label, authority, message) => {
    const requestJson = vi.fn();
    const transport = { requestJson } as unknown as AstridBridgeTransport;
    await expect(new AstridLocalProjectRoutes(transport, { authority }).list()).rejects.toThrow(message);
    await expect(new AstridLocalTimelineRoutes(transport, { projectSlug: 'demo', authority }).list()).rejects.toThrow(message);
    expect(requestJson).not.toHaveBeenCalled();
  });
});
