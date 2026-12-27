import { act } from '@testing-library/react';
import { vi, it, expect, afterEach } from 'vitest';
import { renderApprovedLocalEditor } from '@/app/bootstrap';
import { useLocalReferenceProvider, mountLocalReferenceProvider, type LocalReferenceSelection } from '@/integrations/runtime/localReferenceMount';
import type { RuntimeDataProvider } from '@/integrations/runtime/dataProvider';

let last: RuntimeDataProvider | null | undefined;
const identity = { actorId: 'editor', runtimeInstanceId: 'local-1', realmId: 'realm-1' };
const origin = 'http://127.0.0.1:5180';
const selection = (generation: string) => ({
  expectedIdentity: { ...identity },
  localReferenceScope: { projectId: 'p', timelineId: 't', origin, mountId: generation.repeat(32) },
});
vi.mock('@/app/App', () => ({
  App({ localReferenceSelection }: { localReferenceSelection?: LocalReferenceSelection }) {
    last = useLocalReferenceProvider(localReferenceSelection, 'p', 't');
    return <p>{last ? 'active' : 'off'}</p>;
  },
}));
vi.mock('@/app/components/error/AppErrorBoundary', () => ({ AppErrorBoundary: ({ children }: { children: import("react").ReactNode }) => children }));
vi.mock('@/shared/lib/logger', () => ({initializeLoggerRuntime: vi.fn(), reactProfilerOnRender: vi.fn()}));
vi.mock('@/shared/hooks/core/useAppTheme', () => ({applyAppTheme:vi.fn(), appThemeDarkness:vi.fn(), readStoredAppThemeTime:vi.fn()}));
vi.mock('@/app/localTestRuntime', () => ({initializeLocalTestRuntime:vi.fn(), isLocalTestMode:()=>true}));
vi.mock('@/shared/lib/debug/debugConfig', () => ({ registerDebugGlobals: vi.fn() }));
vi.mock('@/shared/components/ui/runtime/sonner', () => ({ toast:vi.fn() }));
vi.mock('@/shared/runtime/toastRuntime', () => ({ initializeToastManager: vi.fn() }));
vi.mock('@/shared/lib/errorHandling/errorNotifier', () => ({ installErrorNotifier: vi.fn() }));
vi.mock('@/shared/lib/errorHandling/runtimeError', () => ({normalizeAndPresentError: vi.fn()}));
vi.mock('@/shared/lib/errorHandling/notifyError', () => ({notifyError: vi.fn()}));
vi.mock('@/shared/lib/errorHandling/runtimeErrorPresenter', () => ({installRuntimeErrorPresenter: vi.fn()}));
vi.mock('@/shared/runtime/viewportLockRuntime', () => ({initializeViewportLockRuntime: vi.fn()}));
vi.mock('@/shared/contexts/projectSelectionStore', () => ({initializeProjectSelectionStore: vi.fn()}));
vi.mock('@/shared/lib/preloading', () => ({initializePreloadingService: vi.fn()}));
vi.mock('@/shared/services/network/networkStatusManager', () => ({initializeNetworkStatusManager: vi.fn()}));

function setup() {
  const view = document.createElement('main');
  const fetch = vi.fn(async (url: string) => {
    if(url !== origin + '/runtime-config/v1/workspace.json') throw new Error('unexpected path');
    return new Response(JSON.stringify({...identity, endpoint:'http://127.0.0.1:1', schemaVersion:1}),{
      headers: {'Content-Type':'application/json','x-astrid-local-workspace-origin':origin}
    });
  });
  vi.stubGlobal('fetch', fetch);
  vi.stubGlobal('location', { origin });
  const closed = new AbortController();
  const withdraw = vi.fn();
  const owner = {closed: closed.signal, withdraw};
  return { view, closed, owner, withdraw, fetch };
}
afterEach(() => vi.unstubAllGlobals());

it('carries only the original approval through asynchronous boot and retires once on owner loss', async () => {
  const { view, owner, closed, withdraw, fetch } = setup();
  const grant = selection('a');
  let stop: () => void;
  await act(async () => {
    const boot = renderApprovedLocalEditor(view, grant, owner);
    grant.localReferenceScope.timelineId='other';
    grant.expectedIdentity.actorId='other';
    stop=await boot;
  });
  expect(view.textContent).toBe('active');
  const captured = last!;
  expect(captured.shotComposition.referenceInspector?.('p','t')).toBeTruthy();
  expect(captured.shotComposition.referenceInspector?.('p','other')).toBeNull();
  act(() => closed.abort());
  expect(view.textContent).toBe('off');
  expect(captured.shotComposition.referenceInspector?.('p','t')).toBeNull();
  act(() => stop());
  expect(mountLocalReferenceProvider(selection('a'))).toBeNull();
  expect(withdraw).toHaveBeenCalledOnce();
  expect(withdraw.mock.calls).toEqual([[]]);
  expect(fetch).toHaveBeenCalledTimes(1);
});

it('rejects a boot with a changed identity before binding any view', async () => {
  const { view, owner, withdraw } = setup();
  const grant = selection('b');
  grant.expectedIdentity.realmId='other';
  await expect(renderApprovedLocalEditor(view, grant, owner)).rejects.toThrow('no longer matches');
  expect(view.textContent).toBe('');
  expect(withdraw).not.toHaveBeenCalled();
});

it('withdraws even when the approved root is disposed before React commits it', async () => {
  const { view, owner, withdraw } = setup();
  const grant = selection('c');
  await act(async () => {
    const close = await renderApprovedLocalEditor(view, grant, owner);
    close();
  });
  expect(view.textContent).toBe('');
  expect(withdraw).toHaveBeenCalledOnce();
  expect(mountLocalReferenceProvider(grant)).toBeNull();
});

it('rejects callers that omit a lifetime owner', async () => {
  const { view } = setup();
  // @ts-expect-error Runtime callers might ignore the required third argument.
  await expect(renderApprovedLocalEditor(view, selection('d'))).rejects.toThrow('owner');
  expect(view.textContent).toBe('');
});

it('rejects a closed owner before mounting any active view', async () => {
  const { view, owner, closed } = setup();
  closed.abort();
  await expect(renderApprovedLocalEditor(view, selection('e'), owner)).rejects.toThrow('owner');
  expect(view.textContent).toBe('');
});

it('rejects an invalid owner, even if it supplies a live signal', async () => {
  const { view, owner } = setup();
  // @ts-expect-error Deliberately omit the only channel for retirement.
  await expect(renderApprovedLocalEditor(view, selection('f'), {closed: owner.closed})).rejects.toThrow('owner');
  expect(view.textContent).toBe('');
});
