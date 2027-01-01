import type { RequestBody, Transport } from '@/integrations/runtime/generated.ts';
import type { EditCommand } from '@/integrations/runtime/timeline-commit-types.ts';
import { authoringBundleFromDocument } from '@/tools/video-editor/commands/authoringBundle.ts';
import { executeClipMove } from '@/tools/video-editor/commands/clipMoveCapture.ts';
import { RUNTIME_CLIENT_SCOPES } from '@/integrations/runtime/client.ts';
import {
  RUNTIME_SCHEMA_DIGEST,
  RUNTIME_TARGETED_EXECUTION_CAPABILITY,
} from '@/integrations/runtime/contract-metadata.ts';
import { createDefaultTimelineConfig } from '@/tools/video-editor/lib/defaults.ts';
import type { TimelineConfig } from '@/tools/video-editor/types/index.ts';
import {
  putContentAddressedObject,
  sha256Digest,
  type FakeObjectStore,
  type FakeStoredObject,
} from './fakeObjectStore.ts';
import {
  FAKE_RUNTIME_ACTOR_ID,
  FAKE_RUNTIME_INSTANCE_ID,
  FAKE_RUNTIME_REALM_ID,
  FAKE_RUNTIME_SESSION_ID,
} from './fakeRuntimeIdentity.mjs';

export { sha256Digest };

export const PROJECT_ID = 'project-r1';
export const TIMELINE_ID = 'timeline-r1';
export const MANAGED_OBJECT_DIGEST = 'sha256:837705df2d47b071382f374110cbb5ef50b037c431cac6974cdfba986d836be7';
export const MANAGED_OBJECT_ID = MANAGED_OBJECT_DIGEST;

async function requestBodyBytes(body: RequestBody): Promise<Uint8Array> {
  if (ArrayBuffer.isView(body)) {
    const view = body as Uint8Array;
    return new Uint8Array(view.buffer, view.byteOffset, view.byteLength);
  }
  return new Uint8Array(await body.arrayBuffer());
}

type FixtureObject = FakeStoredObject;
function fixtureError(code: string, message: string): Uint8Array {
  return json({ code, message, request_id: 'fake-request' });
}

function retiredTimelineResponse(document = false) {
  return { status: 410, headers: {}, body: json({ code: 'retired_route', request_id: 'fake-request',
    message: document
      ? 'timeline-document reads and CAS writes are retired; use inspectTimeline and canonical publication'
      : 'legacy timeline writes are retired; submit EditCommands through commitTimeline',
    details: document
      ? { replacement: 'POST /v1/projects/{project_id}/timelines/{timeline_id}/inspect' }
      : { status: 'refused', reason: 'timeline_commit_required',
        hint: 'Submit a timeline commit instead of the retired save route.', suggested_command: 'timeline commit',
        replacement: 'POST /v1/projects/{project_id}/timelines/{timeline_id}/commit' },
  }) };
}

/**
 * Single-range reads as the real daemon and the router answer them: a suffix range (`bytes=-N`) is the
 * last N bytes, an unsatisfiable range is 416 whose Content-Range is `bytes`, a star and the size, and an unparseable header
 * is ignored (full 200).
 */
function objectRange(
  bytes: Uint8Array,
  range: string | undefined,
): { status: number; bytes: Uint8Array; contentRange?: string } {
  const match = /^bytes=(\d*)-(\d*)$/.exec(range ?? '');
  if (!match || (match[1] === '' && match[2] === '')) return { status: 200, bytes };
  const size = bytes.length;
  const start = match[1] === '' ? Math.max(0, size - Number(match[2])) : Number(match[1]);
  const end = match[1] === '' || match[2] === '' ? size - 1 : Math.min(Number(match[2]), size - 1);
  if (start > end || start >= size) {
    return { status: 416, bytes: new Uint8Array(), contentRange: `bytes */${size}` };
  }
  return {
    status: 206,
    bytes: bytes.slice(start, end + 1),
    contentRange: `bytes ${start}-${end}/${size}`,
  };
}

export function json(value: unknown): Uint8Array {
  return new TextEncoder().encode(JSON.stringify(value));
}

/**
 * The vendored Runtime client binds authority-owned reads (project, document,
 * task, generation and variant reads) with an `expected_authority` query
 * parameter. Test transports match paths, so drop exactly that parameter before
 * comparing—other parameters and their original encoding stay untouched.
 */
export function withoutExpectedAuthority(path: string): string {
  const separator = path.indexOf('?');
  if (separator === -1) return path;
  const params = path.slice(separator + 1).split('&')
    .filter((param) => param !== 'expected_authority' && !param.startsWith('expected_authority='));
  return params.length ? `${path.slice(0, separator)}?${params.join('&')}` : path.slice(0, separator);
}

/**
 * A command this fixture's writer cannot execute faithfully. The commit route answers it with the
 * Runtime's own typed refusal, never with a 2xx for a change the fixture did not actually make.
 */
export class FixtureWriteRefusal extends Error {}

/** Walk a Runtime token path (`id:<value>` selects the row carrying that id) into a payload. */
function atTokenPath(root: unknown, path: readonly string[]): unknown {
  let current = root;
  for (const segment of path) {
    if (Array.isArray(current)) {
      const wanted = segment.startsWith('id:') ? segment.slice('id:'.length) : segment;
      current = current.find((row) => row !== null && typeof row === 'object' && (row as Record<string, unknown>).id === wanted);
    } else if (current !== null && typeof current === 'object') {
      current = (current as Record<string, unknown>)[segment];
    } else return undefined;
  }
  return current;
}

/** The index of the list row an id names, or -1 when the list holds no such row. */
const rowIndex = (list: readonly unknown[], id: unknown) => list.findIndex((row) =>
  row !== null && typeof row === 'object' && (row as Record<string, unknown>).id === id);

/**
 * Apply one `doc.patch` change to the authoritative parent payload. Paths are the Runtime's own token
 * paths: `id:<value>` selects the row carrying that id, a list op addresses the list itself, and
 * `set`/`remove` address the field inside the container their path names.
 */
function applyDocPatchChange(payload: FixtureParentComposition, change: Record<string, unknown>): void {
  if (change.ref !== 'parent') throw new FixtureWriteRefusal(`doc.patch ref ${String(change.ref)} is outside the parent composition`);
  const path = (change.path ?? []) as string[];
  if (change.op === 'set' || change.op === 'remove') {
    const holder = atTokenPath(payload, path.slice(0, -1));
    if (holder === null || typeof holder !== 'object' || Array.isArray(holder)) {
      throw new FixtureWriteRefusal(`doc.patch path ${path.join('.')} has no container to change`);
    }
    if (change.op === 'set') (holder as Record<string, unknown>)[path[path.length - 1]!] = structuredClone(change.value);
    else delete (holder as Record<string, unknown>)[path[path.length - 1]!];
    return;
  }
  const list = atTokenPath(payload, path);
  if (!Array.isArray(list)) throw new FixtureWriteRefusal(`doc.patch ${String(change.op)} path ${path.join('.')} is not a list`);
  if (change.op === 'list.remove') {
    const index = rowIndex(list, change.id);
    if (index < 0) throw new FixtureWriteRefusal(`doc.patch removes unknown row ${String(change.id)}`);
    list.splice(index, 1);
    return;
  }
  if (change.op === 'list.insert') {
    list.splice(rowIndex(list, change.after_id) + 1, 0, structuredClone(change.value));
    return;
  }
  if (change.op === 'list.move') {
    const index = rowIndex(list, change.id);
    if (index < 0) throw new FixtureWriteRefusal(`doc.patch moves unknown row ${String(change.id)}`);
    const [row] = list.splice(index, 1);
    list.splice(rowIndex(list, change.after_id) + 1, 0, row);
    return;
  }
  throw new FixtureWriteRefusal(`doc.patch op ${String(change.op)} is not a parent composition change`);
}

/**
 * Publish one coherent parent image. The fixture's own seed carries the clip list twice — the
 * authored `clips` and the display projection `config.clips` — and the App writes one while it reads
 * the other (`documentPatchIntent` addresses `['clips']`; the editor's data is built from
 * `payload.config`). A Runtime that published the two out of step would answer an accepted move with
 * the position it had before it, so the authored list wins, exactly as the App's own compile step
 * mirrors it (`clipMovePrimitives.ts`: `parent.clips` → `config.clips`).
 */
function mirrorClipProjections(payload: FixtureParentComposition): void {
  const config = payload.config;
  if (config === null || typeof config !== 'object' || Array.isArray(config)) return;
  const authored = Array.isArray(payload.clips) ? payload.clips : null;
  const projected = Array.isArray(config.clips) ? config.clips : null;
  if (!authored || !projected) return;
  const clips = structuredClone(authored.length ? authored : projected);
  payload.clips = clips;
  config.clips = structuredClone(clips);
}

// Parent payloads are deliberately partial or malformed in tests; the fixture stores them verbatim.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type FixtureParentComposition = Record<string, any>;

const FIXTURE_DIGEST_1 = `sha256:${'1'.repeat(64)}`;
const FIXTURE_DIGEST_2 = `sha256:${'2'.repeat(64)}`;
const FIXTURE_CREATED_AT = '2026-09-11T00:00:00Z';

type FixtureRevision = {
  payload: FixtureParentComposition;
  createdAt: string;
  contentDigest: string;
};

export type RuntimeFixtureOptions = {
  /** A fresh project has no timeline until the catalog create route bootstraps it. */
  timelineExists?: boolean;
  runtimeInstanceId?: string;
  mediaEtag?: string;
  objectReadOverrides?: Map<string, Uint8Array>;
  initialClips?: TimelineConfig['clips'];
  initialConfig?: Partial<TimelineConfig> & Record<string, unknown>;
  parentExtensions?: Record<string, unknown>;
  parentComposition?: FixtureParentComposition;
  /** The one project and timeline this instance serves. Defaults keep the vitest values. */
  projectId?: string;
  timelineId?: string;
  /** The head revision id the instance starts at (default `parent-r1`). */
  headRevisionId?: string;
  /**
   * Older revisions the instance starts with, oldest first, below the head. The default is one
   * `parent-old`, which the history tests restore; a seeded instance passes `[]`.
   */
  priorRevisions?: Array<{ revisionId: string; createdAt?: string; contentDigest?: string; parentComposition?: FixtureParentComposition }>;
  /**
   * Accepted commits the instance starts with, below the live head. The default is none: the head's own
   * bootstrap publication is the chain root, which is what every existing spec already reads. A seeded
   * instance asks for a depth so the App's `GET …/commits` walk has a real chain to walk — the read Plan
   * 77's 616-clip seed died on (`list_timeline_commits` did not answer within 300 s).
   */
  priorCommits?: number;
  /**
   * A shared content-addressed object store. Passing one switches every id this fixture mints to the
   * sha256 of the bytes (ingest and media import); without it the vitest defaults apply (constant
   * `MANAGED_OBJECT_ID` for the managed creative, `project-object-N` otherwise).
   */
  objects?: FakeObjectStore;
  /** Keep the request log (default true). A long-lived server turns it off. */
  recordRequests?: boolean;
};

export function runtimeFixture(options: RuntimeFixtureOptions = {}) {
  const projectId = options.projectId ?? PROJECT_ID;
  let timelineId = options.timelineId ?? TIMELINE_ID;
  let timelineExists = options.timelineExists ?? true;
  let timelineName = timelineId;
  let projectVersion = 1;
  let projectMetadata: Record<string, unknown> = {};
  const contentAddressed = options.objects !== undefined;
  const documentVersion = 1;
  const receipts = new Map<string, { request: string; body: Uint8Array }>();
  let headRevisionId = options.headRevisionId ?? 'parent-r1';
  /** The publication the head revision was accepted by; a commit advances it with its revision. */
  let headPublicationId = 'publication-current';
  const initialConfig = createDefaultTimelineConfig();
  let config = {
    ...initialConfig,
    ...options.initialConfig,
    clips: options.initialClips ?? initialConfig.clips,
  };
  let registry = { assets: {} };
  const initialParentComposition = options.parentComposition ?? {
    ...options.parentExtensions,
    config,
    registry,
    clips: structuredClone(config.clips),
    occurrences: [],
  };
  config = initialParentComposition.config;
  registry = initialParentComposition.registry;
  // The revision list and restore derive from this map (oldest first in `revisionOrder`), so history can
  // never show a revision the instance does not hold. Timestamps come from a counter, never a clock.
  const revisions = new Map<string, FixtureRevision>();
  const revisionOrder: string[] = [];
  let tick = 0;
  const nextCreatedAt = () => new Date(Date.UTC(2026, 8, 11, 0, 0, ++tick)).toISOString().replace('.000Z', 'Z');
  const addRevision = (revisionId: string, revision: FixtureRevision) => {
    if (revisions.has(revisionId)) revisionOrder.splice(revisionOrder.indexOf(revisionId), 1);
    revisions.set(revisionId, revision);
    revisionOrder.push(revisionId);
  };
  for (const prior of options.priorRevisions ?? [{ revisionId: 'parent-old', createdAt: '2026-09-10T00:00:00Z', contentDigest: FIXTURE_DIGEST_2 }]) {
    addRevision(prior.revisionId, {
      payload: prior.parentComposition ?? structuredClone(initialParentComposition),
      createdAt: prior.createdAt ?? FIXTURE_CREATED_AT,
      contentDigest: prior.contentDigest ?? FIXTURE_DIGEST_2,
    });
  }
  addRevision(headRevisionId, { payload: initialParentComposition, createdAt: FIXTURE_CREATED_AT, contentDigest: FIXTURE_DIGEST_1 });
  let objectSequence = 0;
  const objects: FakeObjectStore = options.objects ?? new Map<string, FixtureObject>();
  const mediaEtag = options.mediaEtag;
  const requests: Array<{ method: string; path: string; headers: Record<string, string>; body?: unknown }> = [];
  const staleHead = (expected: string | null) => ({
    status: 409,
    headers: {},
    body: json({ code: 'conflict', message: 'parent composition head is stale', request_id: 'req-stale', details: { reason: 'stale_head', expected_head: expected, actual_head: headRevisionId } }),
  });
  const staleCommit = (base: { base_revision_id?: string; base_publication_id?: string }) => ({
    status: 409,
    headers: {},
    body: json({ code: 'conflict', message: 'timeline commit base is stale', request_id: 'req-stale',
      details: { status: 'conflict', reason: 'stale_head',
        expected: { revision_id: base.base_revision_id ?? null, publication_id: base.base_publication_id ?? null },
        current: { revision_id: headRevisionId, publication_id: headPublicationId } } }),
  });
  /**
   * The accepted commit history, oldest first, exactly as the App's own durability reads it back: one
   * entry per publication, each naming the publication it follows and the publications its commands
   * invert (`undo_of`). `historyTargets` (`timelineLocalSaveHandoff.ts`) derives Undo/Redo targets
   * from this chain, so it has to be the writer's own record rather than an empty page. The seeded
   * head is the chain's root — a `bootstrap` publication with no predecessor, which is a barrier the
   * App's own target walk understands.
   */
  const commits: Array<{ publicationId: string; revisionId: string; previous: { revision_id: string; publication_id: string } | null;
    intent: 'bootstrap' | 'recorded'; commands: Array<Record<string, unknown>>; undoOf: string[]; createdAt: string }> = [
    { publicationId: 'publication-current', revisionId: headRevisionId, previous: null, intent: 'bootstrap',
      commands: [], undoOf: [], createdAt: FIXTURE_CREATED_AT },
  ];
  // A seeded commit chain, oldest first, each entry naming the publication it follows. The head moves to
  // the newest entry so the App's own `previous` walk and head agree with each other.
  for (let index = 1; index <= (options.priorCommits ?? 0); index += 1) {
    const revisionId = `seed-c${index}`;
    const publicationId = `seed-p${index}`;
    const previous = { revision_id: headRevisionId, publication_id: headPublicationId };
    // The one built image again: the chain carries addresses, and the fixture only ever reads payloads.
    addRevision(revisionId, { payload: initialParentComposition, createdAt: nextCreatedAt(), contentDigest: FIXTURE_DIGEST_1 });
    commits.push({ publicationId, revisionId, previous, intent: 'recorded', commands: [], undoOf: [], createdAt: nextCreatedAt() });
    headRevisionId = revisionId;
    headPublicationId = publicationId;
  }
  /** The parent image each accepted publication published before and after its own effect. */
  const publicationImages = new Map<string, { before: FixtureParentComposition; after: FixtureParentComposition }>();
  let commitSequence = 0;

  /** The digest the Runtime signs a parent image with. Only its shape is contractual to the App. */
  const digestOf = async (value: unknown) => sha256Digest(new TextEncoder().encode(JSON.stringify(value)));

  /**
   * The canonical closure the Runtime publishes for a parent image: this fixture's timelines have no
   * child shots or internal timelines, so the dependency manifest is present and empty.
   */
  async function canonicalDocumentFor(revisionId: string, payload: FixtureParentComposition) {
    return {
      schema_version: 1 as const,
      project_id: projectId,
      timeline_id: timelineId,
      parent_revision: { revision_id: revisionId, content_digest: await digestOf(payload), payload },
      shot_revisions: [],
      internal_timeline_revisions: [],
      dependency_manifest: { shots: [], internal_timelines: [], media: [], documents: [] },
    };
  }

  /**
   * Execute one command batch against the authoritative parent image, through the App's own executors
   * for the ops they own (`clipMoveCapture.ts` for `clip.move`, the Runtime's token paths for
   * `doc.patch`) and the before-images themselves for `timeline.inverse`. An op this fixture cannot
   * execute faithfully is refused — never accepted and ignored.
   */
  async function executeCommitCommands(commands: Array<Record<string, unknown>>, before: FixtureParentComposition) {
    let payload = structuredClone(before);
    for (const command of commands) {
      const args = (command.args ?? {}) as Record<string, unknown>;
      if (command.op === 'doc.patch') {
        for (const change of (args.changes ?? []) as Array<Record<string, unknown>>) applyDocPatchChange(payload, change);
        continue;
      }
      if (command.op === 'clip.move') {
        const bundle = await authoringBundleFromDocument(await canonicalDocumentFor(headRevisionId, payload));
        const moved = executeClipMove(bundle, command as unknown as EditCommand);
        payload = { ...moved.bundle.parent, occurrences: payload.occurrences ?? [] };
        continue;
      }
      if (command.op === 'timeline.inverse') {
        for (const publication of (args.publications ?? []) as string[]) {
          const image = publicationImages.get(publication);
          if (!image) throw new FixtureWriteRefusal(`timeline.inverse names publication ${publication}, which this fixture never accepted`);
          payload = structuredClone(image.before);
        }
        continue;
      }
      throw new FixtureWriteRefusal(`this fixture's writer does not execute ${String(command.op)}`);
    }
    mirrorClipProjections(payload);
    return payload;
  }

  const transport = async (
    method: string,
    path: string,
    headers: Record<string, string>,
    body?: RequestBody,
  ): ReturnType<Transport> => {
    const timelinePath = `/v1/projects/${projectId}/timelines/${timelineId}`;
    const route = decodeURIComponent(path.split('?')[0]);
    const retiredDocument = ['GET', 'PATCH'].includes(method) && /^\/v1\/projects\/[^/]+\/documents\/timeline:/.test(route);
    const retired = (method === 'POST' && /^\/v1\/projects\/[^/]+\/(timeline-documents|timelines\/[^/]+\/(composition-revisions|replace-parent-media))$/.test(route))
      || (method === 'PATCH' && /^\/v1\/timelines\/[^/]+$/.test(route))
      || (method === 'POST' && /^\/v1\/timelines\/[^/]+\/(shots|references|replace-clip)$/.test(route))
      || (['PATCH', 'POST'].includes(method) && /^\/v1\/(shots|references)\/[^/]+(?:\/(archive|recover))?$/.test(route))
      || (method === 'POST' && /^\/v1\/attempts\/[^/]+\/publish-timeline-render$/.test(route))
      || retiredDocument;
    // The daemon refuses these routes before decoding their body or checking CAS.
    if (retired) {
      if (options.recordRequests !== false) requests.push({ method, path, headers });
      return retiredTimelineResponse(retiredDocument);
    }
    const projectObjectPath = /^\/v1\/projects\/([^/]+)\/objects$/.exec(path);
    const isMediaImport = path.endsWith('/media-imports');
    const parsedBody = body && !projectObjectPath && !isMediaImport
      ? JSON.parse(body instanceof Blob ? await body.text() : new TextDecoder().decode(body)) as Record<string, unknown>
      : undefined;
    if (options.recordRequests !== false) {
      requests.push({ method, path, headers, ...(parsedBody ? { body: parsedBody } : {}) });
    }
    if (method === 'POST' && /^\/v1\/projects\/[^/]+\/documents$/.test(route) && parsedBody
      && ('timeline_id' in parsedBody || String(parsedBody.document_id ?? '').startsWith('timeline:') || parsedBody.kind === 'timeline.composition')) {
      return retiredTimelineResponse();
    }
    if (method === 'POST' && route === `/v1/timelines/${timelineId}/recover`
      && typeof parsedBody?.version === 'number' && parsedBody.version !== 1) {
      return { status: 410, headers: {}, body: json({ code: 'retired_route', request_id: 'fake-request',
        message: 'legacy timeline recover cannot restore a historical film version; restore a revision with timeline.restore',
        details: { status: 'refused', reason: 'timeline_restore_required', replacement: 'timeline.restore',
          requested_version: parsedBody.version, current_version: 1 } }) };
    }

    if (path === '/v1/health') {
      return { status: 200, headers: {}, body: json({ status: 'ok', protocol: 'workspace.v1', schema_digest: RUNTIME_SCHEMA_DIGEST, runtime_epoch: 1, runtime_instance_id: options.runtimeInstanceId ?? FAKE_RUNTIME_INSTANCE_ID, runtime_session_id: FAKE_RUNTIME_SESSION_ID }) };
    }
    if (path === '/v1/handshake') {
      return { status: 200, headers: {}, body: json({ protocol: 'workspace.v1', schema_digest: RUNTIME_SCHEMA_DIGEST, session_id: 'session-r1', actor_id: FAKE_RUNTIME_ACTOR_ID, realm_id: FAKE_RUNTIME_REALM_ID, scopes: RUNTIME_CLIENT_SCOPES, capabilities: [RUNTIME_TARGETED_EXECUTION_CAPABILITY] }) };
    }
    if (path === '/v1/realm') {
      return { status: 200, headers: {}, body: json({ realm_id: FAKE_RUNTIME_REALM_ID, display_name: 'R1 fixture', version: 1, created_at: '2026-09-11T00:00:00Z' }) };
    }
    const project = () => ({ project_id: projectId, realm_id: FAKE_RUNTIME_REALM_ID, slug: projectId,
      name: 'Fresh project', metadata: projectMetadata, version: projectVersion, created_at: FIXTURE_CREATED_AT, updated_at: FIXTURE_CREATED_AT });
    const timeline = () => ({ project_id: projectId, timeline_id: timelineId, version: 1, name: timelineName,
      archived: false, shots: [], references: [], head_revision_id: headRevisionId, head_publication_id: headPublicationId });
    // The vendored client binds project reads with `?expected_authority=...`; route on the path alone.
    if (route === `/v1/projects/${projectId}`) {
      if (method === 'PATCH') {
        if (parsedBody?.expected_version !== projectVersion) return { status: 409, headers: {}, body: fixtureError('version_conflict', 'project changed') };
        projectMetadata = parsedBody.metadata as Record<string, unknown>;
        projectVersion += 1;
      }
      return { status: 200, headers: {}, body: json(project()) };
    }
    if (method === 'GET' && route === `/v1/projects/${projectId}/timelines`) {
      return { status: 200, headers: {}, body: json({ items: timelineExists ? [timeline()] : [], next_cursor: null }) };
    }
    if (method === 'POST' && path === `/v1/projects/${projectId}/timelines`) {
      const request = JSON.stringify(parsedBody);
      const key = headers['Idempotency-Key'];
      const saved = receipts.get(key);
      if (saved) return saved.request === request
        ? { status: 201, headers: {}, body: saved.body }
        : { status: 409, headers: {}, body: fixtureError('conflict', 'idempotency payload mismatch') };
      if (timelineExists) return { status: 409, headers: {}, body: fixtureError('conflict', 'timeline already exists') };
      timelineId = parsedBody!.timeline_id as string;
      timelineName = (parsedBody!.name as string | undefined) ?? timelineId;
      timelineExists = true;
      headRevisionId = `bootstrap-${timelineId}`;
      headPublicationId = 'publication-current';
      commits.length = 0;
      publicationImages.clear();
      revisions.clear();
      revisionOrder.length = 0;
      config = { ...createDefaultTimelineConfig(), clips: [], tracks: [] };
      registry = { assets: {} };
      addRevision(headRevisionId, { payload: { config, registry: {}, clips: [], occurrences: [] },
        createdAt: nextCreatedAt(), contentDigest: FIXTURE_DIGEST_1 });
      const data = timeline();
      const responseBody = json({ data, receipt: { receipt_id: 'receipt-create', command_kind: 'timeline.create',
        idempotency_key: key, project_id: projectId, project_seq: [1, 1], event_ids: [], result: data, created_at: FIXTURE_CREATED_AT } });
      receipts.set(key, { request, body: responseBody });
      return { status: 201, headers: {}, body: responseBody };
    }
    if (method === 'PATCH' && path === timelinePath && typeof parsedBody?.name === 'string' && Object.keys(parsedBody).length === 1) {
      timelineName = parsedBody.name;
      const data = timeline();
      return { status: 200, headers: {}, body: json({ data, receipt: { receipt_id: 'receipt-rename', command_kind: 'timeline.rename',
        idempotency_key: headers['Idempotency-Key'], project_id: projectId, result: data } }) };
    }
    if (method === 'POST' && path === `/v1/projects/${projectId}/media-imports`) {
      const operationId = headers['Idempotency-Key'] ?? '';
      const bytes = await requestBodyBytes(body as RequestBody);
      const mediaType = headers['Content-Type'] ?? 'video/mp4';
      const filename = headers['X-Original-Name'] ?? 'managed-creative.mp4';
      let objectId = MANAGED_OBJECT_ID;
      let digest = MANAGED_OBJECT_DIGEST;
      if (contentAddressed) {
        const stored = await putContentAddressedObject(objects, { projectId, bytes, mediaType, filename });
        objectId = stored.objectId;
        digest = stored.digest;
      } else {
        objects.set(MANAGED_OBJECT_ID, { projectId, bytes, digest, mediaType, filename });
      }
      return {
        status: 201,
        headers: { ETag: `"${digest}"` },
        body: json({
          data: {
            provider: 'runtime', project: projectId, import_operation_id: operationId, status: 'completed',
            task_id: 'task-import-r3', generation_id: 'generation-import-r3', variant_id: 'variant-import-r3',
            asset_id: objectId,
            entry: { object_id: objectId, media_type: mediaType, size: bytes.byteLength, filename },
            provenance: { source: 'external_upload', origin: 'imported', actor_id: 'owner' },
            actor_id: 'owner',
          },
          receipt: {
            receipt_id: 'receipt-import-r3', command_kind: 'media.import', idempotency_key: operationId,
          },
        }),
      };
    }
    if (projectObjectPath && method === 'POST') {
      if (!body) {
        return { status: 400, headers: {}, body: fixtureError('empty_body', 'project object body is required') };
      }
      const bytes = await requestBodyBytes(body);
      const filename = headers['X-Original-Name'];
      const objectProjectId = projectObjectPath[1]!;
      const mediaType = headers['Content-Type'] ?? 'application/octet-stream';
      let objectId: string;
      let object: FixtureObject;
      if (contentAddressed) {
        const stored = await putContentAddressedObject(objects, {
          projectId: objectProjectId, bytes, mediaType, ...(filename ? { filename } : {}),
        });
        objectId = stored.objectId;
        object = stored;
      } else {
        objectId = filename === 'managed-creative.mp4'
          ? MANAGED_OBJECT_ID
          : `project-object-${++objectSequence}`;
        object = {
          projectId: objectProjectId,
          bytes,
          digest: await sha256Digest(bytes),
          mediaType,
          ...(filename ? { filename } : {}),
        };
        objects.set(objectId, object);
      }
      return {
        status: 201,
        headers: { ETag: `"${object.digest}"` },
        body: json({
          data: {
            object_id: objectId,
            digest: object.digest,
            media_type: object.mediaType,
            size: object.bytes.byteLength,
            version: 1,
            created_at: '2026-09-11T00:00:00Z',
            ...(object.filename ? { filename: object.filename } : {}),
            relation: 'asset-upload',
          },
          receipt: {
            receipt_id: `receipt-object-${objectId}`,
            command_kind: 'object.ingest',
            idempotency_key: headers['Idempotency-Key'],
            project_id: object.projectId,
            project_seq: [1, 1],
            event_ids: [`event-object-${objectId}`],
            result: {},
            created_at: '2026-09-11T00:00:00Z',
          },
        }),
      };
    }
    const projectObjectLocationPath = /^\/v1\/projects\/([^/]+)\/objects\/([^/]+)\/location$/.exec(path);
    if (projectObjectLocationPath && method === 'GET') {
      const locationProjectId = projectObjectLocationPath[1]!;
      const objectId = decodeURIComponent(projectObjectLocationPath[2]!);
      const object = objects.get(objectId);
      if (!object || object.projectId !== locationProjectId) {
        return { status: 404, headers: {}, body: fixtureError('not_found', `object ${objectId} is not in project ${locationProjectId}`) };
      }
      return {
        status: 200,
        headers: {},
        body: json({
          object_id: objectId,
          digest: object.digest,
          size: object.bytes.byteLength,
          media_type: object.mediaType,
          ...(object.filename ? { filename: object.filename } : {}),
          local_path: `/runtime/${locationProjectId}/${objectId}`,
          storage: 'runtime_cas',
          verified: true,
        }),
      };
    }
    if (path.startsWith('/v1/objects/') && (method === 'GET' || method === 'HEAD')) {
      const objectId = decodeURIComponent(path.slice('/v1/objects/'.length));
      const object = objects.get(objectId);
      if (!object) {
        return { status: 404, headers: {}, body: fixtureError('not_found', `unknown object ${objectId}`) };
      }
      const servedBytes = options.objectReadOverrides?.get(objectId) ?? object.bytes;
      const ranged = objectRange(servedBytes, headers.Range);
      if (ranged.status === 416) {
        return { status: 416, headers: { 'Content-Range': ranged.contentRange!, 'Accept-Ranges': 'bytes' }, body: new Uint8Array() };
      }
      const etag = !contentAddressed && objectId === MANAGED_OBJECT_ID && mediaEtag
        ? mediaEtag
        : `"${contentAddressed && servedBytes === object.bytes ? object.digest : await sha256Digest(servedBytes)}"`;
      return {
        status: ranged.status,
        headers: {
          ETag: etag,
          'Accept-Ranges': 'bytes',
          'Content-Type': object.mediaType,
          'Content-Length': String(ranged.bytes.byteLength),
          ...(ranged.contentRange ? { 'Content-Range': ranged.contentRange } : {}),
        },
        body: method === 'HEAD' ? new Uint8Array() : ranged.bytes,
      };
    }
    if (method === 'POST' && path === `${timelinePath}/inspect`) {
      return {
        status: 200,
        headers: {},
        body: json({
          schema: 'runtime.timeline.declared_inputs/v1',
          evidence_kind: 'declared_inputs',
          render_requested: false,
          representation: 'canonical_head',
          authority: 'runtime_parent_composition',
          project_id: projectId,
          timeline_id: timelineId,
          revision_id: headRevisionId,
          head_revision_id: headRevisionId,
          is_current_head: true,
          parent_content_digest: FIXTURE_DIGEST_1,
          head_content_digest: FIXTURE_DIGEST_1,
          snapshot_digest: FIXTURE_DIGEST_2,
          selectors: {},
          selection_status: 'selected',
          target_count: 0,
          occurrence_count: 0,
          parent_clip_count: 0,
          parent_clip_target_count: 0,
          selected_clip_count: 0,
          selected: [],
          selected_parent_clips: [],
          next_cursor: null,
        }),
      };
    }
    /**
     * The App's own timeline write route (`generated.ts`: `commitTimeline`). The fixture is the
     * venue's Runtime here, so it owns the contract rather than refusing it: a well-formed commit is
     * accepted, its commands are executed against the authoritative parent image, its revision and
     * publication become the new head, and the acceptance is what every later read — and a later
     * `timeline.inverse` — is served from. A base other than the current head is the real conflict
     * the App's outbox resolves, and an op this fixture cannot execute is refused rather than
     * accepted and ignored.
     */
    if (method === 'POST' && path === `${timelinePath}/commit`) {
      const key = headers['Idempotency-Key'];
      const requestText = JSON.stringify(parsedBody ?? null);
      const replayed = key ? receipts.get(key) : undefined;
      // An outbox retry repeats the exact request; the same key with different bytes is a conflict.
      if (replayed) return replayed.request === requestText
        ? { status: 200, headers: {}, body: replayed.body }
        : { status: 409, headers: {}, body: fixtureError('conflict', 'idempotency payload mismatch') };
      const request = parsedBody as { base_revision_id?: string; base_publication_id?: string; dry_run?: boolean;
        commands?: Array<Record<string, unknown>> } | undefined;
      if (request?.base_revision_id !== headRevisionId || request?.base_publication_id !== headPublicationId) {
        return staleCommit(request ?? {});
      }
      const commands = request.commands ?? [];
      const before = structuredClone(revisions.get(headRevisionId)!.payload) as FixtureParentComposition;
      let payload: FixtureParentComposition;
      try {
        payload = await executeCommitCommands(commands, before);
      } catch (error) {
        if (!(error instanceof FixtureWriteRefusal)) throw error;
        return { status: 409, headers: {}, body: json({ code: 'refused', message: error.message, request_id: 'req-refused',
          details: { status: 'refused', reason: 'unsupported_command' } }) };
      }
      if (request.dry_run === true) {
        // A preview answers what an acceptance would be and changes nothing: no revision, no
        // publication, no history entry. It is the venue's own answer to "would you take this
        // commit", which is what a capability probe asks; a probe that committed would advance the
        // very history the measurement is read back from.
        const preview = await canonicalDocumentFor(headRevisionId, payload);
        return { status: 200, headers: {}, body: json({ data: { status: 'preview', would_status: 'accepted',
          base_revision_id: request.base_revision_id, base_publication_id: request.base_publication_id,
          evaluated_head: { revision_id: headRevisionId, publication_id: headPublicationId },
          canonical_document: preview, document_digest: preview.parent_revision.content_digest,
          commands, id_map: {}, provider_version: 'provider-fixture', compiler_version: 'compiler-fixture' }, receipt: null }) };
      }
      commitSequence += 1;
      const revisionId = `commit-r${commitSequence}`;
      const publicationId = `publication-r${commitSequence}`;
      const previous = { revision_id: headRevisionId, publication_id: headPublicationId };
      const document = await canonicalDocumentFor(revisionId, payload);
      addRevision(revisionId, { payload, createdAt: nextCreatedAt(), contentDigest: document.parent_revision.content_digest });
      publicationImages.set(publicationId, { before, after: structuredClone(payload) });
      commits.push({ publicationId, revisionId, previous, intent: 'recorded', commands,
        undoOf: commands.filter((command) => command.op === 'timeline.inverse')
          .flatMap((command) => ((command.args ?? {}) as { publications?: string[] }).publications ?? []),
        createdAt: nextCreatedAt() });
      headRevisionId = revisionId;
      headPublicationId = publicationId;
      const data = { status: 'accepted', base_revision_id: previous.revision_id, base_publication_id: previous.publication_id,
        previous_revision_id: previous.revision_id, previous_publication_id: previous.publication_id,
        accepted_revision_id: revisionId, rebased_onto: null, canonical_document: document, document_digest: await digestOf(document),
        commands, id_map: {}, provider_version: 'provider-fixture', compiler_version: 'compiler-fixture', publisher: FAKE_RUNTIME_ACTOR_ID,
        ...(parsedBody?.label !== undefined ? { label: parsedBody.label } : {}),
        ...(parsedBody?.merge !== undefined ? { merge_mode: parsedBody.merge } : {}),
        ...(parsedBody?.steps !== undefined ? { steps: parsedBody.steps } : {}) };
      const responseBody = json({ data, receipt: { receipt_id: publicationId, command_kind: 'timeline.commit', idempotency_key: key,
        request_hash: 'fixture-request', project_id: projectId, project_seq: [commitSequence, commitSequence], event_ids: [],
        result: data, created_at: FIXTURE_CREATED_AT } });
      if (key) receipts.set(key, { request: requestText, body: responseBody });
      return { status: 200, headers: {}, body: responseBody };
    }
    /**
     * The App's own durability read (`generated.ts`: `listTimelineCommits`): the history the write
     * route above recorded, newest first, with the live head. This is what the App's undo targets are
     * derived from, so it is served from the writer's own record.
     */
    if (method === 'GET' && (path === `${timelinePath}/commits` || path.startsWith(`${timelinePath}/commits?`))) {
      const query = new URLSearchParams(path.includes('?') ? path.slice(path.indexOf('?') + 1) : '');
      const limit = Math.max(1, Number(query.get('limit') ?? 50) || 50);
      const offset = Math.max(0, Number(query.get('cursor') ?? 0) || 0);
      const newestFirst = [...commits].reverse();
      const page = newestFirst.slice(offset, offset + limit);
      return {
        status: 200,
        headers: {},
        body: json({
          items: page.map((commit) => ({
            publication_id: commit.publicationId,
            revision_id: commit.revisionId,
            previous: commit.previous,
            receipt: { receipt_id: commit.publicationId, command_kind: 'timeline.commit', idempotency_key: `key-${commit.publicationId}`,
              request_hash: 'fixture-request', project_id: projectId, project_seq: [1, 1], event_ids: [], result: null,
              created_at: commit.createdAt },
            intent: commit.intent,
            records: commit.intent === 'recorded'
              ? { schema_version: 1, commands: commit.commands.map((command, ordinal) => ({ ordinal, command, writes: [], reads: [],
                selections: [], bindings: [], created: [], dependencies: [], derived_writes: [] })),
                undo_of: commit.undoOf, restored_from: null }
              : null,
            publisher: commit.intent === 'recorded' ? FAKE_RUNTIME_ACTOR_ID : null,
            provider_version: 'provider-fixture',
            compiler_version: 'compiler-fixture',
          })),
          next_cursor: offset + page.length < newestFirst.length ? String(offset + page.length) : null,
          head: { revision_id: headRevisionId, publication_id: headPublicationId },
        }),
      };
    }
    const revisionPath = `${timelinePath}/composition-revisions/`;
    const requestedRevision = method === 'GET' && path.startsWith(revisionPath) && !path.includes('?')
      ? decodeURIComponent(path.slice(revisionPath.length))
      : '';
    if (method === 'GET' && requestedRevision) {
      const revision = revisions.get(requestedRevision);
      if (!revision) {
        return { status: 404, headers: {}, body: fixtureError('not_found', `revision ${requestedRevision} is not in timeline ${timelineId}`) };
      }
      return {
        status: 200,
        headers: {},
        body: json({
          revision_id: requestedRevision,
          project_id: projectId,
          timeline_id: timelineId,
          content_digest: revision.contentDigest,
          payload: revision.payload,
          created_at: revision.createdAt,
        }),
      };
    }
    if (method === 'GET' && (path === `${timelinePath}/composition-revisions` || path.startsWith(`${timelinePath}/composition-revisions?`))) {
      const query = new URLSearchParams(path.includes('?') ? path.slice(path.indexOf('?') + 1) : '');
      const limit = Math.max(1, Number(query.get('limit') ?? 50) || 50);
      const offset = Math.max(0, Number(query.get('cursor') ?? 0) || 0);
      const newestFirst = [...revisionOrder].reverse();
      const page = newestFirst.slice(offset, offset + limit);
      return {
        status: 200,
        headers: {},
        body: json({
          items: page.map((revisionId) => ({
            revision_id: revisionId,
            project_id: projectId,
            timeline_id: timelineId,
            content_digest: revisions.get(revisionId)!.contentDigest,
            created_at: revisions.get(revisionId)!.createdAt,
            is_current_head: revisionId === headRevisionId,
          })),
          next_cursor: offset + page.length < newestFirst.length ? String(offset + page.length) : null,
        }),
      };
    }
    const restoreMatch = method === 'POST' && path.startsWith(revisionPath) && path.endsWith('/restore')
      ? decodeURIComponent(path.slice(revisionPath.length, -'/restore'.length))
      : '';
    if (restoreMatch) {
      const request = parsedBody as { expected_head: string | null };
      const source = revisions.get(restoreMatch);
      if (!source) {
        return { status: 404, headers: {}, body: fixtureError('not_found', `revision ${restoreMatch} is not in timeline ${timelineId}`) };
      }
      if (request.expected_head !== headRevisionId) return staleHead(request.expected_head);
      let restoredId = `restore-${restoreMatch}`;
      for (let suffix = 2; revisions.has(restoredId); suffix += 1) restoredId = `restore-${restoreMatch}-${suffix}`;
      addRevision(restoredId, { payload: structuredClone(source.payload), createdAt: nextCreatedAt(), contentDigest: FIXTURE_DIGEST_2 });
      headRevisionId = restoredId;
      config = source.payload.config ?? config;
      registry = source.payload.registry ?? registry;
      return {
        status: 200,
        headers: {},
        body: json({
          data: {
            project_id: projectId,
            timeline_id: timelineId,
            revision_id: headRevisionId,
            parent_revision_id: headRevisionId,
            new_head: headRevisionId,
            content_digest: `sha256:${'3'.repeat(64)}`,
          },
          receipt: {
            receipt_id: 'receipt-history-restore',
            command_kind: 'parent_composition.restore',
            idempotency_key: headers['Idempotency-Key'],
            request_hash: 'history-restore-hash',
            project_id: projectId,
            project_seq: [2, 2],
            event_ids: [],
            result: {},
            created_at: '2026-09-11T00:00:00Z',
          },
        }),
      };
    }
    if (method === 'GET' && path === timelinePath) {
      if (!timelineExists) return { status: 404, headers: {}, body: fixtureError('not_found', 'timeline not found') };
      // The public timeline resource carries identity/head metadata only. The
      // mutable document projection remains retired below.
      return {
        status: 200,
        headers: {},
        body: json({
          project_id: projectId,
          timeline_id: timelineId,
          version: 1,
          name: timelineName,
          archived: false,
          shots: [],
          references: [],
          head_revision_id: headRevisionId,
          head_publication_id: headPublicationId,
        }),
      };
    }
    if (path === timelinePath) {
      return { status: 400, headers: {}, body: fixtureError('invalid_request', 'rename requires only name') };
    }
    throw new Error(`unexpected ${method} ${path}`);
  };

  return {
    transport,
    requests,
    setHead: (revisionId: string, parentComposition: FixtureParentComposition) => {
      addRevision(revisionId, { payload: parentComposition, createdAt: nextCreatedAt(), contentDigest: FIXTURE_DIGEST_1 });
      headRevisionId = revisionId;
    },
    read: () => ({ config, registry, documentVersion, headRevisionId, parentComposition: revisions.get(headRevisionId)!.payload as FixtureParentComposition }),
  };
}

/** The live fixture instance: its transport, its request log and its reset/setHead seams. */
export type RuntimeFixture = ReturnType<typeof runtimeFixture>;
