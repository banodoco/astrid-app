import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useTimelineQueries } from '@/tools/video-editor/hooks/useTimelineQueries.ts';
import { timelineQueryKey, assetRegistryQueryKey } from '@/tools/video-editor/hooks/useTimeline.ts';
import { afterEach, expect, it, vi } from 'vitest';
import { RUNTIME_CLIENT_SCOPES } from './client.ts';
import { RUNTIME_SCHEMA_DIGEST, RUNTIME_TARGETED_EXECUTION_CAPABILITY } from './contract-metadata.ts';
import { setRuntimeOrigin } from './connection.ts';
import { RuntimeDataProvider } from './dataProvider.ts';
import { createElement, StrictMode, type PropsWithChildren } from 'react';
import { act, renderHook } from '@testing-library/react';
import { bindLocalReferenceWithdrawal, mountLocalReferenceProvider, useLocalReferenceProvider } from './localReferenceMount.ts';

const selection = {
  expectedIdentity: { actorId: 'editor', realmId: 'realm-1', runtimeInstanceId: 'local-1' },
  localReferenceScope: { origin: 'http://127.0.0.1:51390', mountId: '0123456789abcdef0123456789abcdef', projectId: 'p', timelineId: 't' },
};
let mountNumber = 0;
const start = () => {
  selection.localReferenceScope.mountId = (++mountNumber).toString(16).padStart(32, '0');
  const send = vi.fn(() => { throw new Error('offline'); });
  vi.stubGlobal('fetch', send);
  vi.stubGlobal('location', { origin: selection.localReferenceScope.origin });
  return send;
};
afterEach(() => vi.unstubAllGlobals());

it('stock App editor provider has no reference authority from project alone', () => {
  const send = start();
  const provider = new RuntimeDataProvider({ projectId: 'p' });
  expect(provider.shotComposition.referenceInspector?.('p', 't')).toBeNull();
  expect(send).not.toHaveBeenCalled();
});
it('verified local mount enables only its selection and revokes captured controls before network access', async () => {
  const send = start();
  const mount = mountLocalReferenceProvider(selection);
  if (!mount) throw new Error('scope unavailable');
  const get = mount.dataProvider.shotComposition.referenceInspector!;
  const port = get('p', 't');
  expect(port).toBeTruthy();
  expect(get('p', 'other')).toBeNull();
  expect(get('wrong', 't')).toBeNull();
  mount.unmount();
  expect(get('p', 't')).toBeNull();
  await expect(port!.preview({shot_occurrence:'occ-film',input_id:'street', component:'image', expected_revision:'r12'})).rejects.toThrow();
  expect(send).not.toHaveBeenCalled();
});
it('missing expected identity and foreign page cannot acquire controls', () => {
  const send = start();
  expect(mountLocalReferenceProvider({...selection, expectedIdentity: {...selection.expectedIdentity, realmId: ' '}})).toBeNull();
  vi.stubGlobal('location', {origin: 'https://astrid.haus'});
  expect(mountLocalReferenceProvider(selection)).toBeNull();
  expect(send).not.toHaveBeenCalled();
});
const wrapper = ({ children }: PropsWithChildren) => createElement(StrictMode, {}, children);
const fresh = () => ({
  ...selection,
  localReferenceScope: { ...selection.localReferenceScope, mountId: (++mountNumber).toString(16).padStart(32, '0') },
});
const scope = () => ({ project: 'p', timeline: 't', grant: fresh() });
type View = ReturnType<typeof scope>;
const render = ({ project, timeline, grant }: View) => useLocalReferenceProvider(grant, project, timeline);

it.each([{ project: 'q' }, { timeline: 'other' }])(
  'permanently retires the prior generation on selection loss, including Back through %j', async change => {
    const send = start();
    const initialProps = scope();
    const page = renderHook(render, { initialProps, wrapper });
    const first = page.result.current!;
    const captured = first.shotComposition.referenceInspector?.('p', 't');
    expect(captured).toBeTruthy();
    page.rerender({ ...initialProps, ...change });
    expect(page.result.current).toBeNull();
    expect(first.shotComposition.referenceInspector?.('p', 't')).toBeNull();
    page.rerender(initialProps);
    expect(page.result.current).toBeNull();
    const copy = structuredClone(initialProps);
    page.rerender(copy);
    expect(page.result.current).toBeNull();
    expect(mountLocalReferenceProvider(copy.grant)).toBeNull();
    await expect(captured!.preview({ ...target })).rejects.toThrow();
    const replacement = scope();
    page.rerender(replacement);
    expect(page.result.current?.shotComposition.referenceInspector?.('p', 't')).toBeTruthy();
    const final = page.result.current!;
    page.unmount();
    expect(final.shotComposition.referenceInspector?.('p', 't')).toBeNull();
    expect(send).not.toHaveBeenCalled();
  },
);
const target = { shot_occurrence: 'occ-film', input_id: 'street', component: 'image' as const, expected_revision: 'r12' };

it('rejects a second view and re-entry after disposal without retiring a later generation', async () => {
  const send = start();
  const initialProps = scope();
  const page = renderHook(render, { initialProps, wrapper });
  const first = page.result.current!;
  const duplicate = renderHook(render, { initialProps: structuredClone(initialProps), wrapper });
  expect(duplicate.result.current).toBeNull();
  duplicate.unmount();
  expect(first.shotComposition.referenceInspector?.('p', 't')).toBeTruthy();
  const replacement = scope();
  page.rerender(replacement);
  await act(async () => { await Promise.resolve(); });
  expect(first.shotComposition.referenceInspector?.('p', 't')).toBeNull();
  expect(page.result.current?.shotComposition.referenceInspector?.('p', 't')).toBeTruthy();
  expect(mountLocalReferenceProvider(initialProps.grant)).toBeNull();
  page.unmount();
  const replay = renderHook(render, { initialProps: structuredClone(replacement), wrapper });
  expect(replay.result.current).toBeNull();
  replay.unmount();
  expect(send).not.toHaveBeenCalled();
});

it('withdraws on page hide, including a cached document return', () => {
  const send = start();
  const initialProps = scope();
  const page = renderHook(render, { initialProps, wrapper });
  const before = page.result.current!;
  act(() => { window.dispatchEvent(new Event('pagehide')); });
  expect(before.shotComposition.referenceInspector?.('p', 't')).toBeNull();
  page.rerender(structuredClone(initialProps));
  expect(page.result.current).toBeNull();
  page.unmount();
  expect(send).not.toHaveBeenCalled();
});

it('does not consume an unused selection during initial navigation or React Strict Mode replay', async () => {
  const send = start();
  const initialProps = scope();
  const page = renderHook(render, { initialProps: { ...initialProps, timeline: '' }, wrapper });
  expect(page.result.current).toBeNull();
  page.rerender(initialProps);
  page.rerender(structuredClone(initialProps));
  await act(async () => { await Promise.resolve(); });
  expect(page.result.current?.shotComposition.referenceInspector?.('p', 't')).toBeTruthy();
  page.unmount();
  expect(send).not.toHaveBeenCalled();
});

it('notifies only the originally bound owner on selection loss and ignores delayed old cleanup', async () => {
  const send = start();
  const first = scope();
  const second = scope();
  const firstOwner = { closed: new AbortController().signal, withdraw: vi.fn() };
  const lost = new AbortController();
  const nextOwner = { closed: lost.signal, withdraw: vi.fn() };
  const dispose = bindLocalReferenceWithdrawal(first.grant, firstOwner);
  const page = renderHook(render, { initialProps: first, wrapper });
  await act(async () => { await Promise.resolve(); });
  expect(firstOwner.withdraw).not.toHaveBeenCalled();
  expect(() => bindLocalReferenceWithdrawal(first.grant, nextOwner)).toThrow();
  const release = bindLocalReferenceWithdrawal(second.grant, nextOwner);
  page.rerender(second);
  expect(firstOwner.withdraw).toHaveBeenCalledOnce();
  const current = page.result.current!;
  dispose();
  expect(nextOwner.withdraw).not.toHaveBeenCalled();
  expect(current.shotComposition.referenceInspector?.('p', 't')).toBeTruthy();
  act(() => lost.abort());
  expect(page.result.current).toBeNull();
  expect(current.shotComposition.referenceInspector?.('p', 't')).toBeNull();
  release();
  page.unmount();
  expect(nextOwner.withdraw).toHaveBeenCalledOnce();
  expect(send).not.toHaveBeenCalled();
});

it('a failed owner notification cannot revive the client or accidentally retire another scope', () => {
  const send = start();
  const grant = fresh();
  const owner = { closed: new AbortController().signal, withdraw: vi.fn(() => { throw new Error('transport lost'); }) };
  const release = bindLocalReferenceWithdrawal(grant, owner);
  const mismatch = { ...grant, localReferenceScope: { ...grant.localReferenceScope, timelineId: 'other' } };
  expect(mountLocalReferenceProvider(mismatch)).toBeNull();
  const before = mountLocalReferenceProvider(grant)!;
  const other = mountLocalReferenceProvider(fresh())!;
  before.unmount();
  release();
  expect(owner.withdraw).toHaveBeenCalledOnce();
  expect(mountLocalReferenceProvider(structuredClone(grant))).toBeNull();
  expect(other.dataProvider.shotComposition.referenceInspector?.('p', 't')).toBeTruthy();
  other.unmount();
  expect(send).not.toHaveBeenCalled();
});

it('fences the in-flight request on owner loss, without replay or revival after a failed notification', async () => {
  start();
  const grant = fresh();
  const { actorId, realmId, runtimeInstanceId } = grant.expectedIdentity;
  const requests: RequestInit[] = [];
  const send = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input).replace(/^\/api\/runtime/, '');
    if (url.startsWith('/v1/projects/')) {
      requests.push(init!);
      return new Promise<Response>((_, reject) => {
        init!.signal!.addEventListener('abort', () => reject(new Error('withdrawn')), { once: true });
      });
    }
    const body = url === '/v1/health'
      ? { status: 'ok', protocol: 'workspace.v1', schema_digest: RUNTIME_SCHEMA_DIGEST, runtime_epoch: 1,
        runtime_instance_id: runtimeInstanceId }
      : url === '/v1/handshake'
        ? { protocol: 'workspace.v1', schema_digest: RUNTIME_SCHEMA_DIGEST, session_id: 's',
          actor_id: actorId, realm_id: realmId, scopes: [...RUNTIME_CLIENT_SCOPES],
          capabilities: [RUNTIME_TARGETED_EXECUTION_CAPABILITY] }
        : { realm_id: realmId, display_name: 'realm', version: 1, created_at: '2026-01-01T00:00:00Z' };
    return new Response(JSON.stringify(body), { headers: { 'Content-Type': 'application/json' } });
  });
  vi.stubGlobal('fetch', send);
  const closed = new AbortController();
  const withdraw = vi.fn(async () => { throw new Error('transport lost'); });
  const dispose = bindLocalReferenceWithdrawal(grant, { closed: closed.signal, withdraw });
  const mount = mountLocalReferenceProvider(grant)!;
  const port = mount.dataProvider.shotComposition.referenceInspector!('p', 't')!;
  const edit = { ...target, value: .65, provider: 'candidate', selection_revision: 'offer', request_id: 'gesture-1' };
  const pending = port.edit(edit);
  await vi.waitFor(() => expect(requests).toHaveLength(1));
  expect(new Headers(requests[0].headers).get('X-Astrid-Reference-Mount')).toBe(grant.localReferenceScope.mountId);
  expect(requests[0].signal?.aborted).toBe(false);
  closed.abort();
  expect(requests[0].signal?.aborted).toBe(true);
  await expect(pending).rejects.toThrow();
  const count = send.mock.calls.length;
  await expect(port.edit(edit)).rejects.toThrow();
  expect(send).toHaveBeenCalledTimes(count);
  expect(mountLocalReferenceProvider(grant)).toBeNull();
  dispose();
  expect(withdraw).toHaveBeenCalledOnce();
});

it('owner loss before the first matching view blocks the generation', () => {
  const send = start();
  const grant = fresh();
  const closed = new AbortController();
  const withdraw = vi.fn();
  closed.abort();
  expect(() => bindLocalReferenceWithdrawal(grant, { closed: closed.signal, withdraw })).toThrow();
  expect(withdraw).toHaveBeenCalledOnce();
  expect(mountLocalReferenceProvider(grant)).toBeNull();
  expect(send).not.toHaveBeenCalled();
});

it('refuses invalid generations and a worker selection', () => {
  const send = start();
  for (const mountId of ['', 'bad', 'f'.repeat(31), 'x'.repeat(32)]) {
    expect(mountLocalReferenceProvider({ ...selection, localReferenceScope: { ...selection.localReferenceScope, mountId } })).toBeNull();
  }
  for (const actorId of ['owner', 'admin', 'astrid-pack-host', 'worker']) {
    expect(mountLocalReferenceProvider({ ...selection, expectedIdentity: { ...selection.expectedIdentity, actorId } })).toBeNull();
  }
  expect(send).not.toHaveBeenCalled();
});
it('never seeds the next save owner from a retired timeline or registry query', async () => {
  const send = start();
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const providerWrapper = ({ children }: PropsWithChildren) => createElement(QueryClientProvider, { client }, children);
  const first = mountLocalReferenceProvider(fresh())!;
  const second = mountLocalReferenceProvider(fresh())!;
  const ordinary = new RuntimeDataProvider({ projectId: 'p' });
  const online = onlineManager.isOnline();
  // Hold all fresh reads. A new editor must not see the previous head, even
  // if the replacement request has not resolved yet.
  onlineManager.setOnline(false);
  const page = renderHook<ReturnType<typeof useTimelineQueries>, RuntimeDataProvider>(
    provider => useTimelineQueries(provider, 't'), { initialProps: first.dataProvider, wrapper: providerWrapper },
  );
  try {
    const active = (queryKey: readonly unknown[]) => client.getQueryCache()
      .find({ queryKey, type: 'active', exact: false })!.queryKey;
    await act(async () => {
      client.setQueryData(active(timelineQueryKey('t')), { configVersion: 7 });
      client.setQueryData(active(assetRegistryQueryKey('t')), { assets: { retired: {} } });
    });
    page.rerender(first.dataProvider);
    expect(page.result.current.timelineQuery.data?.configVersion).toBe(7);
    expect(page.result.current.assetRegistryQuery.data?.assets).toHaveProperty('retired');
    first.unmount();
    for (const replacement of [ordinary, second.dataProvider]) {
      page.rerender(replacement);
      expect(page.result.current.timelineQuery.data).toBeUndefined();
      expect(page.result.current.assetRegistryQuery.data).toBeUndefined();
    }
    expect(send).not.toHaveBeenCalled();
  } finally {
    page.unmount();
    first.unmount();
    second.unmount();
    client.clear();
    onlineManager.setOnline(online);
  }
});

it('a compiled gateway refuses even a local host selection', () => {
  const send = start();
  setRuntimeOrigin({VITE_RUNTIME_ORIGIN: 'http://127.0.0.1:17340'});
  expect(mountLocalReferenceProvider(selection)).toBeNull();
  expect(send).not.toHaveBeenCalled();
});
