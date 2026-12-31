import { describe, expect, it, vi } from 'vitest';
import type { CommitRequest } from '@/integrations/runtime/generated.ts';
import { LocalSaveDeclined } from '../localSaveSession.ts';
import {
  COMMIT_BODY_LIMIT_BYTES,
  INCIDENT_LABEL,
  LIVE_SCENE_CLIP_ID,
  LIVE_SCENE_HTML_BYTES,
  STRANDED_OWNER_ID,
  authoredSceneHtml,
  commitRequestBody,
  commitRequestWireBytes,
  compositionOf,
  dependentEdit,
  dependentStep,
  incidentDocuments,
  liveSceneHtml,
  measureIncidentDeleteBodies,
  removalStep,
  sceneDocumentOccurrences,
  strandedOversizedFlight,
  wireUtf8Bytes,
  type IncidentDocuments,
} from './incidentFixture.ts';
import { environment, h0, scope } from './localSaveSessionEnvironment.ts';

const h1 = { revisionId: 'r1', publicationId: 'p1' };

const sceneClip = (documents: IncidentDocuments) => compositionOf(documents.before).clips.find(
  (clip) => clip.id === LIVE_SCENE_CLIP_ID)!;

describe('inline live-scene incident fixture', () => {
  it('builds a deterministic 8-clip V2/V1/A1 composition carrying one synthetic scene document', () => {
    const first = incidentDocuments();
    const second = incidentDocuments();

    // Two independent builds: same bytes, so a failure is never a fixture wobble.
    expect(JSON.stringify(second.before)).toBe(JSON.stringify(first.before));
    expect(JSON.stringify(second.after)).toBe(JSON.stringify(first.after));

    const { clips, tracks, configClips } = compositionOf(first.before);
    expect(clips).toHaveLength(8);
    expect(tracks.map((track) => track.id)).toEqual(['V2', 'V1', 'A1']);
    expect(clips.map((clip) => clip.track)).toEqual(['V2', 'V2', 'V1', 'V1', 'V1', 'A1', 'A1', 'A1']);
    expect(clips.filter((clip) => clip.clipType === 'haus.astrid.liveScene')).toHaveLength(1);

    // The scene document is inline, ASCII-only and exactly the documented size.
    const html = liveSceneHtml();
    expect(authoredSceneHtml(first.before)).toBe(html);
    expect(html).toBe(authoredSceneHtml(second.before));
    expect(html.length).toBe(LIVE_SCENE_HTML_BYTES);
    expect(wireUtf8Bytes(html)).toBe(LIVE_SCENE_HTML_BYTES);
    // Printable ASCII with no `"`, `\` or control characters: JSON cannot expand it, so
    // the wire bytes of the scene document are exactly its length.
    expect(html).toMatch(/^[\x20-\x7e]*$/);
    expect(JSON.stringify(html).slice(1, -1)).toBe(html);
    // Synthetic only: no host paths, no captured identifiers.
    expect(JSON.stringify(first.before)).not.toMatch(/\/Users\/|\/home\/|project-[0-9a-f]{8}-/);

    // The config mirror the encoder authenticates, and the deletion that is the incident.
    expect(configClips).toEqual(clips);
    expect(first.after.parent_revision.payload).not.toBe(first.before.parent_revision.payload);
    const after = compositionOf(first.after);
    expect(after.clips).toHaveLength(7);
    expect(after.configClips).toEqual(after.clips);
    expect(first.roots).toEqual([{ ref: 'parent', revisionId: h0.revisionId,
      contentDigest: first.before.parent_revision.content_digest }]);
  });

  it('charges the doc.patch body the inline document twice, and production refuses it before it is queued', async () => {
    const bodies = await measureIncidentDeleteBodies();
    const request = JSON.parse(bodies.docPatch.body) as CommitRequest;
    const changes = request.commands[0].args.changes as Array<Record<string, unknown>>;
    const steps = request.steps!;

    // The doc.patch body carries the removed row's whole `before` state twice: once as
    // commands[0].args.changes and once as steps[0].patch. The inline scene document is
    // therefore charged to the wire twice, and the request overruns the commit limit.
    expect(request.commands[0]).toMatchObject({ schema_version: 1, op: 'doc.patch', version: '1', select: null,
      created: [] });
    expect(bodies.docPatch.changes).toBe(1);
    expect(changes).toEqual([{ op: 'list.remove', ref: 'parent', path: ['clips'], id: LIVE_SCENE_CLIP_ID,
      before: { state: 'present', value: sceneClip(bodies.documents) }, order_before: compositionOf(bodies.documents.before)
        .clips.map((clip) => clip.id) }]);
    expect(steps[0].patch).toEqual(changes);
    expect(sceneDocumentOccurrences(JSON.stringify(changes))).toBe(1);
    expect(sceneDocumentOccurrences(JSON.stringify(steps[0].patch))).toBe(1);
    expect(bodies.docPatch.scenesOnWire).toBe(2);
    expect(bodies.docPatch.bytes).toBe(wireUtf8Bytes(bodies.docPatch.body));
    expect(bodies.docPatch.bytes).toBeGreaterThan(COMMIT_BODY_LIMIT_BYTES);
    // Two copies of the scene document plus the request envelope and its guards: ~1.81 MiB.
    expect(bodies.docPatch.bytes).toBeGreaterThan(2 * LIVE_SCENE_HTML_BYTES);
    expect(bodies.docPatch.bytes).toBeLessThan(2 * LIVE_SCENE_HTML_BYTES + 4_096);
    // Pinned tightly: the fixture is deterministic, so this is a real regression tripwire.
    expect(bodies.docPatch.bytes).toBeGreaterThanOrEqual(1_899_000);
    expect(bodies.docPatch.bytes).toBeLessThanOrEqual(1_900_000);
    expect(bodies.docPatch.bytes / 1024 / 1024).toBeCloseTo(1.81, 2);

    // The helper reproduces the production join exactly, for callers that hold a request.
    expect(commitRequestBody(request)).toBe(bodies.docPatch.body);
    expect(commitRequestWireBytes(request)).toBe(bodies.docPatch.bytes);
    expect(commitRequestWireBytes(request)).toBeGreaterThan(COMMIT_BODY_LIMIT_BYTES);

    // Nothing was sent for it: production measured that exact body and declined it.
    expect(bodies.refusal).toMatchObject({ kind: 'too_large', sizeBytes: bodies.docPatch.bytes,
      limitBytes: COMMIT_BODY_LIMIT_BYTES, sends: 0 });
    expect(bodies.refusal.message).toContain(`it needs ${bodies.docPatch.bytes}`);
  });

  it('removes the same clip through the bare semantic clip.delete, well under the limit', async () => {
    const bodies = await measureIncidentDeleteBodies();
    const html = liveSceneHtml();

    // The bare command names the clip and carries no copy of it, so the clip's own size never
    // reaches the request: the same removal that needs 1.81 MiB as a doc.patch needs a few hundred bytes.
    expect(bodies.docPatch.bytes).toBeGreaterThan(COMMIT_BODY_LIMIT_BYTES);
    expect(bodies.semantic.command).toEqual({ schema_version: 1, op: 'clip.delete', version: '1',
      select: `parent/clip:${LIVE_SCENE_CLIP_ID}`, args: {} });
    expect(bodies.semantic.body).toContain('"op":"clip.delete"');
    expect(bodies.semantic.scenesOnWire).toBe(0);
    expect(bodies.semantic.body.includes(html)).toBe(false);
    expect(bodies.semantic.bytes).toBeLessThan(4_096);
  });

  it('declines the oversized removal before it enters the outbox, and the next edit still saves', async () => {
    const documents = incidentDocuments();
    const env = environment();
    const session = await env.mount({ head: h0, canonicalDocument: documents.before });
    const removal = { before: documents.before, after: documents.after, roots: documents.roots,
      label: INCIDENT_LABEL, step: removalStep() };

    expect(() => session.appendDocument(removal)).toThrow(LocalSaveDeclined);
    expect(() => session.appendDocument(removal)).toThrow(
      `This change is too large to save. The limit is ${COMMIT_BODY_LIMIT_BYTES} bytes and it needs 1899535.`);
    // Nothing entered the queue, so nothing can hold the edits that follow behind it.
    expect(env.send).not.toHaveBeenCalled();
    expect((await env.outboxes.list(scope)).flatMap((owner) => owner.intents)).toHaveLength(0);

    const dependent = dependentEdit(documents.before, 5);
    env.send.mockResolvedValue(env.accepted(dependent, h1));
    await session.appendDocument({ before: documents.before, after: dependent, roots: documents.roots,
      label: INCIDENT_LABEL, step: dependentStep() });
    await session.flush();
    expect(env.send).toHaveBeenCalledTimes(1);
    expect(session.getState().status).toBe('saved');
    await session.dispose();
  });

  it('keeps a flight an older build stranded, and its dependent edit, through a reload', async () => {
    const documents = incidentDocuments();
    const dependent = dependentEdit(documents.after, 5);
    const { row, request: stranded } = await strandedOversizedFlight(documents);
    const env = environment();
    await env.putRow(row);
    const sent: Array<{ body: string; request: CommitRequest; key: string }> = [];
    let oversizedFlights = 0;
    env.send.mockImplementation(async (request, key) => {
      sent.push({ body: JSON.stringify(request), request: structuredClone(request), key });
      if (request.base_revision_id === h0.revisionId) {
        oversizedFlights += 1;
        if (oversizedFlights === 1) throw new Error('Lost acknowledgement'); // classified 'unknown'
        return env.accepted(documents.after, h1);
      }
      return env.accepted(dependent, { revisionId: 'r2', publicationId: 'p2' });
    });

    // Reload: the stranded row is offered back, and its draft is what the person is looking at.
    const first = await env.mount();
    expect(first.getState()).toMatchObject({ status: 'recovery', recoverableOwners: [STRANDED_OWNER_ID] });
    expect(env.send).not.toHaveBeenCalled();
    await first.recover(STRANDED_OWNER_ID);
    await vi.waitFor(() => expect(first.getState().status).toBe('retry'));

    // The unconfirmed flight goes back out verbatim: the same bytes, the same key, still oversized.
    const [retained] = await env.outboxes.list(scope);
    const oversizedBody = retained.pending!.request.body;
    expect(oversizedBody).toBe(stranded.body);
    expect(retained.pending!.request.key).toBe(stranded.key);
    expect(wireUtf8Bytes(oversizedBody)).toBeGreaterThan(COMMIT_BODY_LIMIT_BYTES);
    expect(sceneDocumentOccurrences(oversizedBody)).toBe(2);
    expect(sent).toHaveLength(1);

    // A dependent edit queues behind it instead of replacing it.
    await first.appendDocument({ before: documents.after, after: dependent,
      roots: documents.roots, label: INCIDENT_LABEL, step: dependentStep() });
    const [queued] = await env.outboxes.list(scope);
    expect(queued.intents).toHaveLength(2);
    expect(queued.intents[1].basis).toEqual({ after: queued.intents[0].id });
    expect(queued.pending!.request.body).toBe(oversizedBody);
    expect(queued.pending!.request.key).toBe(stranded.key);
    await first.dispose();

    // Reload: the retained bytes and the dependency survive, and replay in order.
    const reopened = await env.mount();
    expect(reopened.getState()).toMatchObject({ status: 'recovery', recoverableOwners: [STRANDED_OWNER_ID] });
    await reopened.recover(STRANDED_OWNER_ID);

    const oversized = sent.filter((entry) => wireUtf8Bytes(entry.body) > COMMIT_BODY_LIMIT_BYTES);
    expect(oversized.length).toBeGreaterThanOrEqual(2);
    expect(new Set(oversized.map((entry) => entry.body))).toEqual(new Set([oversizedBody]));
    expect(new Set(oversized.map((entry) => entry.key)).size).toBe(1);
    expect(oversized.every((entry) => entry.request.commands[0].op === 'doc.patch')).toBe(true);

    const dependentSend = sent.at(-1)!;
    expect(dependentSend.request.base_revision_id).toBe('r1');
    expect(dependentSend.request.base_publication_id).toBe('p1');
    expect(dependentSend.request.commands[0].args.changes).toEqual([
      { op: 'set', ref: 'parent', path: ['clips', 'id:overlay-title', 'hold'],
        before: { state: 'present', value: 3 }, value: 5 },
    ]);
    expect(wireUtf8Bytes(dependentSend.body)).toBeLessThan(4_096);
    expect(reopened.getState().status).toBe('saved');
    await reopened.dispose();
  });
});
