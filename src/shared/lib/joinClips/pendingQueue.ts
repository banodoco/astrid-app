import { AstridRuntimeClient } from '@/integrations/runtime/client';
import { ApiError, type ProjectDocument } from '@/integrations/runtime/generated';
import { sha256Hex } from '@/tools/video-editor/data/typed/timelineBundle';

const KIND = 'join.pending-clips';

export interface PendingJoinClipEntry {
  entryId: string;
  videoUrl: string;
  thumbnailUrl?: string;
  generationId: string;
  timestamp: number;
  projectId: string;
}

export interface PendingJoinClipScope {
  projectId: string;
  actorId: string;
  realmId: string;
}

export interface PendingJoinClipSnapshot {
  scope: PendingJoinClipScope;
  document: ProjectDocument | null;
}

export async function resolvePendingJoinClipScope(projectId: string, client = new AstridRuntimeClient()): Promise<PendingJoinClipScope> {
  if (!projectId.trim()) throw new Error('Pending join clips require a selected project');
  return { projectId, ...await client.getRecoverableIdentity() };
}

export function samePendingJoinClipScope(a: PendingJoinClipScope, b: PendingJoinClipScope): boolean {
  return a.projectId === b.projectId && a.actorId === b.actorId && a.realmId === b.realmId;
}

export function isPendingJoinClipInScope(entry: PendingJoinClipEntry, scope: PendingJoinClipScope): boolean {
  return entry.projectId === scope.projectId;
}

export async function readPendingJoinClipDocument(projectId: string, client = new AstridRuntimeClient()): Promise<PendingJoinClipSnapshot> {
  const scope = await resolvePendingJoinClipScope(projectId, client);
  const id = KIND + ':' + await sha256Hex(JSON.stringify([scope.realmId, scope.actorId, scope.projectId]));
  let document: ProjectDocument | null = null;
  try {
    document = await client.getDocument(projectId, id);
    if (document.document_id !== id || document.project_id !== projectId || document.kind !== KIND
      || !Number.isSafeInteger(document.version) || document.version < 1) {
      throw new Error('Pending join clip document scope changed');
    }
  } catch (error) {
    if (!(error instanceof ApiError && error.status === 404)) throw error;
  }
  const current = await resolvePendingJoinClipScope(projectId, client);
  if (!samePendingJoinClipScope(scope, current)) throw new Error('Pending join clip actor changed');
  return { scope, document };
}

export interface PendingJoinClipParseResult {
  entries: PendingJoinClipEntry[];
  invalidCount: number;
}

export function parsePendingJoinClips(content: unknown): PendingJoinClipParseResult | null {
  if (!Array.isArray(content)) return null;
  const entries: PendingJoinClipEntry[] = [];
  const observed = new Set<string>();
  let invalidCount = 0;
  for (const value of content) {
    if (!value || typeof value !== 'object' || Array.isArray(value)) {
      invalidCount++;
      continue;
    }
    const candidate = value as Record<string, unknown>;
    if (typeof candidate.entryId !== 'string' || !candidate.entryId || observed.has(candidate.entryId)
      || typeof candidate.videoUrl !== 'string' || typeof candidate.generationId !== 'string'
      || typeof candidate.timestamp !== 'number' || !Number.isFinite(candidate.timestamp)
      || typeof candidate.projectId !== 'string' || !candidate.projectId) {
      invalidCount++;
      continue;
    }
    observed.add(candidate.entryId);
    entries.push({
      entryId: candidate.entryId,
      videoUrl: candidate.videoUrl,
      generationId: candidate.generationId,
      timestamp: candidate.timestamp,
      projectId: candidate.projectId,
      ...(typeof candidate.thumbnailUrl === 'string' && candidate.thumbnailUrl.length > 0
        ? { thumbnailUrl: candidate.thumbnailUrl } : {}),
    });
  }
  return { entries, invalidCount };
}

export async function preparePendingJoinClipAppend(entry: PendingJoinClipEntry, client = new AstridRuntimeClient()) {
  const snapshot = await readPendingJoinClipDocument(entry.projectId, client);
  const parsed = snapshot.document ? parsePendingJoinClips(snapshot.document.content) : { entries: [], invalidCount: 0 };
  if (!parsed || parsed.invalidCount || parsed.entries.some(item => !isPendingJoinClipInScope(item, snapshot.scope))) {
    throw new Error('Invalid pending join clip document');
  }
  const duplicate = parsed.entries.some(item => item.generationId === entry.generationId);
  return { snapshot, duplicate, entries: duplicate ? parsed.entries : [...parsed.entries, entry] };
}

// No write or notification may succeed until the receiving-identity binding
// is joined. The prepared snapshot is not a Runtime mutation receipt.
export async function appendPendingJoinClip(entry: PendingJoinClipEntry): Promise<PendingJoinClipScope> {
  await preparePendingJoinClipAppend(entry);
  throw new Error('Pending join clip writes are held pending S35-2c-B');
}

export async function acknowledgePendingJoinClips(_snapshot: PendingJoinClipSnapshot, _observedEntryIds: readonly string[]): Promise<void> {
  throw new Error('Pending join clip acknowledgement is held pending S35-2c-B');
}
