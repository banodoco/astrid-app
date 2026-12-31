import { MISSING_TIMELINE_COPY, storedSaveFailure, type LocalSaveState } from '../commands/localSaveSession.ts';

/** What Try again runs. Computed with the headline, so the bar and its button can never disagree. */
export type SaveBarAction =
  /** A save conflict raised outside the local queue: resend on the latest head. */
  | 'conflict'
  | 'watchdog'
  /** The retained local chain: resend now, on the latest head when it was refused. */
  | 'local'
  /** The save session did not start: start it again (it recovers what is retained). */
  | 'restart'
  | 'draft'
  | 'pending'
  /** Nothing can be retried (a draft whose base no longer exists): only Discard is offered. */
  | 'none'
  /** A refused undo: no retry exists, so the only offered action is the existing discard-to-latest path. */
  | 'discard';

/**
 * The one description of "this timeline has unsaved work and nothing is sending it": what the save bar and the
 * badge both read. `refused` will not be accepted as it is, `waiting` is kept and will be sent again, `recovered`
 * is work found after a reload.
 */
export interface SaveBarInput {
  kind: 'refused' | 'waiting' | 'recovered';
  headline: string;
  since?: string;
  action: SaveBarAction;
  /** A durable edit whose guarded address changed after its authoring read. */
  guardedConflict?: true;
}

export interface SaveBarSources {
  local: LocalSaveState | null;
  /** The save session failed to start (its owner could not be claimed or recovered). */
  bootstrapFailed: boolean;
  recoveryDraft: {
    updatedAt: string; baseGone?: boolean; retainedConflict?: boolean;
    /** The draft never recorded the publication it was authored on, so its exact base is unprovable. */
    pinMissing?: boolean;
    /** The draft recorded a publication this timeline no longer has at that revision. */
    publicationMoved?: boolean;
  } | null;
  conflictExhausted: boolean;
  schemaIncompatible: boolean;
  watchdogTripped: boolean;
  saveError: string | null | undefined;
}

const text = (value: unknown): string | undefined => typeof value === 'string' && value ? value : undefined;
const reasonOf = (error: LocalSaveState['error']): string | undefined => error && typeof error === 'object' && !Array.isArray(error)
  ? text(error.message) : undefined;
/** Another tab holds this timeline's unsaved work, so this one cannot start a save session for it. */
export const HELD_ELSEWHERE_COPY = 'This timeline has unsaved changes open in another tab.';
const withoutPrefix = (message: string) => message.replace(/^Local document save retained: /, '');
/** A draft whose original acceptance pin was never recorded cannot be resent under any later head. */
export const RECOVERY_PIN_MISSING_COPY = 'These changes were made on a version Astrid can no longer identify, so they cannot be sent back. '
  + 'They are kept here — copy them out, or discard them to reload the timeline.';
/** The revision is still there, but the draft was authored on an acceptance of it this timeline no longer has. */
export const RECOVERY_PUBLICATION_MOVED_COPY = 'These changes were made on a different version of this timeline, so they cannot be sent back. '
  + 'Reload it to review the current version, or copy these changes out first.';
/** A read that never answered is a timeout, not a refusal: name it, and keep the restart action. */
export const BOOTSTRAP_TIMED_OUT_COPY = 'Astrid did not answer in time when starting this save. Try again to start it, or copy your changes out first.';
/** The Runtime's verified base for this timeline carries no acceptance identity to author against. */
export const BOOTSTRAP_MISSING_PIN_COPY = 'Astrid cannot tell which version of this timeline this save starts from, so it has not '
  + 'started. Try again, and reload the timeline if it keeps saying this.';
/** The timeline moved on since this editor read it, so the verified base and the editor no longer agree. */
export const BOOTSTRAP_PUBLICATION_MOVED_COPY = 'Astrid has a newer version of this timeline than the one open here, so saving has '
  + 'not started. Reload the timeline to save from its current version, or copy your changes out first.';
/** The Runtime was mid-change when it verified this save’s inputs, and accepted nothing. */
export const BOOTSTRAP_HEAD_BUSY_COPY = 'Astrid was finishing another change when this save started, so it was not accepted yet. '
  + 'Try again to start it.';

/**
 * A timeline (or its project) that is gone — archived, deleted, or a Runtime 404 for it — is terminal for this bar: every
 * retry resends the same request to the same missing document. It arrives as the classified rejection the local queue
 * stores, as the provider's own TimelineNotFoundError, or as the Runtime's `not_found: timeline not found` text, and
 * none of those texts is ever shown to the person as-is. A `not_found` for anything else (an immutable revision, an
 * object, a shot) says nothing about the timeline itself and stays an ordinary retryable failure.
 */
function missingTimeline(value: unknown): boolean {
  const record = value !== null && typeof value === 'object' && !Array.isArray(value)
    ? value as Record<string, unknown> : null;
  if (record?.kind === 'timeline_missing' || record?.code === 'timeline_not_found' || record?.name === 'TimelineNotFoundError') return true;
  const message = typeof value === 'string' ? value : text(record?.message) ?? '';
  return /^(?:not_found:\s*)?(?:timeline|project) not found\.?$/i.test(message)
    || /^timeline_not_found:/i.test(message)
    || /^Timeline \S+ not found\b/.test(message);
}

/** The single function from today's state to the bar. Returns null when everything is saved or in flight. */
export function saveBarInput(source: SaveBarSources): SaveBarInput | null {
  const { local } = source;
  // Checked before every other reason, including a save session that could not start: a session that restarts itself,
  // a replayed chain or a rebase all send the same request back to a timeline that is no longer there.
  const localFailed = !!local && (local.status === 'conflict' || local.status === 'error' || local.status === 'blocked');
  if ((localFailed && missingTimeline(local.error)) || missingTimeline(source.saveError)) {
    return { kind: 'refused', headline: MISSING_TIMELINE_COPY, action: 'none' };
  }
  if (source.bootstrapFailed) {
    const reason = reasonOf(local?.error) ?? 'The save session could not start.';
    switch (storedSaveFailure(local?.error)) {
      case 'missing-pin': return { kind: 'refused', headline: BOOTSTRAP_MISSING_PIN_COPY, action: 'restart' };
      case 'publication-moved': return { kind: 'refused', headline: BOOTSTRAP_PUBLICATION_MOVED_COPY, action: 'restart' };
      case 'head-busy': return { kind: 'refused', headline: BOOTSTRAP_HEAD_BUSY_COPY, action: 'restart' };
      case 'timed-out': return { kind: 'refused', headline: BOOTSTRAP_TIMED_OUT_COPY, action: 'restart' };
      case 'held-elsewhere': return { kind: 'refused', headline: HELD_ELSEWHERE_COPY, action: 'restart' };
      default: break;
    }
    return { kind: 'refused', headline: reason, action: 'restart' };
  }
  if (local?.notice) return { kind: 'refused', headline: local.notice, action: 'local' };
  if (source.recoveryDraft?.retainedConflict) {
    return { kind: 'recovered', headline: 'You have unsaved changes.', since: source.recoveryDraft.updatedAt, action: 'draft' };
  }
  // A refused undo cannot be re-applied against a newer timeline, and the
  // change it would undo is already published: notice on the latest version,
  // cleared through the one discard action (no Keep/Try again choice).
  if (local?.refusedUndo) {
    return { kind: 'refused', headline: 'Undo could not be applied because the timeline changed.', action: 'discard' };
  }
  const error = local?.error;
  if (local?.status === 'conflict' && error && typeof error === 'object' && !Array.isArray(error)
    && error.kind === 'conflict' && error.code === 'conflict') {
    return { kind: 'refused', headline: 'This timeline changed somewhere else.', action: 'local', guardedConflict: true };
  }
  if (local && ['conflict', 'error', 'blocked'].includes(local.status)) {
    const reason = reasonOf(local.error) ?? 'The Runtime did not accept this change.';
    return { kind: 'refused', headline: /already claimed/i.test(reason) ? HELD_ELSEWHERE_COPY : reason, action: 'local' };
  }
  if (source.conflictExhausted) return { kind: 'refused', headline: 'This timeline changed somewhere else.', action: 'conflict' };
  if (source.schemaIncompatible) {
    return { kind: 'refused', headline: 'The timeline could not be saved: the payload is incompatible with the server schema.', action: 'pending' };
  }
  if (local?.status === 'retry') {
    return { kind: 'waiting', headline: reasonOf(local.error) ?? 'The Runtime is not answering. Your changes are kept.', action: 'local' };
  }
  // Retained work found on load, before it has been replayed.
  if (local?.status === 'recovery') return { kind: 'recovered', headline: 'You have unsaved changes.', action: 'restart' };
  if (source.watchdogTripped) return { kind: 'waiting', headline: 'The save has not been confirmed. Your changes are kept.', action: 'watchdog' };
  if (source.recoveryDraft?.baseGone) {
    return { kind: 'refused', headline: 'These changes were made on a version that no longer exists.',
      since: source.recoveryDraft.updatedAt, action: 'none' };
  }
  // A draft without its original acceptance pin is not a version conflict to
  // resolve: nothing can re-apply it, and no reload invents the pin.
  if (source.recoveryDraft?.pinMissing) {
    return { kind: 'refused', headline: RECOVERY_PIN_MISSING_COPY, since: source.recoveryDraft.updatedAt, action: 'none' };
  }
  if (source.recoveryDraft?.publicationMoved) {
    return { kind: 'refused', headline: RECOVERY_PUBLICATION_MOVED_COPY, since: source.recoveryDraft.updatedAt, action: 'none' };
  }
  // A refusal reason comes before the generic "unsaved changes": a Try again that fails must say why.
  if (source.saveError) return { kind: 'refused', headline: withoutPrefix(source.saveError), action: source.recoveryDraft ? 'draft' : 'pending' };
  if (source.recoveryDraft) {
    return { kind: 'recovered', headline: 'You have unsaved changes.', since: source.recoveryDraft.updatedAt, action: 'draft' };
  }
  return null;
}
