import type { RuntimeAuthorityProvider } from '@/integrations/astrid/runtimeAuthority';

export const FAKE_RUNTIME_AUTHORITY = Object.freeze({
  actor_id: 'actor-fake', realm_id: 'realm-fake', runtime_instance_id: 'instance-fake', runtime_session_id: 'session-fake',
});

/** The `expected_authority` query pair a bound Runtime read carries for the fake authority. */
export const FAKE_RUNTIME_AUTHORITY_QUERY = `expected_authority=${encodeURIComponent(JSON.stringify(FAKE_RUNTIME_AUTHORITY))}`;

/**
 * For suites that run the Astrid bridge client over `createFakeRuntimeRouter`, which serves the bridge routes but not
 * the Runtime session handshake: the default authority provider resolves the fixed fake authority instead.
 * Use as `vi.mock('@/integrations/astrid/runtimeAuthority', async (original) => (await import('@/test/fakeRuntimeAuthority')).withFakeRuntimeAuthority(await original()))`.
 */
export function withFakeRuntimeAuthority<T extends object>(original: T): T {
  const provider: RuntimeAuthorityProvider = async () => FAKE_RUNTIME_AUTHORITY;
  return { ...original, createRuntimeAuthorityProvider: () => provider };
}
