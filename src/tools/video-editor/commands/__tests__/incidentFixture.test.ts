import { describe, expect, it, vi } from 'vitest';
import type { CommitRequest } from '@/integrations/runtime/generated.ts';
import {
  COMMIT_BODY_LIMIT_BYTES,
  INCIDENT_LABEL,
  LIVE_SCENE_CLIP_ID,
  LIVE_SCENE_HTML_BYTES,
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
  wireUtf8Bytes,
  type IncidentDocuments,
} from './incidentFixture.ts';
import { environment, h0, scope } from './localSaveSessionEnvironment.ts';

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

  it('charges the doc.patch body the inline document twice, and shows the op name is no size predictor', async () => {
    const bodies = await measureIncidentDeleteBodies();
    const request = JSON.parse(bodies.docPatch.body) as CommitRequest;
    const changes = request.commands[0].args.changes as Array<Record<string, unknown>>;
    const steps = request.steps!;
    const html = liveSceneHtml();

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

    // The semantic alternative is payload-free at the op name — `args` is empty and the
    // command names the clip — but measuring the op name alone predicts nothing: the
    // capture's own guard states still ship the inline document twice, and the request is
    // just as far over the limit as the doc.patch body.
    expect(bodies.semantic.command).toMatchObject({ schema_version: 1, op: 'clip.delete', version: '1',
      select: `parent/clip:${LIVE_SCENE_CLIP_ID}`, args: {} });
    expect(bodies.semantic.body).toContain('"op":"clip.delete"');
    expect(bodies.semantic.scenesOnWire).toBe(2);
    expect(bodies.semantic.bytes).toBeGreaterThan(COMMIT_BODY_LIMIT_BYTES);
    expect(bodies.semantic.bytes).toBeGreaterThanOrEqual(1_929_000);
    expect(bodies.semantic.bytes).toBeLessThanOrEqual(1_930_000);
    expect(bodies.semantic.body.includes(html)).toBe(true);
    expect(sceneDocumentOccurrences(bodies.semantic.body)).toBe(sceneDocumentOccurrences(bodies.docPatch.body));
  });

  it('keeps the retained oversized flight and its dependent edit through a reload', async () => {
    const documents = incidentDocuments();
    const dependent = dependentEdit(documents.after, 5);
    const basis = { head: h0, canonicalDocument: documents.before };
    const env = environment();
    const sent: Array<{ body: string; request: CommitRequest; key: string }> = [];
    let oversizedFlights = 0;
    env.send.mockImplementation(async (request, key) => {
      sent.push({ body: JSON.stringify(request), request: structuredClone(request), key });
      if (request.base_revision_id === h0.revisionId) {
        oversizedFlights += 1;
        if (oversizedFlights === 1) throw new Error('Lost acknowledgement'); // classified 'unknown'
        return env.accepted(documents.after, { revisionId: 'r1', publicationId: 'p1' });
      }
      return env.accepted(dependent, { revisionId: 'r2', publicationId: 'p2' });
    });

    const first = await env.mount(basis);
    await first.appendDocument({ before: documents.before, after: documents.after,
      roots: documents.roots, label: INCIDENT_LABEL, step: removalStep() });
    await expect(first.flush()).rejects.toThrow('draft retained');
    await vi.waitFor(() => expect(first.getState().status).toBe('retry'));
    const owner = first.getState().ownerId!;

    // The unknown flight is retained verbatim: one intent, its exact oversized body.
    const [retained] = await env.outboxes.list(scope);
    const oversizedBody = retained.pending!.request.body;
    expect(retained.pending!.outcome).toMatchObject({ kind: 'retry' });
    expect(retained.intents).toHaveLength(1);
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
    expect(queued.pending!.request.key).toBe(retained.pending!.request.key);
    await first.dispose();

    // Reload: the retained bytes and the dependency survive, and replay in order.
    const reopened = await env.mount(basis);
    expect(reopened.getState()).toMatchObject({ status: 'recovery', recoverableOwners: [owner] });
    expect(sent).toHaveLength(1);
    await reopened.recover(owner);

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
