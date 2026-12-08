import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AstridRuntimeClient } from '@/integrations/runtime/client';
import { ApiError, type ProjectDocument } from '@/integrations/runtime/generated';
import { useRuntimeConnectionSafe } from '@/integrations/runtime/RuntimeConnectionProvider';
import { sha256Hex } from '@/tools/video-editor/data/typed/timelineBundle';

const KIND = 'ui.hidden-shots';
const EMPTY: Set<string> = new Set();

async function readHiddenIds(client: AstridRuntimeClient, projectId: string) {
  const identity = await client.getRecoverableIdentity();
  const id = KIND + ':' + await sha256Hex(JSON.stringify([identity.realmId, identity.actorId, projectId]));
  let doc: ProjectDocument | null = null;
  try {
    doc = await client.getDocument(projectId, id);
    if (doc.document_id !== id || doc.project_id !== projectId || doc.kind !== KIND
      || !Number.isSafeInteger(doc.version) || doc.version < 1) {
      throw new Error('Hidden shots document scope changed');
    }
  } catch (error) {
    if (!(error instanceof ApiError && error.status === 404)) throw error;
  }
  const current = await client.getRecoverableIdentity();
  if (identity.actorId !== current.actorId || identity.realmId !== current.realmId) {
    throw new Error('Hidden shots document scope changed');
  }
  return { id, identity, version: doc?.version ?? 0, ids: new Set<string>(Array.isArray(doc?.content)
    ? doc.content.filter((value): value is string => typeof value === 'string') : []) };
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
  // A writer is tied to one hydrated scope and serializes its CAS operations.
  const writerRef = useRef<{ epoch: number; snapshot: Awaited<ReturnType<typeof readHiddenIds>>;
    tail: Promise<void>; failed: boolean; scheduled: Set<string> | null } | null>(null);

  useEffect(() => {
    let cancelled = false;
    setView(current => current.key === key ? current : { key, ids: new Set(), edited: false });
    writerRef.current = null;
    if (projectId && connected) {
      void readHiddenIds(client, projectId).then(snapshot => {
        if (cancelled || scopeRef.current.version !== scopeVersion) return;
        writerRef.current = { epoch: scopeVersion, snapshot, tail: Promise.resolve(), failed: false, scheduled: null };
        setView(current => current.key === key
          ? current.edited ? { ...current } : { key, ids: snapshot.ids, edited: false }
          : current);
      }).catch(() => {
        // An unavailable or malformed document never imports browser storage.
      });
    }
    return () => { cancelled = true; };
  }, [client, key, projectId, connected, scopeVersion]);

  useEffect(() => {
    const writer = writerRef.current;
    if (!projectId || !connected || !view.edited || view.key !== key || !writer
      || writer.epoch !== scopeVersion || writer.scheduled === view.ids) return;
    writer.scheduled = view.ids;
    const content = [...view.ids];
    writer.tail = writer.tail.then(async () => {
      if (writer.failed || scopeRef.current.version !== writer.epoch) return;
      const { id, identity, version } = writer.snapshot;
      const current = await client.getRecoverableIdentity();
      if (scopeRef.current.version !== writer.epoch) return;
      if (identity.actorId !== current.actorId || identity.realmId !== current.realmId) {
        throw new Error('Hidden shots document scope changed');
      }
      const result = version === 0
        ? await client.createDocument(projectId, id, KIND, content, crypto.randomUUID())
        : await client.updateDocument(projectId, id, version, content, crypto.randomUUID());
      if (result.document_id !== id || result.project_id !== projectId || result.kind !== KIND
        || result.version !== version + 1 || result.receipt?.project_id !== projectId) {
        throw new Error('Hidden shots write not acknowledged');
      }
      writer.snapshot.version = result.version;
    }).catch(() => { writer.failed = true; });
  }, [client, connected, key, projectId, scopeVersion, view]);

  // Local edits remain responsive; a failed write cannot advance the CAS basis.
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
