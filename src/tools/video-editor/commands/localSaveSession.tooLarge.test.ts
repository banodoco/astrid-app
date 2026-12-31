import { describe, expect, it } from 'vitest';
import { ApiError } from '@/integrations/runtime/generated.ts';
import { TIMELINE_BODY_BYTES } from '@/integrations/runtime/client.ts';
import type { CommitRequest } from '@/integrations/runtime/timeline-commit-types.ts';
import { toOutboxJson, type OutboxJson } from './commitOutbox.ts';
import { LocalSaveDeclined, type LocalSaveSession } from './localSaveSession.ts';
import { environment, h0, scope } from './__tests__/localSaveSessionEnvironment.ts';

const h1 = { revisionId: 'r1', publicationId: 'p1' };
const h2 = { revisionId: 'r2', publicationId: 'p2' };
const bytes = (request: CommitRequest) => new TextEncoder().encode(JSON.stringify(request)).byteLength;

type Env = ReturnType<typeof environment>;
/** The native label edit, its request padded through the free-text rationale. */
const padded = (env: Env, rationale: string) => ({ before: toOutboxJson(env.pair.document), after: toOutboxJson(env.pair.after),
  label: 'Native label', rationale, commands: [{ schema_version: 1 as const, op: 'track.set', version: '1' as const, select: 'parent/track:V1',
    args: { label: 'Native label' } }] as CommitRequest['commands'] });

/** How many bytes of rationale fill the request to exactly the limit. */
async function room(): Promise<number> {
  const env = environment();
  env.send.mockResolvedValue(env.accepted(env.pair.after, h1));
  const session = await env.mount();
  await session.append(padded(env, ''));
  await session.flush();
  await session.dispose();
  return TIMELINE_BODY_BYTES - bytes(env.send.mock.calls[0][0]);
}

/** `count` bytes of text, spelled so its UTF-16 length, its JSON escapes and its UTF-8 size all differ. */
const fillers: Record<string, (count: number) => string> = {
  ascii: (count) => 'x'.repeat(count),
  'three-byte and astral characters': (count) => '漢😀'.repeat(Math.floor(count / 7)) + 'x'.repeat(count % 7),
  'escaped quotes, newlines and lone surrogates': (count) => '"\n\ud800'.repeat(Math.floor(count / 10)) + 'x'.repeat(count % 10),
};

const stored = async (env: Env) => (await env.outboxes.list(scope)).flatMap((owner) => owner.intents);

describe('a save measured against the Runtime body limit before it is queued', () => {
  it.each(Object.keys(fillers))('admits one byte below and exactly at the limit and declines one byte above it: %s', async (name) => {
    const free = await room();
    for (const [size, admitted] of [[free - 1, true], [free, true], [free + 1, false]] as const) {
      const env = environment();
      env.send.mockResolvedValue(env.accepted(env.pair.after, h1));
      const session = await env.mount();
      if (admitted) {
        await session.append(padded(env, fillers[name](size)));
        await session.flush();
        expect(bytes(env.send.mock.calls[0][0])).toBe(TIMELINE_BODY_BYTES - free + size);
      } else {
        expect(() => session.append(padded(env, fillers[name](size)))).toThrow(LocalSaveDeclined);
        expect(() => session.append(padded(env, fillers[name](size))))
          .toThrow(`This change is too large to save. The limit is ${TIMELINE_BODY_BYTES} bytes and it needs ${TIMELINE_BODY_BYTES + 1}.`);
        expect(env.send).not.toHaveBeenCalled();
      }
      await session.dispose();
    }
  });

  it('leaves nothing behind: earlier queued work and the next edit still save', async () => {
    const env = environment();
    const session = await env.mount();
    expect(() => session.append(padded(env, 'x'.repeat(TIMELINE_BODY_BYTES)))).toThrow('too large to save');
    expect(await stored(env)).toEqual([]);
    expect(session.getState().status).toBe('saved');
    expect(session.getDocument()).toEqual(toOutboxJson(env.pair.document));
    env.send.mockResolvedValue(env.accepted(env.pair.after, h1));
    await env.append(session);
    await expect(session.flush()).resolves.toMatchObject({ head: h1 });
    await session.dispose();
  });
});

describe('a request an earlier build already stored', () => {
  /** A row this build would have declined, as an older one left it. */
  async function oversizedRow(env: Env, sent: boolean) {
    const payload = toOutboxJson({ ...padded(env, 'x'.repeat(TIMELINE_BODY_BYTES)), kind: 'local-save', displayBasis: env.initial });
    let request: { body: string; key: string } | undefined;
    await env.outboxes.create(scope, async (box) => {
      await box.append(payload, { head: h0 });
      if (!sent) return;
      const record = await box.dispatch((intent) => ({ method: 'POST',
        path: `/v1/projects/${scope.projectId}/timelines/${scope.timelineId}/commit`,
        body: { rationale: (intent.payload as { rationale: string }).rationale } as OutboxJson }),
      async () => ({ kind: 'retry', error: { reason: 'transport_error' } }));
      request = record.pending!.request;
    });
    return request;
  }
  const reopen = async (env: Env): Promise<LocalSaveSession> => {
    const session = await env.mount();
    await session.recover(session.getState().recoverableOwners[0]).catch(() => {});
    return session;
  };

  it('is refused as too large without a send when it was never sent, and Discard frees the timeline', async () => {
    const env = environment();
    await oversizedRow(env, false);
    const session = await reopen(env);
    expect(env.send).not.toHaveBeenCalled();
    expect(session.getState()).toMatchObject({ status: 'error', error: { kind: 'too_large', code: 'payload_too_large',
      details: { limit_bytes: TIMELINE_BODY_BYTES } } });
    await expect(session.exportRejectedChange()).resolves.toMatchObject({ rejection: { kind: 'too_large' } });
    await session.discharge('latest');
    env.send.mockResolvedValue(env.accepted(env.pair.after, h1));
    await env.append(session);
    await session.flush();
    expect(session.getState().status).toBe('saved');
    await session.dispose();
  });

  it('is never called too large on its size alone once it may have been sent: the same bytes and key ask the Runtime', async () => {
    const env = environment();
    const request = await oversizedRow(env, true);
    env.send.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    const session = await reopen(env);
    expect(session.getState()).toMatchObject({ status: 'retry', error: { kind: 'unknown' } });
    // The lost acknowledgement was an acceptance.
    env.send.mockResolvedValueOnce(env.accepted(env.pair.after, h2));
    await session.discharge('keep');
    expect(session.getState().status).toBe('saved');
    expect(session.getBasis().head).toEqual(h2);
    expect(env.send.mock.calls.map(([body, key]) => ({ body: JSON.stringify(body), key })))
      .toEqual([1, 2].map(() => ({ body: request!.body, key: request!.key })));
    await session.dispose();
  });

  it('becomes too large when the Runtime itself answers 413', async () => {
    const env = environment();
    await oversizedRow(env, true);
    env.send.mockRejectedValueOnce(new ApiError(413, 'payload_too_large', 'request body exceeds 1048576 byte limit', '',
      { limit_bytes: TIMELINE_BODY_BYTES, size_bytes: 1_100_000 }));
    const session = await reopen(env);
    expect(env.send).toHaveBeenCalledTimes(1);
    expect(session.getState()).toMatchObject({ status: 'error', error: { kind: 'too_large',
      message: expect.stringContaining('The limit is 1048576 bytes and it needs 1100000.') } });
    await session.dispose();
  });
});
