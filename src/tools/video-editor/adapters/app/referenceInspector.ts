import type { CommitAcceptedMutation, HeadPin, HistoryEntry } from '@/integrations/runtime/timeline-commit-types.ts';
import { decodeAcceptedTimelineCommit } from '@/integrations/runtime/dataProvider.ts';
import type { TimelineCommitCapability } from '../../data/DataProvider.ts';
import {
  identifier, object, readOffer, type ReferenceEdit, type ReferenceInspector,
  type ReferenceTransport, type Refusal,
} from '../../data/referenceInspector.ts';

type History = Pick<TimelineCommitCapability, 'listTimelineCommits'>;

function refusal(error: unknown): Refusal {
  if (object(error) && error.code === 'conflict') {
    return { kind: 'moved', message: 'The shot or its providers changed. Refresh and choose again.' };
  }
  return { kind: 'refused', message: object(error) && identifier(error.message)
    ? error.message : 'Reference controls are unavailable. Reload the shot.' };
}

/** A reset can recreate a previous content revision. Match its immutable publication, never just the revision. */
async function verifyPublication(
  projectId: string, timelineId: string, history: History,
  input: ReferenceEdit, revision: string, publication: string,
) {
  let cursor: string | undefined;
  let head: HeadPin | undefined;
  const seen = new Set<string>();
  let found: HistoryEntry | undefined;
  do {
    const page = await history.listTimelineCommits(timelineId, cursor, 50);
    if (!identifier(page.head.revision_id) || !identifier(page.head.publication_id)) return null;
    if (head && (head.revision_id !== page.head.revision_id
      || head.publication_id !== page.head.publication_id)) return null;
    head = page.head;
    for (const entry of page.items) {
      if (entry.publication_id !== publication) continue;
      if (found) return null;
      found = entry;
    }
    if (page.next_cursor === null) break;
    if (!identifier(page.next_cursor) || seen.has(page.next_cursor)) return null;
    seen.add(page.next_cursor);
    cursor = page.next_cursor;
  } while (cursor);
  if (!found || found.intent !== 'recorded' || found.revision_id !== revision
    || found.previous?.revision_id !== input.expected_revision
    || found.receipt.receipt_id !== publication || found.receipt.project_id !== projectId
    || found.receipt.command_kind !== 'timeline.commit') return null;
  const result = found.receipt.result;
  if (!object(result) || result.accepted_revision_id !== revision
    || result.base_revision_id !== input.expected_revision
    || result.previous_publication_id !== found.previous.publication_id) return null;
  const response = { data: result, receipt: found.receipt } as CommitAcceptedMutation;
  return decodeAcceptedTimelineCommit(response, projectId, timelineId).accepted;
}

export function bindReferenceInspector(
  projectId: string, timelineId: string, transport: ReferenceTransport, history: History,
): ReferenceInspector {
  return {
    resolveMediaKinds: transport.resolveMediaKinds,
    async preview(input) {
      try {
        const response = await transport.preview(input);
        const offer = readOffer(response, input);
        if (offer) return { kind: 'preview', offer };
        return refusal(object(response) && response.ok === false ? response.error : null);
      } catch {
        return refusal(null);
      }
    },
    async edit(input) {
      let response: unknown;
      try {
        response = await transport.edit(input);
      } catch {
        return { kind: 'unknown' };
      }
      if (!object(response)) return { kind: 'unknown' };
      if (response.ok === false && object(response.error)) {
        if (response.error.code === 'outcome_unknown') return { kind: 'unknown' };
        if (response.error.code === 'read_failed') return { kind: 'read-failed' };
        return refusal(response.error);
      }
      const result = response.data;
      if (response.ok !== true || !object(result) || result.request_id !== input.request_id
        || !identifier(result.revision)) return { kind: 'read-failed' };
      if (result.unchanged === true && !result.publication_id && result.revision === input.expected_revision) {
        return { kind: 'unchanged' };
      }
      if (!identifier(result.publication_id) || result.unchanged === true) return { kind: 'read-failed' };
      try {
        const accepted = await verifyPublication(projectId, timelineId, history, input,
          result.revision, result.publication_id);
        if (accepted) return { kind: 'accepted', publicationId: accepted.publicationId, revisionId: accepted.revisionId };
      } catch {
        // A missing or malformed receipt must never trigger another write.
      }
      return { kind: 'read-failed' };
    },
  };
}
