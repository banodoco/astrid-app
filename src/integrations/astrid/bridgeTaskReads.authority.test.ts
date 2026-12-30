import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const runtime = vi.hoisted(() => ({ getAppStateAuthority: vi.fn() }));

vi.mock('@/integrations/runtime/client', () => ({
  AstridRuntimeClient: class {
    getAppStateAuthority = runtime.getAppStateAuthority;
  },
}));

import { listBridgeTasks } from './bridgeTaskReads';

const verified = { actor_id: 'actor-1', realm_id: 'realm-1', runtime_instance_id: 'instance-1', runtime_session_id: 'session-1' };

describe('bridge task reads carry the verified Runtime authority', () => {
  beforeEach(() => {
    runtime.getAppStateAuthority.mockReset();
  });
  afterEach(() => vi.unstubAllGlobals());

  it('binds every page of a project task enumeration to the Runtime authority', async () => {
    runtime.getAppStateAuthority.mockResolvedValue(verified);
    const pages = [{ items: [], next_cursor: 'cursor-2' }, { items: [], next_cursor: null }];
    const fetchMock = vi.fn(async () => new Response(JSON.stringify(pages.shift()), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    vi.stubGlobal('fetch', fetchMock);

    await expect(listBridgeTasks('authority-project')).resolves.toEqual([]);

    expect(fetchMock).toHaveBeenCalledTimes(2);
    const urls = fetchMock.mock.calls.map(([input]) => new URL(String(input), 'http://app.test'));
    for (const url of urls) {
      expect(url.pathname).toMatch(/\/v1\/projects\/authority-project\/tasks$/);
      expect(JSON.parse(url.searchParams.get('expected_authority')!)).toEqual(verified);
    }
    expect(urls[1].searchParams.get('cursor')).toBe('cursor-2');
  });

  it('surfaces the missing authority instead of sending a request the Runtime refuses with a 400', async () => {
    runtime.getAppStateAuthority.mockRejectedValue(new Error('Runtime authority is unavailable'));
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);

    await expect(listBridgeTasks('authority-project-unverified')).rejects.toThrow('Runtime authority is unavailable');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
