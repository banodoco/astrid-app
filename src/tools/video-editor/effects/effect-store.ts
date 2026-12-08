import { useEffect, useRef, useState } from 'react';
import { ApiError } from '@/integrations/runtime/generated';
import type { DataProvider } from '@/tools/video-editor/data/DataProvider.ts';
import { sha256Hex } from '@/tools/video-editor/data/typed/timelineBundle';
import type { CustomEffectEntry } from '@/tools/video-editor/types/index.ts';

const KIND = 'editor.effect-drafts';
const EMPTY: Record<string, string> = Object.freeze({});
export interface DraftEffectScope {
  projectId: string | null;
  provider: DataProvider;
}

export async function loadDraftEffects(scope: DraftEffectScope): Promise<Record<string, string>> {
  const { projectId, provider } = scope;
  if (!projectId || !provider.documents || !provider.getRecoverableIdentity) return EMPTY;
  const identity = await provider.getRecoverableIdentity();
  const id = KIND + ':' + await sha256Hex(JSON.stringify([identity.realmId, identity.actorId, projectId]));
  try {
    const doc = await provider.documents.get(id);
    const current = await provider.getRecoverableIdentity();
    if (identity.actorId !== current.actorId || identity.realmId !== current.realmId
      || doc.document_id !== id || doc.project_id !== projectId || doc.kind !== KIND
      || !Number.isSafeInteger(doc.version) || doc.version < 1) {
      throw new Error('Effect draft document scope changed');
    }
    if (!doc.content || typeof doc.content !== 'object' || Array.isArray(doc.content)) return EMPTY;
    return Object.fromEntries(Object.entries(doc.content).filter((entry): entry is [string, string] => typeof entry[1] === 'string'));
  } catch (error) {
    if (error instanceof ApiError && error.status === 404) return EMPTY;
    throw error;
  }
}

function sameDrafts(a: Record<string, string>, b: Record<string, string>) {
  const keys = Object.keys(a);
  return keys.length === Object.keys(b).length && keys.every(key => Object.hasOwn(b, key) && a[key] === b[key]);
}

export function useDraftEffects(scope?: DraftEffectScope): Record<string, string> {
  const projectId = scope?.projectId ?? null;
  const provider = scope?.provider;
  const scopeRef = useRef({ projectId, provider, epoch: 0 });
  if (scopeRef.current.projectId !== projectId || scopeRef.current.provider !== provider) {
    scopeRef.current = { projectId, provider, epoch: scopeRef.current.epoch + 1 };
  }
  const epoch = scopeRef.current.epoch;
  const [snapshot, setSnapshot] = useState<{ epoch: number; drafts: Record<string, string> } | null>(null);
  useEffect(() => {
    if (!projectId || !provider?.documents || !provider.getRecoverableIdentity) return;
    let cancelled = false;
    let sequence = 0;
    const refresh = () => {
      const request = ++sequence;
      void loadDraftEffects({ projectId, provider }).then(drafts => {
        if (cancelled || sequence !== request || scopeRef.current.epoch !== epoch) return;
        setSnapshot(current => current?.epoch === epoch && sameDrafts(current.drafts, drafts)
          ? current : { epoch, drafts });
      }).catch(() => {
        if (!cancelled && sequence === request && scopeRef.current.epoch === epoch) setSnapshot(null);
      });
    };
    refresh();
    const unsubscribe = provider.documents.onChange(refresh);
    return () => { cancelled = true; unsubscribe(); };
  }, [projectId, provider, epoch]);
  return snapshot?.epoch === epoch ? snapshot.drafts : EMPTY;
}

// These are explicit refusal boundaries, not successful no-op mutations.
// S35-2c-B must land before the real versioned write path is enabled.
export async function saveDraftEffect(_scope: DraftEffectScope, _name: string, _code: string): Promise<void> {
  throw new Error('Effect draft writes are held pending S35-2c-B');
}

export async function deleteDraftEffect(_scope: DraftEffectScope, _name: string): Promise<void> {
  throw new Error('Effect draft clear is held pending S35-2c-B');
}

export async function promoteDraftToTimeline(
  scope: DraftEffectScope,
  name: string,
  saveEffect: (entry: { name: string; code: string; category?: CustomEffectEntry['category'] }) => Promise<void>,
  category?: CustomEffectEntry['category'],
): Promise<void> {
  const drafts = await loadDraftEffects(scope);
  const code = Object.hasOwn(drafts, name) ? drafts[name] : undefined;
  if (!code) throw new Error(`No draft effect found with name "${name}"`);
  await saveEffect({ name, code, category });
  // A published effect is not rolled back if its private draft could not clear.
  await deleteDraftEffect(scope, name);
}
