import { useLayoutEffect, useState } from 'react';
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

export function mountLocalReferenceProvider(selection: LocalReferenceSelection, onRuntimeError?: OnError) {
  if (runtimeOrigin()) return null;
  const { projectId, timelineId, mountId } = selection.localReferenceScope;
  if (!/^[0-9a-f]{32}$/.test(mountId)) return null;
  const { actorId, realmId, runtimeInstanceId } = selection.expectedIdentity;
  if (![actorId, realmId, runtimeInstanceId].every(value => typeof value === 'string' && value.trim())
    || ['owner', 'admin', 'worker', 'astrid-pack-host'].includes(actorId)) return null;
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
  const dataProvider = new RuntimeDataProvider({ projectId, runtimeClient, onRuntimeError });
  return { dataProvider, unmount: () => controller.abort() };
}

/** A matching explicit selection gets a fresh mount after React commits it.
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
  useLayoutEffect(() => {
    if (!grant) {
      setActive(null);
      return;
    }
    const mount = mountLocalReferenceProvider(grant, onRuntimeError);
    setActive({ grant, provider: mount?.dataProvider ?? null, onRuntimeError });
    return mount?.unmount;
  }, [grant, onRuntimeError]);
  if (!grant) return null;
  return active?.grant === grant && active.onRuntimeError === onRuntimeError ? active.provider : undefined;
}
