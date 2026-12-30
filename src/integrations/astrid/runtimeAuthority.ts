import { AstridRuntimeClient } from '@/integrations/runtime/client';
import type { AppStateAuthority } from '@/integrations/runtime/generated';

/** Resolves the Runtime authority (actor, realm, instance, session) a bound read must carry. */
export type RuntimeAuthorityProvider = () => Promise<Readonly<AppStateAuthority>>;

/** The verified authority of the Runtime session this page negotiated; the client is created on first use. */
export function createRuntimeAuthorityProvider(): RuntimeAuthorityProvider {
  let client: AstridRuntimeClient | undefined;
  return () => (client ??= new AstridRuntimeClient()).getAppStateAuthority();
}

/**
 * The `expected_authority` query value the Runtime's enumeration reads require: the same JSON object the Runtime
 * client's `authorityQuery` sends. A partial or blank authority is refused here rather than as a doomed 400.
 */
export function expectedAuthorityParameter(authority: Readonly<AppStateAuthority> | undefined): string {
  const { actor_id, realm_id, runtime_instance_id, runtime_session_id } = authority ?? ({} as Partial<AppStateAuthority>);
  if ([actor_id, realm_id, runtime_instance_id, runtime_session_id].some((value) => typeof value !== 'string' || value.length === 0)) {
    throw new Error('A Runtime enumeration read requires the verified Runtime authority');
  }
  return JSON.stringify({ actor_id, realm_id, runtime_instance_id, runtime_session_id });
}

/** `?limit=…&expected_authority=…` style query for a bound read; callers add their own filters first. */
export function withExpectedAuthority(params: URLSearchParams, authority: Readonly<AppStateAuthority>): string {
  params.set('expected_authority', expectedAuthorityParameter(authority));
  return params.toString();
}
