import { AstridRuntimeClient, type InstallerUpdateOutcome, type InstallerUpdateStatus, type InstallerUpdateHealth } from '@/integrations/runtime/client.ts';
import { INSTALLER_UPDATE_REASON_MESSAGES, type InstallerUpdateReason } from '@/integrations/runtime/installerUpdateReasons.ts';
import { ApiError } from '@/integrations/runtime/generated.ts';
import type { UpdateStatus } from './updateStatus.ts';
import { checkHostedUpdate, checkLocalUpdate } from './updateStatus.ts';
import { localUpdateStatus } from './pageUpdateStatus.ts';
import { installedReleaseOf } from './installedRelease.ts';
import { versionLabel, type ReleaseVersionMetadata } from './releaseVersion.ts';
import { activeTransition, noteRelease, type UpdatedTransition } from './liveUpdate.ts';

export interface UpdateOperationSnapshot {
  readonly health: InstallerUpdateHealth | null;
  readonly status: InstallerUpdateStatus | null;
  readonly releaseStatus: UpdateStatus | null;
  readonly pending: boolean;
  readonly error: string | null;
  readonly fresh: boolean;
  readonly restartRequired: boolean;
  /** The Runtime's refusal code from the last definite POST refusal, kept for diagnostics. */
  readonly refusalCode: string | null;
  /** Astrid was just updated under this page (a new instance on a higher release); shown briefly, then cleared. */
  readonly updated: UpdatedTransition | null;
}

/** Runtime refusal codes with a line of their own. Any other code reads as self-update-unavailable. */
const RUNTIME_REFUSAL_REASONS: ReadonlySet<string> = new Set(['busy', 'autostart-off', 'unsupported-service-manager', 'source', 'windows-upgrade-unsupported', 'legacy-update-record', 'acknowledgement-unknown', 'local-launcher']);
/** A 409's details.kind reports how an earlier update ended. It is an outcome, never a refusal reason. */
const CONFLICT_OUTCOMES: ReadonlySet<string> = new Set(['updated', 'rolled_back', 'failed']);
const OUTCOME_MESSAGES: Readonly<Record<InstallerUpdateOutcome, string>> = {
  updated: 'Astrid updated. Reload to continue.',
  rolled_back: 'The update did not finish. Astrid was restored to its previous version.',
  failed: 'The update did not complete. Download diagnostics to see why.',
};

function installerReasonOf(code: string): InstallerUpdateReason {
  return RUNTIME_REFUSAL_REASONS.has(code) ? code as InstallerUpdateReason : 'self-update-unavailable';
}

export function installerUpdateReasonOf(status: InstallerUpdateStatus | null | undefined): InstallerUpdateReason | null {
  if (!status) return null;
  // Without self_update this Astrid cannot run the recovery Update, so the recovery reads as a repair.
  if (status.state === 'recovery-needed') return status.self_update === true ? 'recovery-needed' : 'needs-repair';
  // 'none' is the Runtime saying it can update: no refusal to explain.
  if (!status.reason || status.reason === 'none') return null;
  return installerReasonOf(status.reason);
}

/** Only a Runtime that reports self_update can run an in-app update; a refusal reason keeps it from starting. */
export function canStartInstallerUpdate(status: InstallerUpdateStatus | null | undefined): boolean {
  if (!status || status.self_update !== true) return false;
  // A recovery is an in-app update only when the Runtime gives no refusal reason; a busy or policy reason refuses it.
  if (status.state === 'recovery-needed') return !status.reason || status.reason === 'none';
  return installerUpdateReasonOf(status) === null;
}

/** The Runtime's refusal code: details.reason only. */
function refusalCodeOf(cause: unknown): string | null {
  if (!(cause instanceof ApiError)) return null;
  const value = cause.details?.reason;
  return typeof value === 'string' && value ? value : null;
}

/** The Runtime's own message, without the code ApiError prefixes to it. */
function runtimeMessageOf(cause: ApiError): string {
  const prefix = `${cause.code}: `;
  const message = cause.message.startsWith(prefix) ? cause.message.slice(prefix.length) : cause.message;
  return /^HTTP \d+$/.test(message) ? '' : message;
}

/** A reason with its own line shows that line. A code with no line shows the generic line and the Runtime's message. A 409 shows the earlier outcome. */
function refusalMessageOf(cause: unknown, code: string | null): string {
  if (!(cause instanceof ApiError)) return UPDATE_START_UNAVAILABLE;
  if (code) {
    const reason = installerReasonOf(code);
    if (reason !== 'self-update-unavailable') return INSTALLER_UPDATE_REASON_MESSAGES[reason];
    return [INSTALLER_UPDATE_REASON_MESSAGES[reason], runtimeMessageOf(cause)].filter(Boolean).join(' ');
  }
  const kind = cause.details?.kind;
  if (cause.status === 409 && typeof kind === 'string' && CONFLICT_OUTCOMES.has(kind)) return OUTCOME_MESSAGES[kind as InstallerUpdateOutcome];
  return UPDATE_START_UNAVAILABLE;
}

/** The one line for a finished operation's outcome. Only the three outcomes have one; anything else is not a result. */
export function installerOutcomeMessage(outcome: string | null | undefined): string | null {
  return outcome && Object.prototype.hasOwnProperty.call(OUTCOME_MESSAGES, outcome) ? OUTCOME_MESSAGES[outcome as InstallerUpdateOutcome] : null;
}

/** Translate the Runtime's transaction vocabulary into a status a person can act on. */
export function installerUpdateStatusMessage(status: InstallerUpdateStatus | null | undefined): string | null {
  if (!status) return null;
  const reason = installerUpdateReasonOf(status);
  if (reason) return INSTALLER_UPDATE_REASON_MESSAGES[reason];
  if (status.state === 'active') return 'Update in progress. Astrid may disconnect while it restarts.';
  if (status.state === 'terminal') return installerOutcomeMessage(status.outcome) ?? 'The update finished. Check diagnostics for details.';
  return null;
}

/**
 * The operation's line for a surface that already resolved a reason. The generic self-update-unavailable line never
 * stands in for a real reason: when the resolution has one, the generic line is dropped and the resolution speaks.
 */
export function installerUpdateLine(status: InstallerUpdateStatus | null | undefined, resolvedReason?: InstallerUpdateReason): string | null {
  if (resolvedReason && resolvedReason !== 'self-update-unavailable' && installerUpdateReasonOf(status) === 'self-update-unavailable') return null;
  return installerUpdateStatusMessage(status);
}

/** A finished in-app update that did not complete: the one state whose next action is the plain install line. */
export function installerUpdateFailed(snapshot: Pick<UpdateOperationSnapshot, 'fresh' | 'pending' | 'error' | 'status'> | null | undefined): boolean {
  return !!snapshot && snapshot.fresh && !snapshot.pending && !snapshot.error && snapshot.status?.state === 'terminal' && snapshot.status.outcome === 'failed';
}

const UPDATE_STATUS_UNAVAILABLE = 'Could not check Astrid update status. Check your connection and try again.';
const UPDATE_START_UNAVAILABLE = 'Astrid could not start the update. Check its status before trying again.';

/** Page-owned operation, independent of any mounted notice or Settings panel. */
export class UpdateOperation {
  private snapshot: UpdateOperationSnapshot = { health: null, status: null, releaseStatus: null, pending: false, error: null, fresh: false, restartRequired: false, refusalCode: null, updated: null };
  private updatedTimer: ReturnType<typeof setTimeout> | null = null;
  private listeners = new Set<() => void>();
  private reading: Promise<void> | null = null;
  private posting = false;
  private uncertain = false;
  private operationId: string | null = null;
  private releaseIdentity: string | null = null;
  private acknowledgementBaseline: string | undefined;
  private refusal: string | null = null;
  constructor(private readonly client = new AstridRuntimeClient()) {
    // A transition recorded just before this page reloaded itself onto the updated Astrid is still shown.
    const carried = typeof window === 'undefined' ? null : activeTransition();
    if (carried) this.showUpdated(carried);
  }
  private showUpdated(transition: UpdatedTransition) {
    if (this.updatedTimer) clearTimeout(this.updatedTimer);
    this.snapshot = { ...this.snapshot, updated: transition };
    this.updatedTimer = setTimeout(() => { this.updatedTimer = null; this.publish({ updated: null }); }, Math.max(0, transition.until - Date.now()));
  }
  getSnapshot = () => this.snapshot;
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  private publish(patch: Partial<UpdateOperationSnapshot>) {
    this.snapshot = { ...this.snapshot, ...patch };
    this.listeners.forEach((listener) => listener());
  }
  refresh = (checkRelease = false): Promise<void> => {
    if (checkRelease) this.releaseIdentity = null;
    if (this.reading) return this.reading;
    this.reading = this.read().finally(() => { this.reading = null; });
    return this.reading;
  };
  private async read() {
    if (localUpdateStatus()) return this.readLocal();
    try {
      const [healthRead, statusRead] = await Promise.allSettled([this.client.readInstallerUpdateHealth(), this.client.readInstallerUpdateStatus()]);
      if (healthRead.status === 'rejected') throw healthRead.reason;
      const health = healthRead.value;
      if (this.snapshot.health && health.runtime_instance_id !== this.snapshot.health.runtime_instance_id) this.publish({ restartRequired: true });
      this.publish({ health });
      // Release ordering is independent of the F1 route. Older Runtimes can
      // report an installed release even when status is absent or denied;
      // K6 must still suppress a downgrade prompt on those installations.
      if (statusRead.status === 'rejected') this.publish({ fresh: false, error: UPDATE_STATUS_UNAVAILABLE });
      const identity = JSON.stringify([health.runtime_instance_id, installedReleaseOf(health)]);
      if (this.releaseIdentity !== identity || !this.snapshot.releaseStatus) {
        try {
          const releaseStatus = await checkHostedUpdate(health);
          this.releaseIdentity = identity;
          // A new instance on a higher release is an update that finished, however it was run.
          const transition = noteRelease(health.runtime_instance_id, releaseStatus.release);
          if (transition) this.showUpdated(transition);
          this.publish({ releaseStatus });
        } catch {
          // Release checks cannot manufacture a success or an executable action.
          this.publish({ releaseStatus: null });
        }
      }
      if (statusRead.status === 'rejected') throw statusRead.reason;
      const status = statusRead.value;
      if (this.operationId && status.operation_id !== this.operationId) {
        this.publish({ health, status: null, fresh: false, error: 'Update status does not match this request. Check again before taking another action.' });
        return;
      }
      // An unknown acknowledgement cannot be resolved by an old terminal result.
      if (this.uncertain && (!status.operation_id || status.operation_id === this.acknowledgementBaseline)) {
        this.publish({ health, status: null, fresh: false, error: 'The update acknowledgement was lost. Its result is not confirmed; check again before taking another action.' });
        return;
      }
      if (status.operation_id && (status.state === 'active' || this.uncertain)) {
        this.operationId = status.operation_id;
        this.uncertain = false;
      }
      const pending = this.posting || status.state === 'active';
      this.publish({ health, status, pending, fresh: true, error: this.refusal });
    } catch {
      this.publish({ fresh: false, error: UPDATE_STATUS_UNAVAILABLE });
    }
  }
  /**
   * A fully local page: the launcher's status names the releases, and the Runtime's health names the instance. The
   * Runtime's installer status is not read, because this page updates through its launcher, never the installer route.
   * The instance is the Runtime's and the checkout's together, so an update that moved either one is noticed.
   */
  private async readLocal() {
    try {
      // No restartRequired here: a local editor reloads itself onto the updated Astrid, and its launcher owns restarts.
      const health = await this.client.readInstallerUpdateHealth();
      this.publish({ health });
      const identity = JSON.stringify([health.runtime_instance_id, installedReleaseOf(health)]);
      if (this.releaseIdentity === identity && this.snapshot.releaseStatus) return;
      try {
        const releaseStatus = await checkLocalUpdate();
        this.releaseIdentity = identity;
        const transition = noteRelease(health.runtime_instance_id && `${health.runtime_instance_id}:${releaseStatus.app}`, releaseStatus.release);
        if (transition) this.showUpdated(transition);
        this.publish({ releaseStatus });
      } catch {
        this.publish({ releaseStatus: null });
      }
    } catch {
      // The editor's own status line speaks for a local page; an unreadable Runtime adds no line of its own here.
    }
  }
  start = async (validateDrafts: () => boolean): Promise<void> => {
    if (this.posting || this.snapshot.pending || !this.snapshot.fresh || !canStartInstallerUpdate(this.snapshot.status)) return;
    this.posting = true;
    this.publish({ pending: true, error: null, refusalCode: null });
    // Publishing can invoke subscribers synchronously. Recheck after it and
    // directly before dispatch; a local refusal is not an uncertain POST.
    let admitted = false;
    try { admitted = validateDrafts(); } catch { /* Fail closed. */ }
    if (!admitted) {
      this.posting = false;
      this.publish({ pending: false, error: 'Drafts changed before the update could start. Save them and try again.' });
      return;
    }
    this.refusal = null;
    this.operationId = null;
    this.acknowledgementBaseline = this.snapshot.status?.operation_id;
    try {
      const accepted = await this.client.startInstallerUpdate();
      this.operationId = accepted.operation_id;
      this.publish({ status: { available: true, self_update: true, state: 'active', operation_id: accepted.operation_id, result: accepted.message } });
    } catch (cause) {
      // Never retry a POST, even when its acknowledgement never arrived.
      const code = refusalCodeOf(cause);
      const definiteRefusal = cause instanceof ApiError && cause.status >= 400 && cause.status < 500
        && !String(code).includes('acknowledgement-unknown');
      this.uncertain = !definiteRefusal;
      const error = definiteRefusal ? refusalMessageOf(cause, code) : UPDATE_START_UNAVAILABLE;
      if (definiteRefusal) this.refusal = error;
      this.publish({ pending: !definiteRefusal, fresh: false, error, refusalCode: definiteRefusal ? code : null });
    } finally {
      this.posting = false;
      await this.refresh();
    }
  };
}

const operations = new WeakMap<typeof fetch, Map<string, UpdateOperation>>();
export function pageUpdateOperation(base: string): UpdateOperation {
  let byBase = operations.get(fetch);
  if (!byBase) operations.set(fetch, byBase = new Map());
  let operation = byBase.get(base);
  if (!operation) byBase.set(base, operation = new UpdateOperation());
  return operation;
}

export type LocalPageRefusal = 'update_busy' | 'non_fast_forward' | 'dirty';
export const LOCAL_PAGE_REFUSAL_MESSAGES: Record<LocalPageRefusal, string> = {
  update_busy: 'Another Astrid update is already running. Wait for it to finish, or update another way.',
  non_fast_forward: 'This checkout has local commits that Astrid cannot fast-forward over. Update another way.',
  dirty: 'Your local edits overlap files in this update. Astrid left them untouched; update another way.',
};

export type LocalPageUpdateState =
  | { readonly phase: 'idle' }
  | { readonly phase: 'running' }
  | { readonly phase: 'done'; readonly status: 'updated' | 'up-to-date' | 'recovered'; readonly message: string }
  | { readonly phase: 'refused'; readonly refusal: LocalPageRefusal; readonly message: string }
  | { readonly phase: 'failed'; readonly message: string };

const JSON_HEADERS = { Accept: 'application/json', 'Content-Type': 'application/json' } as const;
const REFUSALS = new Set<string>(['update_busy', 'non_fast_forward', 'dirty']);

function agentLines(value: unknown): readonly string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const lines = value.filter((line): line is string => typeof line === 'string' && line.length > 0);
  return lines.length ? lines : undefined;
}

/** The Agent's terminal receipt uses internal release numbers. Translate its copy only at the
 * display boundary; keep the original receipt in the operation and never rewrite diagnostic paths. */
export function localPageUpdateMessage(message: string, versions?: ReleaseVersionMetadata['versions']): string {
  return message.split('\n').map((line) => {
    if (line.startsWith('Details:')) return line;
    return line
      .replace(/\breleases before (\d+)\b/gi, (_, release: string) => {
        const label = versionLabel(Number(release), versions);
        return label === 'an earlier version' ? 'this version of Astrid' : `versions before ${label}`;
      })
      .replace(/\bRelease (\d+)\b(?!\.\d)/g, (_, release: string) => versionLabel(Number(release), versions))
      .replace(/\ban unknown release\b/g, 'an earlier version');
  }).join('\n');
}

async function readJson(response: Response): Promise<Record<string, unknown>> {
  const parsed: unknown = await response.json().catch(() => null);
  return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed as Record<string, unknown> : {};
}

/**
 * Settings "Update now" for the fully-local path. The Vite server hands over
 * the launcher's page url and secret from its 0600 receipt; the launcher does
 * the fenced update and relaunch, so its reply outlives the editor restart.
 * One POST per click, never retried.
 */
export class LocalPageUpdate {
  private state: LocalPageUpdateState = { phase: 'idle' };
  private listeners = new Set<() => void>();
  constructor(private readonly fetchImpl: typeof fetch = (...args) => fetch(...args)) {}
  getSnapshot = () => this.state;
  subscribe = (listener: () => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener); }; };
  private set(state: LocalPageUpdateState): LocalPageUpdateState {
    this.state = state;
    this.listeners.forEach((listener) => listener());
    return state;
  }
  reset = () => { if (this.state.phase !== 'running') this.set({ phase: 'idle' }); };

  start = async (): Promise<LocalPageUpdateState> => {
    if (this.state.phase === 'running') return this.state;
    this.set({ phase: 'running' });
    let target: { url: string; token: string };
    try {
      const response = await this.fetchImpl('/__astrid/local-update-page', { method: 'POST', body: '', cache: 'no-store', redirect: 'error', headers: JSON_HEADERS, signal: AbortSignal.timeout(8000) });
      const body = await readJson(response);
      if (!response.ok || typeof body.url !== 'string' || typeof body.token !== 'string') throw new Error('The update launcher is not available.');
      target = { url: body.url, token: body.token };
    } catch {
      return this.set({ phase: 'failed', message: 'The update launcher is not available. Check that the local editor is still running.' });
    }
    const requestId = Array.from(crypto.getRandomValues(new Uint8Array(16)), (byte) => byte.toString(16).padStart(2, '0')).join('');
    try {
      // No timeout: preparation can take minutes and the launcher owns recovery.
      const response = await this.fetchImpl(target.url, { method: 'POST', cache: 'no-store', redirect: 'error', headers: { ...JSON_HEADERS, Authorization: `Bearer ${target.token}` }, body: JSON.stringify({ requestId }) });
      const body = await readJson(response);
      if (response.status === 409 && typeof body.refusal === 'string' && REFUSALS.has(body.refusal)) {
        const refusal = body.refusal as LocalPageRefusal;
        return this.set({ phase: 'refused', refusal, message: LOCAL_PAGE_REFUSAL_MESSAGES[refusal] });
      }
      const result = body.result as { status?: unknown; message?: unknown } | undefined;
      if (response.ok && result && (result.status === 'updated' || result.status === 'up-to-date' || result.status === 'recovered')) {
        // A success with warnings carries the receipt's own lines (its headline, warning Next lines and Details); a plain success has one headline line.
        const receiptLines = agentLines(body.lines) ?? agentLines((result as { lines?: unknown }).lines);
        const updated = receiptLines && receiptLines.length > 1 ? receiptLines.join('\n') : 'Astrid updated.';
        return this.set({ phase: 'done', status: result.status, message: result.status === 'updated' ? updated : result.status === 'up-to-date' ? 'Astrid is up to date.' : receiptLines?.join('\n') ?? 'The update did not finish. Astrid was restored to its previous version.' });
      }
      // A settled run that did not update (or failed) carries the Agent's own
      // plain lines, its reason and the Next and Details lines included.
      const lines = agentLines(body.lines) ?? agentLines((result as { lines?: unknown } | undefined)?.lines);
      return this.set({ phase: 'failed', message: lines ? lines.join('\n') : 'The update did not complete. Download diagnostics to see why.' });
    } catch {
      return this.set({ phase: 'failed', message: 'The update result could not be confirmed. Check for updates before trying again.' });
    }
  };
}

let localPageUpdate: LocalPageUpdate | undefined;
/** Page-owned, so progress survives closing Settings. */
export function pageLocalUpdate(): LocalPageUpdate {
  return localPageUpdate ??= new LocalPageUpdate();
}
