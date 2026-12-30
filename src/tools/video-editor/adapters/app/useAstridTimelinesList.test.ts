import React from 'react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderHook, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FAKE_RUNTIME_AUTHORITY } from '@/test/fakeRuntimeAuthority';
import { useAstridTimelinesList } from './useAstridTimelinesList.ts';

vi.mock('@/integrations/astrid/runtimeAuthority', async (original) => (await import('@/test/fakeRuntimeAuthority')).withFakeRuntimeAuthority(await original()));
const fetchMock = vi.fn();

function wrapper({ children }: { children: React.ReactNode }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return React.createElement(QueryClientProvider, { client }, children);
}

describe('useAstridTimelinesList — Astrid cutover', () => {
  beforeEach(() => {
    fetchMock.mockReset();
    vi.stubGlobal('fetch', fetchMock);
  });

  it('lists project timelines through the v1 route', async () => {
    fetchMock.mockResolvedValue(new Response(JSON.stringify({
      items: [{ timeline_id: 'tl-1', timeline_ulid: '01TL', name: 'Main', is_default: true }],
    }), { status: 200, headers: { 'Content-Type': 'application/json' } }));

    const { result } = renderHook(() => useAstridTimelinesList('demo project', 'fixed-user'), { wrapper });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    const request = new URL(url, 'http://app.test');
    expect(request.pathname).toBe('/api/astrid/v1/projects/demo%20project/timelines');
    expect(JSON.parse(request.searchParams.get('expected_authority')!)).toEqual(FAKE_RUNTIME_AUTHORITY);
    expect(init).toEqual(expect.objectContaining({ method: 'GET' }));
    expect(result.current.data).toEqual([expect.objectContaining({
      id: 'tl-1',
      project_id: 'demo project',
      timeline_ulid: '01TL',
      name: 'Main',
      is_default: true,
    })]);
    expect(result.current.timelineMutationsAvailable).toBe(false);
  });

  it('does not issue a route without a project', () => {
    const { result } = renderHook(() => useAstridTimelinesList(null, 'fixed-user'), { wrapper });
    expect(result.current.fetchStatus).toBe('idle');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('fails unsupported timeline writes explicitly', async () => {
    const { result } = renderHook(() => useAstridTimelinesList('demo', 'fixed-user'), { wrapper });
    await expect(result.current.createTimeline.mutateAsync('Another')).rejects.toMatchObject({
      code: 'capability_unavailable',
    });
    await expect(result.current.renameTimeline.mutateAsync({ timelineId: 'tl-1', name: 'New' })).rejects.toMatchObject({
      code: 'capability_unavailable',
    });
    await expect(result.current.deleteTimeline.mutateAsync('tl-1')).rejects.toMatchObject({
      code: 'capability_unavailable',
    });
  });
});
