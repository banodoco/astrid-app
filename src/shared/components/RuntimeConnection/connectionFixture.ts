import type { RuntimeConnectionValue } from '@/integrations/runtime/RuntimeConnectionProvider.tsx';
import type { InstallerUpdateView } from '@/shared/lib/updates/useInstallerUpdate.ts';
import renderedManifest from '@/shared/lib/updates/__fixtures__/rendered-install-manifest.json';

/**
 * A gate value in `state`, as `RuntimeConnectionProvider` would publish it, for the panel and pill tests. `connect`
 * is a no-op unless a test passes its own (a spy, when it asserts the click).
 */
export function connectionFor(state: RuntimeConnectionValue['state'], overrides: Partial<RuntimeConnectionValue> = {}): RuntimeConnectionValue {
  return {
    gated: true,
    state,
    isConnected: state.status === 'connected',
    isAuthenticated: state.status === 'connected',
    managedByPinokio: false,
    connectedBefore: true,
    isBooting: false,
    isChecking: false,
    realmName: state.status === 'connected' ? state.realm.display_name : null,
    schemaDigest: null,
    localWorkspace: false,
    binding: null,
    gateLoss: null,
    subscribeGateLoss: () => () => {},
    localServiceOutOfDate: false,
    setLocalServiceOutOfDate: () => {},
    connect: () => {},
    askUnanswered: false,
    confirmPermission: async () => true,
    ...overrides,
  };
}

export const CONNECTED_REALM = { realm_id: 'realm-1', display_name: 'Direct Journey' } as const;

/** Independently exercise callers' forwarding of the rendered manifest's top-level version map. */
export function recoveryVersionOperation(mapped: boolean): InstallerUpdateView {
  const served = renderedManifest;
  const versions = mapped ? served.versions
    : Object.fromEntries(Object.entries(served.versions).filter(([release]) => release !== '1'));
  return {
    health: null, status: null, pending: false, error: null, fresh: true,
    restartRequired: false, refusalCode: null, updated: null,
    installType: 'installer', available: false, updateReason: undefined,
    releaseStatus: {
      release: 1, app: 'local-head', servedRelease: served.release, servedApp: served.app.sha,
      behind: true, managedBy: null, version: served.version, versions,
      resolution: {
        installedRelease: 1, servedRelease: served.release, releaseBehind: true,
        requiredRelease: served.required.release, requiredReason: served.required.reason,
      },
    },
    refresh: async () => {},
    start: async () => {},
  };
}
