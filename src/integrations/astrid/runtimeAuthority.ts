import { AstridRuntimeClient } from '@/integrations/runtime/client';
import type { AppStateAuthority } from '@/integrations/runtime/generated';
import { BRIDGE_REQUEST_TIMEOUT_MS } from '@/tools/video-editor/data/bridgeContract.ts';

/** Resolves the Runtime authority (actor, realm, instance, session) a bound read must carry. */
export type RuntimeAuthorityProvider = () => Promise<Readonly<AppStateAuthority>>;

/**
 * The authority as the Runtime would accept it: all four members present and not blank. A partial or blank
 * authority is refused here rather than as a doomed 400, and never silently becomes an unbound read.
 */
export function verifiedRuntimeAuthority(authority: Readonly<AppStateAuthority> | undefined): Readonly<AppStateAuthority> {
  const { actor_id, realm_id, runtime_instance_id, runtime_session_id } = authority ?? ({} as Partial<AppStateAuthority>);
  if ([actor_id, realm_id, runtime_instance_id, runtime_session_id].some((value) => typeof value !== 'string' || value.trim().length === 0)) {
    throw new Error('A Runtime enumeration read requires the verified Runtime authority');
  }
  return Object.freeze({ actor_id, realm_id, runtime_instance_id, runtime_session_id }) as Readonly<AppStateAuthority>;
}

/**
 * The verified authority of the Runtime session this page negotiated; the client is created on first use. Each call asks
 * the client again, so a negotiation that failed or stalled is retried by the next read, once the Runtime answers,
 * without a page reload. A stalled negotiation is cut off after the bridge request deadline and dropped from the
 * client's session cache, so the next read opens a new one rather than joining it.
 */
export function createRuntimeAuthorityProvider(deadlineMs: number = BRIDGE_REQUEST_TIMEOUT_MS): RuntimeAuthorityProvider {
  let client: AstridRuntimeClient | undefined;
  return async () => {
    const runtime = (client ??= new AstridRuntimeClient());
    const negotiation = runtime.getAppStateAuthority();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const deadline = new Promise<never>((_resolve, reject) => {
      timer = setTimeout(() => {
        // The stalled handshake is cached by the client: drop it, or every later read would join it and stall too.
        runtime.abandonPendingSession();
        reject(new Error('Runtime authority negotiation timed out'));
      }, deadlineMs);
    });
    // The slower promise of the race may still settle later; its rejection is not this caller's to report.
    negotiation.catch(() => undefined);
    try {
      return verifiedRuntimeAuthority(await Promise.race([negotiation, deadline]));
    } finally {
      clearTimeout(timer);
    }
  };
}

/**
 * The `expected_authority` query value the Runtime's enumeration reads require: the same JSON object the Runtime
 * client's `authorityQuery` sends.
 */
export function expectedAuthorityParameter(authority: Readonly<AppStateAuthority> | undefined): string {
  return JSON.stringify(verifiedRuntimeAuthority(authority));
}

/** `?limit=…&expected_authority=…` style query for a bound read; callers add their own filters first. */
export function withExpectedAuthority(params: URLSearchParams, authority: Readonly<AppStateAuthority>): string {
  params.set('expected_authority', expectedAuthorityParameter(authority));
  return params.toString();
}
