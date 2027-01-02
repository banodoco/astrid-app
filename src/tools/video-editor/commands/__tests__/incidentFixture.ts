/**
 * Deterministic, zero-private-data regression fixture for the R19 oversized inline
 * live-scene payload incident (Plan 63 / CC-19).
 *
 * Nothing here is copied out of a real project. The parent composition, every clip row
 * and the live-scene document are generated from the constants in this module, so two
 * runs in two checkouts produce byte-identical requests. The one deliberately large
 * value is a synthetic ASCII scene document of exactly `LIVE_SCENE_HTML_BYTES` bytes
 * carried inline on a `haus.astrid.liveScene` clip.
 *
 * Why the size matters: `localSaveSession` joins the generic `doc.patch` intent into a
 * `CommitRequest` that carries the same `PatchChange[]` array twice — once as
 * `commands[0].args.changes` and once as `steps[0].patch`. A removal therefore repeats
 * the removed row's entire `before` state, so an inline scene document is charged to the
 * wire body twice. `measureIncidentDeleteBodies()` reads the exact string that join
 * produces and reports its UTF-8 length, next to the bare semantic `clip.delete`
 * the editor sends instead, which names the clip and carries no copy of it.
 *
 * An edit this large can no longer be authored: `localSaveSession` measures the request
 * before it enters the outbox and declines one that could never be sent. The row this
 * fixture reads the join from is therefore the one an older build stranded mid-flight,
 * which the outbox measures again rather than sends.
 */
import { acceptedCommit, fixtureDigest } from '@/integrations/runtime/__tests__/timelineCommitFixture.ts';
import type { CanonicalDocument, CommitRequest, EditCommand } from '@/integrations/runtime/generated.ts';
import { bareClipDeletes } from '../bareClipDelete.ts';
import { toOutboxJson, type OutboxJson, type OutboxRecord, type OutboxRequest, type OutboxScope } from '../commitOutbox.ts';
import { documentPatchIntent, type PhysicalRootBinding } from '../documentPatchIntent.ts';
import type { LocalSaveSession } from '../localSaveSession.ts';
import { environment, h0, scope } from './localSaveSessionEnvironment.ts';

/** The clip that carries the inline scene document. */
export const LIVE_SCENE_CLIP_ID = 'scene-live';
/** Synthetic inline `app.liveScene.html` size, in UTF-8 bytes. */
export const LIVE_SCENE_HTML_BYTES = 948_974;
/** The commit-body limit this fixture reproduces overrunning. */
export const COMMIT_BODY_LIMIT_BYTES = 1_048_576;
/** The step identity attached to the authored edits. */
export const INCIDENT_LABEL = 'Remove live scene clip';
export const INCIDENT_STEP_ID = 'incident-remove-live-scene';

const SCENE_PREFIX = '<!doctype html><html><head><title>astrid live scene fixture</title></head><body>';
const SCENE_SUFFIX = '</body></html>';
/**
 * Printable ASCII only, with no `"`, `\` or control characters, so JSON encoding is the
 * identity on it: the wire bytes of the scene document equal its own length.
 */
const SCENE_LINE = 'astrid-live-scene-fixture-payload-line '; // 38 columns

export type JsonRecord = Record<string, unknown>;

/**
 * Exactly `LIVE_SCENE_HTML_BYTES` bytes of deterministic ASCII markup. Only ASCII is
 * used, so `html.length` and the UTF-8 encoded length are the same number.
 */
export function liveSceneHtml(): string {
  const seed = LIVE_SCENE_HTML_BYTES - SCENE_PREFIX.length - SCENE_SUFFIX.length;
  const repeats = Math.floor(seed / SCENE_LINE.length);
  return SCENE_PREFIX + SCENE_LINE.repeat(repeats) + SCENE_LINE.slice(0, seed - repeats * SCENE_LINE.length) + SCENE_SUFFIX;
}

/** Occurrence count of the scene document inside any serialized string. */
export function sceneDocumentOccurrences(serialized: string): number {
  return serialized.split(SCENE_PREFIX).length - 1;
}

/** The authored composition, read through the declared generated payload type. */
export type AuthoredComposition = {
  clips: JsonRecord[];
  tracks: JsonRecord[];
  configClips: JsonRecord[];
  configTracks: JsonRecord[];
};

export function compositionOf(document: CanonicalDocument): AuthoredComposition {
  const payload = document.parent_revision.payload;
  const config = payload.config;
  if (typeof config !== 'object' || config === null || !('clips' in config) || !('tracks' in config)
    || !Array.isArray(payload.clips) || !Array.isArray(payload.tracks)
    || !Array.isArray(config.clips) || !Array.isArray(config.tracks)) {
    throw new Error('Incident fixture composition has no config/clip/track collections');
  }
  return { clips: payload.clips, tracks: payload.tracks,
    configClips: config.clips, configTracks: config.tracks };
}

/** The inline scene document as authored on the clip, narrowed at the read. */
export function authoredSceneHtml(document: CanonicalDocument): string {
  const clip = compositionOf(document).clips.find((candidate) => candidate.id === LIVE_SCENE_CLIP_ID);
  const app = clip?.app;
  if (typeof app !== 'object' || app === null) {
    throw new Error(`Incident fixture has no ${LIVE_SCENE_CLIP_ID} clip app package`);
  }
  const liveScene = 'liveScene' in app ? app.liveScene : undefined;
  const html = typeof liveScene === 'object' && liveScene !== null && 'html' in liveScene
    ? liveScene.html
    : undefined;
  if (typeof html !== 'string') throw new Error('Incident fixture scene package has no inline document');
  return html;
}

/** The single `haus.astrid.liveScene` row of the 8-clip, 3-track composition. */
function liveSceneClip(): JsonRecord {
  const html = liveSceneHtml();
  return {
    id: LIVE_SCENE_CLIP_ID,
    track: 'V2',
    at: 0,
    hold: 4,
    from: 0,
    to: 4,
    speed: 1,
    label: 'Live scene',
    clipType: 'haus.astrid.liveScene',
    app: { liveScene: { format: 'threejs-live-scene-v1', entry: 'scene.js', revision: fixtureDigest(html), html } },
  };
}

function ordinaryClip(id: string, track: string, at: number, hold: number): JsonRecord {
  return { id, track, at, hold, from: 0, to: hold, speed: 1, label: `${track} ${id}`, text: { content: id } };
}

/** Eight clips over V2/V1/A1, in the order the editor shows them. */
function compositionClips(): JsonRecord[] {
  return [
    liveSceneClip(),
    ordinaryClip('overlay-title', 'V2', 4, 3),
    ordinaryClip('picture-a', 'V1', 0, 4),
    ordinaryClip('picture-b', 'V1', 4, 3),
    ordinaryClip('picture-c', 'V1', 7, 2),
    ordinaryClip('dialogue-a', 'A1', 0, 4),
    ordinaryClip('dialogue-b', 'A1', 4, 3),
    ordinaryClip('dialogue-c', 'A1', 7, 2),
  ];
}

function composition(): JsonRecord {
  const clips = compositionClips();
  const tracks = [
    { id: 'V2', kind: 'visual', label: 'Overlay' },
    { id: 'V1', kind: 'visual', label: 'Picture' },
    { id: 'A1', kind: 'audio', label: 'Dialogue' },
  ];
  return {
    config: { output: { fps: 30, resolution: '1920x1080' }, tracks: structuredClone(tracks),
      clips: structuredClone(clips), bundle: null },
    registry: { assets: {} },
    clips,
    tracks,
    occurrences: [],
    bundle: null,
  };
}

export type IncidentDocuments = {
  /** Parent composition carrying the inline scene document. */
  before: CanonicalDocument;
  /** The same composition with the live-scene clip removed. */
  after: CanonicalDocument;
  /** The verified physical root binding both documents are authored against. */
  roots: PhysicalRootBinding[];
  liveSceneClipId: string;
};

/**
 * The canonical document pair plus the binding `documentPatchIntent` requires. Both
 * documents keep the SAME generated wrappers and digest, so the only authored
 * difference is the removed clip — which is what `documentPatchIntent` authenticates.
 */
export function incidentDocuments(): IncidentDocuments {
  const base = { revision_id: h0.revisionId, publication_id: h0.publicationId };
  const before = acceptedCommit(base, base).data.canonical_document as CanonicalDocument;
  const payload = composition();
  before.parent_revision.payload = payload;
  before.parent_revision.content_digest = fixtureDigest(payload);
  const after = structuredClone(before);
  const afterPayload = after.parent_revision.payload;
  const remaining = compositionClips().filter((clip) => clip.id !== LIVE_SCENE_CLIP_ID);
  const afterConfig = afterPayload.config;
  if (typeof afterConfig !== 'object' || afterConfig === null || !('clips' in afterConfig)) {
    throw new Error('Incident fixture config is missing its clip mirror');
  }
  afterPayload.clips = remaining;
  afterConfig.clips = structuredClone(remaining);
  return {
    before,
    after,
    liveSceneClipId: LIVE_SCENE_CLIP_ID,
    roots: [{ ref: 'parent', revisionId: before.parent_revision.revision_id,
      contentDigest: before.parent_revision.content_digest }],
  };
}

/** A small dependent edit that must be queued behind the retained removal. */
export function dependentEdit(after: CanonicalDocument, hold: number): CanonicalDocument {
  const next = structuredClone(after);
  const { clips, configClips } = compositionOf(next);
  for (const collection of [clips, configClips]) {
    const clip = collection.find((candidate) => candidate.id === 'overlay-title');
    if (!clip) throw new Error('Incident fixture has no overlay-title clip');
    clip.hold = hold;
  }
  return next;
}

function incidentStep(id: string, intent: string) {
  return { id, label: INCIDENT_LABEL, intent, tags: ['editing'] };
}

export function removalStep() {
  return incidentStep(INCIDENT_STEP_ID, 'Remove the live scene clip from the parent composition');
}

export function dependentStep() {
  return incidentStep(`${INCIDENT_STEP_ID}-dependent`, 'Retime the dependent overlay clip');
}

/** UTF-8 length of a string, which is what a transport charges for. */
export function wireUtf8Bytes(serialized: string): number {
  return new TextEncoder().encode(serialized).length;
}

/**
 * The exact bytes `createCommitOutbox`/`WorkspaceClient` put on the wire for a request:
 * the production join is `JSON.stringify(toOutboxJson(request))`, so this is not an
 * approximation of it.
 */
export function commitRequestBody(request: CommitRequest): string {
  return JSON.stringify(toOutboxJson(request));
}

/** UTF-8 body length of a serialized `CommitRequest`, in bytes. */
export function commitRequestWireBytes(request: CommitRequest): number {
  return wireUtf8Bytes(commitRequestBody(request));
}

/** The durable owner row an older build leaves behind: this removal, never acknowledged. */
export const STRANDED_OWNER_ID = 'incident-stranded-owner';
/** The single intent that row holds. */
export const STRANDED_INTENT_ID = 'incident-oversized-removal';

export type IncidentBodies = {
  documents: IncidentDocuments;
  /**
   * The request production joins for this removal through the generated `doc.patch` channel: the
   * removed row's `before` state — the whole inline scene document — is charged to the wire twice,
   * once as `commands[0].args.changes` and again as `steps[0].patch`.
   */
  docPatch: { body: string; bytes: number; scenesOnWire: number; changes: number; request: OutboxRequest };
  /** The `too_large` refusal production records for that exact body, before it sends anything. */
  refusal: { kind: string; message: string; sizeBytes: number; limitBytes: number; sends: number };
  /** Removing the same clip through the bare semantic `clip.delete` the editor sends instead. */
  semantic: { body: string; bytes: number; scenesOnWire: number; command: EditCommand };
};

/** The only part of the claimed outbox this fixture reads back. */
type RetainedBodies = { list(scope: OutboxScope): Promise<OutboxRecord[]> };

/** Drives the real session/outbox pair and reads back the retained wire body. */
async function retainedBody(session: LocalSaveSession, boxes: RetainedBodies): Promise<string> {
  await session.flush().catch(() => {});
  const [recorded] = await boxes.list(scope);
  const body = recorded?.pending?.request.body;
  if (typeof body !== 'string') throw new Error('The outbox did not retain a pending request body');
  await session.dispose();
  return body;
}

/** What the editor stores for this removal: its own save fields plus the intent production captures. */
export function removalSave(documents: IncidentDocuments): OutboxJson {
  const intent = documentPatchIntent({ before: documents.before, after: documents.after, roots: documents.roots,
    label: INCIDENT_LABEL, step: removalStep(), basis: { head: h0 } });
  if (!intent) throw new Error('Incident fixture removal produced no document-patch intent');
  return toOutboxJson({ before: toOutboxJson(documents.before), after: toOutboxJson(documents.after),
    roots: documents.roots, label: INCIDENT_LABEL, step: removalStep(), kind: 'local-save',
    displayBasis: { head: h0, canonicalDocument: toOutboxJson(documents.before) }, documentIntent: intent });
}

/** The stranded owner row, in the shape an older build leaves when it closes on an unconfirmed intent. */
export function strandedRemovalRow(documents: IncidentDocuments) {
  return { scope, ownerId: STRANDED_OWNER_ID, generation: 1,
    intents: [{ id: STRANDED_INTENT_ID, basis: { head: h0 }, readyBase: h0, payload: removalSave(documents) }] };
}

/**
 * The request the production join builds for this removal, and the refusal production records for
 * its size: the outbox measures the body it has just built and declines it without a send.
 */
async function readStrandedRemoval(documents: IncidentDocuments) {
  const env = environment();
  await env.putRow(strandedRemovalRow(documents));
  const session = await env.mount();
  await session.recover(STRANDED_OWNER_ID);
  const [record] = await env.outboxes.list(scope);
  const pending = record?.pending;
  if (!pending) throw new Error('The incident removal never reached the outbox join');
  if (pending.outcome?.kind !== 'rejected') throw new Error('The incident removal was not refused as too large');
  await session.dispose().catch(() => {});
  return { request: pending.request, error: pending.outcome.error as Record<string, unknown>,
    sends: env.send.mock.calls.length };
}

/**
 * The stranded row an older build left mid-flight, carrying the exact request production built for it.
 * The outbox never judges a stored request by its size, so this is the flight that must still replay.
 */
export async function strandedOversizedFlight(documents: IncidentDocuments) {
  const { request } = await readStrandedRemoval(documents);
  return { request, row: { ...strandedRemovalRow(documents),
    pending: { intentId: STRANDED_INTENT_ID, request,
      outcome: { kind: 'retry', error: { message: 'Lost acknowledgement' } } } } };
}

/** The command production captures for this removal: `clip.delete`, naming the clip and nothing else. */
export function bareRemovalCommand(document: CanonicalDocument): EditCommand {
  const [command] = bareClipDeletes(document, [LIVE_SCENE_CLIP_ID]) ?? [];
  if (!command) throw new Error('The incident removal is not a provably bare semantic clip.delete');
  return command;
}

/**
 * Measures both removal channels through the production join and the production wire encoding.
 * Deterministic: no clock and no random identity reach the joined `doc.patch` body, and no captured
 * project data reaches either.
 */
export async function measureIncidentDeleteBodies(): Promise<IncidentBodies> {
  const documents = incidentDocuments();
  const offline = new Error('Runtime is unreachable');

  const stranded = await readStrandedRemoval(documents);
  const patchRequest = JSON.parse(stranded.request.body) as CommitRequest;
  const details = (stranded.error.details ?? {}) as Record<string, unknown>;

  const semanticEnv = environment();
  const semanticSession = await semanticEnv.mount({ head: h0, canonicalDocument: documents.before });
  semanticEnv.send.mockRejectedValue(offline);
  const command = bareRemovalCommand(documents.before);
  await semanticSession.append({ before: toOutboxJson(documents.before), after: toOutboxJson(documents.after),
    label: 'Delete clip', commands: [command] });
  const semanticBody = await retainedBody(semanticSession, semanticEnv.outboxes);

  return {
    documents,
    docPatch: { body: stranded.request.body, bytes: wireUtf8Bytes(stranded.request.body),
      scenesOnWire: sceneDocumentOccurrences(stranded.request.body),
      changes: (patchRequest.commands[0].args.changes as unknown[]).length,
      request: stranded.request },
    refusal: { kind: String(stranded.error.kind), message: String(stranded.error.message),
      sizeBytes: Number(details.size_bytes), limitBytes: Number(details.limit_bytes),
      sends: stranded.sends },
    semantic: { body: semanticBody, bytes: wireUtf8Bytes(semanticBody),
      scenesOnWire: sceneDocumentOccurrences(semanticBody), command },
  };
}
