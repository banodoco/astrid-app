import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ApiError } from './generated.ts';
import { decodeCommitOutcome, type CommitOutcome } from './client.ts';

type ProducerReply = {
  id: string;
  http_status: number;
  code: string;
  message: string;
  details: Record<string, unknown>;
  expected: string;
};

const fixtureBytes = readFileSync(resolve(process.cwd(), 'src/integrations/runtime/__fixtures__/commit-outcome-replies.json'));
const producerReplies = JSON.parse(fixtureBytes.toString('utf8')) as ProducerReply[];

const APP_EXPECTED_BY_ID: Record<string, CommitOutcome> = {
  'typed-head-busy': 'unavailable',
  'legacy-head-busy': 'unavailable',
  'typed-runtime-unavailable': 'unavailable',
  'legacy-dependency-unavailable': 'unavailable',
  'old-runtime-401': 'unavailable',
  'legacy-untyped-409': 'refused',
  'legacy-no-outcome': 'unavailable',
  'conflicting-typed-outcome': 'unavailable',
  'terminal-invalid': 'refused',
  'conflicting-unavailable-refusal': 'unavailable',
  'typed-moved-same-head': 'moved',
  'typed-moved-malformed-head': 'moved',
  'malformed-reason': 'refused',
  'malformed-status': 'unavailable',
};

describe('decodeCommitOutcome', () => {
  it('preserves the exact Agent parity fixture and its producer-side expectations', () => {
    expect(createHash('sha256').update(fixtureBytes).digest('hex'))
      .toBe('3077800d5a6937ba5ab48632bc25e33fabfbb1f705bc1f63ed6d811eb05624ae');
    expect(producerReplies).toHaveLength(14);
    expect(producerReplies.filter(reply => reply.expected === 'unknown')).toHaveLength(9);
    expect(producerReplies.map(reply => reply.expected)).toEqual([
      'unavailable', 'unavailable', 'unavailable', 'unavailable', 'unknown', 'unknown', 'unknown',
      'unknown', 'refused', 'unknown', 'unknown', 'unknown', 'unknown', 'unknown',
    ]);
  });

  it.each(producerReplies)('decodes Agent reply $id using the App four-state contract', (reply) => {
    expect(decodeCommitOutcome(reply)).toBe(APP_EXPECTED_BY_ID[reply.id]);
  });

  it('decodes a successful commit reply as accepted', () => {
    expect(decodeCommitOutcome({ data: { status: 'accepted' } })).toBe('accepted');
    expect(decodeCommitOutcome({ data: { status: 'rebased' } })).toBe('accepted');
    expect(decodeCommitOutcome({ data: { status: 'merged' } })).toBe('accepted');
  });

  it('keeps transport failures unavailable even if a contradictory payload looks accepted', () => {
    expect(decodeCommitOutcome({ http_status: 401, data: { status: 'accepted' } })).toBe('unavailable');
  });

  it('keeps other 4xx responses refused even if a contradictory payload looks accepted', () => {
    expect(decodeCommitOutcome({ http_status: 400, data: { status: 'accepted' } })).toBe('refused');
  });

  it.each([
    [new ApiError(401, 'unauthorized', 'authentication required'), 'unavailable'],
    [new ApiError(409, 'conflict', 'moved', '', { status: 'conflict' }), 'moved'],
    [new ApiError(409, 'conflict', 'busy', '', { reason: 'head_busy' }), 'unavailable'],
    [new ApiError(409, 'conflict', 'untyped'), 'refused'],
    [new ApiError(503, 'not_ready', 'runtime unavailable', '', { status: 'refused' }), 'unavailable'],
  ] as const)('decodes ApiError values', (error, expected) => {
    expect(decodeCommitOutcome(error)).toBe(expected);
  });

  it.each([
    ['401', { http_status: 401 }, 'unavailable'],
    ['403', { http_status: 403 }, 'unavailable'],
    ['408', { http_status: 408 }, 'unavailable'],
    ['429', { http_status: 429 }, 'unavailable'],
    ['500', { http_status: 500 }, 'unavailable'],
    ['599', { http_status: 599 }, 'unavailable'],
    ['head_busy code', { code: 'head_busy', http_status: 409 }, 'unavailable'],
    ['runtime_unavailable reason', { details: { reason: 'runtime_unavailable' } }, 'unavailable'],
    ['dependency_unavailable code', { code: 'dependency_unavailable' }, 'unavailable'],
    ['stale_head reason', { http_status: 409, details: { status: 'refused', reason: 'stale_head' } }, 'moved'],
    ['typed conflict', { http_status: 409, details: { status: 'conflict' } }, 'moved'],
    ['typed refusal', { details: { status: 'refused' } }, 'refused'],
    ['too_large code without HTTP status', { code: 'too_large' }, 'refused'],
    ['too_large reason without HTTP status', { details: { reason: 'too_large' } }, 'refused'],
    ['400', { http_status: 400 }, 'refused'],
    ['404', { http_status: 404 }, 'refused'],
    ['409', { http_status: 409 }, 'refused'],
    ['413', { http_status: 413 }, 'refused'],
    ['422', { http_status: 422 }, 'refused'],
  ] as const)('decodes the legacy fallback: %s', (_label, reply, expected) => {
    expect(decodeCommitOutcome(reply)).toBe(expected);
  });

  it.each([
    ['accepted', { outcome: 'accepted' }, 'accepted'],
    ['explicit unavailable over too_large', { code: 'too_large', details: { outcome: 'unavailable' } }, 'unavailable'],
    ['invalid explicit outcome', { http_status: 409, details: { outcome: 'unknown', status: 'conflict' } }, 'unavailable'],
    ['null explicit outcome', { data: { status: 'accepted' }, outcome: null }, 'unavailable'],
  ] as const)('honors explicit outcomes: %s', (_label, reply, expected) => {
    expect(decodeCommitOutcome(reply)).toBe(expected);
  });

  it('returns unavailable for a missing or unreadable acknowledgement', () => {
    expect(decodeCommitOutcome(undefined)).toBe('unavailable');
    expect(decodeCommitOutcome(null)).toBe('unavailable');
    expect(decodeCommitOutcome({})).toBe('unavailable');
    expect(decodeCommitOutcome({ http_status: 200 })).toBe('unavailable');
  });
});
