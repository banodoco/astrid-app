import { beforeEach, describe, expect, it } from 'vitest';
// Install fake-indexeddb before importing the module under test so its
// `typeof indexedDB` guards see a real implementation.
import { createFakeIndexedDB, resetFakeIndexedDB } from 'fake-indexeddb';
const fakeIndexedDb = createFakeIndexedDB();
vi.stubGlobal('indexedDB', fakeIndexedDb);
vi.stubGlobal('IDBKeyRange', (await import('fake-indexeddb')).IDBKeyRange);

import {
  advanceTimelineDraftBaseAfterHeadAcknowledgement,
  clearTimelineDraft,
  clearTimelineDraftIfMatches,
  clearTimelineDraftIfSnapshotMatches,
  createTimelineDraftRecord,
  loadTimelineDraft,
  reconcileTimelineDraftHeadMarker,
  replaceTimelineDraftIfUnchanged,
  saveTimelineDraft,
  saveTimelineDraftIfOwner,
} from '@/tools/video-editor/data/timelineDraftIndexedDb.ts';

describe('timelineDraftIndexedDb — one-slot recovery draft (plan-v5 B9)', () => {
  beforeEach(() => {
    resetFakeIndexedDB();
  });

  it('round-trips a draft with its base version', async () => {
    await saveTimelineDraft('tl-1', { config: { name: 'x' }, registry: { assets: {} } }, 42);

    const record = await loadTimelineDraft('tl-1');
    expect(record?.timelineId).toBe('tl-1');
    expect(record?.baseVersion).toBe(42);
    expect(record?.draft).toEqual({ config: { name: 'x' }, registry: { assets: {} } });
    expect(record?.updatedAt).toBeTruthy();
  });

  it('keeps exactly one slot per timeline: a new draft overwrites the old', async () => {
    await saveTimelineDraft('tl-1', { config: { name: 'first' } }, 1);
    await saveTimelineDraft('tl-1', { config: { name: 'second' } }, 2);

    const record = await loadTimelineDraft('tl-1');
    expect(record?.baseVersion).toBe(2);
    expect(record?.draft).toEqual({ config: { name: 'second' } });
  });

  it('returns null for a timeline with no draft', async () => {
    expect(await loadTimelineDraft('tl-ghost')).toBeNull();
  });

  it('clear removes the slot; the draft is retained until then', async () => {
    await saveTimelineDraft('tl-1', { config: { name: 'x' } }, 7);
    expect(await loadTimelineDraft('tl-1')).not.toBeNull();

    await clearTimelineDraft('tl-1');
    expect(await loadTimelineDraft('tl-1')).toBeNull();
  });

  it('compare-and-delete never lets an old acknowledgement clear a newer owner', async () => {
    const recoveryKey = 'tl-1:occurrence-1';
    await saveTimelineDraft('tl-1', { config: { name: 'first' } }, 1, {
      recoveryKey,
      draftIdentity: 'edit-1',
      ownerId: 'owner-1',
    });
    await saveTimelineDraft('tl-1', { config: { name: 'newer' } }, 1, {
      recoveryKey,
      draftIdentity: 'edit-2',
      ownerId: 'owner-2',
    });

    await clearTimelineDraft(recoveryKey, 'owner-1');
    expect(await loadTimelineDraft(recoveryKey)).toMatchObject({
      ownerId: 'owner-2',
      draftIdentity: 'edit-2',
      draft: { config: { name: 'newer' } },
    });

    await clearTimelineDraft(recoveryKey, 'owner-2');
    expect(await loadTimelineDraft(recoveryKey)).toBeNull();
  });

  it('conditionally acknowledges only the matching publication identity', async () => {
    await saveTimelineDraft('session-a', { config: { name: 'A' } }, 1, {
      recoveryKey: 'occurrence-1',
      draftIdentity: 'edit-A',
      acknowledgementIdentity: 'publish-A',
    });
    await saveTimelineDraft('session-b', { config: { name: 'B' } }, 1, {
      recoveryKey: 'occurrence-1',
      draftIdentity: 'edit-B',
    });

    expect(await clearTimelineDraftIfMatches('occurrence-1', 'publish-A')).toBe(false);
    expect((await loadTimelineDraft('occurrence-1'))?.draft).toEqual({ config: { name: 'B' } });
  });

  it('reconciles only the matching recovery owner head marker and preserves draft content/base', async () => {
    const key = 'shot-recovery';
    const clips = [{ id: 'clip-B', at: 0.7 }];
    await saveTimelineDraft('popup-session', {
      config: {
        clips,
        app: { canonicalComposition: { headRevisionId: 'head-H0', preserved: true } },
      },
      registry: { assets: {} },
    }, 4, {
      recoveryKey: key,
      draftIdentity: 'edit-B',
      ownerId: 'owner-B',
      baseHeadRevisionId: 'head-H1',
      baseCanonicalGraph: { revision: 'H1' },
      acknowledgementIdentity: 'publish-A',
    });
    const before = await loadTimelineDraft(key);

    expect(await reconcileTimelineDraftHeadMarker(key, 'stale-owner', 'head-H1')).toBe(false);
    expect(await reconcileTimelineDraftHeadMarker(key, 'edit-B', 'head-H0')).toBe(false);
    expect(await reconcileTimelineDraftHeadMarker(key, 'edit-B', 'head-H1')).toBe(true);

    const after = await loadTimelineDraft(key);
    expect(after).toMatchObject({
      draftIdentity: 'edit-B',
      ownerId: 'owner-B',
      baseVersion: 4,
      baseHeadRevisionId: 'head-H1',
      baseCanonicalGraph: { revision: 'H1' },
      acknowledgementIdentity: 'publish-A',
      updatedAt: before?.updatedAt,
      draft: {
        config: {
          clips,
          app: { canonicalComposition: { headRevisionId: 'head-H1', preserved: true } },
        },
        registry: { assets: {} },
      },
    });
  });

  it('preserves a newer B queued ahead of A publication and protects it from A acknowledgement', async () => {
      const key = 'occurrence-concurrent';
      await saveTimelineDraft('session-a', { config: { name: 'A' } }, 1, {
        recoveryKey: key,
        draftIdentity: 'edit-A',
      });
      const writeA = () => saveTimelineDraftIfOwner(
        'session-a',
        { config: { name: 'A-published' }, canonicalPublication: { idempotencyKey: 'publish-A' } },
        1,
        {
          recoveryKey: key,
          draftIdentity: 'publish-A',
          acknowledgementIdentity: 'publish-A',
        },
        'edit-A',
        (current, candidate) => ({
          ...current,
          // Preserve B's durable config, CAS base, and owner while retaining
          // A's exact retry candidate for explicit recovery if needed.
          draft: { ...current.draft, canonicalPublication: candidate.draft.canonicalPublication },
        }),
      );
      const writeB = () => saveTimelineDraft('session-b', { config: { name: 'B' } }, 2, {
        recoveryKey: key,
        baseHeadRevisionId: 'head-B',
        baseCanonicalGraph: { head: 'head-B' },
        draftIdentity: 'edit-B',
      });

      // Start both independent read-write transactions without awaiting
      // either. B is queued first, so A's conditional transaction must observe
      // the newer owner and merge only the publication retry metadata.
      await Promise.all([writeB(), writeA()]);

      expect(await clearTimelineDraftIfMatches(key, 'publish-A')).toBe(false);
      const reopened = await loadTimelineDraft(key);
      expect(reopened).toMatchObject({
        baseVersion: 2,
        baseHeadRevisionId: 'head-B',
        baseCanonicalGraph: { head: 'head-B' },
        draftIdentity: 'edit-B',
        draft: { config: { name: 'B' } },
      });
      expect(reopened?.draft.canonicalPublication).toEqual({ idempotencyKey: 'publish-A' });
  });

  it('advances only the queued draft that is still based on the acknowledged head', async () => {
    const key = 'occurrence-head-advance';
    const expectedHead = { projectId: 'project', timelineId: 'timeline', headRevisionId: 'head-0' };
    const acknowledgedHead = { ...expectedHead, headRevisionId: 'head-1' };
    await saveTimelineDraft('timeline', { config: { name: 'B' } }, 2, {
      recoveryKey: key,
      ownerId: 'owner-B',
      baseHeadProjectId: expectedHead.projectId,
      baseHeadTimelineId: expectedHead.timelineId,
      baseHeadRevisionId: expectedHead.headRevisionId,
    });

    expect(await advanceTimelineDraftBaseAfterHeadAcknowledgement(
      key,
      'wrong-owner',
      expectedHead,
      acknowledgedHead,
    )).toBe(false);
    expect(await advanceTimelineDraftBaseAfterHeadAcknowledgement(
      key,
      'owner-B',
      expectedHead,
      acknowledgedHead,
    )).toBe(true);
    expect(await loadTimelineDraft(key)).toMatchObject({
      ownerId: 'owner-B',
      baseHeadProjectId: 'project',
      baseHeadTimelineId: 'timeline',
      baseHeadRevisionId: 'head-1',
      draft: { config: { name: 'B' } },
    });
  });

  it('stores the adopted publication with the rest of the base pin', async () => {
    await saveTimelineDraft('tl-pin', { config: { name: 'x' } }, 3, {
      ownerId: 'owner-pin',
      draftIdentity: 'edit-pin',
      baseHeadProjectId: 'project',
      baseHeadTimelineId: 'tl-pin',
      baseHeadRevisionId: 'r0',
      baseHeadPublicationId: 'p0',
    });

    expect(await loadTimelineDraft('tl-pin')).toMatchObject({
      baseHeadProjectId: 'project',
      baseHeadTimelineId: 'tl-pin',
      baseHeadRevisionId: 'r0',
      baseHeadPublicationId: 'p0',
    });
  });

  it('advances the acknowledged pair together and never lets an older ACK rewrite a differently based draft', async () => {
    const key = 'occurrence-pin-advance';
    const r0p0 = { projectId: 'project', timelineId: 'timeline', headRevisionId: 'r0', headPublicationId: 'p0' };
    const r1p1 = { ...r0p0, headRevisionId: 'r1', headPublicationId: 'p1' };
    const seed = (publication: string) => saveTimelineDraft('timeline', { config: { name: publication } }, 1, {
      recoveryKey: key,
      ownerId: 'owner-B',
      draftIdentity: 'edit-B',
      baseHeadProjectId: r0p0.projectId,
      baseHeadTimelineId: r0p0.timelineId,
      baseHeadRevisionId: r0p0.headRevisionId,
      baseHeadPublicationId: publication,
    });

    // Another publication of the same revision is a different base: this ACK is not its to move.
    await seed('p9');
    expect(await advanceTimelineDraftBaseAfterHeadAcknowledgement(key, 'owner-B', r0p0, r1p1)).toBe(false);
    expect(await loadTimelineDraft(key)).toMatchObject({ baseHeadRevisionId: 'r0', baseHeadPublicationId: 'p9' });

    // Nor is a draft owned by another mutation, even with the identical pair.
    await seed('p0');
    expect(await advanceTimelineDraftBaseAfterHeadAcknowledgement(key, 'owner-A', r0p0, r1p1)).toBe(false);
    expect(await loadTimelineDraft(key)).toMatchObject({ baseHeadRevisionId: 'r0', baseHeadPublicationId: 'p0' });

    // The exact pair moves, publication included.
    expect(await advanceTimelineDraftBaseAfterHeadAcknowledgement(key, 'owner-B', r0p0, r1p1)).toBe(true);
    expect(await loadTimelineDraft(key)).toMatchObject({
      ownerId: 'owner-B',
      baseHeadProjectId: 'project',
      baseHeadTimelineId: 'timeline',
      baseHeadRevisionId: 'r1',
      baseHeadPublicationId: 'p1',
      draft: { config: { name: 'p0' } },
    });

    // The same, now stale ACK cannot move it a second time.
    expect(await advanceTimelineDraftBaseAfterHeadAcknowledgement(key, 'owner-B', r0p0, r1p1)).toBe(false);
    expect(await loadTimelineDraft(key)).toMatchObject({ baseHeadRevisionId: 'r1', baseHeadPublicationId: 'p1' });
  });

  it('drafts for different timelines do not collide', async () => {
    await saveTimelineDraft('tl-a', { config: { name: 'a' } }, 1);
    await saveTimelineDraft('tl-b', { config: { name: 'b' } }, 2);

    expect((await loadTimelineDraft('tl-a'))?.draft).toEqual({ config: { name: 'a' } });
    expect((await loadTimelineDraft('tl-b'))?.draft).toEqual({ config: { name: 'b' } });
  });
});

it('clearTimelineDraftIfSnapshotMatches deletes only the exact stored record, whoever its owners are', async () => {
  resetFakeIndexedDB();
  const owners = { ownerId: 'owner', outboxOwnerId: 'outbox', draftIdentity: 'identity' };
  await saveTimelineDraft('clear', { config: 'read' }, 1, owners);
  const read = (await loadTimelineDraft('clear'))!;
  const replacement = { ...read, draft: { config: 'replacement' } };
  await replaceTimelineDraftIfUnchanged(read, replacement);
  expect(await clearTimelineDraftIfSnapshotMatches('clear', read)).toBe(false);
  expect(await loadTimelineDraft('clear')).toEqual(replacement);
  expect(await clearTimelineDraftIfSnapshotMatches('clear', replacement)).toBe(true);
  expect(await loadTimelineDraft('clear')).toBeNull();
});

describe('replaceTimelineDraftIfUnchanged', () => {
  const pinned = { recoveryKey: 'replace', outboxOwnerId: 'outbox' };
  const successor = createTimelineDraftRecord('replace', { config: 'retry' }, 1, { ...pinned, ownerId: 'retry' });

  it('replaces exactly the expected record', async () => {
    await saveTimelineDraft('replace', { config: 'offered' }, 1, { ...pinned, ownerId: 'offered' });
    const offered = (await loadTimelineDraft('replace'))!;
    expect(await replaceTimelineDraftIfUnchanged(offered, successor)).toBe(true);
    expect(await loadTimelineDraft('replace')).toEqual(successor);
  });

  it('leaves the slot alone when it holds another record of the same owners, is empty, or the caller is superseded', async () => {
    await saveTimelineDraft('replace', { config: 'offered' }, 1, { ...pinned, ownerId: 'offered' });
    const offered = (await loadTimelineDraft('replace'))!;
    expect(await replaceTimelineDraftIfUnchanged(offered, successor, () => false)).toBe(false);
    expect(await loadTimelineDraft('replace')).toEqual(offered);
    await saveTimelineDraft('replace', { config: 'newer' }, 1, { ...pinned, ownerId: 'offered' });
    const newer = await loadTimelineDraft('replace');
    expect(await replaceTimelineDraftIfUnchanged(offered, successor)).toBe(false);
    expect(await loadTimelineDraft('replace')).toEqual(newer);
    await clearTimelineDraft('replace');
    expect(await replaceTimelineDraftIfUnchanged(offered, successor)).toBe(false);
    expect(await loadTimelineDraft('replace')).toBeNull();
  });
});
