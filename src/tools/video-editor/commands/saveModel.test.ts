import { describe, expect, test, vi } from 'vitest';
import { ApiError } from '@/integrations/runtime/generated.ts';
import { toOutboxJson } from './commitOutbox.ts';
import { createLocalSaveSession, type LocalSaveSession } from './localSaveSession.ts';
import { fixtureDigest } from '@/integrations/runtime/__tests__/timelineCommitFixture.ts';
import { environment, scope } from './__tests__/localSaveSessionEnvironment.ts';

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
            expect((await env.outboxes.list(scope))[0].intents).toHaveLength(i + 1);
          }
          env.send.mockImplementation(async () => {
            const index = env.send.mock.calls.length - 1;
            if (index === position && outcome !== 'accepted') throw ({ moved, refused, unavailable }[outcome])();
            return env.accepted(documents[index] as any, { revisionId: `r${index + 1}`, publicationId: `p${index + 1}` });
          });
          await session.flush().catch(() => {});
          const row = (await env.outboxes.list(scope))[0];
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
          if (outcome === 'moved' || outcome === 'refused') {
            expect(env.send).toHaveBeenCalledTimes(position + 1);
            await session.discharge('latest');
            expect(session.getState().status).toBe('saved');
            env.send.mockImplementation(async () => env.accepted(session.getDocument() as any, { revisionId: 'r9', publicationId: 'p9' }));
            await edit(session, 4);
            await expect(session.flush()).resolves.toBeTruthy();
          }
        } finally { await session.dispose(); }
      }]);
    }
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
      await first.dispose();
      const reopened = await env.mount();
      try {
        await reopened.recover(row.ownerId);
        expect(env.send.mock.calls[position + 1]).toEqual(wire);
        expect(ledger.size).toBe(3);
        expect(reopened.getState().status).toBe('saved');
        expect((await env.outboxes.list(scope))[0].intents).toHaveLength(0);
      } finally { await reopened.dispose(); }
    }]);
    await allScripts(scripts);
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
  test.fails('retries legacy authorization, 401 and head_busy without losing the request', async () => {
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
        // A Release 16 owner row already persisted as permanently rejected.
        const legacy = structuredClone(row);
        legacy.pending!.outcome = { kind: 'rejected', error: { kind: 'authorization', message: 'Sign in again' } };
        await env.putRow(legacy);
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
      await edit(session, 1); await edit(session, 2);
      env.send.mockRejectedValueOnce(moved());
      await expect(session.flush()).rejects.toThrow();
      const [row] = await env.outboxes.list(scope);
      expect(row.intents).toHaveLength(2);
      expect(row.pending?.outcome).toMatchObject({ kind: 'rejected', error: { kind: 'conflict' } });
      await session.discharge('keep');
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

});
