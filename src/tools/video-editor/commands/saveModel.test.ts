import { describe, expect, test, vi } from 'vitest';
import { ApiError } from '@/integrations/runtime/generated.ts';
import { toOutboxJson, type OutboxRecord } from './commitOutbox.ts';
import { createLocalSaveSession, type LocalSave, type LocalSaveSession } from './localSaveSession.ts';
import type { CommitRequest } from '@/integrations/runtime/timeline-commit-types.ts';
import { fixtureDigest } from '@/integrations/runtime/__tests__/timelineCommitFixture.ts';
import { environment, scope } from './__tests__/localSaveSessionEnvironment.ts';
import { classifyRuntimeCommitFailure, decodeCommitOutcome, TIMELINE_BODY_BYTES } from '@/integrations/runtime/client.ts';
import { buildIncidentDeletePayload, buildIncidentScene } from './__fixtures__/incidentRegressionFixture.ts';

// A script gives each authored edit a distinct label and command operand. The
// Runtime double returns an authoritative document for each accepted request.
async function edit(session: LocalSaveSession, n: number) {
  const before = session.getDocument();
  const after = structuredClone(before) as any;
  after.parent_revision.payload.config.tracks[0].label = `edit-${n}`;
  after.parent_revision.payload.tracks[0].label = `edit-${n}`;
  await session.append({ before, after, label: `edit-${n}`, commands: [{ schema_version: 1,
    op: n % 2 ? 'clip.move' : 'track.rename', version: '1', select: n % 2 ? 'parent/clip:x' : 'parent/track:V1', args: n % 2 ? { on: n } : { label: `edit-${n}` }, expect: n % 2 ? {} : { 'parent/track:V1::label': { state: 'present', value: (before as any).parent_revision.payload.tracks[0].label } } }] as any });
  return after;
}

/** Each authored label has exactly one durable disposition after a transition.
 * Accepted is the scripted Runtime's acknowledged prefix; rejected pending
 * records park their whole suffix. Retried requests remain queued. */
async function assertModel(env: ReturnType<typeof environment>, session: LocalSaveSession,
  accepted: string[], queued: string[], parked: string[] = []) {
  const owner = session.getState().ownerId;
  const row = (await env.outboxes.list(scope)).find(item => item.ownerId === owner);
  expect(row).toBeDefined();
  const labels = row!.intents.map(item => (item.payload as any).label);
  expect(new Set([...accepted, ...queued, ...parked]).size).toBe(accepted.length + queued.length + parked.length);
  expect(labels).toEqual([...parked, ...queued]);
  expect(labels.every(label => !accepted.includes(label))).toBe(true);
  if (accepted.length) {
    const value = row!.accepted?.value as any;
    expect(value?.canonicalDocument?.parent_revision.payload.tracks[0].label).toBe(accepted[accepted.length - 1]);
    expect(row!.accepted?.intentId).not.toBe(row!.intents[0]?.id);
  }
  if (parked.length) {
    expect(row!.pending?.intentId).toBe(row!.intents[0].id);
    expect(row!.pending?.outcome?.kind).toBe('rejected');
  } else if (row!.pending?.outcome) {
    expect(row!.pending.outcome.kind).toBe('retry');
    expect(row!.pending.intentId).toBe(row!.intents[0].id);
  }
}

/** Release 16 owner record: the original intent chain and wire request are
 * persisted with a rejected authorization outcome (rather than a retry). */
function release16RejectedAuthorizationFixture(row: OutboxRecord): OutboxRecord {
  if (!row.pending) throw new Error('fixture requires a persisted request');
  return {
    scope: structuredClone(row.scope), ownerId: row.ownerId, generation: row.generation,
    intents: structuredClone(row.intents),
    pending: { intentId: row.pending.intentId, request: structuredClone(row.pending.request),
      outcome: { kind: 'rejected', error: { kind: 'authorization', message: 'Sign in again' } } },
    ...(row.accepted ? { accepted: structuredClone(row.accepted) } : {}),
  };
}

const moved = () => new ApiError(409, 'conflict', 'moved', '', { status: 'conflict', reason: 'value_conflict' });
const refused = () => new ApiError(400, 'protocol_error', 'invalid request');
const unavailable = () => new TypeError('Failed to fetch');

// Run every script even when an earlier scenario fails, so a known failure never
// hides the rest of the matrix. Each failure names its scenario.
async function allScripts(scripts: Array<[string, () => Promise<void>]>) {
  const failures: string[] = [];
  for (const [name, run] of scripts) {
    try { await run(); } catch (error) { failures.push(`${name}: ${String(error)}`); }
  }
  expect(failures).toEqual([]);
}

async function sameFieldConsent() {
  const env = environment();
  const agentDocument = structuredClone(env.pair.document) as any;
  agentDocument.parent_revision.payload.config.tracks[0].label = 'Agent label';
  agentDocument.parent_revision.payload.tracks[0].label = 'Agent label';
  const latest = env.accepted(agentDocument, { revisionId: 'agent-r1', publicationId: 'agent-p1' });
  const session = await createLocalSaveSession({ scope, initial: env.initial, document: toOutboxJson(env.initial.canonicalDocument),
    outboxes: env.outboxes, send: env.send, loadLatest: async () => ({ head: latest.accepted, canonicalDocument: latest.canonicalDocument }),
    prepareDisplay: env.prepareDisplay, changed: () => {} });
  try {
    const local = await edit(session, 2);
    await assertModel(env, session, [], ['edit-2']);
    env.send.mockRejectedValueOnce(moved());
    await expect(session.flush()).rejects.toThrow();
    await assertModel(env, session, [], [], ['edit-2']);
    const beforeConsent = structuredClone((await env.outboxes.list(scope))[0]);
    expect(env.send).toHaveBeenCalledTimes(1);
    expect(session.getState().status).toBe('conflict');
    // The test represents explicit creator consent by the existing Keep action.
    // Runtime checks a new guard against the Agent value before accepting overwrite.
    env.send.mockImplementationOnce(async request => {
      expect(request.base_revision_id).toBe('agent-r1');
      expect(request.commands[0].expect).toEqual({ 'parent/track:V1::label': { state: 'present', value: 'Agent label' } });
      return env.accepted(local as any, { revisionId: 'r2', publicationId: 'p2' });
    });
    expect((await env.outboxes.list(scope))[0]).toEqual(beforeConsent);
    await session.discharge('keep');
    expect(env.send).toHaveBeenCalledTimes(2);
    expect(session.getState().status).toBe('saved');
    await assertModel(env, session, ['edit-2'], []);
    expect((session.getDocument() as any).parent_revision.payload.tracks[0].label).toBe('edit-2');
  } finally { await session.dispose(); }
}

describe('local save scripted model', () => {
  // P63-DS5-MATRIX
  test.fails('preserves every edit across each outcome at each queue position', async () => {
    const scripts: Array<[string, () => Promise<void>]> = [];
    for (const outcome of ['accepted', 'moved', 'refused', 'unavailable'] as const) {
      for (const position of [0, 1, 2]) scripts.push([`${outcome} at ${position + 1}`, async () => {
        const env = environment();
        const session = await env.mount();
        try {
          const documents = [];
          for (let i = 0; i < 3; i++) {
            documents.push(await edit(session, i));
            await assertModel(env, session, [], documents.map((_, n) => `edit-${n}`));
          }
          env.send.mockImplementation(async () => {
            const index = env.send.mock.calls.length - 1;
            await assertModel(env, session, documents.slice(0, index).map((_, n) => `edit-${n}`), documents.slice(index).map((_, n) => `edit-${n + index}`));
            if (index === position && outcome !== 'accepted') throw ({ moved, refused, unavailable }[outcome])();
            return env.accepted(documents[index] as any, { revisionId: `r${index + 1}`, publicationId: `p${index + 1}` });
          });
          await session.flush().catch(() => {});
          const row = (await env.outboxes.list(scope))[0];
          const prefix = outcome === 'accepted' ? 3 : position;
          const accepted = documents.slice(0, prefix).map((_, n) => `edit-${n}`);
          const suffix = documents.slice(prefix).map((_, n) => `edit-${n + prefix}`);
          await assertModel(env, session, accepted, outcome === 'unavailable' ? suffix : [], outcome === 'moved' || outcome === 'refused' ? suffix : []);
          if (outcome === 'accepted') {
            expect(session.getState().status).toBe('saved');
            expect(row.intents).toHaveLength(0);
          } else {
            expect(row.intents).toHaveLength(3 - position);
            expect(env.send).toHaveBeenCalledTimes(position + 1);
            expect(row.pending?.outcome?.kind).toBe(outcome === 'unavailable' ? 'retry' : 'rejected');
          }
          await edit(session, 3); // no edit is declined, even behind a parked prefix
          const current = (await env.outboxes.list(scope))[0];
          expect(current.intents).toHaveLength(outcome === 'accepted' ? 1 : 4 - position);
          await assertModel(env, session, accepted, outcome === 'moved' || outcome === 'refused' ? [] : [...suffix, 'edit-3'], outcome === 'moved' || outcome === 'refused' ? [...suffix, 'edit-3'] : []);
          if (outcome === 'moved' || outcome === 'refused') {
            expect(env.send).toHaveBeenCalledTimes(position + 1);
            await session.discharge('latest');
            expect(session.getState().status).toBe('saved');
            await assertModel(env, session, [], []);
            env.send.mockImplementation(async () => env.accepted(session.getDocument() as any, { revisionId: 'r9', publicationId: 'p9' }));
            await edit(session, 4);
            await assertModel(env, session, [], ['edit-4']);
            await expect(session.flush()).resolves.toBeTruthy();
            await assertModel(env, session, ['edit-4'], []);
          }
        } finally { await session.dispose(); }
      }]);
    }
    scripts.push(['same-field overwrite needs explicit Keep consent', sameFieldConsent]);
    await allScripts(scripts);
  });

  test('retains a burst of ten mixed commands and drains them in order', async () => {
    const env = environment();
    const session = await env.mount();
    try {
      const docs = [];
      for (let i = 0; i < 10; i++) {
        docs.push(await edit(session, i));
        expect((await env.outboxes.list(scope))[0].intents).toHaveLength(i + 1);
      }
      env.send.mockImplementation(async () => {
        const i = env.send.mock.calls.length - 1;
        return env.accepted(docs[i] as any, { revisionId: `r${i + 1}`, publicationId: `p${i + 1}` });
      });
      await session.flush();
      expect(env.send.mock.calls.map(([request]) => request.label)).toEqual(docs.map((_, i) => `edit-${i}`));
      expect((await env.outboxes.list(scope))[0].intents).toHaveLength(0);
    } finally { await session.dispose(); }
  });

  test('a cut request and a lost reply survive reload at every queue boundary', async () => {
    const scripts: Array<[string, () => Promise<void>]> = [];
    for (const mode of ['cut request', 'lost reply']) for (const position of [0, 1, 2]) scripts.push([`${mode} at ${position + 1}`, async () => {
      const env = environment();
      const first = await env.mount();
      const docs = [];
      for (let i = 0; i < 3; i++) docs.push(await edit(first, i));
      const ledger = new Map<string, ReturnType<typeof env.accepted>>();
      let interrupted = false;
      env.send.mockImplementation(async (_request, key) => {
        const existing = ledger.get(key);
        const completed = Math.min(ledger.size, position);
        if (!interrupted) await assertModel(env, first, docs.slice(0, completed).map((_, n) => `edit-${n}`), docs.slice(completed).map((_, n) => `edit-${n + completed}`));
        if (existing) return existing; // Runtime deduplicates a reply lost after commit.
        const index = ledger.size;
        const result = env.accepted(docs[index] as any, { revisionId: `r${index + 1}`, publicationId: `p${index + 1}` });
        if (!interrupted && index === position) {
          interrupted = true;
          if (mode === 'lost reply') ledger.set(key, result);
          throw unavailable();
        }
        ledger.set(key, result);
        return result;
      });
      await expect(first.flush()).rejects.toThrow();
      const wire = structuredClone(env.send.mock.calls[position]);
      const [row] = await env.outboxes.list(scope);
      expect(row.intents).toHaveLength(3 - position);
      await assertModel(env, first, docs.slice(0, position).map((_, n) => `edit-${n}`), docs.slice(position).map((_, n) => `edit-${n + position}`));
      expect(ledger.size).toBe(position + (mode === 'lost reply' ? 1 : 0));
      await first.dispose();
      const reopened = await env.mount();
      try {
        await reopened.recover(row.ownerId);
        expect(env.send.mock.calls[position + 1]).toEqual(wire);
        expect(ledger.size).toBe(3);
        await assertModel(env, reopened, ['edit-0', 'edit-1', 'edit-2'], []);
        expect(reopened.getState().status).toBe('saved');
        expect((await env.outboxes.list(scope))[0].intents).toHaveLength(0);
      } finally { await reopened.dispose(); }
    }]);
    await allScripts(scripts);
  });

  test('reload at every append boundary preserves the authored prefix and later suffix', async () => {
    await allScripts([0, 1, 2, 3].map(boundary => [`reload after ${boundary} appends`, async () => {
      const env = environment();
      let session = await env.mount();
      const docs: any[] = [];
      try {
        await assertModel(env, session, [], []);
        for (let i = 0; i < boundary; i++) {
          docs.push(await edit(session, i));
          await assertModel(env, session, [], docs.map((_, n) => `edit-${n}`));
        }
        const owner = session.getState().ownerId;
        await session.dispose();
        session = await env.mount();
        if (boundary) {
          expect(session.getState().recoverableOwners).toContain(owner);
          const retained = (await env.outboxes.list(scope)).find(row => row.ownerId === owner);
          expect(retained?.intents.map(item => (item.payload as any).label)).toEqual(docs.map((_, n) => `edit-${n}`));
          env.send.mockImplementation(async request => {
            const index = Number(request.label!.split('-')[1]);
            return env.accepted(docs[index], { revisionId: `r${index + 1}`, publicationId: `p${index + 1}` });
          });
          await session.recover(owner!);
          await assertModel(env, session, docs.map((_, n) => `edit-${n}`), []);
        } else {
          expect(session.getState().status).toBe('saved');
          await assertModel(env, session, [], []);
        }
        for (let i = boundary; i < 3; i++) {
          docs.push(await edit(session, i));
          await assertModel(env, session, docs.slice(0, boundary).map((_, n) => `edit-${n}`),
            docs.slice(boundary).map((_, n) => `edit-${n + boundary}`));
        }
        env.send.mockImplementation(async request => {
          const index = Number(request.label!.split('-')[1]);
          return env.accepted(docs[index], { revisionId: `r${index + 1}`, publicationId: `p${index + 1}` });
        });
        await session.flush();
        await assertModel(env, session, ['edit-0', 'edit-1', 'edit-2'], []);
      } finally { await session.dispose(); }
    }]));
  });

  test('a second tab retains its own queued edit when the first is discarded', async () => {
    const env = environment();
    const a = await env.mount();
    const b = await env.mount();
    try {
      await edit(a, 1); await edit(b, 2);
      env.send.mockRejectedValueOnce(refused());
      await expect(a.flush()).rejects.toThrow();
      const bOwner = b.getState().ownerId;
      const before = (await env.outboxes.list(scope)).find(row => row.ownerId === bOwner);
      await a.discharge('latest');
      expect((await env.outboxes.list(scope)).find(row => row.ownerId === bOwner)).toEqual(before);
      expect(a.getState().status).toBe('saved');
    } finally { await a.dispose(); await b.dispose(); }
  });

  // P63-DS3-RETRY
  test('retries legacy authorization, 401 and head_busy without losing the request', async () => {
    await allScripts(['401', 'head_busy', 'Release 16 authorization'].map(name => [name, async () => {
      const env = environment();
      const first = await env.mount();
      const doc = await edit(first, 1);
      const suffix = await edit(first, 2);
      const error = name === 'head_busy'
        ? new ApiError(409, 'head_busy', 'head busy')
        : new ApiError(401, 'unauthorized', 'authentication required');
      env.send.mockRejectedValueOnce(error);
      await expect(first.flush()).rejects.toThrow();
      const [row] = await env.outboxes.list(scope);
      const wire = structuredClone(env.send.mock.calls[0]);
      await first.dispose();
      if (name === 'Release 16 authorization') {
        const legacy = release16RejectedAuthorizationFixture(row);
        expect(legacy).toMatchObject({ scope, ownerId: row.ownerId, generation: row.generation,
          intents: row.intents, pending: { intentId: row.intents[0].id, request: row.pending!.request,
            outcome: { kind: 'rejected', error: { kind: 'authorization' } } } });
        expect(legacy.intents).toHaveLength(2);
        await env.putRow(legacy);
        expect((await env.outboxes.list(scope)).find(item => item.ownerId === row.ownerId)).toEqual(legacy);
      }
      const reopened = await env.mount();
      try {
        env.send.mockImplementationOnce(async () => env.accepted(doc as any, { revisionId: 'r1', publicationId: 'p1' }))
          .mockImplementationOnce(async () => env.accepted(suffix as any, { revisionId: 'r2', publicationId: 'p2' }));
        await reopened.recover(row.ownerId);
        expect(env.send.mock.calls[1]).toEqual(wire);
        expect(env.send.mock.calls[2][0].label).toBe('edit-2');
        expect(reopened.getState().status).toBe('saved');
        expect((await env.outboxes.list(scope))[0].intents).toHaveLength(0);
      } finally { await reopened.dispose(); }
    }]));
  });

  test('accepts a legacy Runtime reply without an outcome', async () => {
    const env = environment();
    const session = await env.mount();
    try {
      const doc = await edit(session, 1);
      const reply = env.accepted(doc as any, { revisionId: 'r1', publicationId: 'p1' });
      delete (reply.response as any).outcome;
      env.send.mockResolvedValueOnce(reply);
      await session.flush();
      expect(session.getState().status).toBe('saved');
    } finally { await session.dispose(); }
  });

  test('retains and exports an invalid request and its authored suffix', async () => {
    const env = environment();
    const session = await env.mount();
    try {
      await edit(session, 1); await edit(session, 2);
      env.send.mockRejectedValueOnce(refused());
      await expect(session.flush()).rejects.toThrow();
      const [row] = await env.outboxes.list(scope);
      await expect(session.discharge('keep')).rejects.toThrow();
      const exported = await session.exportRejectedChange();
      expect(exported.rejected_request).toEqual(row.pending?.request);
      expect(exported.edits.map(item => item.id)).toEqual(row.intents.map(item => item.id));
      expect(env.send).toHaveBeenCalledTimes(1);
    } finally { await session.dispose(); }
  });


  test('an edit captured between acceptance and drain remains queued and saves', async () => {
    const env = environment();
    const session = await env.mount();
    let release!: () => void;
    const hold = new Promise<void>(resolve => { release = resolve; });
    try {
      const first = await edit(session, 1);
      env.send.mockImplementationOnce(async () => { await hold; return env.accepted(first as any, { revisionId: 'r1', publicationId: 'p1' }); });
      const flushing = session.flush();
      await vi.waitFor(() => expect(env.send).toHaveBeenCalledTimes(1));
      const second = await edit(session, 2);
      expect((await env.outboxes.list(scope))[0].intents).toHaveLength(2);
      env.send.mockImplementationOnce(async () => env.accepted(second as any, { revisionId: 'r2', publicationId: 'p2' }));
      release();
      await flushing;
      expect(env.send.mock.calls[1][0].base_revision_id).toBe('r1');
      expect(session.getState().status).toBe('saved');
    } finally { release(); await session.dispose(); }
  });

  // These two co-edit cases use scripted Runtime replies, not a live Agent.
  test('an accepted head retains a disjoint Agent commit while draining the suffix', async () => {
    const env = environment();
    const session = await env.mount();
    try {
      const first = await edit(session, 1);
      const second = await edit(session, 2);
      const agentHead = structuredClone(first) as any;
      agentHead.parent_revision.payload.agent_marker = 'disjoint agent commit';
      agentHead.parent_revision.content_digest = fixtureDigest(agentHead.parent_revision.payload);
      env.send.mockResolvedValueOnce(env.accepted(agentHead, { revisionId: 'agent-r1', publicationId: 'agent-p1' }));
      const final = structuredClone(second) as any;
      final.parent_revision.payload.agent_marker = 'disjoint agent commit';
      env.send.mockResolvedValueOnce(env.accepted(final, { revisionId: 'r2', publicationId: 'p2' }));
      await session.flush();
      expect(env.send.mock.calls[1][0].base_revision_id).toBe('agent-r1');
      expect((session.getDocument() as any).parent_revision.payload.agent_marker).toBe('disjoint agent commit');
      expect(session.getState().status).toBe('saved');
    } finally { await session.dispose(); }
  });

  test('a clashing Agent commit parks the original request and suffix without replay', async () => {
    const env = environment();
    const session = await env.mount();
    try {
      await edit(session, 2); await edit(session, 4);
      const originalLabel = (env.pair.document.parent_revision.payload as any).tracks[0].label;
      // The scripted Runtime observes an Agent commit on the same field before
      // it validates the stale local request. It returns moved on guard mismatch.
      const agentDocument = structuredClone(env.pair.document) as any;
      agentDocument.parent_revision.payload.config.tracks[0].label = 'Agent label';
      agentDocument.parent_revision.payload.tracks[0].label = 'Agent label';
      const agent = env.accepted(agentDocument, { revisionId: 'agent-r1', publicationId: 'agent-p1' });
      const agentValue = (agent.canonicalDocument.parent_revision.payload as any).tracks[0].label;
      let observedRequest: any;
      let observedKey = '';
      env.send.mockImplementationOnce(async (request, key) => {
        observedRequest = structuredClone(request);
        observedKey = key;
        const expected = (request.commands[0].expect as any)['parent/track:V1::label'];
        if (expected?.value !== agentValue) throw moved();
        return agent;
      });
      await expect(session.flush()).rejects.toThrow();
      const guard = observedRequest.commands[0].expect['parent/track:V1::label'];
      expect(guard).toEqual({ state: 'present', value: originalLabel });
      expect(guard.value).not.toBe(agentValue);
      expect(agentValue).toBe('Agent label');
      const [row] = await env.outboxes.list(scope);
      expect(row.intents.map(item => (item.payload as any).label)).toEqual(['edit-2', 'edit-4']);
      expect(row.pending?.outcome).toMatchObject({ kind: 'rejected', error: { kind: 'conflict' } });
      expect(row.pending?.request.key).toBe(observedKey);
      expect(JSON.parse(row.pending!.request.body)).toEqual(observedRequest);
      // No resend or overwrite occurs before an explicit creator choice.
      expect(env.send).toHaveBeenCalledTimes(1);
      expect((await env.outboxes.list(scope))[0]).toEqual(row);
    } finally { await session.dispose(); }
  });

  test('Keep rebases a disjoint stale request with its original guards', async () => {
    const env = environment();
    const agentDocument = structuredClone(env.pair.document) as any;
    agentDocument.parent_revision.payload.agent_marker = 'disjoint';
    const latest = env.accepted(agentDocument, { revisionId: 'agent-r1', publicationId: 'agent-p1' });
    const session = await createLocalSaveSession({ scope, initial: env.initial, document: toOutboxJson(env.initial.canonicalDocument),
      outboxes: env.outboxes, send: env.send, loadLatest: async () => ({ head: latest.accepted, canonicalDocument: latest.canonicalDocument }),
      prepareDisplay: env.prepareDisplay, changed: () => {} });
    try {
      const document = await edit(session, 2);
      env.send.mockRejectedValueOnce(new ApiError(409, 'conflict', 'stale', '', { reason: 'stale_head' }));
      await expect(session.flush()).rejects.toThrow();
      const merged = structuredClone(document) as any;
      merged.parent_revision.payload.agent_marker = 'disjoint';
      env.send.mockImplementationOnce(async request => {
        expect(request.commands[0].expect).toEqual({ 'parent/track:V1::label': { state: 'present', value: (env.pair.document.parent_revision.payload as any).tracks[0].label } });
        return env.accepted(merged, { revisionId: 'r2', publicationId: 'p2' });
      });
      await session.discharge('keep');
      expect(env.send.mock.calls[1][0].base_revision_id).toBe('agent-r1');
      expect(env.send.mock.calls[1][0].commands).toEqual(env.send.mock.calls[0][0].commands);
      expect(session.getState().status).toBe('saved');
      expect((session.getDocument() as any).parent_revision.payload.agent_marker).toBe('disjoint');
    } finally { await session.dispose(); }
  });

  // P63-CC19-CEILING: the incident's 1.90 MB delete is measured before anything durable or on the wire.
  test('refuses the incident 1.90 MB delete at creation: nothing queued, nothing sent, no false save', async () => {
    const env = environment();
    const session = await env.mount();
    try {
      const before = session.getDocument();
      const incident = buildIncidentDeletePayload(buildIncidentScene()) as {
        commands: NonNullable<LocalSave['commands']>;
        steps: [{ patch: NonNullable<CommitRequest['steps']>[number]['patch'] }];
      };
      await expect(session.append({ before, after: before, label: 'Delete the parent clip',
        commands: incident.commands,
        steps: [{ id: 'incident-delete-step', label: 'Delete the parent clip', intent: 'Delete the parent clip',
          tags: [], command_ordinals: [0], patch: incident.steps[0].patch }] })).rejects.toThrow('too large');
      expect(env.send).not.toHaveBeenCalled();
      const [row] = await env.outboxes.list(scope);
      expect(row.intents).toEqual([]);
      expect(row.accepted).toBeUndefined();
      expect(session.getState()).toMatchObject({ status: 'error',
        error: { kind: 'too_large', details: { limit_bytes: TIMELINE_BODY_BYTES } } });
      // The one way out is the person's own discard, and nothing was queued behind the refusal.
      await expect(session.discharge('keep')).rejects.toThrow('Reload the saved timeline');
      await session.discharge('latest');
      expect(session.getState().status).toBe('saved');
      expect(env.send).not.toHaveBeenCalled();
    } finally { await session.dispose(); }
  });

  test('reads a published refusal out of a proxy reply, and leaves every other failure unknown', () => {
    // The Runtime's own ceiling, as CC-21's two hops must carry it through unchanged.
    expect(decodeCommitOutcome({ http_status: 413, code: 'too_large', message: 'This change is too large to save.',
      details: { reason: 'too_large', limit_bytes: TIMELINE_BODY_BYTES } })).toBe('refused');
    expect(classifyRuntimeCommitFailure(new ApiError(413, 'http_error', 'HTTP 413'))).toBe('too_large');
    // A 413 the transport mangled into a 500 (the incident's EPIPE in the Vite proxy) publishes no
    // outcome, and a lost reply publishes nothing at all: both stay unavailable, never refused.
    expect(decodeCommitOutcome(new ApiError(500, 'proxy_error', 'EPIPE'))).toBe('unavailable');
    expect(decodeCommitOutcome(new TypeError('Failed to fetch'))).toBe('unavailable');
    expect(classifyRuntimeCommitFailure(new ApiError(500, 'proxy_error', 'EPIPE'))).toBe('unknown');
  });

  test('bounds an unknown flight\'s automatic retries and resumes it only on the person\'s own resume', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const env = environment();
      const session = await env.mount();
      try {
        const first = await edit(session, 1);
        const second = await edit(session, 2);
        env.send.mockRejectedValue(unavailable());
        await session.flush().catch(() => {});
        // Twelve virtual hours: the automatic budget is spent and the flight is still unknown.
        for (let round = 0; round < 12; round += 1) await vi.advanceTimersByTimeAsync(3_600_000);
        expect(env.send).toHaveBeenCalledTimes(6);
        expect(session.getState().status).toBe('retry');
        await assertModel(env, session, [], ['edit-1', 'edit-2']);
        // Only the person's own resume sends these exact requests again.
        env.send.mockResolvedValueOnce(env.accepted(first, { revisionId: 'r1', publicationId: 'p1' }))
          .mockResolvedValueOnce(env.accepted(second, { revisionId: 'r2', publicationId: 'p2' }));
        await session.discharge('keep');
        expect(env.send).toHaveBeenCalledTimes(8);
        expect(session.getState().status).toBe('saved');
        await assertModel(env, session, ['edit-1', 'edit-2'], []);
      } finally { await session.dispose(); }
    } finally { vi.useRealTimers(); }
  });
});
