import { useEffect, useState } from 'react';
import type { PanelScope } from '@astrid/editor-sdk';
import type { DataProvider } from '@/tools/video-editor/data/DataProvider.ts';

interface Resolved {
  readonly provider: DataProvider;
  readonly projectId: string;
  readonly scope: PanelScope;
}

/**
 * The person, workspace and project a panel runs for, from the identity the data provider
 * verified with the Runtime and the project the editor opened. Undefined while unknown, when
 * there is no project, when the provider cannot verify an identity or the check fails, and
 * for a result that arrives after the provider or project has changed.
 */
export function usePanelScope(provider: DataProvider | null | undefined, projectId: string | null | undefined): PanelScope | undefined {
  const [resolved, setResolved] = useState<Resolved | null>(null);
  useEffect(() => {
    if (!provider?.getRecoverableIdentity || !projectId) return undefined;
    let current = true;
    provider.getRecoverableIdentity().then(({ actorId, realmId }) => {
      if (current && actorId && realmId) {
        setResolved({ provider, projectId, scope: Object.freeze({ person: actorId, workspace: realmId, project: projectId }) });
      }
    }, () => undefined);
    return () => { current = false; };
  }, [provider, projectId]);
  return resolved && resolved.provider === provider && resolved.projectId === projectId ? resolved.scope : undefined;
}
