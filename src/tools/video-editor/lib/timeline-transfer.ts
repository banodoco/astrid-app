import { downloadBlobAsFile } from '@/shared/runtime/browserDownloadRuntime.ts';
import { AstridRuntimeClient } from '@/integrations/runtime/client.ts';
import type { Task } from '@/integrations/runtime/generated.ts';
import { runtimeApiBase } from '@/integrations/runtime/connection.ts';
import { getBridgeTaskClient } from '@/integrations/astrid/bridgeTaskReads.ts';
import { writeStoredZip, type StoredZipProgress } from './timeline-transfer-zip.ts';
import { readTimelineArchive } from './timeline-archive-reader.ts';
import { collectLiveSceneObjects, collectPublicationSceneObjects, sameLiveSceneObjects, type LiveSceneObject } from './timeline-live-scenes.ts';
export { readTimelineArchive } from './timeline-archive-reader.ts';

const INLINE_MANIFEST_LIMIT = 256 * 1024;
const INLINE_COMMIT_LIMIT = 768 * 1024;
const MAX_JSON_ENTRY = 64 * 1024 * 1024;
const MAX_FALLBACK_ARCHIVE = 1024 * 1024 * 1024;
const TERMINAL = new Set(['succeeded', 'failed', 'cancelled']);
const encoder = new TextEncoder();

type TaskClient = Pick<AstridRuntimeClient,
  'admitTask' | 'getTask' | 'listManagedOutputs' | 'ingestProjectObject'
  | 'listProjectObjects' | 'getProjectObjectLocation' | 'getObject' | 'importTimeline'> & Partial<Pick<AstridRuntimeClient, 'listCapabilities'>>;

export type TransferProgress = { phase: string; loaded: number; total: number };
export type TransferToast = { loading(message: string): unknown; update(id: unknown, message: string): void; success(message: string, id?: unknown, description?: string): void; warning(message: string, id?: unknown, description?: string): void; error(message: string, id?: unknown, description?: string): void; dismiss?(id: unknown): void };
type TransferOptions = { saveAs?: boolean; client?: TaskClient; fetchImpl?: typeof fetch; xhrFactory?: () => XMLHttpRequest; onProgress?: (progress: TransferProgress) => void; toast?: TransferToast; existingNames?: readonly string[]; onImported?: (timelineId: string) => Promise<boolean>; confirmShareSelection?: (summary: ShareSelectionSummary) => Promise<ShareSelectionChoice | null> };

/** "Name" if free, else "Name 2", "Name 3", … (same numbering as "Timeline N"). */
export function uniqueTimelineName(name: string, existing: readonly string[]): string {
  const taken = new Set(existing.map((item) => item.trim().toLowerCase()));
  if (!taken.has(name.trim().toLowerCase())) return name;
  for (let n = 2; ; n += 1) {
    const candidate = `${name} ${n}`;
    if (!taken.has(candidate.toLowerCase())) return candidate;
  }
}

function randomKey(prefix: string): string {
  return `${prefix}-${crypto.randomUUID()}`;
}

function asRecord(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`${label} must be a JSON object`);
  return value as Record<string, unknown>;
}

function transcriptEntryName(name: string): string {
  return name.startsWith('transcripts/') ? name : `transcripts/${name}`;
}

const SHA256_HEX = /^[a-f0-9]{64}$/;

/** The plan-only `selection` block the Agent's export_plan returns (ARC-3). Never written to the archive. */
export type PlanSelection = {
  mode: 'referenced' | 'backup';
  referenced: string[];
  extra: string[];
  excluded: string[];
  snapshot: { timeline: string; referenced: string; transcripts: Record<string, string> };
};

function documentIdList(value: unknown, label: string): string[] {
  if (!Array.isArray(value) || !value.every((item) => typeof item === 'string' && item !== '')) throw new Error(`Export plan selection ${label} must list transcript document ids.`);
  return [...value] as string[];
}

/** Read the Agent's `selection` block: mode, referenced, extra, excluded and snapshot, and nothing else. */
export function readPlanSelection(plan: Record<string, unknown>): PlanSelection {
  const raw = plan.selection;
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error('Runtime returned an export plan without its share selection. Update Astrid to share a reviewed selection.');
  const selection = raw as Record<string, unknown>;
  if (selection.mode !== 'referenced' && selection.mode !== 'backup') throw new Error('Export plan selection has an unknown mode.');
  const snapshot = selection.snapshot && typeof selection.snapshot === 'object' && !Array.isArray(selection.snapshot) ? selection.snapshot as Record<string, unknown> : null;
  const snapshotTranscripts = snapshot?.transcripts && typeof snapshot.transcripts === 'object' && !Array.isArray(snapshot.transcripts) ? snapshot.transcripts as Record<string, unknown> : null;
  if (!snapshot || typeof snapshot.timeline !== 'string' || !SHA256_HEX.test(snapshot.timeline) || typeof snapshot.referenced !== 'string' || !SHA256_HEX.test(snapshot.referenced)
    || !snapshotTranscripts || !Object.values(snapshotTranscripts).every((digest) => typeof digest === 'string' && SHA256_HEX.test(digest))) {
    throw new Error('Export plan selection has an invalid dependency snapshot.');
  }
  return {
    mode: selection.mode,
    referenced: documentIdList(selection.referenced, 'referenced'),
    extra: documentIdList(selection.extra, 'extra'),
    excluded: documentIdList(selection.excluded, 'excluded'),
    snapshot: { timeline: snapshot.timeline, referenced: snapshot.referenced, transcripts: { ...snapshotTranscripts } as Record<string, string> },
  };
}

/** Each transcript entry in the plan's own list with its `document_id`; ids are never turned into entry names. */
function planTranscriptDocuments(transcriptMap: Record<string, unknown>): Array<{ entry: string; documentId: string; content: Record<string, unknown> }> {
  const seen = new Set<string>();
  return Object.entries(transcriptMap).map(([rawName, rawRow]) => {
    const row = rawRow && typeof rawRow === 'object' && !Array.isArray(rawRow) ? rawRow as Record<string, unknown> : {};
    const documentId = row.document_id;
    if (typeof documentId !== 'string' || documentId === '' || seen.has(documentId)) throw new Error(`Export plan transcript ${transcriptEntryName(rawName)} has no unique document id.`);
    seen.add(documentId);
    const content = row.content && typeof row.content === 'object' && !Array.isArray(row.content) ? row.content as Record<string, unknown> : {};
    return { entry: transcriptEntryName(rawName), documentId, content };
  }).sort((left, right) => left.entry.localeCompare(right.entry));
}

export type ShareTranscriptRow = { entry: string; documentId: string; sourceId: string; mediaSha256: string; referenced: boolean; selectedByDefault: boolean };
export type ShareMediaRow ={ entry: string; sha256: string; size: number; name: string };
export type ShareSelectionSummary = {
  timelineName: string;
  revisionId: string | null;
  /** The plan's own `selection.mode`; an unselected plan is a complete backup. */
  planMode: 'referenced' | 'backup';
  referencedDocumentIds: string[];
  /** Matching documents the plan itself left out (`selection.excluded`); they cannot be written from this plan. */
  planExcludedDocumentIds: string[];
  mediaCount: number;
  mediaBytes: number;
  media: ShareMediaRow[];
  elementCount: number;
  transcripts: ShareTranscriptRow[];
  includedTranscriptCount: number;
  excludedMatchingCount: number;
};
/** Mirrors the Agent's selection choice; this round the App applies it itself and sends nothing. */
export type ShareSelectionChoice = { mode: 'referenced'; extra: readonly string[] } | { mode: 'backup' };

/** Referenced documents checked, every other matching document listed unchecked. */
export function deriveShareSelection(plan: Record<string, unknown>, timelineName: string): ShareSelectionSummary {
  const { manifest, timeline, transcriptMap, media } = parseExportPlan(plan);
  const selection = readPlanSelection(plan);
  const documents = planTranscriptDocuments(transcriptMap);
  const entries = documents.map((row) => row.entry);
  const snapshotEntries = Object.keys(selection.snapshot.transcripts).map(transcriptEntryName).sort();
  if (JSON.stringify(snapshotEntries) !== JSON.stringify([...entries].sort())) throw new Error('Export plan selection snapshot does not match its transcripts.');
  const carried = new Set(documents.map((row) => row.documentId));
  const missing = selection.referenced.filter((id) => !carried.has(id));
  if (missing.length) throw new Error(`Export plan does not carry referenced transcript document(s): ${missing.join(', ')}.`);
  const referenced = new Set(selection.referenced);
  const parent = timeline.parent && typeof timeline.parent === 'object' && !Array.isArray(timeline.parent) ? timeline.parent as Record<string, unknown> : null;
  const transcripts = documents.map((row) => ({
    entry: row.entry,
    documentId: row.documentId,
    sourceId: typeof row.content.source_id === 'string' && row.content.source_id ? row.content.source_id : 'source',
    mediaSha256: typeof row.content.media_id === 'string' ? row.content.media_id.replace(/^sha256:/, '') : '',
    referenced: referenced.has(row.documentId),
    selectedByDefault: referenced.has(row.documentId),
  }));
  const includedTranscriptCount = transcripts.filter((row) => row.selectedByDefault).length;
  const mediaRows = media.map((row) => {
    const sha256 = String(row.sha256 ?? '');
    return { entry: `media/${sha256}`, sha256, size: Number(row.size), name: typeof row.original_name === 'string' && row.original_name ? row.original_name : sha256 };
  });
  return {
    timelineName,
    revisionId: typeof parent?.revision_id === 'string' ? parent.revision_id : null,
    planMode: selection.mode,
    referencedDocumentIds: [...selection.referenced],
    planExcludedDocumentIds: [...selection.excluded],
    mediaCount: mediaRows.length,
    mediaBytes: mediaRows.reduce((sum, row) => sum + row.size, 0),
    media: mediaRows,
    elementCount: Array.isArray(manifest.elements) ? manifest.elements.length : 0,
    transcripts,
    includedTranscriptCount,
    excludedMatchingCount: transcripts.length - includedTranscriptCount,
  };
}

/** The dialog's opening choice: only the referenced documents. */
export function initialShareChoice(): ShareSelectionChoice {
  return { mode: 'referenced', extra: [] };
}

/** The complete-backup route: every matching document the plan carries. */
export function backupShareChoice(): ShareSelectionChoice {
  return { mode: 'backup' };
}

/** Document ids a choice writes, mapped through the plan's own transcript rows. */
export function shareChoiceDocumentIds(summary: Pick<ShareSelectionSummary, 'transcripts'>, choice: ShareSelectionChoice): string[] {
  if (choice.mode === 'backup') return summary.transcripts.map((row) => row.documentId);
  const wanted = new Set(choice.extra);
  return summary.transcripts.filter((row) => row.referenced || wanted.has(row.documentId)).map((row) => row.documentId);
}

/** Exactly the archive entries a choice writes, in archive order. */
export function shareChoiceEntries(summary: Pick<ShareSelectionSummary, 'transcripts' | 'media'>, choice: ShareSelectionChoice): string[] {
  const ids = new Set(shareChoiceDocumentIds(summary, choice));
  return ['manifest.json', 'timeline.json', ...summary.transcripts.filter((row) => ids.has(row.documentId)).map((row) => row.entry), ...summary.media.map((row) => row.entry)];
}

function stableStringify(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value as Record<string, unknown>).sort()
      .map((key) => `${JSON.stringify(key)}:${stableStringify((value as Record<string, unknown>)[key])}`).join(',')}}`;
  }
  return JSON.stringify(value) ?? 'null';
}

/** Exact reviewed-plan identity; the per-plan export timestamp never makes a plan stale. */
export function shareSelectionFingerprint(plan: Record<string, unknown>): string {
  const manifest = plan.manifest && typeof plan.manifest === 'object' && !Array.isArray(plan.manifest)
    ? { ...(plan.manifest as Record<string, unknown>) } : plan.manifest;
  if (manifest && typeof manifest === 'object' && !Array.isArray(manifest)) delete (manifest as Record<string, unknown>).exported_at;
  return stableStringify({ manifest, timeline: plan.timeline, transcripts: plan.transcripts, media: plan.media });
}

/** What moved between the reviewed plan and the plan read again before writing: the Agent's
 * `selection.snapshot` and `referenced`, then the App's own fingerprint. Empty means unchanged. */
export function shareSelectionChanges(reviewed: Record<string, unknown>, current: Record<string, unknown>): string[] {
  const before = readPlanSelection(reviewed), after = readPlanSelection(current);
  const changed: string[] = [];
  if (before.snapshot.timeline !== after.snapshot.timeline) changed.push('timeline');
  if (before.snapshot.referenced !== after.snapshot.referenced || JSON.stringify(before.referenced) !== JSON.stringify(after.referenced)) changed.push('transcript references');
  for (const name of [...new Set([...Object.keys(before.snapshot.transcripts), ...Object.keys(after.snapshot.transcripts)])].sort()) {
    if (before.snapshot.transcripts[name] !== after.snapshot.transcripts[name]) changed.push(`transcript ${name}`);
  }
  if (before.mode !== after.mode || JSON.stringify(before.excluded) !== JSON.stringify(after.excluded)) changed.push('matching transcripts');
  if (!changed.length && shareSelectionFingerprint(reviewed) !== shareSelectionFingerprint(current)) changed.push('export plan');
  return changed;
}

function parseExportPlan(plan: Record<string, unknown>) {
  const manifest = asRecord(plan.manifest, 'Export manifest');
  const timeline = asRecord(plan.timeline, 'Export timeline');
  if (manifest.format !== 'astrid.timeline/1' || !Array.isArray(manifest.media) || !Array.isArray(manifest.transcripts) || !Array.isArray(plan.media)) throw new Error('Runtime returned an invalid timeline export plan.');
  if (!plan.transcripts || typeof plan.transcripts !== 'object' || Array.isArray(plan.transcripts)) throw new Error('Runtime returned invalid transcript export data.');
  const transcriptMap = plan.transcripts as Record<string, unknown>;
  const media = plan.media.map((row, index) => asRecord(row, `Export media item ${index}`));
  const mediaKeys = (rows: unknown[]) => rows.map((raw, index) => {
    const row = asRecord(raw, `Manifest media item ${index}`);
    const sha = String(row.sha256 ?? '');
    if (!/^[a-f0-9]{64}$/.test(sha) || typeof row.size !== 'number' || !Number.isSafeInteger(row.size) || row.size < 0) throw new Error('Export plan contains invalid media metadata.');
    return `${sha}:${row.size}`;
  }).sort();
  if (JSON.stringify(mediaKeys(manifest.media)) !== JSON.stringify(mediaKeys(media))) throw new Error('Export plan media does not match its manifest.');
  const transcriptNames = Object.keys(transcriptMap).map((name) => name.startsWith('transcripts/') ? name : `transcripts/${name}`).sort();
  const manifestTranscriptNames = (manifest.transcripts as unknown[]).filter((name): name is string => typeof name === 'string').sort();
  if (manifestTranscriptNames.length !== manifest.transcripts.length || JSON.stringify(manifestTranscriptNames) !== JSON.stringify(transcriptNames)) throw new Error('Export plan transcripts do not match its manifest.');
  return { manifest, timeline, transcriptMap, media };
}

function parseJson(text: string, label: string): Record<string, unknown> {
  try { return asRecord(JSON.parse(text), label); }
  catch (error) { throw new Error(`${label} is invalid JSON: ${error instanceof Error ? error.message : String(error)}`); }
}

function jsonBlob(value: unknown): Blob {
  return new Blob([encoder.encode(JSON.stringify(value))], { type: 'application/json' });
}

function blobStream(blob: Blob): ReadableStream<Uint8Array> {
  if (typeof blob.stream === 'function') return blob.stream();
  return new ReadableStream<Uint8Array>({
    async start(controller) {
      try { controller.enqueue(new Uint8Array(await blob.arrayBuffer())); controller.close(); }
      catch (error) { controller.error(error); }
    },
  });
}

async function runAction(client: TaskClient, project: string, id: string, params: Record<string, unknown>, injectedClient: boolean): Promise<{ taskId: string; outputs: Awaited<ReturnType<TaskClient['listManagedOutputs']>>['items'] }> {
  let cursor: string | undefined;
  let capability: Awaited<ReturnType<AstridRuntimeClient['listCapabilities']>>['items'][number] | undefined;
  do {
    // Capability discovery is an Astrid product catalog read (`/api/astrid`),
    // while admission and task lifecycle remain Runtime routes (`/api/runtime`).
    const page = injectedClient && client.listCapabilities
      ? await client.listCapabilities(cursor, 100)
      : await getBridgeTaskClient(project).catalog.list({ cursor, limit: 100 });
    capability = page.items.find((item) => item.capability_id === id && item.status === 'ready');
    cursor = page.next_cursor ?? undefined;
  } while (!capability && cursor);
  if (!capability) throw new Error(`Runtime action ${id} is unavailable. Update Astrid and try again.`);
  const fileNames = ['manifest_file', 'payload'].filter((name) => typeof params[name] === 'string');
  const inputDigests = fileNames.map((name) => ({ name, digest: String(params[name]) }));
  const task = await client.admitTask({
    capability_id: capability.capability_id,
    capability_digest: capability.definition_digest,
    project,
    input_object_ids: inputDigests.map((item) => item.digest),
    storage_estimate: { scratch_bytes: capability.estimated_scratch_bytes, output_bytes: capability.estimated_output_bytes },
    spec: { capability_id: id, kind: 'action', inputs: params, outputs: {}, extra_pack_roots: [], ...(inputDigests.length ? { input_digests: inputDigests } : {}) },
    settlement_effect: {},
  }, randomKey(id));
  const taskId = task.task_id;
  let current: Task = task;
  while (!TERMINAL.has(current.state)) {
    await new Promise((resolve) => setTimeout(resolve, 800));
    current = await client.getTask(taskId);
  }
  if (current.state !== 'succeeded') {
    const message = (current.result as { error?: { message?: string } } | null)?.error?.message;
    throw new Error(message || `Runtime action ${id} ${current.state}.`);
  }
  let outputCursor: string | undefined;
  const outputs: Awaited<ReturnType<TaskClient['listManagedOutputs']>>['items'] = [];
  do {
    const page = await client.listManagedOutputs(taskId, outputCursor, 100);
    outputs.push(...page.items);
    outputCursor = page.next_cursor ?? undefined;
  } while (outputCursor);
  return { taskId, outputs };
}

async function fetchObjectJson(digest: string, declaredSize: number | undefined, fetchImpl: typeof fetch): Promise<Record<string, unknown>> {
  if (declaredSize !== undefined && (!Number.isSafeInteger(declaredSize) || declaredSize < 0 || declaredSize > MAX_JSON_ENTRY)) throw new Error('Action JSON is larger than 64 MiB.');
  const response = await fetchImpl(`${runtimeApiBase()}/v1/objects/${encodeURIComponent(digest)}`, { method: 'GET', credentials: 'omit' });
  if (!response.ok) throw new Error(`Runtime could not read object ${digest} (${response.status}).`);
  const contentLength = response.headers.get('Content-Length');
  if (declaredSize === undefined && contentLength && /^\d+$/.test(contentLength)) declaredSize = Number(contentLength);
  if (declaredSize !== undefined && declaredSize > MAX_JSON_ENTRY) throw new Error('Action JSON is larger than 64 MiB.');
  if (!response.body) throw new Error(`Runtime returned no body for action artifact ${digest}.`);
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    while (true) {
      const next = await reader.read();
      if (next.done) break;
      size += next.value.byteLength;
      if (size > MAX_JSON_ENTRY || (declaredSize !== undefined && size > declaredSize)) throw new Error('Action JSON exceeded its declared size or the 64 MiB limit.');
      chunks.push(next.value);
    }
  } catch (error) {
    await reader.cancel(error).catch(() => undefined);
    throw error;
  } finally { reader.releaseLock(); }
  if (declaredSize !== undefined && size !== declaredSize) throw new Error('Action JSON size did not match its managed output descriptor.');
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  return parseJson(new TextDecoder('utf-8', { fatal: true }).decode(bytes), 'Action artifact');
}

async function getActionJson(client: TaskClient, project: string, action: string, params: Record<string, unknown>, port: string, fetchImpl: typeof fetch, injectedClient: boolean): Promise<{ value: Record<string, unknown>; taskId: string }> {
  const { taskId, outputs } = await runAction(client, project, action, params, injectedClient);
  const output = outputs.find((item) => item.output_port === port);
  if (!output) throw new Error(`Runtime action ${action} completed without its ${port} artifact.`);
  const value = await fetchObjectJson(output.digest, output.size, fetchImpl);
  return { value, taskId };
}

function saveFileHandle(filename: string): Promise<FileSystemFileHandle> {
  const picker = (globalThis as typeof globalThis & { showSaveFilePicker?: (options: unknown) => Promise<FileSystemFileHandle> }).showSaveFilePicker;
  if (!picker) return Promise.reject(new Error('save picker unavailable'));
  return picker({ suggestedName: filename, types: [{ description: 'Astrid timeline', accept: { 'application/zip': ['.astrid'] } }] });
}

function safeFilename(name: string): string {
  const printable = Array.from(name.trim(), (character) => character.charCodeAt(0) < 32 ? '_' : character).join('');
  const base = printable.replace(/[\\/:*?"<>|]/g, '_').replace(/\.+$/g, '') || 'timeline';
  return base.toLowerCase().endsWith('.astrid') ? base : `${base}.astrid`;
}

/** Explicit Save as acquires its handle in the click gesture; exports use browser Downloads. */
export async function exportTimelineArchive(input: { projectId: string; timelineId: string; timelineName: string; flushPendingSave: () => Promise<unknown> }, options: TransferOptions = {}): Promise<void> {
  const filename = safeFilename(input.timelineName);
  let handle: FileSystemFileHandle | undefined;
  const handlePromise = options.saveAs ? saveFileHandle(filename).then(
    (value) => ({ value }),
    (error: unknown) => ({ error }),
  ) : undefined;
  let toastId: unknown;
  try {
    if (handlePromise) {
      const result = await handlePromise;
      if ('error' in result) {
        if ((result.error as { name?: string }).name === 'AbortError') return;
        throw result.error;
      }
      handle = result.value;
    }
    toastId = options.toast?.loading('Saving timeline before export…');
    await input.flushPendingSave();
    const client = options.client ?? new AstridRuntimeClient();
    const fetchImpl = options.fetchImpl ?? globalThis.fetch.bind(globalThis);
    options.toast?.update(toastId, 'Preparing timeline export…');
    const planParams = { project: input.projectId, timeline: input.timelineId };
    const { value: plan } = await getActionJson(client, input.projectId, 'rendering.timeline_export_plan', planParams, 'plan', fetchImpl, options.client !== undefined);
    let parsed = parseExportPlan(plan);
    if (options.confirmShareSelection) {
      const summary = deriveShareSelection(plan, input.timelineName);
      options.toast?.update(toastId, 'Review the share selection…');
      const choice = await options.confirmShareSelection(summary);
      if (!choice) { options.toast?.dismiss?.(toastId); return; }
      // Read the plan again, unselected as before, and refuse before any destination is touched if it moved.
      const { value: currentPlan } = await getActionJson(client, input.projectId, 'rendering.timeline_export_plan', planParams, 'plan', fetchImpl, options.client !== undefined);
      const changes = shareSelectionChanges(plan, currentPlan);
      if (changes.length) throw new Error(`Timeline changed since you reviewed it. No file was written — review the share selection again. Changed: ${changes.join(', ')}.`);
      const current = parseExportPlan(currentPlan);
      const currentSummary = deriveShareSelection(currentPlan, input.timelineName);
      if (choice.mode === 'referenced') {
        const known = new Set(currentSummary.transcripts.map((row) => row.documentId));
        const unknown = choice.extra.filter((id) => !known.has(id));
        if (unknown.length) throw new Error(`Selected transcript document(s) are not in this export plan: ${unknown.join(', ')}. No file was written.`);
      }
      const chosenIds = new Set(shareChoiceDocumentIds(currentSummary, choice));
      const keep = new Set(currentSummary.transcripts.filter((row) => chosenIds.has(row.documentId)).map((row) => row.entry));
      parsed = {
        ...current,
        manifest: {
          ...current.manifest,
          transcripts: (current.manifest.transcripts as string[]).filter((name) => keep.has(transcriptEntryName(name))),
        },
        transcriptMap: Object.fromEntries(Object.entries(current.transcriptMap).filter(([name]) => keep.has(transcriptEntryName(name)))),
      };
    }
    const { manifest, timeline, transcriptMap, media } = parsed;
    // The exact bytes of every embedded live scene travel from the verified inline envelope: an inline-only head has
    // not necessarily put them in the Runtime's object store, and a tampered envelope refuses the export.
    const sceneObjects = await collectLiveSceneObjects(timeline);
    const manifestBlob = jsonBlob(manifest), timelineBlob = jsonBlob(timeline);
    const transcriptBlobs = Object.entries(transcriptMap).map(([entryName, item]) => {
      const row = asRecord(item, 'Transcript');
      const path = entryName.startsWith('transcripts/') ? entryName : `transcripts/${entryName}`;
      if (!/^transcripts\/[0-9a-f]{64}\.[A-Za-z0-9_.%~-]+\.json$/.test(path)) throw new Error(`Runtime returned an invalid transcript entry name: ${path}.`);
      const content = asRecord(row.content ?? row.transcript ?? row, 'Transcript content');
      return { name: path, blob: jsonBlob(content) };
    });
    // Import reads the manifest, timeline and transcripts within one 64 MiB total; a larger archive could never be imported again.
    const metadataBytes = manifestBlob.size + timelineBlob.size + transcriptBlobs.reduce((sum, item) => sum + item.blob.size, 0);
    if (metadataBytes > MAX_JSON_ENTRY) throw new Error('This timeline\'s archive metadata exceeds the 64 MiB import limit (embedded live scenes are mirrored inside the timeline), so it could not be imported again.');
    const entries: Array<{ name: string; blob: Blob | null; digest?: string; size?: number }> = [
      { name: 'manifest.json', blob: manifestBlob },
      { name: 'timeline.json', blob: timelineBlob },
      ...transcriptBlobs,
      ...media.map((row) => {
        const sha = String(row.sha256 ?? '');
        const size = row.size;
        if (!/^[a-f0-9]{64}$/.test(sha) || typeof size !== 'number' || !Number.isSafeInteger(size) || size < 0) throw new Error('Export plan contains invalid media metadata.');
        const scene = sceneObjects.get(sha);
        if (scene && size !== scene.bytes.byteLength) throw new Error(`Export plan lists live scene object ${scene.filename} with a size that differs from the scene embedded in the timeline.`);
        return { name: `media/${sha}`, blob: scene ? new Blob([scene.bytes as BlobPart], { type: scene.mediaType }) : null, digest: `sha256:${sha}`, size };
      }),
    ];
    const total = entries.reduce((sum, entry) => sum + (entry.blob?.size ?? (entry.size || 0)), 0);
    const pickerApi = !!handle;
    const zipOverhead = entries.reduce((sum, entry) => sum + 160 + encoder.encode(entry.name).byteLength, 98);
    if (!pickerApi && total + Math.max(1024 * 1024, Math.ceil(total * 0.03), zipOverhead) > MAX_FALLBACK_ARCHIVE) {
      throw new Error('This timeline is too large for a browser download (1 GiB limit). Choose Save timeline as… in the timeline menu to stream it directly to a file.');
    }
    const sources = entries.map((entry) => ({
      name: entry.name,
      size: entry.blob?.size ?? Number(entry.size),
      stream: () => entry.blob ? blobStream(entry.blob) : mediaObjectStream(entry.digest!, Number(entry.size), fetchImpl),
    }));
    const progress: StoredZipProgress = (p) => {
      options.onProgress?.({ phase: p.entry, loaded: p.totalBytes, total: p.totalSize });
      options.toast?.update(toastId, `Exporting ${input.timelineName}… ${Math.round(p.totalBytes / Math.max(1, p.totalSize) * 100)}%`);
    };
    if (handle) {
      const writable = await handle.createWritable();
      await writeStoredZip(sources, writable, progress);
    } else {
      const chunks: Uint8Array[] = [];
      const writable = new WritableStream<Uint8Array>({ write(chunk) { chunks.push(chunk); } });
      await writeStoredZip(sources, writable, progress);
      downloadBlobAsFile(new Blob(chunks.map((chunk) => chunk.slice().buffer as ArrayBuffer), { type: 'application/zip' }), filename);
    }
    options.toast?.success(handle ? `Saved ${input.timelineName}` : `Download started: ${input.timelineName}`, toastId);
  } catch (error) {
    if ((error as { name?: string }).name !== 'AbortError') options.toast?.error(`Couldn't export ${input.timelineName}`, toastId, error instanceof Error ? error.message : String(error));
  }
}

function mediaObjectStream(digest: string, expectedSize: number, fetchImpl: typeof fetch): ReadableStream<Uint8Array> {
  const controller = new AbortController();
  let reader: ReadableStreamDefaultReader<Uint8Array> | undefined;
  let read = 0;
  // Incremental SHA-256 over exactly the bytes enqueued below. Web Crypto's
  // digest is one-shot, so hashing the stream as it passes keeps buffering
  // bounded to one carried 64-byte block instead of the whole object. The
  // digest is only settled at end-of-stream: a mismatch errors the stream,
  // and the export aborts its destination before closing it or downloading.
  const expectedDigest = digest.replace(/^sha256:/, '').toLowerCase();
  const K = new Uint32Array([
    0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
    0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
    0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
    0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
    0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
    0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
    0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
    0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
  ]);
  const state = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
  const words = new Uint32Array(64);
  const pending = new Uint8Array(64);
  let pendingLength = 0;
  const rotateRight = (value: number, bits: number) => (value >>> bits) | (value << (32 - bits));
  const compress = (bytes: Uint8Array, offset: number) => {
    const view = new DataView(bytes.buffer, bytes.byteOffset + offset, 64);
    for (let i = 0; i < 16; i += 1) words[i] = view.getUint32(i * 4);
    for (let i = 16; i < 64; i += 1) {
      const x = words[i - 15]!, y = words[i - 2]!;
      const s0 = rotateRight(x, 7) ^ rotateRight(x, 18) ^ (x >>> 3);
      const s1 = rotateRight(y, 17) ^ rotateRight(y, 19) ^ (y >>> 10);
      words[i] = (words[i - 16]! + s0 + words[i - 7]! + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, h] = state as unknown as [number, number, number, number, number, number, number, number];
    for (let i = 0; i < 64; i += 1) {
      const s1 = rotateRight(e, 6) ^ rotateRight(e, 11) ^ rotateRight(e, 25);
      const t1 = (h + s1 + ((e & f) ^ (~e & g)) + K[i]! + words[i]!) >>> 0;
      const s0 = rotateRight(a, 2) ^ rotateRight(a, 13) ^ rotateRight(a, 22);
      const t2 = (s0 + ((a & b) ^ (a & c) ^ (b & c))) >>> 0;
      h = g; g = f; f = e; e = (d + t1) >>> 0; d = c; c = b; b = a; a = (t1 + t2) >>> 0;
    }
    for (const [i, value] of [a, b, c, d, e, f, g, h].entries()) state[i] = (state[i]! + value) >>> 0;
  };
  const updateDigest = (chunk: Uint8Array) => {
    let offset = 0;
    if (pendingLength > 0) {
      const take = Math.min(64 - pendingLength, chunk.byteLength);
      pending.set(chunk.subarray(0, take), pendingLength);
      pendingLength += take;
      offset += take;
      if (pendingLength === 64) { compress(pending, 0); pendingLength = 0; }
    }
    while (offset + 64 <= chunk.byteLength) { compress(chunk, offset); offset += 64; }
    if (offset < chunk.byteLength) { pending.set(chunk.subarray(offset), 0); pendingLength = chunk.byteLength - offset; }
  };
  const finishDigest = (): string => {
    const padded = new Uint8Array(pendingLength < 56 ? 64 : 128);
    padded.set(pending.subarray(0, pendingLength));
    padded[pendingLength] = 0x80;
    new DataView(padded.buffer).setBigUint64(padded.length - 8, BigInt(read) * 8n);
    for (let i = 0; i < padded.length; i += 64) compress(padded, i);
    return Array.from(state, (value) => value.toString(16).padStart(8, '0')).join('');
  };
  return new ReadableStream<Uint8Array>({
    async pull(streamController) {
      try {
        if (!reader) {
          const response = await fetchImpl(`${runtimeApiBase()}/v1/objects/${encodeURIComponent(digest)}`, { method: 'GET', credentials: 'omit', signal: controller.signal });
          if (!response.ok || !response.body) throw new Error(`Runtime could not stream ${digest} (${response.status}).`);
          reader = response.body.getReader();
        }
        const next = await reader.read();
        if (next.done) {
          if (read !== expectedSize) throw new Error('Media object size did not match its export plan.');
          if (finishDigest() !== expectedDigest) throw new Error('Media object SHA-256 digest did not match its export plan.');
          streamController.close();
          return;
        }
        read += next.value.byteLength;
        if (read > expectedSize) throw new Error('Media object exceeded its declared size.');
        updateDigest(next.value);
        streamController.enqueue(next.value);
      } catch (error) {
        await reader?.cancel(error).catch(() => undefined);
        streamController.error(error);
      }
    },
    async cancel(reason) {
      controller.abort(reason);
      await reader?.cancel(reason).catch(() => undefined);
    },
  });
}

function xhrUpload(projectId: string, digest: string, filename: string, mediaType: string, blob: Blob, options: TransferOptions, loadedBefore: number, total: number, toastId?: unknown): Promise<void> {
  return new Promise((resolve, reject) => {
    const xhr = (options.xhrFactory ?? (() => new XMLHttpRequest()))();
    xhr.open('POST', `${runtimeApiBase()}/v1/projects/${encodeURIComponent(projectId)}/objects`);
    xhr.setRequestHeader('Content-Type', mediaType || 'application/octet-stream');
    xhr.setRequestHeader('Idempotency-Key', randomKey('timeline-media'));
    xhr.setRequestHeader('X-Expected-Digest', digest);
    xhr.setRequestHeader('X-Original-Name', filename.replace(/[^\x20-\x7e]/g, '_'));
    xhr.upload.onprogress = (event) => {
      const progress = { phase: filename, loaded: loadedBefore + event.loaded, total };
      options.onProgress?.(progress);
      options.toast?.update(toastId, `Uploading ${filename}: ${Math.round(progress.loaded / Math.max(total, 1) * 100)}%`);
    };
    xhr.onerror = () => reject(new Error(`Media upload failed for ${filename}.`));
    xhr.onabort = () => reject(new DOMException('Upload cancelled', 'AbortError'));
    xhr.onload = () => xhr.status >= 200 && xhr.status < 300 ? resolve() : reject(new Error(`Media upload failed for ${filename} (${xhr.status}).`));
    xhr.send(blob);
  });
}

function manifestForCheck(manifest: Record<string, unknown>): Record<string, unknown> {
  return { format: manifest.format, elements: manifest.elements };
}

function mediaDigest(sha: unknown): string {
  const raw = String(sha ?? '');
  if (!/^[a-f0-9]{64}$/.test(raw)) throw new Error(`Invalid media SHA-256 digest: ${String(sha)}`);
  return `sha256:${raw}`;
}

function mediaIdentity(value: unknown): string {
  const raw = String(value ?? '');
  const normalized = raw.startsWith('sha256:') ? raw.slice(7) : raw;
  if (!/^[a-f0-9]{64}$/.test(normalized)) throw new Error(`Invalid media SHA-256 identity: ${raw}`);
  return normalized;
}

function safeTranscriptSource(source: string): string {
  const bytes = encoder.encode(source);
  let result = '';
  for (const byte of bytes) {
    const char = String.fromCharCode(byte);
    result += /^[A-Za-z0-9_.~-]$/.test(char) ? char : `%${byte.toString(16).toUpperCase().padStart(2, '0')}`;
  }
  return result || 'source';
}

function effectNames(values: unknown[]): string[] {
  return values.map((value) => {
    if (!value || typeof value !== 'object') return String(value);
    const descriptor = value as Record<string, unknown>;
    const id = typeof descriptor.id === 'string' ? descriptor.id : 'unknown effect';
    return typeof descriptor.packId === 'string' ? `${id} (${descriptor.packId})` : id;
  });
}

async function uploadJson(client: TaskClient, projectId: string, blob: Blob, filename: string): Promise<string> {
  const uploaded = await client.ingestProjectObject(projectId, blob, 'application/json', filename);
  return uploaded.object_id;
}

/** Both exact bytes of every embedded live scene land as managed project objects; the Runtime renders only from those. */
async function ingestLiveSceneObjects(client: TaskClient, projectId: string, scenes: readonly LiveSceneObject[]): Promise<{ count: number; bytes: number }> {
  let bytes = 0;
  for (const scene of scenes) {
    const objectId = `sha256:${scene.digest}`;
    const stored = await client.ingestProjectObject(projectId, new Blob([scene.bytes as BlobPart], { type: scene.mediaType }), scene.mediaType, scene.filename);
    if (stored.object_id !== objectId || stored.digest !== objectId || stored.media_type !== scene.mediaType || stored.size !== scene.bytes.byteLength
      || stored.relation !== 'managed') {
      throw new Error(`Runtime stored live scene object ${scene.filename} with different identity or metadata than the archive carries.`);
    }
    bytes += scene.bytes.byteLength;
  }
  return { count: scenes.length, bytes };
}

/**
 * Whether the project's managed object is exactly the scene object the render needs: the Runtime must locate it as a
 * verified managed object of this project with the exact media type and size, and its stored bytes must read back
 * identical. Runs for objects already in the project as well as for the ones just uploaded: the Runtime keeps one
 * media type per digest across projects, so an earlier admission under another type is only visible here.
 */
async function verifyManagedSceneObjects(client: TaskClient, projectId: string, scenes: readonly LiveSceneObject[]): Promise<void> {
  for (const scene of scenes) {
    const objectId = `sha256:${scene.digest}`;
    const describe = `live scene object ${scene.filename} (${objectId})`;
    let location: Awaited<ReturnType<TaskClient['getProjectObjectLocation']>>;
    try { location = await client.getProjectObjectLocation(projectId, objectId); }
    catch (error) { throw new Error(`Runtime does not manage ${describe} in this project: ${error instanceof Error ? error.message : String(error)}`); }
    if (location.verified !== true || location.storage !== 'runtime_cas' || location.object_id !== objectId || location.digest !== objectId) {
      throw new Error(`Runtime did not verify ${describe} as a managed object of this project.`);
    }
    if (location.media_type !== scene.mediaType || location.size !== scene.bytes.byteLength) {
      throw new Error(`Runtime holds ${describe} as ${location.media_type} (${location.size} bytes), not the ${scene.mediaType} (${scene.bytes.byteLength} bytes) the render requires.`);
    }
    const stored = await client.getObject(objectId);
    if (!bytesMatch(stored.data, scene.bytes)) throw new Error(`Runtime returned different bytes than the archive carries for ${describe}.`);
  }
}

function bytesMatch(actual: Uint8Array, expected: Uint8Array): boolean {
  if (actual.byteLength !== expected.byteLength) return false;
  for (let index = 0; index < actual.byteLength; index += 1) if (actual[index] !== expected[index]) return false;
  return true;
}

/**
 * The archive's media plus the live-scene objects verified from `timeline.json` must be exactly what the Runtime
 * prepared plus those same objects: an older archive carries the scene objects only inline, a newer one also lists them.
 */
function validatePreparedMedia(prepared: Record<string, unknown>, manifestMedia: Array<Record<string, unknown>>, importedTranscripts: Array<Record<string, unknown>>, sceneDigests: ReadonlySet<string> = new Set()): void {
  const publication = asRecord(prepared.publication, 'Prepared publication');
  const dependencies = asRecord(publication.dependency_manifest, 'Prepared dependency manifest');
  if (!Array.isArray(dependencies.media)) throw new Error('Prepared timeline is missing its publication media dependencies.');
  const declared = new Set([...manifestMedia.map((item) => mediaIdentity(item.sha256)), ...sceneDigests]);
  const preparedMedia = new Set<string>(sceneDigests);
  for (const row of dependencies.media) {
    const media = asRecord(row, 'Prepared media dependency');
    preparedMedia.add(mediaIdentity(media.media_id));
  }
  if (declared.size !== preparedMedia.size || [...declared].some((digest) => !preparedMedia.has(digest))) {
    throw new Error('Prepared publication media does not match the archive media manifest.');
  }
  const requireDeclared = (value: unknown, label: string) => {
    const digest = mediaIdentity(value);
    if (!declared.has(digest) || !preparedMedia.has(digest)) throw new Error(`${label} references media that is absent from the archive or prepared publication.`);
  };
  const transcripts = Array.isArray(prepared.transcripts) ? prepared.transcripts : [];
  const expectedTranscriptKeys = new Set(importedTranscripts.map((row) => {
    const content = asRecord(row.content, 'Archive transcript content');
    return `${mediaIdentity(content.media_id)}\0${String(content.source_id)}`;
  }));
  const preparedTranscriptKeys = new Set<string>();
  for (const raw of transcripts) {
    const transcript = asRecord(raw, 'Prepared transcript');
    const content = asRecord(transcript.content, 'Prepared transcript content');
    requireDeclared(content.media_id, 'Prepared transcript');
    preparedTranscriptKeys.add(`${mediaIdentity(content.media_id)}\0${String(content.source_id)}`);
  }
  if (expectedTranscriptKeys.size !== preparedTranscriptKeys.size || [...expectedTranscriptKeys].some((key) => !preparedTranscriptKeys.has(key))) throw new Error('Prepared transcript identities do not match the archive transcript entries.');
  const bindings = Array.isArray(prepared.text_bindings) ? prepared.text_bindings : [];
  for (const raw of bindings) {
    const binding = asRecord(raw, 'Prepared text binding');
    requireDeclared(binding.media_id, 'Prepared text binding');
  }
  const shotRevisions = Array.isArray(publication.shot_revisions) ? publication.shot_revisions : [];
  for (const raw of shotRevisions) {
    const revision = asRecord(raw, 'Prepared shot revision');
    const payload = revision.payload && typeof revision.payload === 'object' ? revision.payload as Record<string, unknown> : {};
    const shotBindings = Array.isArray(payload.text_bindings) ? payload.text_bindings : [];
    for (const bindingValue of shotBindings) {
      const binding = asRecord(bindingValue, 'Prepared shot text binding');
      requireDeclared(binding.media_id, 'Prepared shot text binding');
    }
  }
}

/**
 * Validate and prepare the archive, and prove its closure, before any media or live-scene object reaches the Runtime;
 * then ingest what the project lacks, verify every scene object as the Runtime holds it, and commit the prepared body.
 */
export async function importTimelineArchive(file: File, projectId: string, options: TransferOptions = {}): Promise<Record<string, unknown>> {
  const toastId = options.toast?.loading('Reading timeline archive…');
  try {
    const client = options.client ?? new AstridRuntimeClient();
    const fetchImpl = options.fetchImpl ?? globalThis.fetch.bind(globalThis);
    // Every entry is checked against its CRC and every media entry against its declared SHA-256 before anything else.
    const { entries, manifest, timeline, transcripts, media } = await readTimelineArchive(file);
    // A tampered or malformed embedded live scene refuses the import before anything reaches the Runtime.
    const sceneObjects = await collectLiveSceneObjects(timeline);
    // Declared and embedded copies of a live-scene object are the same bytes: the entry's digest is its identity.
    for (const item of media) {
      const scene = sceneObjects.get(mediaIdentity(item.sha256));
      if (scene && item.size !== scene.bytes.byteLength) throw new Error(`Archive media/${scene.digest} disagrees with the live scene embedded in timeline.json.`);
    }
    const payloadBlob = jsonBlob({ timeline, transcripts });
    if (payloadBlob.size > MAX_JSON_ENTRY) throw new Error('Import payload exceeds 64 MiB.');
    const elements = Array.isArray(manifest.elements) ? manifest.elements : [];
    const manifestText = JSON.stringify({ ...manifest, elements });
    const manifestBytes = encoder.encode(manifestText);
    if (manifestBytes.byteLength > MAX_JSON_ENTRY) throw new Error('Manifest metadata exceeds 64 MiB.');
    const checkManifest = manifestForCheck(manifest);
    const checkManifestBytes = encoder.encode(JSON.stringify(checkManifest));
    const checkInputs: Record<string, unknown> = { project: projectId, check_only: true };
    if (checkManifestBytes.byteLength <= INLINE_MANIFEST_LIMIT) checkInputs.manifest = checkManifest;
    else checkInputs.manifest_file = await uploadJson(client, projectId, new Blob([checkManifestBytes], { type: 'application/json' }), 'manifest-check.json');
    const check = await getActionJson(client, projectId, 'rendering.timeline_prepare_import', checkInputs, 'result', fetchImpl, options.client !== undefined);
    const missingEffects = effectNames(Array.isArray(check.value.missing_effects) ? check.value.missing_effects : []);
    const differentEffects = effectNames(Array.isArray(check.value.different_effects) ? check.value.different_effects : []);
    const actionInputs: Record<string, unknown> = { project: projectId, name: uniqueTimelineName(String(manifest.name ?? file.name.replace(/\.astrid$/i, '')), options.existingNames ?? []) };
    if (manifestBytes.byteLength <= INLINE_MANIFEST_LIMIT) actionInputs.manifest = JSON.parse(manifestText);
    else {
      const manifestObject = await uploadJson(client, projectId, new Blob([manifestBytes], { type: 'application/json' }), 'manifest.json');
      actionInputs.manifest_file = manifestObject;
    }
    const payloadObject = await uploadJson(client, projectId, payloadBlob, 'timeline-import-payload.json');
    actionInputs.payload = payloadObject;
    options.toast?.update(toastId, 'Preparing imported timeline…');
    const preparedAction = await getActionJson(client, projectId, 'rendering.timeline_prepare_import', actionInputs, 'prepared', fetchImpl, options.client !== undefined);
    validatePreparedMedia(preparedAction.value, media, transcripts, new Set(sceneObjects.keys()));
    // Copying remaps ids and rewrites references; an embedded scene is immutable, so the prepared publication must
    // hold exactly the scene objects the archive's reachable clips declared.
    if (!sameLiveSceneObjects(sceneObjects, await collectPublicationSceneObjects(preparedAction.value.publication))) {
      throw new Error('Preparing the import changed the embedded live scenes, so nothing was imported.');
    }
    const inlineRequest = { ...preparedAction.value, source: { via: 'app' } };
    const preparedBytes = encoder.encode(JSON.stringify(preparedAction.value));
    if (preparedBytes.byteLength > MAX_JSON_ENTRY) throw new Error('Prepared timeline metadata exceeds 64 MiB.');

    // Everything is validated: only now does media or a scene object reach the Runtime.
    options.toast?.update(toastId, 'Checking media…');
    const managedDigests = new Set<string>();
    const managedMediaTypes = new Map<string, Set<string>>();
    let objectsCursor: string | undefined;
    do {
      const page = await client.listProjectObjects(projectId, objectsCursor, 100);
      for (const object of page.items) {
        if (object.relation !== 'managed') continue;
        const managedDigest = String(object.digest ?? object.object_id).replace(/^sha256:/, '').toLowerCase();
        managedDigests.add(managedDigest);
        const types = managedMediaTypes.get(managedDigest) ?? new Set<string>();
        types.add(object.media_type);
        managedMediaTypes.set(managedDigest, types);
      }
      objectsCursor = page.next_cursor ?? undefined;
    } while (objectsCursor);
    const missing: Array<{ digest: string; size: number; filename: string; mediaType: string; blob: Blob }> = [];
    let totalUpload = 0;
    for (const item of media) {
      const digest = mediaDigest(item.sha256);
      const size = item.size as number;
      // A declared live-scene object is ingested below with the type and filename the Runtime requires, not as media.
      if (sceneObjects.has(digest.slice(7)) || managedDigests.has(digest.slice(7))) continue;
      const entry = entries.find((candidate) => candidate.name === `media/${digest.slice(7)}`)!;
      missing.push({ digest, size, filename: String(item.original_name ?? digest.slice(7)), mediaType: typeof item.media_type === 'string' ? item.media_type : 'application/octet-stream', blob: entry.blob });
      totalUpload += size;
    }
    let uploadedBytes = 0;
    for (const item of missing) {
      options.toast?.update(toastId, `Uploading media: ${item.filename}`);
      await xhrUpload(projectId, item.digest, item.filename, item.mediaType, item.blob, options, uploadedBytes, totalUpload, toastId);
      uploadedBytes += item.size;
    }
    const missingScenes = [...sceneObjects.values()].filter((scene) => !managedMediaTypes.get(scene.digest)?.has(scene.mediaType));
    if (missingScenes.length) options.toast?.update(toastId, 'Uploading live scenes…');
    const uploadedScenes = await ingestLiveSceneObjects(client, projectId, missingScenes);
    // Reused and uploaded alike: the Runtime must hold each exact scene object before the head that renders it is published.
    await verifyManagedSceneObjects(client, projectId, [...sceneObjects.values()]);
    let receipt: Record<string, unknown>;
    if (preparedBytes.byteLength <= INLINE_COMMIT_LIMIT) {
      receipt = await client.importTimeline(projectId, inlineRequest, randomKey('timeline-import'));
    } else {
      const preparedObject = await uploadJson(client, projectId, new Blob([preparedBytes], { type: 'application/json' }), 'timeline-prepared-import.json');
      receipt = await client.importTimeline(projectId, { prepared_object_id: preparedObject, source: { via: 'app' } }, randomKey('timeline-import'));
    }
    const timelineId = typeof receipt.timeline_id === 'string' ? receipt.timeline_id : undefined;
    const mediaNames = new Map(media.map((item) => [String(item.sha256 ?? '').toLowerCase(), String(item.original_name ?? '')]));
    const mediaLabel = (id: unknown) => mediaNames.get(String(id ?? '').replace(/^sha256:/, '').toLowerCase()) || 'a media file';
    const conflicts = Array.isArray(receipt.transcript_conflicts) ? receipt.transcript_conflicts as Array<Record<string, unknown>> : [];
    const details = [
      ...missingEffects.map((effect) => `${effect} isn't installed here.`),
      ...(differentEffects.length ? [`Using this machine’s versions of ${differentEffects.join(', ')}.`] : []),
      ...conflicts.map((conflict) => `Transcript conflict for ${mediaLabel(conflict.media_id)}: kept the project version.`),
    ];
    const title = `Imported ${String(receipt.name ?? manifest.name ?? 'timeline')}`;
    const opened = timelineId && options.onImported ? await options.onImported(timelineId).catch(() => false) : true;
    const note = opened ? [] : ['Open it from the Timeline menu.'];
    if (details.length) options.toast?.warning(title, toastId, [...details, ...note].join(' '));
    else options.toast?.success(title, toastId, note.join(' ') || undefined);
    // Played media and live-scene objects are different closures: each reports its own uploads, as Agent's receipt does.
    return {
      ...receipt,
      uploaded_media_count: missing.length, uploaded_media_bytes: uploadedBytes,
      uploaded_scene_object_count: uploadedScenes.count, uploaded_scene_object_bytes: uploadedScenes.bytes,
      ...(timelineId ? { timeline_id: timelineId } : {}),
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    options.toast?.error(`Couldn't import ${file.name}`, toastId, message);
    throw error;
  }
}

export const timelineTransferLimits = { inlineManifest: INLINE_MANIFEST_LIMIT, inlineCommit: INLINE_COMMIT_LIMIT, fallbackArchive: MAX_FALLBACK_ARCHIVE } as const;
