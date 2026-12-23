import { useEffect, useRef, useState } from 'react';
import { ApiError, type MutationReceipt } from '@/integrations/runtime/generated';
import type { DataProvider } from '@/tools/video-editor/data/DataProvider.ts';
import { sha256Hex } from '@/tools/video-editor/data/typed/timelineBundle';
import type { CustomEffectEntry } from '@/tools/video-editor/types/index.ts';

const KIND = 'editor.effect-drafts';
const EMPTY: Record<string, string> = Object.freeze({});
export interface DraftEffectScope {
  projectId: string | null;
  provider: DataProvider;
}

async function readDraftSnapshot(scope: DraftEffectScope) {
  const { projectId, provider } = scope;
  if (!projectId || !provider.documents || !provider.getRecoverableIdentity
    || (provider.projectTranscripts && provider.projectTranscripts.projectId !== projectId)) {
    throw new Error('Effect draft document scope unavailable');
  }
  const identity = await provider.getRecoverableIdentity();
  const id = KIND + ':' + await sha256Hex(JSON.stringify([identity.realmId, identity.actorId, projectId]));
  let version = 0;
  let drafts: Record<string, string> = EMPTY;
  try {
    const doc = await provider.documents.get(id);
    if (doc.document_id !== id || doc.project_id !== projectId || doc.kind !== KIND
      || !Number.isSafeInteger(doc.version) || doc.version < 1) {
      throw new Error('Effect draft document scope changed');
    }
    version = doc.version;
    if (doc.content && typeof doc.content === 'object' && !Array.isArray(doc.content)) {
      drafts = Object.fromEntries(Object.entries(doc.content).filter((entry): entry is [string, string] => typeof entry[1] === 'string'));
    }
  } catch (error) {
    if (!(error instanceof ApiError && error.status === 404)) throw error;
  }
  const current = await provider.getRecoverableIdentity();
  if (identity.actorId !== current.actorId || identity.realmId !== current.realmId) {
    throw new Error('Effect draft document scope changed');
  }
  return { projectId, identity, id, version, drafts, documents: provider.documents, provider };
}

export async function loadDraftEffects(scope: DraftEffectScope): Promise<Record<string, string>> {
  if (!scope.projectId || !scope.provider.documents || !scope.provider.getRecoverableIdentity) return EMPTY;
  return (await readDraftSnapshot(scope)).drafts;
}

async function writeDraftSnapshot(snapshot: Awaited<ReturnType<typeof readDraftSnapshot>>, content: Record<string, string>) {
  const { projectId, identity, id, version, documents, provider } = snapshot;
  const current = await provider.getRecoverableIdentity!();
  if (identity.actorId !== current.actorId || identity.realmId !== current.realmId
    || provider.documents !== documents) throw new Error('Effect draft document scope changed');
  const result = version === 0
    ? await documents.create(KIND, content, id)
    : await documents.update(id, content, version);
  const receipt = (result as typeof result & { receipt?: MutationReceipt }).receipt;
  if (result.document_id !== id || result.project_id !== projectId || result.kind !== KIND
    || result.version !== version + 1 || receipt?.project_id !== projectId) {
    throw new Error('Effect draft write not acknowledged');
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

export async function saveDraftEffect(scope: DraftEffectScope, name: string, code: string): Promise<void> {
  const snapshot = await readDraftSnapshot(scope);
  await writeDraftSnapshot(snapshot, { ...snapshot.drafts, [name]: code });
}

export async function deleteDraftEffect(scope: DraftEffectScope, name: string): Promise<void> {
  const snapshot = await readDraftSnapshot(scope);
  if (!Object.hasOwn(snapshot.drafts, name)) return;
  const content = { ...snapshot.drafts };
  delete content[name];
  await writeDraftSnapshot(snapshot, content);
}

export async function promoteDraftToTimeline(
  scope: DraftEffectScope,
  name: string,
  saveEffect: (entry: { name: string; code: string; category?: CustomEffectEntry['category'] }) => Promise<void>,
  category?: CustomEffectEntry['category'],
): Promise<void> {
  const snapshot = await readDraftSnapshot(scope);
  const { drafts } = snapshot;
  const code = Object.hasOwn(drafts, name) ? drafts[name] : undefined;
  if (!code) throw new Error(`No draft effect found with name "${name}"`);
  await saveEffect({ name, code, category });
  // A published effect is not rolled back if its private draft could not clear.
  const content = { ...drafts };
  delete content[name];
  await writeDraftSnapshot(snapshot, content);
}
