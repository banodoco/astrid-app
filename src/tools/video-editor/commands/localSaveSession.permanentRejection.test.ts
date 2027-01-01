import { describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/integrations/runtime/generated.ts';
import type { CanonicalDocument } from '@/integrations/runtime/generated.ts';
import type { CommitRequest } from '@/integrations/runtime/timeline-commit-types.ts';
import { decodeCommitOutcome, TIMELINE_BODY_BYTES } from '@/integrations/runtime/client.ts';
import { environment, h0, scope } from './__tests__/localSaveSessionEnvironment.ts';
import { requestBodyBytes, toOutboxJson, type OutboxRecord } from './commitOutbox.ts';
import type { LocalSave } from './localSaveSession.ts';
import { buildIncidentDeletePayload, buildIncidentFlightRequest, buildIncidentScene } from './__fixtures__/incidentRegressionFixture.ts';

// A second, independent edit on top of the canonical head (label only).
function laterDocument(base: CanonicalDocument, label: string): CanonicalDocument {
  const next = structuredClone(base);
  const payload = next.parent_revision.payload as { config: { tracks: Array<{ label: string }> }; tracks: Array<{ label: string }> };
  payload.config.tracks[0].label = label;
  payload.tracks[0].label = label;
  return next;
}

describe('local save permanent rejections', () => {
  it('retains a 413 change, explains the refusal, and permits a next save only after explicit discard', async () => {
    const env = environment();
    const session = await env.mount();
    await env.append(session);
    env.send.mockRejectedValueOnce(new ApiError(413, 'http_error', 'HTTP 413'));
    const later = laterDocument(env.pair.document, 'Later');
    env.send.mockImplementation(async () => env.accepted(later, { revisionId: 'r1', publicationId: 'p1' }));

    await expect(session.flush()).rejects.toThrow('draft retained');
    expect(env.send).toHaveBeenCalledTimes(1);
    expect(session.getState()).toMatchObject({ status: 'error',
      error: { kind: 'too_large', message: expect.stringContaining('This change is too large to save.') } });
    expect(session.getDocument()).toEqual(JSON.parse(JSON.stringify(env.pair.after)));
    expect((await env.outboxes.list({ realmId: 'realm', actorId: 'actor', projectId: 'project-commit', timelineId: 'timeline-commit' }))[0].intents).toHaveLength(1);
    // The creator must choose to discard before a different change can save.
    await session.discharge('latest');
    expect(session.getDocument()).toEqual(JSON.parse(JSON.stringify(env.pair.document)));

    await session.appendDocument({ before: env.pair.document, after: later, label: 'Later',
      roots: [{ ref: 'parent', revisionId: h0.revisionId, contentDigest: env.pair.document.parent_revision.content_digest }],
      step: { id: 'later-step', label: 'Later', intent: 'Update later label', tags: [] } } as Parameters<typeof session.appendDocument>[0]);
    await expect(session.flush()).resolves.toMatchObject({ head: { revisionId: 'r1' } });
    expect(env.send).toHaveBeenCalledTimes(2);
    expect(session.getState().notice).toBeUndefined();
    expect(session.getState().status).toBe('saved');
  });

  it('reports the limit when the 413 body carries one', async () => {
    const env = environment();
    const session = await env.mount();
    await env.append(session);
    env.send.mockRejectedValueOnce(new ApiError(413, 'http_error', 'HTTP 413', '', { max_bytes: 1024 }));
    await expect(session.flush()).rejects.toThrow('draft retained');
    expect(session.getState().error).toMatchObject({ kind: 'too_large',
      message: expect.stringContaining('The limit is 1024 bytes.') });
  });

  it.each([404, 405])('keeps a %s retained and blocked with the unsupported-version reason', async (status) => {
    const env = environment();
    const session = await env.mount();
    await env.append(session);
    env.send.mockRejectedValueOnce(new ApiError(status, 'http_error', `HTTP ${status}`));
    await expect(session.flush()).rejects.toThrow('draft retained');
    expect(env.send).toHaveBeenCalledTimes(1);
    expect(session.getState()).toMatchObject({ status: 'error',
      error: { kind: 'unsupported_route', message: expect.stringContaining('does not support this save') } });
  });

  it.each([401, 403])('retries HTTP %s with the original request and idempotency key', async (status) => {
    const env = environment();
    const session = await env.mount();
    try {
      await env.append(session);
      env.send.mockRejectedValueOnce(new ApiError(status, 'http_error', `HTTP ${status}`));
      await expect(session.flush()).rejects.toThrow('remain unacknowledged');
      expect(session.getState().status).toBe('retry');
      const [retained] = await env.outboxes.list(scope);
      expect(retained.pending?.outcome?.kind).toBe('retry');
      expect(retained.intents).toHaveLength(1);
      expect(retained.intents[0].conflict).toBeUndefined();
      const request = retained.pending!.request;
      expect(env.send.mock.calls[0]).toEqual([JSON.parse(request.body), request.key]);
      env.send.mockResolvedValueOnce(env.accepted(env.pair.after, { revisionId: 'r1', publicationId: 'p1' }));
      await expect(session.flush()).resolves.toMatchObject({ head: { revisionId: 'r1', publicationId: 'p1' } });
      expect(env.send.mock.calls).toEqual([[JSON.parse(request.body), request.key], [JSON.parse(request.body), request.key]]);
      expect(session.getState().status).toBe('saved');
      const [settled] = await env.outboxes.list(scope);
      expect(settled.intents).toHaveLength(0);
      expect(settled.pending).toBeUndefined();
      expect(settled.accepted?.intentId).toBe(retained.intents[0].id);
    } finally { await session.dispose(); }
  });

  it.each([false, true])('recovers the exact legacy authorization request and suffix (propagated conflict: %s)', async (propagated) => {
    const env = environment();
    const first = await env.mount();
    const suffix = laterDocument(env.pair.after, 'Suffix');
    let original!: OutboxRecord;
    try {
      await env.append(first);
      await first.appendDocument({ before: env.pair.after, after: suffix, label: 'Suffix',
        roots: [{ ref: 'parent', revisionId: h0.revisionId, contentDigest: env.pair.document.parent_revision.content_digest }],
        step: { id: 'suffix-step', label: 'Suffix', intent: 'Update suffix', tags: [] } });
      env.send.mockRejectedValueOnce(new ApiError(401, 'unauthorized', 'Sign in again'));
      await expect(first.flush()).rejects.toThrow('remain unacknowledged');
      [original] = await env.outboxes.list(scope);
    } finally { await first.dispose(); }
    const request = original.pending!.request;
    const error = { kind: 'authorization', message: 'Sign in again' };
    const legacy: OutboxRecord = { ...original,
      intents: original.intents.map(intent => ({ ...intent, ...(propagated ? { conflict: error } : {}) })),
      pending: { ...original.pending!, outcome: { kind: 'rejected', error } } };
    expect(legacy.intents).toHaveLength(2);
    await env.putRow(legacy);
    const reopened = await env.mount();
    try {
      env.send.mockResolvedValueOnce(env.accepted(env.pair.after, { revisionId: 'r1', publicationId: 'p1' }))
        .mockResolvedValueOnce(env.accepted(suffix, { revisionId: 'r2', publicationId: 'p2' }));
      await reopened.recover(legacy.ownerId);
      expect(env.send).toHaveBeenCalledTimes(3);
      expect(env.send.mock.calls[1]).toEqual([JSON.parse(request.body), request.key]);
      expect(env.send.mock.calls[2][0]).toMatchObject({ base_revision_id: 'r1', base_publication_id: 'p1', label: 'Suffix' });
      expect(env.send.mock.calls[2][1]).not.toBe(request.key);
      expect(reopened.getState().status).toBe('saved');
      const [settled] = await env.outboxes.list(scope);
      expect(settled.intents).toHaveLength(0);
      expect(settled.pending).toBeUndefined();
      expect(settled.accepted?.intentId).toBe(legacy.intents[1].id);
      await reopened.flush();
      expect(env.send).toHaveBeenCalledTimes(3);
    } finally { await reopened.dispose(); }
  });

  it.each([
    ['429', new ApiError(429, 'http_error', 'HTTP 429')],
    ['408', new ApiError(408, 'http_error', 'HTTP 408')],
    ['503', new ApiError(503, 'http_error', 'HTTP 503')],
    ['network', new TypeError('Failed to fetch')],
  ])('keeps %s retryable', async (_label, failure) => {
    const env = environment();
    const session = await env.mount();
    await env.append(session);
    env.send.mockRejectedValueOnce(failure);
    await expect(session.flush()).rejects.toThrow('remain unacknowledged');
    expect(session.getState().status).toBe('retry');
    expect(env.send).toHaveBeenCalledTimes(1);
  });
  it('refuses the incident 1.90 MB delete where it is created: zero requests, nothing stored', async () => {
    const env = environment();
    const session = await env.mount();
    try {
      const before = session.getDocument();
      const incident = buildIncidentDeletePayload(buildIncidentScene()) as {
        commands: NonNullable<LocalSave['commands']>;
        steps: [{ patch: NonNullable<CommitRequest['steps']>[number]['patch'] }];
      };
      const save: LocalSave = { before, after: before, label: 'Delete the parent clip',
        commands: incident.commands,
        steps: [{ id: 'incident-delete-step', label: 'Delete the parent clip', intent: 'Delete the parent clip',
          tags: [], command_ordinals: [0], patch: incident.steps[0].patch }] };
      await expect(session.append(save)).rejects.toThrow('too large');
      expect(env.send).not.toHaveBeenCalled();
      expect((await env.outboxes.list(scope)).flatMap((row) => row.intents)).toEqual([]);
      expect(session.getState()).toMatchObject({ status: 'error',
        error: { kind: 'too_large', code: 'too_large',
          message: expect.stringContaining(`The limit is ${TIMELINE_BODY_BYTES} bytes.`) } });
      const details = (session.getState().error as { details?: { size_bytes?: number } }).details;
      expect(details?.size_bytes).toBeGreaterThan(1_800_000);
      // One way out: the refusal cannot be sent again, so the saved timeline is what reloads.
      await expect(session.discharge('keep')).rejects.toThrow('Reload the saved timeline');
      expect(env.send).not.toHaveBeenCalled();
      await session.discharge('latest');
      expect(session.getState().status).toBe('saved');
    } finally { await session.dispose(); }
  });

  it('refuses an already-stored oversize flight when it is loaded across a reload, instead of retrying it', async () => {
    const env = environment();
    const first = await env.mount();
    let stored!: OutboxRecord;
    try {
      await env.append(first);
      [stored] = await env.outboxes.list(scope);
    } finally { await first.dispose(); }
    // The row an older build left behind: the same intent carrying the incident's 949 KB row twice,
    // with a stored request that was never settled.
    const flight: OutboxRecord = { ...stored,
      intents: [{ ...stored.intents[0],
        payload: toOutboxJson({ ...stored.intents[0].payload as Record<string, never>,
          ...buildIncidentDeletePayload(buildIncidentScene()) as Record<string, never> }) }],
      pending: { intentId: stored.intents[0].id, request: buildIncidentFlightRequest() } };
    expect(requestBodyBytes(flight.pending!.request.body)).toBeGreaterThan(TIMELINE_BODY_BYTES);
    await env.putRow(flight);
    const reopened = await env.mount();
    try {
      expect(reopened.getState().recoverableOwners).toContain(flight.ownerId);
      await reopened.recover(flight.ownerId);
      expect(env.send).not.toHaveBeenCalled();
      expect(reopened.getState()).toMatchObject({ status: 'error',
        error: { kind: 'too_large', message: expect.stringContaining('This change is too large to save.') } });
      const [settled] = await env.outboxes.list(scope);
      expect(settled.intents).toHaveLength(1);
      expect(settled.pending).toMatchObject({ intentId: stored.intents[0].id,
        outcome: { kind: 'rejected', error: { kind: 'too_large' } } });
    } finally { await reopened.dispose(); }
  });

  it('keeps an unknown flight unavailable through its automatic retries, and never refuses it by expiry', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      const env = environment();
      const session = await env.mount();
      try {
        await env.append(session);
        // The incident's transport: the request left, its reply never came back.
        const lost = new TypeError('Failed to fetch');
        expect(decodeCommitOutcome(lost)).toBe('unavailable');
        env.send.mockRejectedValue(lost);
        await expect(session.flush()).rejects.toThrow('remain unacknowledged');
        expect(session.getState().status).toBe('retry');
        // Far past every automatic wait: the retries stop and the flight is still unknown.
        for (let round = 0; round < 12; round += 1) await vi.advanceTimersByTimeAsync(120_000);
        expect(env.send).toHaveBeenCalledTimes(6);
        expect(session.getState()).toMatchObject({ status: 'retry',
          error: { kind: 'unknown', message: 'Failed to fetch' } });
        const [retained] = await env.outboxes.list(scope);
        expect(retained.pending!.outcome).toMatchObject({ kind: 'retry' });
        expect(retained.intents).toHaveLength(1);
        // Only the person's own resume sends this exact request again, with a fresh budget.
        env.send.mockResolvedValue(env.accepted(env.pair.after, { revisionId: 'r1', publicationId: 'p1' }));
        await session.discharge('keep');
        expect(env.send).toHaveBeenCalledTimes(7);
        expect(session.getState().status).toBe('saved');
      } finally { await session.dispose(); }
    } finally { vi.useRealTimers(); }
  });
});
