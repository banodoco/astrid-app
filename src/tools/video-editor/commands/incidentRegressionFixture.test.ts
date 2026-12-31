import { describe, expect, it } from 'vitest';
import { createFakeIndexedDB } from 'fake-indexeddb';
import { ApiError } from '@/integrations/runtime/generated.ts';
import { classifyRuntimeCommitFailure, decodeCommitOutcome } from '@/integrations/runtime/client.ts';
import {
  createCommitOutbox,
  type OutboxExclusiveLock,
  type OutboxHead,
  type OutboxIntent,
  type OutboxJson,
  type OutboxRecord,
  type OutboxRequest,
} from './commitOutbox.ts';
import {
  INCIDENT_CLIP_COUNT,
  INCIDENT_COMMIT_PATH,
  INCIDENT_DEPENDENT_EDIT_COUNT,
  INCIDENT_FLIGHT_INTENT_ID,
  INCIDENT_HEAD,
  INCIDENT_INLINE_WORLD_BYTES,
  INCIDENT_OWNER_ID,
  INCIDENT_SCOPE,
  INCIDENT_TIMELINE_BODY_BYTES,
  INCIDENT_TWO_HOP_STATUS,
  buildIncidentCommitRequest,
  buildIncidentDeletePayload,
  buildIncidentOutboxRecord,
  buildIncidentScene,
  buildIncidentTwoHopReply,
} from './__fixtures__/incidentRegressionFixture.ts';

// The fixture is the App half of the 31 December 2026 live-scene save failure: an 8-clip
// scene with a 943 KB inline world, a stranded unknown flight stored with no settlement,
// and the dependent edits queued behind it. It is the case CC-19's outbox contract and
// CC-21's two-hop contract run on; this file proves the fixture itself.

const expectedIntentIds = [
  INCIDENT_FLIGHT_INTENT_ID,
  ...Array.from({ length: INCIDENT_DEPENDENT_EDIT_COUNT }, (_, index) => `incident-dependent-${index + 1}`),
];

const build = (intent: OutboxIntent, base: OutboxHead) => buildIncidentCommitRequest(intent.payload, base);

function exclusiveLocks(): OutboxExclusiveLock {
  const held = new Set<string>();
  return async (name, work) => {
    if (held.has(name)) throw new Error('Outbox is already claimed');
    held.add(name);
    try { return await work(); } finally { held.delete(name); }
  };
}

function environment() {
  const factory = createFakeIndexedDB();
  const exclusiveLock = exclusiveLocks();
  return {
    factory,
    open: () => createCommitOutbox({ indexedDB: factory, exclusiveLock }),
    /** Stores the fixture row exactly as the browser left it, under the outbox's own key. */
    seed: (record: OutboxRecord) => new Promise<void>((resolve, reject) => {
      const request = factory.open('astrid.command-outbox', 1);
      request.addEventListener('upgradeneeded', () => {
        if (!request.result.objectStoreNames.contains('owners')) request.result.createObjectStore('owners');
      });
      request.addEventListener('error', () => reject(request.error));
      request.addEventListener('success', () => {
        const tx = request.result.transaction('owners', 'readwrite');
        tx.objectStore('owners').put(record, JSON.stringify([
          record.scope.realmId, record.scope.actorId, record.scope.projectId, record.scope.timelineId, record.ownerId,
        ]));
        tx.addEventListener('complete', () => { request.result.close(); resolve(); });
        tx.addEventListener('error', () => reject(tx.error));
      });
    }),
  };
}

describe('incident regression fixture (App half)', () => {
  it('builds the 8-clip scene with a reproducible 943 KB inline world', () => {
    const first = buildIncidentScene();
    expect(first).toEqual(buildIncidentScene());
    expect(first.clips).toHaveLength(INCIDENT_CLIP_COUNT);
    const worlds = first.clips.filter((clip) => clip.app?.liveScene);
    expect(worlds).toHaveLength(1);
    const html = worlds[0].app!.liveScene.html;
    expect(new TextEncoder().encode(html)).toHaveLength(INCIDENT_INLINE_WORLD_BYTES);
    expect(html).toBe(buildIncidentScene().clips[0].app!.liveScene.html);
  });

  it('carries the incident delete as the same row twice, over the Runtime ceiling', () => {
    const payload = buildIncidentDeletePayload(buildIncidentScene()) as {
      commands: { args: { changes: OutboxJson[] } }[];
      steps: { patch: OutboxJson[] }[];
    };
    const row = JSON.stringify(payload.commands[0].args.changes[0]);
    expect(row).toBe(JSON.stringify(payload.steps[0].patch[0]));
    const body = JSON.stringify(buildIncidentCommitRequest(payload, INCIDENT_HEAD).body);
    expect(body.split(row)).toHaveLength(3);
    const bytes = new TextEncoder().encode(body).length;
    expect(bytes).toBeGreaterThan(INCIDENT_TIMELINE_BODY_BYTES);
    expect(bytes).toBeGreaterThan(2 * new TextEncoder().encode(row).length);
  });

  it('loads under the outbox contract: the stored record round-trips and takes a later dependent', async () => {
    const env = environment();
    const fixture = buildIncidentOutboxRecord();
    await env.seed(fixture);
    const loaded = await env.open().recover(INCIDENT_SCOPE, INCIDENT_OWNER_ID, async (box) => {
      const record = await box.read();
      expect(record).toMatchObject({
        scope: fixture.scope, ownerId: fixture.ownerId, intents: fixture.intents, pending: fixture.pending,
      });
      expect(record.pending!.outcome).toBeUndefined();
      const predecessor = record.intents.at(-1)!.id;
      const appended = await box.append({ commands: [{ op: 'clip.move' }] }, { after: predecessor });
      expect((await box.read()).intents.at(-1)).toMatchObject({ id: appended, basis: { after: predecessor } });
      return record;
    });
    expect(loaded.pending!.request.path).toBe(INCIDENT_COMMIT_PATH);
  });

  it('keeps the stranded unknown flight across a reload: still unknown, never a refusal', async () => {
    const env = environment();
    const fixture = buildIncidentOutboxRecord();
    await env.seed(fixture);
    let sent!: OutboxRequest;
    await env.open().recover(INCIDENT_SCOPE, INCIDENT_OWNER_ID, async (box) => {
      const record = await box.dispatch(build, async (request) => {
        sent = request;
        return { kind: 'retry', error: { reason: 'transport_error' } };
      });
      expect(record.pending!.request).toEqual(fixture.pending!.request);
      await expect(box.resolveRejected([INCIDENT_FLIGHT_INTENT_ID])).rejects.toThrow('definitively rejected');
      await expect(box.rebaseRejected([INCIDENT_FLIGHT_INTENT_ID], INCIDENT_HEAD)).rejects.toThrow('definitively rejected');
    });
    expect(sent).toEqual(fixture.pending!.request);
    await env.open().recover(INCIDENT_SCOPE, INCIDENT_OWNER_ID, async (box) => {
      const record = await box.read();
      expect(record.pending).toEqual({
        intentId: INCIDENT_FLIGHT_INTENT_ID,
        request: fixture.pending!.request,
        outcome: { kind: 'retry', error: { reason: 'transport_error' } },
      });
      expect(record.intents.map((intent) => intent.id)).toEqual(expectedIntentIds);
    });
  });

  it('queues the dependent edits behind the flight in order and advances them on acceptance', async () => {
    const env = environment();
    await env.seed(buildIncidentOutboxRecord());
    const acceptedHead = { revisionId: 'revision-synthetic-1', publicationId: 'publication-synthetic-1' };
    await env.open().recover(INCIDENT_SCOPE, INCIDENT_OWNER_ID, async (box) => {
      const before = await box.read();
      expect(before.intents.map((intent) => intent.id)).toEqual(expectedIntentIds);
      for (let index = 1; index < before.intents.length; index += 1) {
        expect(before.intents[index].basis).toEqual({ after: before.intents[index - 1].id });
        expect(before.intents[index].readyBase).toBeUndefined();
      }
      const after = await box.dispatch(build, async () => ({
        kind: 'accepted', head: acceptedHead, value: { receipt: { receipt_id: acceptedHead.publicationId } },
      }));
      expect(after.intents.map((intent) => intent.id)).toEqual(expectedIntentIds.slice(1));
      expect(after.intents[0].readyBase).toEqual(acceptedHead);
      expect(after.pending).toBeUndefined();
    });
  });

  it('carries the canonical 413 too_large reply the two hops copy unchanged', () => {
    const reply = buildIncidentTwoHopReply();
    expect(reply).toEqual(buildIncidentTwoHopReply());
    expect(reply.status).toBe(INCIDENT_TWO_HOP_STATUS);
    const parsed = JSON.parse(reply.body) as { code: string; message: string; limit_bytes: number };
    expect(parsed.code).toBe('too_large');
    expect(parsed.limit_bytes).toBe(INCIDENT_TIMELINE_BODY_BYTES);
    const error = new ApiError(reply.status, parsed.code, parsed.message, '', { reason: 'too_large' });
    expect(classifyRuntimeCommitFailure(error)).toBe('too_large');
    expect(decodeCommitOutcome({ http_status: reply.status, code: parsed.code, details: { reason: 'too_large' } })).toBe('refused');
  });
});
