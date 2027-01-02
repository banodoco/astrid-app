import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const runtime = vi.hoisted(() => ({ getAppStateAuthority: vi.fn(), abandonPendingSession: vi.fn() }));

vi.mock('@/integrations/runtime/client', () => ({
  AstridRuntimeClient: class {
    getAppStateAuthority = runtime.getAppStateAuthority;
    abandonPendingSession = runtime.abandonPendingSession;
  },
}));

import { createRuntimeAuthorityProvider, expectedAuthorityParameter, verifiedRuntimeAuthority } from './runtimeAuthority';

const verified = { actor_id: 'actor-1', realm_id: 'realm-1', runtime_instance_id: 'instance-1', runtime_session_id: 'session-1' };

describe('verified Runtime authority', () => {
  it.each(['actor_id', 'realm_id', 'runtime_instance_id', 'runtime_session_id'] as const)('refuses a blank or whitespace-only %s', (member) => {
    for (const value of ['', ' ', '\t\n']) {
      expect(() => verifiedRuntimeAuthority({ ...verified, [member]: value })).toThrow('verified Runtime authority');
      expect(() => expectedAuthorityParameter({ ...verified, [member]: value })).toThrow('verified Runtime authority');
    }
    expect(() => verifiedRuntimeAuthority({ ...verified, [member]: undefined } as never)).toThrow('verified Runtime authority');
  });

  it('serialises exactly the four members in the order the Runtime client sends', () => {
    expect(expectedAuthorityParameter({ ...verified, extra: 'ignored' } as never)).toBe(JSON.stringify(verified));
  });
});

describe('the default authority provider', () => {
  beforeEach(() => {
    runtime.getAppStateAuthority.mockReset();
    runtime.abandonPendingSession.mockReset();
    vi.useFakeTimers();
  });
  afterEach(() => vi.useRealTimers());

  it('cuts off a stalled negotiation at its deadline, and the next read recovers once the Runtime answers', async () => {
    runtime.getAppStateAuthority.mockReturnValueOnce(new Promise(() => undefined)).mockResolvedValue(verified);
    const provider = createRuntimeAuthorityProvider(5000);

    const stalled = provider();
    const outcome = expect(stalled).rejects.toThrow('timed out');
    await vi.advanceTimersByTimeAsync(5000);
    await outcome;

    await expect(provider()).resolves.toEqual(verified);
    expect(runtime.getAppStateAuthority).toHaveBeenCalledTimes(2);
    expect(runtime.abandonPendingSession).toHaveBeenCalledOnce();
  });

  it('retries after a failed negotiation instead of remembering the failure', async () => {
    runtime.getAppStateAuthority.mockRejectedValueOnce(new Error('Runtime unavailable')).mockResolvedValue(verified);
    const provider = createRuntimeAuthorityProvider();
    await expect(provider()).rejects.toThrow('Runtime unavailable');
    await expect(provider()).resolves.toEqual(verified);
  });

  it('refuses an incomplete authority from the client', async () => {
    runtime.getAppStateAuthority.mockResolvedValue({ ...verified, runtime_session_id: '  ' });
    await expect(createRuntimeAuthorityProvider()()).rejects.toThrow('verified Runtime authority');
  });
});
