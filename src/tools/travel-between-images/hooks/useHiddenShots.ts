import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AstridRuntimeClient } from '@/integrations/runtime/client';
import { ApiError } from '@/integrations/runtime/generated';
import { useRuntimeConnectionSafe } from '@/integrations/runtime/RuntimeConnectionProvider';
import { sha256Hex } from '@/tools/video-editor/data/typed/timelineBundle';

const KIND = 'ui.hidden-shots';
const EMPTY: Set<string> = new Set();

async function readHiddenIds(client: AstridRuntimeClient, projectId: string): Promise<Set<string>> {
  const identity = await client.getRecoverableIdentity();
  const id = KIND + ':' + await sha256Hex(JSON.stringify([identity.realmId, identity.actorId, projectId]));
  try {
    const doc = await client.getDocument(projectId, id);
    const current = await client.getRecoverableIdentity();
    if (identity.actorId !== current.actorId || identity.realmId !== current.realmId
      || doc.document_id !== id || doc.project_id !== projectId || doc.kind !== KIND
      || !Number.isSafeInteger(doc.version) || doc.version < 1) {
      throw new Error('Hidden shots document scope changed');
    }
    return new Set(Array.isArray(doc.content)
      ? doc.content.filter((value): value is string => typeof value === 'string') : []);
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return new Set();
    throw error;
  }
}

interface UseHiddenShotsResult {
  hiddenIds: Set<string>;
  isHidden: (id: string) => boolean;
  hide: (id: string) => void;
  unhide: (id: string) => void;
  toggle: (id: string) => void;
}

interface HiddenView {
  key: string;
  ids: Set<string>;
  edited: boolean;
}

export function useHiddenShots(projectId: string | undefined): UseHiddenShotsResult {
  const connection = useRuntimeConnectionSafe();
  const connected = !connection?.gated || connection.isConnected;
  const realm = connection?.state.status === 'connected' ? connection.state.realm.realm_id : null;
  const key = JSON.stringify([projectId ?? null, connected, realm]);
  const scopeRef = useRef({ key, version: 0 });
  if (scopeRef.current.key !== key) scopeRef.current = { key, version: scopeRef.current.version + 1 };
  const scopeVersion = scopeRef.current.version;
  const client = useMemo(() => new AstridRuntimeClient(), []);
  const [view, setView] = useState<HiddenView>(() => ({ key, ids: new Set(), edited: false }));
  const hiddenIds = view.key === key ? view.ids : EMPTY;

  useEffect(() => {
    let cancelled = false;
    setView(current => current.key === key ? current : { key, ids: new Set(), edited: false });
    if (projectId && connected) {
      void readHiddenIds(client, projectId).then(ids => {
        if (!cancelled) setView(current => current.key === key && !current.edited
          ? { key, ids, edited: false } : current);
      }).catch(() => {
        // An unavailable or malformed document never imports browser storage.
      });
    }
    return () => { cancelled = true; };
  }, [client, key, projectId, connected]);

  // Local view edits remain usable. Durable writes are deliberately disabled
  // until S35-2c-B provides receiving-identity binding; no alternate store.
  const change = useCallback((id: string, operation: 'hide' | 'unhide' | 'toggle') => {
    if (!projectId || !connected || scopeRef.current.version !== scopeVersion) return;
    setView(current => {
      const previous = current.key === key ? current.ids : EMPTY;
      if ((operation === 'hide' && previous.has(id)) || (operation === 'unhide' && !previous.has(id))) {
        return current;
      }
      const ids = new Set(previous);
      if (operation === 'unhide' || (operation === 'toggle' && ids.has(id))) ids.delete(id);
      else ids.add(id);
      return { key, ids, edited: true };
    });
  }, [key, projectId, connected, scopeVersion]);
  const isHidden = useCallback((id: string) => hiddenIds.has(id), [hiddenIds]);
  const hide = useCallback((id: string) => change(id, 'hide'), [change]);
  const unhide = useCallback((id: string) => change(id, 'unhide'), [change]);
  const toggle = useCallback((id: string) => change(id, 'toggle'), [change]);
  return useMemo(() => ({ hiddenIds, isHidden, hide, unhide, toggle }), [hiddenIds, isHidden, hide, unhide, toggle]);
}
