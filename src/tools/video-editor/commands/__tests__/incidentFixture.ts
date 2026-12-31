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
 * wire body twice. `measureIncidentDeleteBodies()` reads the exact string the outbox
 * would POST and reports its UTF-8 length, next to the semantic `clip.delete`
 * alternative, which names the clip and carries no payload at all.
 */
import { acceptedCommit, fixtureDigest } from '@/integrations/runtime/__tests__/timelineCommitFixture.ts';
import type { CanonicalDocument, CommitRequest, EditCommand } from '@/integrations/runtime/generated.ts';
import type { TimelinePatch } from '@/sdk/video/timeline/patch.ts';
import { authoringBundleFromDocument } from '../authoringBundle.ts';
import { toOutboxJson, type OutboxRecord, type OutboxScope } from '../commitOutbox.ts';
import type { PhysicalRootBinding } from '../documentPatchIntent.ts';
import type { LocalSaveSession } from '../localSaveSession.ts';
import { captureOrdinaryStructuralBatch } from '../ordinaryStructuralMember.ts';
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

export type IncidentBodies = {
  documents: IncidentDocuments;
  /** Removing the clip through the generated `doc.patch` document channel. */
  docPatch: { body: string; bytes: number; scenesOnWire: number; changes: number };
  /** Removing the clip through the semantic `clip.delete` command. */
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

/**
 * The semantic `clip.delete` command that production captures for this removal, taken
 * from the real structural capture rather than restated here.
 */
async function semanticDeleteCommand(document: CanonicalDocument, clipId: string): Promise<EditCommand> {
  const patch: TimelinePatch = { version: 1, source: 'timeline.native-structural',
    operations: [{ op: 'clip.remove', target: clipId, order: 0 }] };
  const captured = captureOrdinaryStructuralBatch(await authoringBundleFromDocument(document), patch);
  const [command] = captured.commands;
  if (!command) throw new Error('Structural capture produced no command for the removal');
  return command;
}

/**
 * Measures both removal channels through the real session and outbox, using only the
 * production join and the production wire encoding. Deterministic: no clock, no random
 * identity and no captured project data reach the returned bodies.
 */
export async function measureIncidentDeleteBodies(): Promise<IncidentBodies> {
  const documents = incidentDocuments();
  const offline = new Error('Runtime is unreachable');

  const patchEnv = environment();
  const patchSession = await patchEnv.mount({ head: h0, canonicalDocument: documents.before });
  patchEnv.send.mockRejectedValue(offline);
  await patchSession.appendDocument({ before: documents.before, after: documents.after,
    roots: documents.roots, label: INCIDENT_LABEL, step: removalStep() });
  const patchBody = await retainedBody(patchSession, patchEnv.outboxes);
  const patchRequest = JSON.parse(patchBody) as CommitRequest;

  const semanticEnv = environment();
  const semanticSession = await semanticEnv.mount({ head: h0, canonicalDocument: documents.before });
  semanticEnv.send.mockRejectedValue(offline);
  const command = await semanticDeleteCommand(documents.before, documents.liveSceneClipId);
  await semanticSession.append({ before: toOutboxJson(documents.before), after: toOutboxJson(documents.after),
    label: INCIDENT_LABEL, commands: [command],
    steps: [{ ...removalStep(), command_ordinals: [0], patch: [] }] });
  const semanticBody = await retainedBody(semanticSession, semanticEnv.outboxes);

  return {
    documents,
    docPatch: { body: patchBody, bytes: wireUtf8Bytes(patchBody),
      scenesOnWire: sceneDocumentOccurrences(patchBody),
      changes: (patchRequest.commands[0].args.changes as unknown[]).length },
    semantic: { body: semanticBody, bytes: wireUtf8Bytes(semanticBody),
      scenesOnWire: sceneDocumentOccurrences(semanticBody), command },
  };
}
