import { useLayoutEffect, useRef, useState } from 'react';
import { runtimeApiBase, runtimeOrigin } from './connection.ts';
import { AstridRuntimeClient } from './client.ts';
import { RuntimeDataProvider, type RuntimeDataProviderOptions } from './dataProvider.ts';

/** The trusted product host supplies this selection after authentication.
 * The generation fences old tabs. It is not a bearer credential.
 */
export interface LocalReferenceSelection {
  readonly expectedIdentity: Readonly<{ actorId: string; realmId: string; runtimeInstanceId: string }>;
  readonly localReferenceScope: Readonly<{ projectId: string; timelineId: string; origin: string; mountId: string }>;
}

type OnError = RuntimeDataProviderOptions['onRuntimeError'];

// A mount belongs to exactly one view in this document. Keep only the public
// generation as a tombstone after retirement. The host still owns Runtime
// withdrawal across documents, process loss and replacement.
type ActiveView = { owner: object; scope: string; withdraw: () => void };
const generations = new Map<string, ActiveView | null>();
const lifetimes = new Map<string, { scope: string; release: () => void }>();

/** One-way notifications only. The product owner must retire its own Runtime
 * mount even when the page crashes or its withdrawal notification is lost. */
export interface LocalReferenceOwner {
  readonly closed: AbortSignal;
  withdraw(): void | Promise<void>;
}

function scopeOf(selection: LocalReferenceSelection) {
  const { actorId, realmId, runtimeInstanceId } = selection.expectedIdentity;
  const { origin, projectId, timelineId, mountId } = selection.localReferenceScope;
  return JSON.stringify([mountId, origin, actorId, realmId, runtimeInstanceId, projectId, timelineId]);
}

/** Attach to a previously approved view. This cannot mount or renew a client. */
export function bindLocalReferenceWithdrawal(selection: LocalReferenceSelection, owner: LocalReferenceOwner) {
  const { mountId, origin } = selection.localReferenceScope;
  if (runtimeOrigin() || globalThis.location?.origin !== origin
    || !/^http:\/\/(?:127\.0\.0\.1|localhost):[1-9]\d{0,4}$/.test(origin) || !/^[0-9a-f]{32}$/.test(mountId)
    || generations.has(mountId) || lifetimes.has(mountId)) {
    throw new Error('Local editor lifetime is unavailable');
  }
  const scope = scopeOf(selection);
  const release = () => {
    if (lifetimes.get(mountId)?.release !== release) return;
    lifetimes.delete(mountId);
    owner.closed.removeEventListener('abort', release);
    window.removeEventListener('pagehide', release);
    const active = generations.get(mountId);
    if (active) active.withdraw();
    else generations.set(mountId, null);
    // A disconnected owner cannot undo an already completed local fence.
    try {
      void owner.withdraw()?.catch(() => undefined);
    } catch { /* a synchronous transport failure */ }
  };
  lifetimes.set(mountId, { scope, release });
  owner.closed.addEventListener('abort', release, { once: true });
  window.addEventListener('pagehide', release, { once: true });
  if (owner.closed.aborted) {
    release();
    throw new Error('The local editor owner is closed');
  }
  return release;
}

function openView(selection: LocalReferenceSelection, owner: object, onRuntimeError?: OnError, onWithdraw?: () => void) {
  if (runtimeOrigin()) return null;
  const { projectId, timelineId, mountId } = selection.localReferenceScope;
  if (!/^[0-9a-f]{32}$/.test(mountId)) return null;
  const { actorId, realmId, runtimeInstanceId } = selection.expectedIdentity;
  if (![actorId, realmId, runtimeInstanceId].every(value => typeof value === 'string' && value.trim())
    || ['owner', 'admin', 'worker', 'astrid-pack-host'].includes(actorId)) return null;
  const scope = scopeOf(selection);
  const lifetime = lifetimes.get(mountId);
  if (lifetime && lifetime.scope !== scope) return null;
  const existing = generations.get(mountId);
  if (existing === null || (existing && (existing.owner !== owner || existing.scope !== scope))) return null;
  const controller = new AbortController();
  const runtimeClient = new AstridRuntimeClient({
    baseUrl: runtimeApiBase(),
    expectedIdentity: { ...selection.expectedIdentity },
    localReferenceScope: { ...selection.localReferenceScope },
    signal: controller.signal,
  });
  if (!runtimeClient.localReferenceInspector(projectId, timelineId)) {
    controller.abort();
    return null;
  }
  // The ordinary editor and a later approval must not bootstrap a save session
  // from a cached publication or registry left by this retired view.
  const dataProvider = Object.assign(new RuntimeDataProvider({ projectId, runtimeClient, onRuntimeError }), {
    timelineQueryIdentity: 'local-reference:' + mountId,
  });
  const view: ActiveView = { owner, scope, withdraw };
  generations.set(mountId, view);
  function withdraw() {
    if (generations.get(mountId) !== view) return;
    generations.set(mountId, null);
    const live = !controller.signal.aborted;
    controller.abort();
    lifetime?.release();
    if (live) onWithdraw?.();
  }
  return { dataProvider, scope, withdraw, abort: () => controller.abort() };
}

export function mountLocalReferenceProvider(selection: LocalReferenceSelection, onRuntimeError?: OnError) {
  const view = openView(selection, {}, onRuntimeError);
  return view && { dataProvider: view.dataProvider, unmount: view.withdraw };
}

/** A matching explicit selection gets a mount only while its original view lives.
 * undefined means the matching mount is pending. null retains the ordinary editor.
 */
export function useLocalReferenceProvider(
  selection: LocalReferenceSelection | undefined,
  projectId: string | null, timelineId: string | null, onRuntimeError?: OnError,
): RuntimeDataProvider | null | undefined {
  const grant = selection && projectId === selection.localReferenceScope.projectId
    && timelineId === selection.localReferenceScope.timelineId ? selection : null;
  const [active, setActive] = useState<{
    grant: LocalReferenceSelection; provider: RuntimeDataProvider | null; onRuntimeError?: OnError;
  } | null>(null);
  const owner = useRef({});
  const current = useRef<ReturnType<typeof openView>>(null);
  useLayoutEffect(() => {
    if (current.current && (!grant || current.current.scope !== scopeOf(grant))) current.current.withdraw();
    const view = grant ? openView(grant, owner.current, onRuntimeError,
      () => setActive({ grant, provider: null, onRuntimeError })) : null;
    current.current = view;
    setActive(grant && { grant, provider: view?.dataProvider ?? null, onRuntimeError });
    if (!grant || !view) return;
    window.addEventListener('pagehide', view.withdraw);
    return () => {
      window.removeEventListener('pagehide', view.withdraw);
      // Fence captured ports immediately. Strict Mode replays effects within
      // this turn, so only retire if this exact view still owns the generation.
      view.abort();
      queueMicrotask(view.withdraw);
    };
  }, [grant, onRuntimeError]);
  if (!grant) return null;
  return active?.grant === grant && active.onRuntimeError === onRuntimeError ? active.provider : undefined;
}
