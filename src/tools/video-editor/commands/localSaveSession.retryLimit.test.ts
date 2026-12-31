import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeIndexedDB } from 'fake-indexeddb';
import { ApiError } from '@/integrations/runtime/generated.ts';
import type { CanonicalDocument } from '@/integrations/runtime/generated.ts';
import { createCommitOutbox, toOutboxJson } from './commitOutbox.ts';
import { createLocalSaveSession, NEEDS_ATTENTION_COPY, type LocalSaveSession } from './localSaveSession.ts';
import { environment, h0, scope } from './__tests__/localSaveSessionEnvironment.ts';
import { saveBarInput } from '../hooks/saveBar.ts';

const h1 = { revisionId: 'r1', publicationId: 'p1' };
const h2 = { revisionId: 'r2', publicationId: 'p2' };
const HOUR = 3_600_000;
const unavailable = () => new ApiError(503, 'http_error', 'HTTP 503');

function renamed(base: CanonicalDocument, label: string): CanonicalDocument {
  const next = structuredClone(base);
  const payload = next.parent_revision.payload as { config: { tracks: Array<{ label: string }> }; tracks: Array<{ label: string }> };
  payload.config.tracks[0].label = label;
  payload.tracks[0].label = label;
  return next;
}
type Env = ReturnType<typeof environment>;
const appendAfter = (env: Env, session: LocalSaveSession, label: string) => session.appendDocument({ before: env.pair.after,
  after: renamed(env.pair.after, label), label, step: { id: `${label}-step`, label, intent: label, tags: [] },
  roots: [{ ref: 'parent', revisionId: h0.revisionId, contentDigest: env.pair.document.parent_revision.content_digest }] });
const bar = (session: LocalSaveSession) => saveBarInput({ local: session.getState(), recoveryDraft: null, conflictExhausted: false,
  schemaIncompatible: false, watchdogTripped: false, saveError: null, bootstrapFailed: false });

/** Every automatic retry of one unconfirmed save is spent. */
async function exhausted() {
  const env = environment();
  env.send.mockRejectedValue(unavailable());
  const session = await env.mount();
  await env.append(session);
  await expect(session.flush()).rejects.toThrow('unacknowledged');
  const [first] = await env.outboxes.list(scope);
  await vi.advanceTimersByTimeAsync(HOUR);
  return { env, session, first };
}

describe('a save the Runtime never confirms', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('stops retrying by itself, keeps the exact request, and says it is unconfirmed rather than saved or refused', async () => {
    const { env, session, first } = await exhausted();
    expect(env.send).toHaveBeenCalledTimes(9);
    await vi.advanceTimersByTimeAsync(24 * HOUR);
    expect(env.send).toHaveBeenCalledTimes(9);
    expect(new Set(env.send.mock.calls.map(([body, key]) => JSON.stringify([body, key]))).size).toBe(1);

    expect(session.getState()).toMatchObject({ status: 'retry', needsAttention: true, error: { kind: 'unknown', message: NEEDS_ATTENTION_COPY } });
    expect(bar(session)).toEqual({ kind: 'waiting', headline: NEEDS_ATTENTION_COPY, action: 'local' });
    const [kept] = await env.outboxes.list(scope);
    expect(kept.pending?.request).toEqual(first.pending?.request);
    expect(kept.pending?.outcome?.kind).toBe('retry');
    expect(kept.intents).toEqual(first.intents);
    await expect(session.exportRejectedChange()).rejects.toThrow('no permanently rejected change');
    await session.dispose();
  });

  it('finishes on Try again when the acknowledgement was only lost: same key, then the queued suffix on the accepted head', async () => {
    const { env, session, first } = await exhausted();
    await appendAfter(env, session, 'Queued');
    env.send.mockReset();
    env.send.mockResolvedValueOnce(env.accepted(env.pair.after, h1)).mockResolvedValueOnce(env.accepted(renamed(env.pair.after, 'Queued'), h2));
    await session.discharge('keep');
    expect(session.getState()).toEqual(expect.objectContaining({ status: 'saved' }));
    expect(session.getState().needsAttention).toBeUndefined();
    expect(env.send).toHaveBeenCalledTimes(2);
    expect(JSON.stringify(env.send.mock.calls[0][0])).toBe(first.pending!.request.body);
    expect(env.send.mock.calls[0][1]).toBe(first.pending!.request.key);
    expect(env.send.mock.calls[1][0]).toMatchObject({ base_revision_id: 'r1', base_publication_id: 'p1' });
    await session.dispose();
  });

  it('asks once per new edit while it needs attention, never by itself, and Try again starts a fresh set of retries', async () => {
    const { env, session } = await exhausted();
    await appendAfter(env, session, 'Queued');
    await expect(session.flush()).rejects.toThrow('unacknowledged');
    await vi.advanceTimersByTimeAsync(HOUR);
    expect(env.send).toHaveBeenCalledTimes(10);
    expect(session.getState().needsAttention).toBe(true);
    expect((await env.outboxes.list(scope))[0].intents).toHaveLength(2);

    await session.discharge('keep');
    expect(session.getState()).toMatchObject({ status: 'retry' });
    expect(session.getState().needsAttention).toBeUndefined();
    await vi.advanceTimersByTimeAsync(HOUR);
    expect(env.send).toHaveBeenCalledTimes(19);
    expect(session.getState().needsAttention).toBe(true);
    await session.dispose();
  });

  it('a definite answer after the limit is still that answer', async () => {
    const { env, session } = await exhausted();
    env.send.mockRejectedValueOnce(new ApiError(422, 'invalid', 'Invalid label'));
    await session.discharge('keep').catch(() => {});
    expect(session.getState()).toMatchObject({ status: 'error', error: { kind: 'validation' } });
    expect(session.getState().needsAttention).toBeUndefined();
    await session.dispose();
  });

  it('can be recovered with the same request after a reload', async () => {
    const { env, session, first } = await exhausted();
    await session.dispose();
    const reopened = await env.mount();
    expect(reopened.getState()).toMatchObject({ status: 'recovery', recoverableOwners: [first.ownerId] });
    env.send.mockReset();
    env.send.mockResolvedValueOnce(env.accepted(env.pair.after, h1));
    await reopened.recover(first.ownerId);
    expect(env.send.mock.calls[0][1]).toBe(first.pending!.request.key);
    expect(reopened.getState().status).toBe('saved');
    await reopened.dispose();
  });

  it('a tab whose claim was taken over neither retries nor lets its late reply consume the new owner’s work', async () => {
    const env = environment();
    // Two tabs whose browser gives no exclusive lock: only the claim generation separates them.
    const outboxes = createCommitOutbox({ indexedDB: createFakeIndexedDB(), exclusiveLock: async (_name, work) => work() });
    const mount = (send: typeof env.send) => createLocalSaveSession({ scope, initial: env.initial, document: toOutboxJson(env.pair.document),
      outboxes, send, loadLatest: async () => env.initial, prepareDisplay: env.prepareDisplay, changed: () => {} });
    let reply!: (value: Awaited<ReturnType<typeof env.send>>) => void;
    env.send.mockImplementationOnce(() => new Promise((resolve) => { reply = resolve; }));
    const stale = await mount(env.send);
    await env.append(stale);
    const flushing = stale.flush().catch((error: unknown) => error);
    await vi.waitFor(() => expect(env.send).toHaveBeenCalledTimes(1));

    const current = vi.fn<typeof env.send>().mockRejectedValue(unavailable());
    const owner = await mount(current as typeof env.send);
    await owner.recover(owner.getState().recoverableOwners[0]);
    const before = await outboxes.list(scope);
    reply(env.accepted(env.pair.after, h1));
    expect(await flushing).toMatchObject({ message: 'Stale outbox claim' });
    expect(await outboxes.list(scope)).toEqual(before);
    expect(stale.getState()).toMatchObject({ status: 'error' });
    await vi.advanceTimersByTimeAsync(HOUR);
    expect(env.send).toHaveBeenCalledTimes(1);
    expect(owner.getState().needsAttention).toBe(true);
    await owner.dispose();
    await stale.dispose().catch(() => {});
  });
});
