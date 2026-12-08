import { describe, expect, it } from 'vitest';
import {
  RUNTIME_ACCEPTED_SCHEMA_DIGESTS,
  RUNTIME_SCHEMA_DIGEST,
  supportsFullV2Commit,
} from './contract-metadata.ts';
import { CONTRACT_VERSION, OPERATIONS, PROTOCOL, SCHEMA_DIGEST } from './generated-contract-metadata.ts';
import { LEGACY_RUNTIME_SCHEMA_DIGESTS } from './runtime-update-contract.mjs';

describe('Runtime compatibility metadata', () => {
  it('accepts only the active generated Runtime contract', () => {
    expect(RUNTIME_SCHEMA_DIGEST).toBe(SCHEMA_DIGEST);
    expect(RUNTIME_SCHEMA_DIGEST).toBe('sha256:f77f0d9164c2bad1ea8edf679b8f40fd9c9398a3c2682cb7a4ce690bfc308008');
    expect(RUNTIME_ACCEPTED_SCHEMA_DIGESTS).toEqual([SCHEMA_DIGEST]);
    expect(LEGACY_RUNTIME_SCHEMA_DIGESTS).toEqual([]);
    expect(RUNTIME_ACCEPTED_SCHEMA_DIGESTS as readonly string[]).not.toContain(
      'sha256:7ea06a0280135541d9989d8e959382b86de31cb137811a9424fd25212b0a9fe9',
    );
  });

  it('enables the inspected Timeline ABI at the exact generated Runtime pin', () => {
    expect(PROTOCOL).toBe('workspace.v1');
    expect(CONTRACT_VERSION).toBe('0.2.15');
    expect(OPERATIONS as readonly string[]).toContain('commitTimeline');
    expect(OPERATIONS as readonly string[]).toContain('listTimelineCommits');
    expect(OPERATIONS as readonly string[]).toContain('clearProjectSelection');
    expect(supportsFullV2Commit()).toBe(true);
  });
});
