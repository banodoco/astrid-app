import type {
  OutboxHead,
  OutboxIntent,
  OutboxJson,
  OutboxRecord,
  OutboxRequest,
  OutboxScope,
} from '../commitOutbox.ts';

/**
 * Incident regression fixture (App half) — CC-24-app.
 *
 * Reproduces, with synthetic content only, the shape of the 31 December 2026
 * live-scene save failure (`releases/19/evidence/2026-12-31-live-scene-save-failure.md`):
 *
 *  - one **8-clip scene** carrying a **943 KB inline `app.liveScene.html` world**;
 *  - one **stranded unknown flight** — a durable outbox record whose request was
 *    stored with **no settlement**, so its send outcome is ambiguous;
 *  - a run of **dependent edits queued behind that flight**, in order.
 *
 * No project name, media, timeline body or realm data from a real install is copied
 * here: every id, digest and byte below is synthetic and generated deterministically,
 * so the 943 KB inline world is reproducible byte for byte.
 *
 * The scene is the case CC-19 (byte measurement before append), CC-21 (the 413 and its
 * `too_large` body through both proxy hops) and CC-22/CC-5c (the bounded batch) measure on.
 */

/** The Runtime's published request-body ceiling: the incident's 1 MiB `TIMELINE_BODY_BYTES`. */
export const INCIDENT_TIMELINE_BODY_BYTES = 1024 * 1024;

/** The incident's inline world size: 943 KB of synthetic HTML carried on one clip. */
export const INCIDENT_INLINE_WORLD_BYTES = 943 * 1024;

export const INCIDENT_CLIP_COUNT = 8;
export const INCIDENT_DEPENDENT_EDIT_COUNT = 3;

export const INCIDENT_SCOPE: OutboxScope = {
  realmId: 'realm-synthetic',
  actorId: 'actor-synthetic',
  projectId: 'project-synthetic',
  timelineId: 'timeline-synthetic',
};

export const INCIDENT_OWNER_ID = 'owner-synthetic-1';
export const INCIDENT_HEAD: OutboxHead = {
  revisionId: 'revision-synthetic-0',
  publicationId: 'publication-synthetic-0',
};
export const INCIDENT_FLIGHT_INTENT_ID = 'incident-flight-1';

export const INCIDENT_COMMIT_PATH =
  `/v1/projects/${INCIDENT_SCOPE.projectId}/timelines/${INCIDENT_SCOPE.timelineId}/commit`;

/** The canonical 413 the two proxy hops must copy unchanged (CC-21). */
export const INCIDENT_TWO_HOP_STATUS = 413;

type IncidentClip = {
  id: string;
  track: string;
  at: number;
  hold: number;
  clipType: string;
  app?: { liveScene: { revision: string; html: string } };
};

export type IncidentScene = {
  schema: 'astrid.incident-regression-scene/v1';
  tracks: { id: string; kind: string }[];
  clips: IncidentClip[];
};

const WORLD_OPEN =
  '<!doctype html><html><head><meta charset="utf-8"><title>synthetic-world</title></head><body><div id="world">';
const WORLD_CLOSE = '</div></body></html>';
const WORLD_NODE = '<span class="node" data-kind="synthetic"></span>';

/**
 * The 943 KB inline world: pure-ASCII synthetic HTML, so its UTF-8 byte length is its
 * string length and two calls are byte-identical. No real scene content is present.
 */
export function buildIncidentInlineWorld(): string {
  const budget = INCIDENT_INLINE_WORLD_BYTES - WORLD_OPEN.length - WORLD_CLOSE.length;
  const nodes = Math.floor(budget / WORLD_NODE.length);
  const filler = budget - nodes * WORLD_NODE.length;
  return `${WORLD_OPEN}${WORLD_NODE.repeat(nodes)}${'x'.repeat(filler)}${WORLD_CLOSE}`;
}

/**
 * A deterministic content address for the synthetic world. Pure JS on purpose: the App
 * bundle forbids static `node:*` imports under `src/`, and the fixture claims no real
 * cryptographic digest — only that the same world always yields the same address.
 */
function syntheticDigest(value: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index += 1) {
    hash = Math.imul(hash ^ value.charCodeAt(index), 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

/** The synthetic 8-clip scene; clip 0 is the parent carrying the whole inline world. */
export function buildIncidentScene(): IncidentScene {
  const html = buildIncidentInlineWorld();
  const revision = `fixture-digest:${syntheticDigest(html)}`;
  const clips: IncidentClip[] = [];
  for (let index = 0; index < INCIDENT_CLIP_COUNT; index += 1) {
    const id = `clip-synthetic-${index}`;
    clips.push(index === 0
      ? { id, track: 'V1', at: 0, hold: 1, clipType: 'haus.astrid.liveScene', app: { liveScene: { revision, html } } }
      : { id, track: 'V1', at: index, hold: 1, clipType: 'media' });
  }
  return { schema: 'astrid.incident-regression-scene/v1', tracks: [{ id: 'V1', kind: 'visual' }], clips };
}

/**
 * The `doc.patch` `list.remove` row for the parent clip. Its `before` is the whole
 * 949 KB clip row — the shape the incident's unreadable delete carried.
 */
export function buildIncidentDeleteRow(scene: IncidentScene = buildIncidentScene()): OutboxJson {
  return { kind: 'list.remove', id: scene.clips[0].id, order_before: 0, before: scene.clips[0] };
}

/**
 * The delete payload. The wire request carries the same row twice — once under
 * `commands[0].args.changes` and once under `steps[0].patch` — for about 1.90 MB.
 */
export function buildIncidentDeletePayload(scene: IncidentScene = buildIncidentScene()): OutboxJson {
  const row = buildIncidentDeleteRow(scene);
  return {
    commands: [{ schema_version: 1, op: 'doc.patch', version: '1', args: { changes: [row] } }],
    steps: [{ patch: [row] }],
  };
}

/** One dependent edit, queued behind the flight; a plain synthetic `clip.move`. */
export function buildIncidentDependentPayload(index: number): OutboxJson {
  return {
    commands: [{
      schema_version: 1,
      op: 'clip.move',
      version: '1',
      select: `parent/clip:clip-synthetic-${index + 1}`,
      args: { on: index + 1 },
    }],
  };
}

/** The commit request builder the outbox uses; the fixture's stored request must match it. */
export function buildIncidentCommitRequest(
  payload: OutboxJson,
  base: OutboxHead,
): { method: string; path: string; body: OutboxJson } {
  return {
    method: 'POST',
    path: INCIDENT_COMMIT_PATH,
    body: { base_revision_id: base.revisionId, base_publication_id: base.publicationId, proposal: payload },
  };
}

/** The exact stored request of the stranded flight. */
export function buildIncidentFlightRequest(scene: IncidentScene = buildIncidentScene()): OutboxRequest {
  const built = buildIncidentCommitRequest(buildIncidentDeletePayload(scene), INCIDENT_HEAD);
  return { method: built.method, path: built.path, body: JSON.stringify(built.body), key: 'incident-flight-key-1' };
}

/**
 * The durable outbox record: the stranded unknown flight at the head (a stored `pending`
 * request with **no settlement**), then its dependent edits queued behind it in order.
 * Dependents carry no `readyBase` until the flight is accepted.
 */
export function buildIncidentOutboxRecord(scene: IncidentScene = buildIncidentScene()): OutboxRecord {
  const intents: OutboxIntent[] = [{
    id: INCIDENT_FLIGHT_INTENT_ID,
    basis: { head: INCIDENT_HEAD },
    readyBase: INCIDENT_HEAD,
    payload: buildIncidentDeletePayload(scene),
  }];
  for (let index = 0; index < INCIDENT_DEPENDENT_EDIT_COUNT; index += 1) {
    intents.push({
      id: `incident-dependent-${index + 1}`,
      basis: { after: intents[index].id },
      payload: buildIncidentDependentPayload(index),
    });
  }
  return {
    scope: { ...INCIDENT_SCOPE },
    ownerId: INCIDENT_OWNER_ID,
    generation: 1,
    intents,
    pending: { intentId: INCIDENT_FLIGHT_INTENT_ID, request: buildIncidentFlightRequest(scene) },
  };
}

/** The canonical 413 refusal both proxy hops must carry unchanged (status and body). */
export function buildIncidentTwoHopReply(): { status: number; body: string } {
  return {
    status: INCIDENT_TWO_HOP_STATUS,
    body: JSON.stringify({
      error: 'payload_too_large',
      code: 'too_large',
      message: 'commit request body exceeds TIMELINE_BODY_BYTES',
      limit_bytes: INCIDENT_TIMELINE_BODY_BYTES,
    }),
  };
}
