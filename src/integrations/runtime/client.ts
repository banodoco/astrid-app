import { z } from 'zod';
import {
  ApiError,
  PROTOCOL,
  WorkspaceClient,
  type Handshake,
  type Health,
  type Capability,
  type ByteResponse,
  type Generation,
  type GenerationVariant,
  type Event,
  type ManagedOutput,
  type ManagedOutputExportReceipt,
  type MediaImportOperation as MediaImport,
  type MutationResult,
  type Page,
  type Project,
  type Realm,
  type Task,
  type ObjectLocation,
  type TimelineInspectionResult,
  type CommitAcceptedMutation,
  type CommitPreviewResponse,
  type CommitRequest,
  type HistoryPage,
  type MediaSelection,
  type MediaSelectionQuery,
  type VerifiedMedia,
  type Transport,
  type RequestBody,
  type DocumentPin,
  type AppStateAuthority,
} from './generated.ts';
import {
  RUNTIME_ACCEPTED_SCHEMA_DIGESTS,
  RUNTIME_TARGETED_EXECUTION_CAPABILITY,
} from './contract-metadata.ts';
import { runtimeApiBase, runtimeOrigin } from './connection.ts';
import { readLocalWorkspaceProjectSelection } from './localWorkspaceProjectSelection.ts';
import { loadWorkspaceRuntimeConfig, type WorkspaceRuntimeConfig } from './workspaceRuntimeConfig.ts';

// A client without an explicit `baseUrl` asks `runtimeApiBase()` on every request: same-origin
// `/api/runtime` locally (the connector/proxy injects the product credential), or the loopback
// gateway on the hosted build. It never caches the base, so a client built before boot still
// reaches the right place.
export const RUNTIME_CLIENT_VERSION = 'astrid-r1-consumer-20260911';
/** Pack management v1 is its own change scope, never implied by installer updates or asset inventory. */
export const PACK_MANAGEMENT_SCOPE = 'packs:manage';
/** The capability the Runtime advertises only while the selected installation carries the pack-management helper. */
export const PACK_MANAGEMENT_CAPABILITY = 'pack.management.v1';
export const RUNTIME_CLIENT_SCOPES = [
  'handshake',
  'installer:update',
  PACK_MANAGEMENT_SCOPE,
  'projects:read',
  'projects:write',
  'objects:read',
  'objects:write',
  'tasks:read',
  'tasks:write',
];
const FORBIDDEN_RUNTIME_ACTORS = new Set(['owner', 'astrid-pack-host', 'admin', 'worker']);
const workspaceResourceId = /^[A-Za-z0-9][A-Za-z0-9._~-]{0,127}$/;
const workspaceProjectTimestamp = z.iso.datetime({ offset: true })
  .refine(value => /T\d{2}:\d{2}:\d{2}/.test(value));
function workspaceProjectText(maxCodePoints: number) {
  return z.string().min(1).refine(value => Array.from(value).length <= maxCodePoints);
}
const workspaceProjectSelectionSchema = z.strictObject({
  actor_id: z.string().min(1),
  scope: z.literal('workspace'),
  project: z.strictObject({
    project_id: z.string().regex(workspaceResourceId),
    realm_id: z.string().regex(workspaceResourceId),
    slug: workspaceProjectText(128),
    name: workspaceProjectText(512),
    metadata: z.record(z.string(), z.unknown()),
    version: z.int().positive(),
    created_at: workspaceProjectTimestamp,
    updated_at: workspaceProjectTimestamp,
    archived: z.boolean().optional(),
  }),
  updated_at: z.string().min(1),
});

export interface RuntimeIdentityBinding {
  actorId: string;
  realmId: string;
  runtimeInstanceId: string;
}

/** Complete publication evidence read under one receiving authority. */
export interface PublishedGenerationHistory {
  authority: Readonly<AppStateAuthority>;
  project: Project;
  entries: Array<{ generation: Generation; variant: GenerationVariant; task: Task }>;
}

function freezeAppStateAuthority(authority: AppStateAuthority): Readonly<AppStateAuthority> {
  const frozen = Object.freeze({ ...authority });
  if (Object.keys(frozen).length !== 4
    || [frozen.actor_id, frozen.realm_id, frozen.runtime_instance_id, frozen.runtime_session_id]
      .some(value => typeof value !== 'string' || value.length === 0)) {
    throw new Error('expected_authority must contain the four verified identity fields');
  }
  return frozen;
}

function requireSameAuthority(expected: AppStateAuthority | undefined, actual: AppStateAuthority): void {
  if (expected && (Object.keys(actual) as Array<keyof AppStateAuthority>).some(key => actual[key] !== expected[key])) {
    throw new Error('Settings expected_authority changed; original work retained');
  }
}

function configuredRuntimeIdentity(): RuntimeIdentityBinding | undefined {
  const actorId = import.meta.env.VITE_WORKSPACE_RUNTIME_EXPECTED_ACTOR_ID?.trim();
  const realmId = import.meta.env.VITE_WORKSPACE_RUNTIME_EXPECTED_REALM_ID?.trim();
  const runtimeInstanceId = import.meta.env.VITE_WORKSPACE_RUNTIME_EXPECTED_INSTANCE_ID?.trim();
  const configured = [actorId, realmId, runtimeInstanceId].filter(Boolean).length;
  if (configured === 0) return undefined;
  if (configured !== 3) {
    throw new Error('Workspace Runtime launch identity is incomplete');
  }
  return { actorId, realmId, runtimeInstanceId };
}

// Without build-time launch ids (the paired path), the first healthy session a
// page observes for a base URL becomes its binding, shared by every client object
// because call sites construct clients ad hoc. A later session that sees another
// Runtime instance or realm is a restart, never a silent rebind: relaunch is
// required (a page reload starts a fresh observation) and drafts stay untouched.
export type ObservedRuntimeIdentities = Map<string, { actorId?: string; realmId: string; runtimeInstanceId: string; fencedReason?: string }>;
const RESTART_INSTANCE = 'Runtime restarted—relaunch workspace. The selected Runtime instance changed; your timeline draft is preserved.';
const RESTART_REALM = 'Runtime realm changed—relaunch workspace. The connected Runtime belongs to a different realm; your timeline draft is preserved.';
const observedRuntimeIdentities: ObservedRuntimeIdentities = new Map();
let pageRuntimeConfig: Promise<WorkspaceRuntimeConfig | undefined> | undefined;

function initializeWorkspaceRuntimeConfig(): Promise<WorkspaceRuntimeConfig | undefined> {
  if (!pageRuntimeConfig) {
    const fetchImpl = globalThis.fetch;
    // The runtime config is served by the local preview proxy, so only same-origin builds read it. The hosted
    // build has no identity compiled in and binds to the first healthy session it sees through the gateway.
    pageRuntimeConfig = typeof fetchImpl === 'function' && runtimeOrigin() === ''
      ? loadWorkspaceRuntimeConfig(configuredRuntimeIdentity(), fetchImpl.bind(globalThis))
      : Promise.resolve(configuredRuntimeIdentity());
  }
  return pageRuntimeConfig;
}

export function initializeWorkspaceRuntimeIdentity(): Promise<RuntimeIdentityBinding | undefined> {
  return initializeWorkspaceRuntimeConfig();
}

type RuntimeSession = { health: Health; handshake: Handshake; realm: Realm };
/** A negotiated session, held by reference so every client that shares it also shares its invalidation. */
type SessionSlot = { current: Promise<RuntimeSession> | null; inflight: Map<string, Promise<unknown>> };
// The App constructs clients ad hoc (a dozen hooks each call `new AstridRuntimeClient()`),
// and without sharing, every instance runs its own health + handshake + realm round trips: four
// handshakes on a cold load. Clients on the default browser transport with no private
// credentials share one slot per base URL and launch binding, so a page negotiates once.
// Slots are scoped to the `fetch` they were negotiated through, so replacing the
// global fetch (tests, instrumentation) starts from a clean slate.
const sharedSessionSlots = new WeakMap<object, Map<string, SessionSlot>>();
function sharedSlotFor(key: string): SessionSlot {
  const scope: object = typeof globalThis.fetch === 'function' ? globalThis.fetch : sharedSessionSlots;
  let slots = sharedSessionSlots.get(scope);
  if (!slots) sharedSessionSlots.set(scope, slots = new Map());
  let slot = slots.get(key);
  if (!slot) slots.set(key, slot = { current: null, inflight: new Map() });
  return slot;
}

// The Runtime door accepts exactly one product scope set per generation: the
// current set, the installer-update set, and the pre-update set. Optional
// scopes are dropped newest first, so a Runtime or credential that predates
// pack management keeps a working session while the missing capability is
// reported (never silently assumed).
const OPTIONAL_RUNTIME_CLIENT_SCOPES = [PACK_MANAGEMENT_SCOPE, 'installer:update'] as const;
const RUNTIME_CLIENT_SCOPE_LADDER: readonly string[][] = OPTIONAL_RUNTIME_CLIENT_SCOPES.reduce<string[][]>(
  (ladder, scope) => [...ladder, ladder[ladder.length - 1].filter((candidate) => candidate !== scope)],
  [[...RUNTIME_CLIENT_SCOPES]],
);
function hasExactScopes(actual: string[]): boolean {
  return RUNTIME_CLIENT_SCOPE_LADDER.some((expected) => {
    const sorted = [...expected].sort();
    return actual.length === sorted.length && [...actual].sort().every((scope, index) => scope === sorted[index]);
  });
}

export class RuntimeUnavailableError extends Error {
  readonly code = 'runtime_unavailable' as const;
  readonly recoveryAction: string;
  readonly status?: number;
  readonly causeCode?: string;
  readonly failureKind: 'storage' | 'admission' | 'transport' | 'unknown';

  constructor(cause: unknown, baseUrl: string) {
    const detail = cause instanceof Error ? cause.message : String(cause);
    const apiError = cause instanceof ApiError ? cause : undefined;
    const diagnostic = `${detail} ${apiError ? JSON.stringify(apiError.details) : ''}`;
    const storageFailure = /no space left on device|enospc|disk full|storage full/i.test(diagnostic);
    const admissionFailure = apiError?.code === 'realm_admission_failed'
      || /startup admission|integrity check|dependency_graph_mismatch/i.test(diagnostic);
    const failureKind = storageFailure
      ? 'storage'
      : admissionFailure
        ? 'admission'
        : apiError
          ? 'unknown'
          : 'transport';
    super(
      `Workspace Runtime is unavailable at ${baseUrl}: ${detail}. `
      + (storageFailure
        ? 'The Runtime reported a storage-capacity failure; your timeline draft is preserved.'
        : admissionFailure
          ? 'The Runtime failed its startup or integrity checks; your timeline draft is preserved.'
          : 'Start the supported Runtime and configure its authenticated connector, then retry.'),
    );
    this.name = 'RuntimeUnavailableError';
    this.status = apiError?.status;
    this.causeCode = apiError?.code;
    this.failureKind = failureKind;
    this.recoveryAction = storageFailure
      ? 'Check the Runtime data volume and restart it, then retry; your timeline draft is preserved.'
      : admissionFailure
        ? 'Repair or restore the Runtime realm, restart it, then retry; your timeline draft is preserved.'
        : 'Start the supported Runtime and configure its authenticated connector, then retry.';
  }
}

export class RuntimeAuthenticationError extends Error {
  readonly code = 'runtime_authentication' as const;
  readonly status = 401 as const;
  readonly recoveryAction = 'Provide an authenticated connector credential and retry.';

  constructor(baseUrl: string) {
    super(
      `Workspace Runtime authentication failed at ${baseUrl}: the credential was rejected or revoked. `
      + 'Provide an authenticated connector credential and retry.',
    );
    this.name = 'RuntimeAuthenticationError';
  }
}

export class RuntimeCompatibilityError extends Error {
  readonly code = 'runtime_incompatible' as const;
  readonly recoveryAction: string;

  constructor(public readonly kind: 'schema' | 'capability' | 'identity', public readonly detail: string, baseUrl: string) {
    const recoveryAction = kind === 'schema'
      ? 'Update Astrid on this computer, then reconnect.'
      : kind === 'identity'
        ? 'Restart the selected Astrid Runtime and reconnect to the same workspace.'
        : 'Use a Runtime that supports this capability, then retry.';
    super(`Workspace Runtime at ${baseUrl} is incompatible (${kind}): ${detail}. ${recoveryAction}`);
    this.name = 'RuntimeCompatibilityError';
    this.recoveryAction = recoveryAction;
  }
}

export type RuntimeConnectorError = RuntimeAuthenticationError | RuntimeUnavailableError | RuntimeCompatibilityError;

export type InstallerUpdateStatusState = 'none' | 'active' | 'terminal' | 'recovery-needed';
export type InstallerUpdateOutcome = 'updated' | 'rolled_back' | 'failed';
export { INSTALLER_UPDATE_REASON_MESSAGES, type InstallerUpdateReason } from './installerUpdateReasons.ts';

/** Raw, read-only installer status returned by the Runtime producer. */
export interface InstallerUpdateStatus {
  /** Launcher presence only. It is true on platforms where the helper fails, so it never gates an in-app update. */
  available: boolean;
  /** True only when this Runtime can run the in-app update. A missing field reads as false. */
  self_update?: boolean;
  state: InstallerUpdateStatusState;
  operation_id?: string;
  result?: string;
  outcome?: InstallerUpdateOutcome;
  target_release?: number | string;
  accepted_at?: number | string;
  log_path?: string;
  reason?: string;
}

/** The producer's update capability is only whether its transient launcher exists. */
export type InstallerUpdateCapability = Pick<InstallerUpdateStatus, 'available' | 'reason'>;

/** Successful durable acceptance of an update request. */
export interface InstallerUpdateAcceptance {
  accepted: true;
  state: 'accepted';
  operation_id: string;
  message: string;
}

/** Startup identity exposed by the authenticated health endpoint. */
export interface InstallerUpdateHealth extends Omit<Health, 'identity'> {
  identity?: { managed_by?: string | null; release?: number; [key: string]: unknown } | null;
}

export interface InstallerUpdateEligibilityRefusal {
  reason: string;
  message: string;
}

function objectValue(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

function validateInstallerUpdateStatus(value: unknown): InstallerUpdateStatus {
  if (!objectValue(value) || typeof value.available !== 'boolean'
    || !['none', 'active', 'terminal', 'recovery-needed'].includes(String(value.state))) {
    throw new Error('invalid installer update status response');
  }
  if (value.operation_id !== undefined && typeof value.operation_id !== 'string') throw new Error('invalid installer update operation id');
  if (value.result !== undefined && typeof value.result !== 'string') throw new Error('invalid installer update result');
  if (value.outcome !== undefined && !['updated', 'rolled_back', 'failed'].includes(String(value.outcome))) throw new Error('invalid installer update outcome');
  if (value.target_release !== undefined && typeof value.target_release !== 'string' && typeof value.target_release !== 'number') throw new Error('invalid installer update target release');
  if (value.accepted_at !== undefined && typeof value.accepted_at !== 'string' && typeof value.accepted_at !== 'number') throw new Error('invalid installer update acceptance time');
  if (value.log_path !== undefined && typeof value.log_path !== 'string') throw new Error('invalid installer update log path');
  if (value.reason !== undefined && (typeof value.reason !== 'string' || !value.reason)) throw new Error('invalid installer update reason');
  if (value.self_update !== undefined && typeof value.self_update !== 'boolean') throw new Error('invalid installer update self-update flag');
  return value as unknown as InstallerUpdateStatus;
}

function validateInstallerUpdateAcceptance(value: unknown): InstallerUpdateAcceptance {
  if (!objectValue(value) || value.accepted !== true || value.state !== 'accepted'
    || typeof value.operation_id !== 'string' || !/^[0-9a-f]{32}$/.test(value.operation_id)
    || typeof value.message !== 'string') {
    throw new Error('invalid installer update acceptance response');
  }
  return value as unknown as InstallerUpdateAcceptance;
}

function validateInstallerUpdateHealth(value: unknown): InstallerUpdateHealth {
  if (!objectValue(value) || (value.status !== 'ok' && value.status !== 'degraded')
    || value.protocol !== PROTOCOL || typeof value.schema_digest !== 'string'
    || typeof value.runtime_instance_id !== 'string' || typeof value.runtime_session_id !== 'string'
    || typeof value.runtime_epoch !== 'number'
    || (value.identity !== undefined && value.identity !== null && !objectValue(value.identity))) {
    throw new Error('invalid installer update health response');
  }
  const identity = objectValue(value.identity) ? value.identity : undefined;
  return {
    ...value,
    ...(typeof identity?.release === 'number' ? { release: identity.release } : {}),
  } as unknown as InstallerUpdateHealth;
}

/** The fixed pack-management v1 request envelope the Runtime door dispatches to the installation. */
export type PackManagementRequest =
  | { version: 1; action: 'view' | 'choices' }
  | { version: 1; action: 'preview'; revision: number; selected: string[]; declined: string[]; restored?: string[] }
  | { version: 1; action: 'commit'; revision: number; selected: string[]; declined: string[]; restored?: string[];
      identities: Record<string, string>; review: PackManagementReview; attempt_id: string }
  | { version: 1; action: 'cancel'; attempt_id: string };

/** A staged offer. Removed companions are selectable only through explicit restoration. */
export interface PackManagementChoices {
  revision: number;
  offered: string[];
  restorable: string[];
}

/** One proposed companion selection, at the collection revision a confirmation must carry back. */
export interface PackManagementSelection {
  /** The collection revision the view reported; a stale preview is refused, never silently re-based. */
  revision: number;
  selected: string[];
  declined: string[];
  restored?: string[];
}

/** The complete staged impact. Echo it unchanged, including on a lost-response retry. */
export interface PackManagementReview {
  commit: string;
  source: string;
  release: string;
  decision: string;
  roots: string[];
  staged: Record<string, string>;
  removed: string[];
  dependents: string[];
}

/** One approved companion selection, bound to the staged identities it previewed. */
export interface PackManagementCommit extends PackManagementSelection {
  review: PackManagementReview;
  /** Staged identity per companion id; must cover exactly `selected ∪ declined`. */
  identities: Record<string, string>;
  /** The caller's attempt id; an identical retry reuses the committed Agent receipt. */
  attemptId: string;
}

/** One relationship edge, listed in both directions (`extends`/`extended_by`, ...). */
export interface PackManagementEdge {
  pack_id: string;
  point: string;
  owner: string | null;
  contribution: string;
  key: string;
  state: string;
}

/**
 * A declared public call; the display summary is never part of the identity.
 * Actual-use rows omit the summary, so it is optional.
 */
export interface PackManagementCall {
  host: string;
  entry: string;
  operation: string;
  version: number;
  summary?: string;
}

/** Actual use, carried only with an execution receipt. */
export interface PackManagementUse extends PackManagementCall {
  pack_id: string;
  receipt: Record<string, unknown>;
}

/** One public entry of a pack, active only when the pack is installed. */
export interface PackManagementEntry {
  id: string;
  active: boolean;
}

/** One diagnosed relationship problem (quarantined, disabled, shadowed or a repeated key). */
export interface PackManagementProblem {
  kind: string;
  id: string;
  point: string | null;
  path: string;
  error: string;
  fix: string;
  [field: string]: unknown;
}

/** One pack row of the PK-1 relationship projection. */
export interface PackManagementPack {
  pack_id: string;
  installed: boolean;
  origin: unknown;
  source: unknown;
  commit: unknown;
  digest: unknown;
  public_entries: PackManagementEntry[];
  requires: string[];
  required_by: string[];
  recommends: string[];
  recommended_by: string[];
  extends: PackManagementEdge[];
  extended_by: PackManagementEdge[];
  calls: PackManagementCall[];
  used_by: PackManagementUse[];
}

/** The PK-1 read-only relationship view over admitted packs and extension points. */
export interface PackManagementView {
  version: 1;
  revision: number;
  transaction_id: string | null;
  packs: PackManagementPack[];
  problems: PackManagementProblem[];
}

/** The lock-free add/remove impact of one proposed companion selection. */
export interface PackManagementPreview {
  review: PackManagementReview;
  /** The collection revision this preview was computed at. */
  revision: number;
  /** The source commit the staged release would pin. */
  commit: string;
  offered: string[];
  restored?: string[];
  restorable_identities?: Record<string, string>;
  identities: Record<string, string>;
  add: string[];
  remove: string[];
  kept: string[];
  /** One (host, child, reason) row per companion the selection skipped. */
  skipped: Array<[string, string, string]>;
}

/** The durable receipt of one committed selection. */
export interface PackManagementReceipt {
  attempt_id: string;
  preview_revision: number;
  revision: number;
  transaction_id: string;
  changed_ids: string[];
  /** True when an identical retry reused the committed Agent receipt instead of minting a new attempt. */
  replayed: boolean;
}

/** A local cancellation acknowledgement; the Runtime writes nothing. */
export interface PackManagementCancellation {
  version: 1;
  cancelled: true;
  attempt_id: string;
}

/** Why pack management v1 is unavailable to this session. */
export type PackManagementUnavailableReason = 'runtime-too-old' | 'installation-without-helper';

export interface PackManagementAvailability {
  available: boolean;
  reason?: PackManagementUnavailableReason;
  message?: string;
}

const PACK_MANAGEMENT_UNAVAILABLE_MESSAGES: Readonly<Record<PackManagementUnavailableReason, string>> = Object.freeze({
  'runtime-too-old': 'This Astrid Runtime is older than pack management. Update Astrid, then reconnect.',
  'installation-without-helper': 'This installation cannot manage packs. Update Astrid to a release that includes pack management.',
});

/**
 * The negotiated session's pack-management v1 availability, from its granted
 * scope and advertised capability. The scope is the change grant the door
 * requires; the capability is a property of the selected installation. Either
 * one missing is reported, never silently assumed.
 */
export function packManagementAvailabilityOf(
  handshake: Pick<Handshake, 'scopes' | 'capabilities'>,
): PackManagementAvailability {
  if (!handshake.scopes.includes(PACK_MANAGEMENT_SCOPE)) {
    return { available: false, reason: 'runtime-too-old', message: PACK_MANAGEMENT_UNAVAILABLE_MESSAGES['runtime-too-old'] };
  }
  if (!handshake.capabilities.includes(PACK_MANAGEMENT_CAPABILITY)) {
    return { available: false, reason: 'installation-without-helper', message: PACK_MANAGEMENT_UNAVAILABLE_MESSAGES['installation-without-helper'] };
  }
  return { available: true };
}

/** The Runtime's pack-management refusal reason, when the failure carries one. */
export function packManagementRefusalReason(error: unknown): string | undefined {
  if (!(error instanceof ApiError)) return undefined;
  const reason = error.details?.reason;
  return typeof reason === 'string' && reason ? reason : undefined;
}

function packManagementStrings(value: unknown, field: string): string[] {
  if (!Array.isArray(value) || value.some((item) => typeof item !== 'string')) {
    throw new Error(`invalid pack management ${field}`);
  }
  return value as string[];
}

function packManagementIdentities(value: unknown): Record<string, string> {
  if (!objectValue(value) || Object.values(value).some((item) => typeof item !== 'string')) {
    throw new Error('invalid pack management identities');
  }
  return value as Record<string, string>;
}

function packManagementEdge(value: unknown): PackManagementEdge {
  if (!objectValue(value) || typeof value.pack_id !== 'string' || typeof value.point !== 'string'
    || (value.owner !== null && typeof value.owner !== 'string')
    || typeof value.contribution !== 'string' || typeof value.key !== 'string'
    || typeof value.state !== 'string') {
    throw new Error('invalid pack management relationship edge');
  }
  return value as unknown as PackManagementEdge;
}

function packManagementCall(value: unknown): PackManagementCall {
  if (!objectValue(value) || typeof value.host !== 'string' || typeof value.entry !== 'string'
    || typeof value.operation !== 'string' || typeof value.version !== 'number'
    || (value.summary !== undefined && typeof value.summary !== 'string')) {
    throw new Error('invalid pack management public call');
  }
  return value as unknown as PackManagementCall;
}

function packManagementUse(value: unknown): PackManagementUse {
  if (!objectValue(value) || typeof value.pack_id !== 'string' || !objectValue(value.receipt)) {
    throw new Error('invalid pack management use');
  }
  return { ...packManagementCall(value), pack_id: value.pack_id, receipt: value.receipt };
}

function packManagementProblem(value: unknown): PackManagementProblem {
  if (!objectValue(value) || typeof value.kind !== 'string' || typeof value.id !== 'string') {
    throw new Error('invalid pack management problem');
  }
  return value as unknown as PackManagementProblem;
}

function packManagementPack(value: unknown): PackManagementPack {
  if (!objectValue(value) || typeof value.pack_id !== 'string' || typeof value.installed !== 'boolean'
    || !Array.isArray(value.public_entries) || !Array.isArray(value.extends) || !Array.isArray(value.extended_by)
    || !Array.isArray(value.calls) || !Array.isArray(value.used_by)) {
    throw new Error('invalid pack management pack row');
  }
  const publicEntries = value.public_entries.map((entry) => {
    if (!objectValue(entry) || typeof entry.id !== 'string' || typeof entry.active !== 'boolean') {
      throw new Error('invalid pack management public entry');
    }
    return { id: entry.id, active: entry.active };
  });
  return {
    ...value,
    public_entries: publicEntries,
    requires: packManagementStrings(value.requires, 'requires'),
    required_by: packManagementStrings(value.required_by, 'required_by'),
    recommends: packManagementStrings(value.recommends, 'recommends'),
    recommended_by: packManagementStrings(value.recommended_by, 'recommended_by'),
    extends: value.extends.map(packManagementEdge),
    extended_by: value.extended_by.map(packManagementEdge),
    calls: value.calls.map(packManagementCall),
    used_by: value.used_by.map(packManagementUse),
  } as unknown as PackManagementPack;
}

function packManagementView(value: unknown): PackManagementView {
  if (!objectValue(value) || value.version !== 1 || !Number.isSafeInteger(value.revision)
    || (value.transaction_id !== null && typeof value.transaction_id !== 'string')
    || !Array.isArray(value.packs) || !Array.isArray(value.problems)) {
    throw new Error('invalid pack management view response');
  }
  return {
    ...value,
    packs: value.packs.map(packManagementPack),
    problems: value.problems.map(packManagementProblem),
  } as unknown as PackManagementView;
}

/** Decode both fresh previews and the exact review kept across a Settings reload. */
export function packManagementReview(value: unknown): PackManagementReview {
  const fields = ['commit', 'source', 'release', 'decision', 'roots', 'staged', 'removed', 'dependents'];
  const hex = /^[a-f0-9]{64}$/;
  const id = /^[A-Za-z0-9][A-Za-z0-9._~:-]{0,255}$/;
  if (!objectValue(value) || Object.keys(value).length !== fields.length
    || !fields.every((field) => Object.prototype.hasOwnProperty.call(value, field))
    || typeof value.commit !== 'string' || !/^[a-f0-9]{40}$/.test(value.commit)
    || typeof value.release !== 'string' || !hex.test(value.release)
    || typeof value.source !== 'string' || !hex.test(value.source)
    || typeof value.decision !== 'string' || !hex.test(value.decision)) {
    throw new Error('invalid pack management review');
  }
  const ids = (field: string) => {
    const list = packManagementStrings(value[field], field);
    if (list.length > 64 || new Set(list).size !== list.length || list.some((item) => !id.test(item))) {
      throw new Error('invalid pack management review ids');
    }
    return list;
  };
  const roots = ids('roots');
  const staged = packManagementIdentities(value.staged);
  if (!roots.length || !roots.every((root) => Object.prototype.hasOwnProperty.call(staged, root))
    || Object.keys(staged).length > 64
    || Object.entries(staged).some(([key, digest]) => !id.test(key) || !hex.test(digest))) {
    throw new Error('invalid pack management staged roots');
  }
  return {
    commit: value.commit, source: value.source, release: value.release, decision: value.decision,
    roots, staged, removed: ids('removed'), dependents: ids('dependents'),
  };
}

function packManagementPreview(value: unknown): PackManagementPreview {
  if (!objectValue(value) || !Number.isSafeInteger(value.revision) || typeof value.commit !== 'string'
    || !Array.isArray(value.skipped)) {
    throw new Error('invalid pack management preview response');
  }
  const review = packManagementReview(value.review);
  if (review.commit !== value.commit) throw new Error('inconsistent pack management review');
  const skipped = value.skipped.map((row) => {
    if (!Array.isArray(row) || row.length !== 3 || row.some((item) => typeof item !== 'string')) {
      throw new Error('invalid pack management skipped companion');
    }
    return row as [string, string, string];
  });
  return {
    ...value,
    review,
    offered: packManagementStrings(value.offered, 'offered'),
    ...(value.restored !== undefined && { restored: packManagementStrings(value.restored, 'restored') }),
    ...(value.restorable_identities !== undefined && {
      restorable_identities: packManagementIdentities(value.restorable_identities),
    }),
    identities: packManagementIdentities(value.identities),
    add: packManagementStrings(value.add, 'add'),
    remove: packManagementStrings(value.remove, 'remove'),
    kept: packManagementStrings(value.kept, 'kept'),
    skipped,
  } as unknown as PackManagementPreview;
}

function packManagementReceipt(value: unknown): PackManagementReceipt {
  if (!objectValue(value) || typeof value.attempt_id !== 'string' || !Number.isSafeInteger(value.preview_revision)
    || !Number.isSafeInteger(value.revision) || typeof value.transaction_id !== 'string'
    || typeof value.replayed !== 'boolean') {
    throw new Error('invalid pack management receipt response');
  }
  return { ...value, changed_ids: packManagementStrings(value.changed_ids, 'changed_ids') } as unknown as PackManagementReceipt;
}

function packManagementCancellation(value: unknown): PackManagementCancellation {
  if (!objectValue(value) || value.version !== 1 || value.cancelled !== true || typeof value.attempt_id !== 'string') {
    throw new Error('invalid pack management cancellation response');
  }
  return value as unknown as PackManagementCancellation;
}

export function isRuntimeUnavailableFailure(error: unknown): boolean {
  if (error instanceof RuntimeUnavailableError) return true;
  if (!(error instanceof ApiError)) return false;
  return error.status >= 500
    || error.code === 'realm_admission_failed'
    || error.code === 'runtime_unhealthy'
    || error.code === 'service_unavailable';
}

export function isRuntimeConflict(error: unknown): error is ApiError {
  if (!(error instanceof ApiError) || error.status !== 409) return false;
  if (error.code === 'realm_admission_failed' || error.code === 'runtime_unhealthy') return false;
  if (error.details?.status === 'conflict') return true;
  // The stale-head 409 is typed `refused` too; its reason, not its status, says it is head contention.
  if (error.code === 'conflict' && error.details?.reason === 'stale_head') return true;
  if (error.details?.status === 'refused') return false;
  if (error.code === 'timeline_version_conflict' || error.code === 'stale_write') return true;
  // Classify on structure, never on message wording. The Runtime's stale-head
  // 409 (publish and restore) carries details.reason = 'stale_head'; its other
  // compare-and-swap 409s carry the numeric {expected, actual} pair.
  if (error.code !== 'conflict') return false;
  const details = error.details ?? {};
  return details.reason === 'stale_head' || (typeof details.expected === 'number' && typeof details.actual === 'number');
}

export type RuntimeCommitFailureKind =
  | 'conflict'
  | 'refused'
  | 'validation'
  | 'authorization'
  | 'storage'
  | 'unknown'
  /** 413: the exact request body can never be accepted; retrying cannot help. */
  | 'too_large'
  /** 404/405: this Runtime has no commit route for the request; retrying cannot help. */
  | 'unsupported_route'
  /** Any other 4xx except 408/409/429: a permanent refusal of the exact request. */
  | 'rejected_request';

/** Classify commit failures from the typed Runtime status/reason fields. */
export function classifyRuntimeCommitFailure(error: unknown): RuntimeCommitFailureKind {
  if (!(error instanceof ApiError)) return 'unknown';
  // These typed refusals leave the exact request retryable, including 409
  // head contention. Keep them in the session's unknown-outcome retry lane.
  if (error.details?.reason === 'head_busy' || error.details?.reason === 'runtime_unavailable') return 'unknown';
  // Head contention: the base moved, so the request is stale and a rebase onto the new head can resend it.
  if (error.status === 409 && error.details?.reason === 'stale_head') return 'conflict';
  const status = error.details?.status;
  if (status === 'conflict') return 'conflict';
  if (status === 'refused') return 'refused';
  if (error.status === 401 || error.status === 403) return 'authorization';
  if (error.status === 400 || error.status === 422) return 'validation';
  if (/storage|disk|space/i.test(error.code) || /storage|disk|space/i.test(String(error.details?.reason ?? ''))) return 'storage';
  if (error.status >= 500) return 'unknown';
  // Permanent client errors: the same bytes will be refused again, so they must
  // not stay at the outbox head as "retry". 408 (timeout) and 429 (rate limit) stay retryable.
  if (error.status === 413) return 'too_large';
  if (error.status === 404 || error.status === 405) return 'unsupported_route';
  // Any other 409 (for example a media-selection digest conflict) is a refusal
  // of the exact request: resending identical bytes can never succeed, so it is
  // a dischargeable conflict. Only head_busy/runtime_unavailable (above) retry.
  if (error.status === 409) return 'conflict';
  if (error.status >= 400 && error.status < 500 && error.status !== 408 && error.status !== 429) {
    return 'rejected_request';
  }
  return 'unknown';
}

/**
 * A canonical payload disagreement is a schema/persistence defect, not a
 * stale-head conflict. It must stop the save retry loop and keep the draft
 * available for correction.
 */
export function isRuntimeCanonicalPayloadConflict(error: unknown): error is ApiError {
  return error instanceof ApiError
    && error.status === 409
    && error.details?.reason === 'canonical_payload_mismatch';
}

export class AstridRuntimeClient {
  /** Set only when the caller pinned a base; otherwise every read resolves `runtimeApiBase()`. */
  private readonly pinnedBaseUrl: string | undefined;
  private readonly token: string | undefined;
  private readonly transport: Transport | undefined;
  private readonly workspaceClients = new Map<string, WorkspaceClient>();
  private expectedIdentity: RuntimeIdentityBinding | undefined;
  /** A default client with no pinned launch binding adopts the page's runtime config on its first session. */
  private usesRuntimeConfig: boolean;
  private readonly readOnly: boolean;
  private discoveryBinding: { identity?: RuntimeIdentityBinding } = {};
  private readonly signal: AbortSignal | undefined;
  /** A status-only session can read the workspace while its cold Runtime is degraded. */
  private statusSession: Promise<RuntimeSession> | null = null;
  private readonly identityStore: ObservedRuntimeIdentities;
  /** A private slot (token, transport or injected store); undefined means the page-shared slot for the current base. */
  private readonly ownSlot: SessionSlot | undefined;

  constructor(options: {
    baseUrl?: string; token?: string; transport?: Transport; expectedIdentity?: RuntimeIdentityBinding;
    /** Catalog reads may follow local discovery after a restart; this client cannot mutate. */
    readOnly?: boolean;
    /** Observation store; the browser shares one per page, an injected transport (tests/CLI) gets its own. */
    identityStore?: ObservedRuntimeIdentities;
    /** Cancel this caller's requests without cancelling a shared browser session. */
    signal?: AbortSignal;
  } = {}) {
    this.identityStore = options.identityStore ?? (options.transport || options.readOnly ? new Map() : observedRuntimeIdentities);
    this.pinnedBaseUrl = options.baseUrl;
    this.readOnly = options.readOnly === true;
    this.expectedIdentity = options.expectedIdentity ?? configuredRuntimeIdentity();
    this.usesRuntimeConfig = (options.baseUrl === undefined || this.readOnly)
      && !options.expectedIdentity && !options.transport && !options.token;
    // Browser credentials are supplied by the authenticated connector/proxy.
    // A token is accepted for direct test/CLI clients, but is never persisted.
    this.token = options.token;
    this.transport = options.transport;
    this.signal = options.signal;
    this.ownSlot = options.token || options.transport || options.identityStore || options.signal
      ? { current: null, inflight: new Map() }
      : undefined;
  }

  /** The Runtime base this client talks to, resolved now (see `connection.ts`). */
  get baseUrl(): string {
    return this.pinnedBaseUrl ?? runtimeApiBase();
  }

  private get client(): WorkspaceClient {
    const base = this.baseUrl;
    let client = this.workspaceClients.get(base);
    if (!client) {
      const signal = this.signal;
      const transport: Transport | undefined = signal ? async (method, path, headers, body) => {
        signal.throwIfAborted();
        if (this.transport) {
          const response = await this.transport(method, path, headers, body);
          signal.throwIfAborted();
          return response;
        }
        const response = await fetch(`${base.replace(/\/$/, '')}${path}`, {
          method, headers, body: body as BodyInit | undefined, signal,
        });
        const bytes = new Uint8Array(await response.arrayBuffer());
        signal.throwIfAborted();
        const responseHeaders: Record<string, string> = {};
        response.headers.forEach((value, key) => { responseHeaders[key] = value; });
        return { status: response.status, headers: responseHeaders, body: bytes };
      } : this.transport;
      this.workspaceClients.set(base, client = new WorkspaceClient(base, this.token, transport));
    }
    return client;
  }

  /** A cancellable attempt keeps identity fences but never joins another attempt's in-flight reads. */
  withSignal(signal: AbortSignal): AstridRuntimeClient {
    const client = new AstridRuntimeClient({
      baseUrl: this.pinnedBaseUrl, token: this.token, transport: this.transport,
      expectedIdentity: this.expectedIdentity, readOnly: this.readOnly,
      identityStore: this.identityStore, signal,
    });
    client.usesRuntimeConfig = this.usesRuntimeConfig;
    client.discoveryBinding = this.discoveryBinding;
    return client;
  }

  /** One slot per resolved base and launch binding, so a page negotiates once per base. */
  private get slot(): SessionSlot {
    return this.ownSlot ?? sharedSlotFor(JSON.stringify([this.baseUrl, this.expectedIdentity ?? null, this.readOnly]));
  }

  /** Refuse every operation once any client sharing this binding saw a restart. */
  assertNotFenced(): void {
    const reason = this.identityStore.get(this.baseUrl)?.fencedReason;
    if (reason) throw new RuntimeCompatibilityError('identity', reason, this.baseUrl);
  }

  private fence(reason: string): never {
    const bound = this.identityStore.get(this.baseUrl);
    if (bound) bound.fencedReason = reason;
    throw new RuntimeCompatibilityError('identity', reason, this.baseUrl);
  }

  private static instanceIdOf(health: Health): string {
    const id = (health as Health & { runtime_instance_id?: unknown }).runtime_instance_id;
    return typeof id === 'string' ? id.trim() : '';
  }

  /** Compare against the binding without committing it. */
  private checkObservedIdentity(health: Health, handshake: Handshake): void {
    this.assertNotFenced();
    const instanceId = AstridRuntimeClient.instanceIdOf(health);
    if (!instanceId) {
      throw new RuntimeCompatibilityError('identity', 'Runtime health did not report an instance id, so restarts cannot be detected', this.baseUrl);
    }
    const bound = this.identityStore.get(this.baseUrl);
    if (!bound) return;
    if (bound.actorId && bound.actorId !== handshake.actor_id) this.fence('Runtime actor changed—relaunch workspace. Recoverable timeline work remains scoped to the original actor.');
    if (bound.realmId !== handshake.realm_id) this.fence(RESTART_REALM);
    if (bound.runtimeInstanceId !== instanceId) this.fence(RESTART_INSTANCE);
  }

  private commitObservedIdentity(health: Health, handshake: Handshake): void {
    const bound = this.identityStore.get(this.baseUrl);
    if (!bound) {
      this.identityStore.set(this.baseUrl, { actorId: handshake.actor_id, realmId: handshake.realm_id, runtimeInstanceId: AstridRuntimeClient.instanceIdOf(health) });
    } else if (!bound.actorId) {
      bound.actorId = handshake.actor_id;
    }
  }

  /** Cheap pre-write fence; document requests additionally carry the frozen authority to the receiver. */
  private async revalidateInstance(binding?: { client: WorkspaceClient; authority: AppStateAuthority; schemaDigest: string }): Promise<void> {
    const expected = binding?.authority.runtime_instance_id ?? this.expectedIdentity?.runtimeInstanceId ?? this.identityStore.get(this.baseUrl)?.runtimeInstanceId;
    if (!expected) return;
    let health: Health;
    try {
      health = await (binding?.client ?? this.client).health();
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) throw error;
      throw new RuntimeUnavailableError(error, this.baseUrl);
    }
    if (AstridRuntimeClient.instanceIdOf(health) !== expected) {
      this.slot.current = null;
      if (this.expectedIdentity) throw new RuntimeCompatibilityError('identity', RESTART_INSTANCE, this.baseUrl);
      this.fence(RESTART_INSTANCE);
    }
    if (binding && (health.runtime_session_id !== binding.authority.runtime_session_id
      || health.schema_digest !== binding.schemaDigest || health.status !== 'ok')) {
      throw new RuntimeCompatibilityError('identity', 'Runtime document session changed during authority verification', this.baseUrl);
    }
  }

  private async withMutation<T>(operation: () => Promise<T>): Promise<T> {
    if (this.readOnly) throw new Error('A read-only Runtime discovery client cannot mutate the workspace');
    // A read already in flight may predate this write; later readers must not join it.
    this.slot.inflight.clear();
    try {
      return await this.withSession(async () => {
        await this.revalidateInstance();
        return operation();
      });
    } finally {
      this.slot.inflight.clear();
    }
  }

  /**
   * Concurrent identical reads share one request (the editor asks for the same
   * timeline head and revisions from several hooks at once). Only requests in
   * flight are shared, never results, and a mutation drops them, so a read that
   * starts after a write always reaches the Runtime. Each caller owns its result.
   */
  private coalescedRead<T>(
    key: string,
    read: (client: WorkspaceClient, authority: AppStateAuthority | undefined) => Promise<T>,
    document = false,
  ): Promise<T> {
    const { inflight } = this.slot;
    const running = inflight.get(key) as Promise<T> | undefined;
    if (running) return running.then((value) => structuredClone(value));
    // A document read carries the frozen authority to the receiver; the other
    // callers only share the request and read the session they were opened on.
    const request: Promise<T> = (document
      ? this.withDocumentSession(read)
      : this.withSession(() => read(this.client, undefined))
    ).finally(() => {
      if (inflight.get(key) === request) inflight.delete(key);
    });
    inflight.set(key, request);
    return request;
  }

  async ensureSession(): Promise<RuntimeSession> {
    this.signal?.throwIfAborted();
    // Every ad hoc client must receive the same page binding, including clients
    // that join a session opened by another instance.
    if (this.usesRuntimeConfig) {
      if (this.readOnly && runtimeOrigin() === '') {
        // Catalogs follow the proxy's current discovery, independently of the
        // launch binding held by timeline writers with drafts in memory.
        const identity = await loadWorkspaceRuntimeConfig(this.expectedIdentity, globalThis.fetch, this.signal);
        this.signal?.throwIfAborted();
        if (this.discoveryBinding.identity && identity
          && (identity.actorId !== this.discoveryBinding.identity.actorId || identity.realmId !== this.discoveryBinding.identity.realmId)) {
          throw new RuntimeCompatibilityError('identity', 'Runtime discovery changed the selected actor or realm', this.baseUrl);
        }
        this.discoveryBinding.identity ??= identity;
        this.expectedIdentity = identity;
      } else {
        this.expectedIdentity = await initializeWorkspaceRuntimeIdentity();
      }
    }
    this.signal?.throwIfAborted();
    const slot = this.slot;
    if (!slot.current) {
      const opening: Promise<RuntimeSession> = this.openSession().catch((error) => {
        if (slot.current === opening) slot.current = null;
        throw error;
      });
      slot.current = opening;
    }
    return slot.current;
  }

  /** Read current health without reusing the session's cached health snapshot. */
  async readStatus(): Promise<{ health: Health; realm: Realm }> {
    let session: RuntimeSession;
    if (!this.slot.current && this.statusSession) {
      session = await this.statusSession;
    } else {
      try {
        session = await this.ensureSession();
      } catch (error) {
        if (!(error instanceof RuntimeUnavailableError && error.causeCode === 'runtime_unhealthy')) throw error;
        if (!this.statusSession) {
          const opening: Promise<RuntimeSession> = this.openSession(true).catch((statusError) => {
            if (this.statusSession === opening) this.statusSession = null;
            throw statusError;
          });
          this.statusSession = opening;
        }
        session = await this.statusSession;
      }
    }
    const health = await this.client.health();
    const instanceId = AstridRuntimeClient.instanceIdOf(health);
    const expectedInstanceId = this.expectedIdentity?.runtimeInstanceId ?? AstridRuntimeClient.instanceIdOf(session.health);
    if (!instanceId || instanceId !== expectedInstanceId) {
      throw new RuntimeCompatibilityError('identity', 'Runtime status belongs to a different instance than the connected workspace', this.baseUrl);
    }
    if (this.expectedIdentity && session.realm.realm_id !== this.expectedIdentity.realmId) {
      throw new RuntimeCompatibilityError('identity', 'Runtime status belongs to a different realm than the selected Astrid profile', this.baseUrl);
    }
    this.checkObservedIdentity(health, session.handshake);
    return { health, realm: session.realm };
  }

  /** Force the existing client through a fresh authenticated handshake. */
  async reconnect(): Promise<RuntimeSession> {
    this.slot.current = null;
    return this.ensureSession();
  }

  /** Return the stable identity that may adopt recoverable local work. */
  async getRecoverableIdentity(): Promise<{ actorId: string; realmId: string }> {
    const { handshake, realm } = await this.ensureSession();
    if (realm.realm_id !== handshake.realm_id || !handshake.actor_id || !handshake.realm_id) {
      throw new RuntimeCompatibilityError('identity', 'Runtime recovery identity is incomplete or mismatched', this.baseUrl);
    }
    return { actorId: handshake.actor_id, realmId: handshake.realm_id };
  }

  /**
   * Negotiate the widest exact scope set this Runtime and credential both accept.
   *
   * The door accepts one product scope set per generation, so a credential that
   * predates pack management is refused for exactly the scopes it lacks. Walk
   * down to the next accepted set instead of failing the whole session, and
   * never request a scope the credential did not grant: the missing capability
   * is reported by `packManagementAvailability`, never silently assumed.
   */
  private async negotiateHandshake(): Promise<Handshake> {
    for (let index = 0; ; index += 1) {
      try {
        return await this.client.handshake('astrid-browser', RUNTIME_CLIENT_VERSION, RUNTIME_CLIENT_SCOPE_LADDER[index]);
      } catch (error) {
        const next = this.nextScopeSet(index, error);
        if (next === undefined) throw error;
        index = next - 1;
      }
    }
  }

  /** The next smaller accepted scope set that omits every refused scope, or undefined. */
  private nextScopeSet(index: number, error: unknown): number | undefined {
    if (!(error instanceof ApiError) || error.status !== 401 || error.code !== 'unauthorized') return undefined;
    const refused = error.details.scopes;
    if (!Array.isArray(refused) || refused.length === 0 || refused.some((scope) => typeof scope !== 'string')) {
      return undefined;
    }
    const requested = RUNTIME_CLIENT_SCOPE_LADDER[index];
    if (!refused.every((scope) => requested.includes(scope as string))) return undefined;
    const next = RUNTIME_CLIENT_SCOPE_LADDER.findIndex((candidate, position) =>
      position > index && refused.every((scope) => !candidate.includes(scope as string)));
    return next === -1 ? undefined : next;
  }

  private async openSession(allowDegradedHealth = false) {
    try {
      // Health and handshake are independent, so they share one round trip.
      // Validation below still runs in the original order; a rejection that loses
      // the race is observed here so it never surfaces as unhandled. The realm read
      // stays after validation: an incompatible Runtime is never asked for more.
      const healthRead = this.client.health();
      const handshakeRead = this.negotiateHandshake();
      for (const pending of [healthRead, handshakeRead]) pending.catch(() => undefined);
      const health = await healthRead;
      if (health.status !== 'ok' && !(allowDegradedHealth && health.status === 'degraded')) {
        throw new ApiError(503, 'runtime_unhealthy', `Runtime health is ${health.status}`, '', { health });
      }
      const handshake = await handshakeRead;
      if (!RUNTIME_ACCEPTED_SCHEMA_DIGESTS.includes(health.schema_digest as typeof RUNTIME_ACCEPTED_SCHEMA_DIGESTS[number])
        || !RUNTIME_ACCEPTED_SCHEMA_DIGESTS.includes(handshake.schema_digest as typeof RUNTIME_ACCEPTED_SCHEMA_DIGESTS[number])) {
        throw new RuntimeCompatibilityError(
          'schema', `schema digest mismatch (health=${health.schema_digest}, handshake=${handshake.schema_digest}, expected one of ${RUNTIME_ACCEPTED_SCHEMA_DIGESTS.join(', ')})`,
          this.baseUrl,
        );
      }
      if (!handshake.capabilities.includes(RUNTIME_TARGETED_EXECUTION_CAPABILITY)) {
        throw new RuntimeCompatibilityError(
          'capability', `missing capability ${RUNTIME_TARGETED_EXECUTION_CAPABILITY}`,
          this.baseUrl,
        );
      }
      if (FORBIDDEN_RUNTIME_ACTORS.has(handshake.actor_id) || !hasExactScopes(handshake.scopes)) {
        throw new RuntimeCompatibilityError(
          'identity', 'authenticated actor or granted scopes do not match the Astrid App product connector role',
          this.baseUrl,
        );
      }
      if (this.expectedIdentity) {
        if (handshake.actor_id !== this.expectedIdentity.actorId
          || handshake.realm_id !== this.expectedIdentity.realmId) {
          throw new RuntimeCompatibilityError(
            'identity', 'authenticated actor or realm does not match the selected Astrid profile',
            this.baseUrl,
          );
        }
      }
      // Keep the selected launch binding across reconnects. A healthy replacement
      // process in the same realm is not permission to write the local draft.
      if (this.expectedIdentity
        && (health as Health & { runtime_instance_id?: string }).runtime_instance_id
          !== this.expectedIdentity.runtimeInstanceId) {
        throw new RuntimeCompatibilityError(
          'identity',
          'Runtime restarted—relaunch workspace. The selected Runtime instance changed; your timeline draft is preserved.',
          this.baseUrl,
        );
      }
      if (!this.expectedIdentity) this.checkObservedIdentity(health, handshake);
      const realm = await this.client.getRealm();
      if (realm.realm_id !== handshake.realm_id) {
        throw new RuntimeCompatibilityError('identity', 'Runtime realm endpoint does not match its handshake', this.baseUrl);
      }
      if (this.expectedIdentity && realm.realm_id !== this.expectedIdentity.realmId) {
        throw new RuntimeCompatibilityError(
          'identity', 'Runtime realm endpoint does not match the selected Astrid profile',
          this.baseUrl,
        );
      }
      if (!this.expectedIdentity) this.commitObservedIdentity(health, handshake);
      return { health, handshake, realm };
    } catch (error) {
      if (error instanceof RuntimeCompatibilityError) throw error;
      if (error instanceof ApiError && error.status === 401) {
        throw new RuntimeAuthenticationError(this.baseUrl);
      }
      throw new RuntimeUnavailableError(error, this.baseUrl);
    }
  }

  private async withSession<T>(operation: (session: RuntimeSession) => Promise<T>, retryDiscovery = true): Promise<T> {
    this.assertNotFenced();
    try {
      return await operation(await this.ensureSession());
    } catch (error) {
      // A restart can happen between reading discovery and reaching the proxy.
      // Retry a catalog read once with fresh discovery and a new handshake.
      this.signal?.throwIfAborted();
      if (retryDiscovery && this.readOnly && this.usesRuntimeConfig && runtimeOrigin() === ''
        && (error instanceof TypeError || error instanceof RuntimeUnavailableError
          || error instanceof RuntimeAuthenticationError
          || error instanceof RuntimeCompatibilityError && error.detail === RESTART_INSTANCE
          || error instanceof ApiError && (error.status === 401 || error.status >= 500))) {
        return operation(await this.reconnect());
      }
      if (error instanceof ApiError && error.status === 401) {
        this.slot.current = null;
        throw new RuntimeAuthenticationError(this.baseUrl);
      }
      throw error;
    }
  }

  /** Direct extension, installer and pack-management transport; callers choose whether negotiation is required. */
  private async directRequest(
    method: 'GET' | 'POST',
    path: string,
    description = 'Installer update',
    timeoutMs = method === 'GET' ? 8000 : 30_000,
    options: { body?: Uint8Array; expectedStatus?: number } = {},
  ): Promise<Uint8Array> {
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (this.token) headers.Authorization = `Bearer ${this.token}`;
    const { body, expectedStatus = method === 'POST' ? 202 : 200 } = options;
    if (body) headers['Content-Type'] = 'application/json';
    let response: { status: number; headers: Record<string, string>; body: Uint8Array };
    if (this.transport) {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(new DOMException(method === 'GET' ? `${description} read timed out` : `${description} acknowledgement timed out; check status before another action`, 'TimeoutError')), timeoutMs);
      const abortCaller = () => controller.abort(this.signal?.reason);
      if (this.signal?.aborted) abortCaller();
      else this.signal?.addEventListener('abort', abortCaller, { once: true });
      const interrupted = new Promise<never>((_, reject) => {
        controller.signal.addEventListener('abort', () => reject(controller.signal.reason), { once: true });
      });
      try {
        if (controller.signal.aborted) throw controller.signal.reason;
        response = await Promise.race([this.transport(method, path, headers, body), interrupted]);
      } finally {
        if (timeout !== undefined) clearTimeout(timeout);
        this.signal?.removeEventListener('abort', abortCaller);
      }
    } else {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(new DOMException(method === 'GET' ? `${description} read timed out` : `${description} acknowledgement timed out; check status before another action`, 'TimeoutError')), timeoutMs);
      const abortCaller = () => controller.abort(this.signal?.reason);
      if (this.signal?.aborted) abortCaller();
      else this.signal?.addEventListener('abort', abortCaller, { once: true });
      try {
        const fetched = await fetch(`${this.baseUrl.replace(/\/$/, '')}${path}`, {
          method,
          headers,
          signal: controller.signal,
          ...(method === 'GET' ? { cache: 'no-store' as const } : {}),
          ...(body ? { body: body as BodyInit } : {}),
        });
        response = {
          status: fetched.status,
          headers: Object.fromEntries(fetched.headers),
          body: new Uint8Array(await fetched.arrayBuffer()),
        };
      } finally {
        if (timeout !== undefined) clearTimeout(timeout);
        this.signal?.removeEventListener('abort', abortCaller);
      }
    }
    if (response.status !== expectedStatus) {
      try {
        const value = JSON.parse(new TextDecoder().decode(response.body)) as Record<string, unknown>;
        throw new ApiError(
          response.status,
          typeof value.code === 'string' ? value.code : 'http_error',
          typeof value.message === 'string' ? value.message : `HTTP ${response.status}`,
          typeof value.request_id === 'string' ? value.request_id : '',
          objectValue(value.details) ? value.details : {},
        );
      } catch (error) {
        if (error instanceof ApiError) throw error;
        throw new ApiError(response.status, 'http_error', `HTTP ${response.status}`);
      }
    }
    return response.body;
  }

  /** Read status without schema handshake, and bypass all browser/proxy caches. */
  async readInstallerUpdateStatus(): Promise<InstallerUpdateStatus> {
    return validateInstallerUpdateStatus(JSON.parse(new TextDecoder().decode(
      await this.directRequest('GET', '/v1/update/status'),
    )) as unknown);
  }

  /** Read the authenticated startup identity needed to classify the installation. */
  async readInstallerUpdateHealth(): Promise<InstallerUpdateHealth> {
    return validateInstallerUpdateHealth(JSON.parse(new TextDecoder().decode(
      await this.directRequest('GET', '/v1/health'),
    )) as unknown);
  }

  /** Accept one update request. A lost acknowledgement is surfaced; this POST is never retried. */
  async startInstallerUpdate(): Promise<InstallerUpdateAcceptance> {
    if (this.readOnly) throw new RuntimeCompatibilityError('identity', 'A discovery client cannot start an update.', this.baseUrl);
    return validateInstallerUpdateAcceptance(JSON.parse(new TextDecoder().decode(
      await this.directRequest('POST', '/v1/update'),
    )) as unknown);
  }

  /**
   * The negotiated pack-management v1 availability. An older Runtime or
   * credential keeps its working session at a smaller exact scope set; the
   * missing change scope is reported here rather than silently assumed.
   */
  async packManagementAvailability(): Promise<PackManagementAvailability> {
    return packManagementAvailabilityOf((await this.ensureSession()).handshake);
  }

  /** The PK-1 relationship view over admitted packs and extension points. */
  async readPackManagementView(): Promise<PackManagementView> {
    const envelope = await this.packManagementRequest({ version: 1, action: 'view' }, 'Pack management view');
    return packManagementView(envelope.view);
  }

  /** Stage a release only on explicit request. A relationship read stays local. */
  async readPackManagementChoices(): Promise<PackManagementChoices> {
    const { choices } = await this.packManagementRequest({ version: 1, action: 'choices' }, 'Pack add-ons');
    if (!objectValue(choices) || !Number.isSafeInteger(choices.revision) || (choices.revision as number) < 0) {
      throw new Error('Invalid pack offer. Update Astrid and try again.');
    }
    const offered = packManagementStrings(choices.offered, 'offered');
    const restorable = packManagementStrings(choices.restorable, 'restorable');
    const ids = [...offered, ...restorable];
    if (new Set(ids).size !== ids.length || ids.some(id => !/^[a-z][a-z0-9_]*$/.test(id))) {
      throw new Error('Invalid pack offer. Update Astrid and try again.');
    }
    return { revision: choices.revision as number, offered, restorable };
  }

  /** The lock-free add/remove impact of one proposed companion selection. */
  async previewPackManagement(selection: PackManagementSelection): Promise<PackManagementPreview> {
    const envelope = await this.packManagementRequest({
      version: 1, action: 'preview', revision: selection.revision,
      selected: [...selection.selected], declined: [...selection.declined],
      ...(selection.restored?.length && { restored: [...selection.restored] }),
    }, 'Pack management preview');
    return packManagementPreview(envelope.preview);
  }

  /** Commit one approved selection; an identical retry reuses the committed Agent receipt. */
  async commitPackManagement(commit: PackManagementCommit): Promise<PackManagementReceipt> {
    if (this.readOnly) throw new RuntimeCompatibilityError('identity', 'A discovery client cannot commit pack management.', this.baseUrl);
    this.requirePackAttemptId(commit.attemptId);
    const envelope = await this.packManagementRequest({
      version: 1, action: 'commit', revision: commit.revision,
      selected: [...commit.selected], declined: [...commit.declined],
      ...(commit.restored?.length && { restored: [...commit.restored] }),
      identities: { ...commit.identities }, review: packManagementReview(commit.review), attempt_id: commit.attemptId,
    }, 'Pack management commit');
    return packManagementReceipt(envelope.receipt);
  }

  /** Acknowledge a local cancellation; the Runtime writes nothing. */
  async cancelPackManagement(attemptId: string): Promise<PackManagementCancellation> {
    this.requirePackAttemptId(attemptId);
    const envelope = await this.packManagementRequest(
      { version: 1, action: 'cancel', attempt_id: attemptId }, 'Pack management cancel');
    return packManagementCancellation(envelope);
  }

  /** An attempt id is 32 lowercase hex digits; anything else is refused locally rather than sent. */
  private requirePackAttemptId(attemptId: string): void {
    if (!/^[0-9a-f]{32}$/.test(attemptId)) throw new Error('invalid pack management attempt id');
  }

  /**
   * One fixed pack-management v1 request. The session must carry the change
   * scope and the installation capability; otherwise the client refuses
   * locally with the same remedy it reports, instead of sending a doomed call.
   */
  private async packManagementRequest(request: PackManagementRequest, description: string): Promise<Record<string, unknown>> {
    const availability = packManagementAvailabilityOf((await this.ensureSession()).handshake);
    if (!availability.available) {
      throw new RuntimeCompatibilityError('capability', availability.message ?? 'Pack management is unavailable.', this.baseUrl);
    }
    const body = new TextEncoder().encode(JSON.stringify(request));
    const envelope = JSON.parse(new TextDecoder().decode(await this.directRequest(
      'POST', '/v1/packs/management', description, 30_000, { body, expectedStatus: 200 },
    ))) as unknown;
    if (!objectValue(envelope) || envelope.version !== 1) {
      throw new Error('invalid pack management response envelope');
    }
    return envelope;
  }

  async listProjects(): Promise<Project[]> {
    return this.coalescedRead('projects', async (client, authority) => {
      const projects: Project[] = [];
      let cursor: string | undefined;
      do {
        const page = await client.listProjects(cursor, 200, authority);
        projects.push(...page.items);
        cursor = page.next_cursor ?? undefined;
      } while (cursor !== undefined);
      return projects;
    }, true);
  }

  async getProject(projectId: string): Promise<Project> {
    return this.withDocumentSession((client, authority) => client.getProject(projectId, authority));
  }

  async hasSelectedWorkspaceProject(projectId: string): Promise<boolean> {
    if (runtimeOrigin() !== '' || !this.usesRuntimeConfig || this.readOnly) return false;
    const config = await initializeWorkspaceRuntimeConfig();
    if (!config?.localWorkspaceProxy) return false;
    return this.withSession(async ({ handshake }) => {
      const selection = workspaceProjectSelectionSchema.safeParse(await readLocalWorkspaceProjectSelection(config, this.signal));
      return selection.success
        && selection.data.actor_id === handshake.actor_id
        && selection.data.project.realm_id === handshake.realm_id
        && selection.data.project.project_id === projectId;
    });
  }

  async selectProject(projectId: string, scope: 'workspace' | 'user' = 'workspace'): Promise<MutationResult<Record<string, unknown>>> {
    return this.withMutation(() => this.client.selectProject(projectId, scope, idempotencyKey()));
  }

  async currentProject(): Promise<Record<string, unknown>> {
    return this.withSession(() => this.client.currentProject());
  }

  /** The project this workspace has open, or null when it has none. The Runtime selection is the
   * only durable resume home: a caller keeps no browser copy of its own to fall back to. */
  async currentWorkspaceProjectId(): Promise<string | null> {
    return this.withSession(async ({ handshake }) => {
      let selection: unknown;
      try {
        selection = await this.client.currentProject();
      } catch (error) {
        // No selection is a normal answer; every other failure belongs to the caller.
        if (error instanceof ApiError && error.status === 404) return null;
        throw error;
      }
      const parsed = workspaceProjectSelectionSchema.safeParse(selection);
      if (!parsed.success || parsed.data.actor_id !== handshake.actor_id
        || parsed.data.project.realm_id !== handshake.realm_id) return null;
      return parsed.data.project.archived === true ? null : parsed.data.project.project_id;
    });
  }

  /** The caller owns one key per logical reset, including every retry. */
  async clearProjectSelection(key: string): Promise<void> {
    return this.withMutation(() => this.client.clearProjectSelection(key));
  }

  async createProject(
    name: string,
    idempotencyKey: string,
    slug?: string,
    metadata?: Record<string, unknown>,
  ): Promise<MutationResult<Project>> {
    return this.withMutation(() => this.client.createProject(name, idempotencyKey, slug, metadata));
  }

  async updateProject(
    projectId: string,
    idempotencyKey: string,
    expectedVersion: number,
    name: string | undefined,
    metadata: Record<string, unknown>,
  ): Promise<Project> {
    return this.withMutation(() => this.client.updateProject(
      projectId,
      idempotencyKey,
      expectedVersion,
      name,
      metadata,
    ));
  }

  async listTimelines(projectId: string): Promise<Record<string, unknown>[]> {
    return this.coalescedRead(JSON.stringify(['timelines', projectId]), async (client, authority) => {
      const timelines: Record<string, unknown>[] = [];
      let cursor: string | undefined;
      do {
        const page = await client.listTimelines(projectId, cursor, 200, authority);
        timelines.push(...page.items);
        cursor = page.next_cursor ?? undefined;
      } while (cursor !== undefined);
      return timelines;
    }, true);
  }

  async renameTimeline(
    projectId: string,
    timelineId: string,
    name: string,
  ): Promise<MutationResult<Record<string, unknown>>> {
    return this.withMutation(() => this.client.renameTimeline(
      projectId,
      timelineId,
      name,
      idempotencyKey(),
    ));
  }

  /** One actor-owned app-state record (absent reads as version 0 with null content). */
  async getUserAppState(key: string, expectedAuthority?: AppStateAuthority) {
    const authority = expectedAuthority === undefined ? undefined : freezeAppStateAuthority(expectedAuthority);
    // Omitted conditions retain the existing API; migrated consumers always supply their verified owner.
    return this.withSession(() => this.client.getUserAppState(key, authority), authority === undefined);
  }
  async updateUserAppState(key: string, content: Record<string, unknown>, expectedVersion: number, expectedAuthority?: AppStateAuthority) {
    if (key.startsWith('ext.') && expectedAuthority === undefined) {
      throw new Error('expected_authority is required for extension app-state');
    }
    // Capture the caller's verified authority before negotiation or mutation awaits.
    // Never derive a replacement condition from a later session.
    const authority = expectedAuthority === undefined ? undefined : freezeAppStateAuthority(expectedAuthority);
    return this.withMutation(() => this.client.updateUserAppState(key, content, expectedVersion, idempotencyKey(), authority));
  }

  async getAppStateAuthority(): Promise<Readonly<AppStateAuthority>> {
    return this.withDocumentSession(async (_client, authority) => authority);
  }

  /** Do not combine separately negotiated pages or use a gallery's truncated projection as complete history. */
  async getPublishedGenerationHistory(projectId: string, expectedAuthority: AppStateAuthority): Promise<PublishedGenerationHistory> {
    const expected = freezeAppStateAuthority(expectedAuthority);
    return this.withDocumentSession(async (client, authority) => {
      requireSameAuthority(expected, authority);
      const project = await client.getProject(projectId, expected);
      if (project.project_id !== projectId || project.realm_id !== expected.realm_id || project.archived) {
        throw new Error('Generation history project scope changed');
      }
      const allPages = async <T>(read: (cursor?: string) => Promise<Page<T>>): Promise<T[]> => {
        const items: T[] = [];
        const cursors = new Set<string>();
        let cursor: string | undefined;
        do {
          const page = await read(cursor);
          items.push(...page.items);
          cursor = page.next_cursor ?? undefined;
          if (cursor !== undefined) {
            if (!cursor || cursors.has(cursor)) throw new Error('Generation history pagination did not advance');
            cursors.add(cursor);
          }
        } while (cursor !== undefined);
        return items;
      };
      const generations = await allPages(cursor => client.listGenerations(projectId, cursor, 200, {}, expected));
      const tasks = new Map<string, Task>();
      const entries: PublishedGenerationHistory['entries'] = [];
      for (const generation of generations) {
        if (generation.project_id !== projectId) throw new Error('Generation history scope changed');
        const variants = await allPages(cursor => client.listVariants(generation.generation_id, cursor, 200, expected));
        for (const variant of variants) {
          if (variant.generation_id !== generation.generation_id) throw new Error('Generation variant scope changed');
          // An appended result owns its source task independently of the original generation.
          const taskId = variant.metadata.source_task_id;
          if (typeof taskId !== 'string' || !taskId || !variant.object_id) continue;
          let task = tasks.get(taskId);
          if (!task) {
            task = await client.getTask(taskId, expected);
            if (task.task_id !== taskId || task.project_id !== projectId) throw new Error('Generation source task scope changed');
            tasks.set(taskId, task);
          }
          entries.push({ generation, variant, task });
        }
      }
      return { authority: expected, project, entries };
    });
  }

  /** Bind every document request, including unfiltered lists and id-only reads/updates
   * which can reach a private document. A probe cannot close a connector retarget
   * race: the receiver must compare the original verified tuple on the request. */
  private async withDocumentSession<T>(
    operation: (client: WorkspaceClient, authority: AppStateAuthority) => Promise<T>,
    mutation = false,
  ): Promise<T> {
    if (mutation && this.readOnly) throw new Error('A read-only Runtime discovery client cannot mutate the workspace');
    if (mutation) this.slot.inflight.clear();
    try {
      return await this.withSession(async ({ health, handshake, realm }) => {
        const client = this.client;
        const slot = this.slot;
        const opening = slot.current;
        const authority: AppStateAuthority = Object.freeze({
          actor_id: handshake.actor_id,
          realm_id: realm.realm_id,
          runtime_instance_id: AstridRuntimeClient.instanceIdOf(health),
          runtime_session_id: health.runtime_session_id,
        });
        if (realm.realm_id !== handshake.realm_id || health.schema_digest !== handshake.schema_digest
          || Object.values(authority).some(value => typeof value !== 'string' || value.length === 0)) {
          throw new RuntimeCompatibilityError('identity', 'Runtime document authority is incomplete or mismatched', this.baseUrl);
        }
        await this.revalidateInstance({ client, authority, schemaDigest: health.schema_digest });
        this.signal?.throwIfAborted();
        this.assertNotFenced();
        if (this.client !== client || this.slot !== slot || slot.current !== opening) {
          throw new RuntimeCompatibilityError('identity', 'Runtime document session changed during authority verification', this.baseUrl);
        }
        return operation(client, authority);
      }, false); // Never follow discovery/reconnect with a replacement document authority.
    } finally {
      if (mutation) this.slot.inflight.clear();
    }
  }

  async listDocuments(projectId: string, cursor?: string, limit = 50, kind?: string) {
    return this.withDocumentSession((client, authority) => client.listDocuments(projectId, cursor, limit, kind, authority));
  }
  async getDocument(projectId: string, documentId: string, expectedAuthority?: AppStateAuthority) {
    const expected = expectedAuthority === undefined ? undefined : freezeAppStateAuthority(expectedAuthority);
    return this.withDocumentSession((client, authority) => {
      requireSameAuthority(expected, authority);
      return client.getDocument(projectId, documentId, expected ?? authority);
    });
  }
  async getProjectVerifiedDocument(projectId: string, pin: DocumentPin) {
    const originalPin = { ...pin };
    return this.withRetainedRead((client) => client.getProjectVerifiedDocument(projectId, originalPin));
  }

  async getProjectVerifiedDocumentObject(projectId: string, pin: DocumentPin, objectId: string) {
    const originalPin = { ...pin };
    return this.withRetainedRead((client) => client.getProjectVerifiedDocumentObject(projectId, originalPin, objectId));
  }

  private async withRetainedRead<T>(read: (client: WorkspaceClient) => Promise<T>): Promise<T> {
    const base = this.baseUrl, client = this.client;
    return this.withSession(async () => {
      const slot = this.slot, opening = slot.current;
      const assertCurrent = () => {
        this.assertNotFenced();
        if (this.baseUrl !== base || this.client !== client || this.slot !== slot || slot.current !== opening) {
          throw new RuntimeCompatibilityError('identity', 'Retained input session changed; draft preserved', base);
        }
      };
      assertCurrent();
      const session = await opening!;
      this.checkObservedIdentity(session.health, session.handshake);
      assertCurrent();
      const result = await read(client);
      assertCurrent();
      this.checkObservedIdentity(session.health, session.handshake);
      return result;
    });
  }
  async createDocument(projectId: string, documentId: string, kind: string, content: unknown, key: string, expectedAuthority?: AppStateAuthority) {
    const expected = expectedAuthority === undefined ? undefined : freezeAppStateAuthority(expectedAuthority);
    return this.withDocumentSession((client, authority) => {
      requireSameAuthority(expected, authority);
      return client.createDocument(projectId, documentId, kind, content, key, expected ?? authority);
    }, true);
  }
  async updateDocument(projectId: string, documentId: string, version: number, content: unknown, key: string, expectedAuthority?: AppStateAuthority) {
    const expected = expectedAuthority === undefined ? undefined : freezeAppStateAuthority(expectedAuthority);
    return this.withDocumentSession((client, authority) => {
      requireSameAuthority(expected, authority);
      return client.updateDocument(projectId, documentId, version, key, content, undefined, expected ?? authority);
    }, true);
  }

  async getProjectTimeline(projectId: string, timelineId: string): Promise<Record<string, unknown>> {
    return this.coalescedRead(JSON.stringify(['timeline', projectId, timelineId]), (client) => client.getProjectTimeline(projectId, timelineId));
  }

  /**
   * Read the Runtime-owned canonical timeline head. Consumers that need the
   * shot-composition closure must begin here so a mutable legacy timeline
   * document cannot select the editor's authority by accident.
   */
  async inspectTimeline(
    projectId: string,
    timelineId: string,
    options: Record<string, unknown> = {},
  ): Promise<TimelineInspectionResult> {
    return this.coalescedRead(JSON.stringify(['inspect', projectId, timelineId, options]), async (client) => {
      const result = await client.inspectTimeline(projectId, timelineId, options);
      return result as unknown as TimelineInspectionResult;
    });
  }

  async commitTimeline(
    projectId: string,
    timelineId: string,
    request: CommitRequest,
    idempotencyKeyValue: string,
    onRequestStart?: () => void,
  ): Promise<CommitAcceptedMutation | CommitPreviewResponse> {
    return this.withMutation(() => {
      onRequestStart?.();
      return this.client.commitTimeline(projectId, timelineId, request, idempotencyKeyValue);
    });
  }

  async listTimelineCommits(
    projectId: string,
    timelineId: string,
    cursor?: string,
    limit = 50,
  ): Promise<HistoryPage> {
    return this.withSession(() => this.client.listTimelineCommits(projectId, timelineId, cursor, limit));
  }

  /** The extension is optional only when the authenticated handshake omits it. */
  async getTimelineVerifiedHead(projectId: string, timelineId: string): Promise<unknown | undefined> {
    return this.withRetainedRead(async () => {
      const session = await this.ensureSession();
      if (!session.handshake.capabilities.includes('timeline.verified_head.v1')) return undefined;
      const path = `/v1/projects/${encodeURIComponent(projectId)}/timelines/${encodeURIComponent(timelineId)}/verified-head`;
      const body = await this.directRequest('GET', path, 'Verified timeline head', 120_000);
      return JSON.parse(new TextDecoder().decode(body)) as unknown;
    });
  }

  async createTimeline(
    projectId: string,
    timelineId: string,
    idempotencyKeyValue: string,
    name?: string,
  ): Promise<MutationResult<Record<string, unknown>>> {
    return this.withMutation(() => this.client.createTimeline(projectId, timelineId, idempotencyKeyValue, name));
  }

  async getProjectMediaSelection(
    projectId: string,
    selection: MediaSelectionQuery,
  ): Promise<MediaSelection> {
    return this.withSession(() => this.client.getProjectMediaSelection(projectId, selection));
  }

  async getProjectVerifiedMedia(
    projectId: string,
    selection: MediaSelection,
  ): Promise<VerifiedMedia> {
    return this.withSession(() => this.client.getProjectVerifiedMedia(projectId, selection));
  }

  async publishParentComposition(
    projectId: string,
    timelineId: string,
    publication: Record<string, unknown>,
    idempotencyKeyValue?: string,
  ): Promise<MutationResult<Record<string, unknown>>> {
    return this.withMutation(() => this.client.publishParentComposition(
      projectId,
      timelineId,
      publication,
      idempotencyKeyValue ?? idempotencyKey(),
    ));
  }

  async getProjectParentCompositionRevision(projectId: string, timelineId: string, revision: string): Promise<Record<string, unknown>> {
    return this.coalescedRead(JSON.stringify(['composition', projectId, timelineId, revision]), (client) => client.getProjectParentCompositionRevision(projectId, timelineId, revision));
  }

  async listProjectParentCompositionRevisions(projectId: string, timelineId: string, cursor?: string, limit = 50): Promise<Page<Record<string, unknown>>> {
    return this.withSession(() => this.client.listProjectParentCompositionRevisions(projectId, timelineId, cursor, limit));
  }

  async latestTimelineEditAt(projectId: string, timelineId: string): Promise<string | null> {
    const page = await this.withSession(() =>
      this.client.listProjectParentCompositionRevisions(projectId, timelineId, undefined, 1),
    );
    const createdAt = page.items[0]?.created_at;
    return typeof createdAt === 'string' ? createdAt : null;
  }

  async restoreProjectParentCompositionRevision(projectId: string, timelineId: string, revision: string, expectedHead: string, expectedPublicationId: string, key?: string): Promise<CommitAcceptedMutation> {
    return this.withMutation(() => this.client.restoreProjectParentCompositionRevision(
      projectId, timelineId, revision, expectedHead, expectedPublicationId, key ?? idempotencyKey(),
    ));
  }

  async getProjectShotRevision(projectId: string, shotId: string, revision: string): Promise<Record<string, unknown>> {
    return this.coalescedRead(JSON.stringify(['shot', projectId, shotId, revision]), (client) => client.getProjectShotRevision(projectId, shotId, revision));
  }

  async getProjectTimelineRevision(projectId: string, timelineId: string, revision: string): Promise<Record<string, unknown>> {
    return this.coalescedRead(JSON.stringify(['timeline-rev', projectId, timelineId, revision]), (client) => client.getProjectTimelineRevision(projectId, timelineId, revision));
  }

  async updateTimelineDocument(
    projectId: string,
    timelineId: string,
    expectedVersion: number,
    config: Record<string, unknown>,
    registry: Record<string, unknown>,
  ): Promise<Record<string, unknown>> {
    return this.withMutation(() => this.client.updateTimelineDocument(
      projectId,
      timelineId,
      expectedVersion,
      idempotencyKey(),
      config,
      registry,
    ));
  }

  async ingestProjectObject(
    projectId: string,
    data: RequestBody,
    mediaType: string,
    filename?: string,
  ) {
    return this.withMutation(() => this.client.ingestProjectObject(projectId, data, mediaType, idempotencyKey(), filename));
  }

  /** Commit an already Runtime-prepared import body (or target-project managed object reference). */
  async importTimeline(projectId: string, prepared: Record<string, unknown>, key = idempotencyKey()): Promise<MutationResult<Record<string, unknown>>> {
    return this.withMutation(() => this.client.importTimeline(projectId, prepared, key));
  }

  /** Project-scoped object authority check; the local path is never exposed. */
  async getProjectObjectLocation(projectId: string, objectId: string): Promise<ObjectLocation> {
    return this.withSession(() => this.client.getProjectObjectLocation(projectId, objectId));
  }
  async listProjectObjects(projectId: string, cursor?: string, limit = 50) {
    return this.withSession(() => this.client.listProjectObjects(projectId, cursor, limit));
  }
  async importProjectMedia(
    projectId: string,
    data: RequestBody,
    mediaType: string,
    idempotencyKey: string,
    filename?: string,
    expectedDigest?: string,
    width?: number,
    height?: number,
    durationSeconds?: number,
  ): Promise<MediaImport> {
    return this.withMutation(() => this.client.importProjectMedia(
      projectId,
      data,
      mediaType,
      idempotencyKey,
      { filename, expectedDigest, width, height, durationSeconds },
    ));
  }

  async getProjectMediaImport(projectId: string, importOperationId: string): Promise<MediaImport> {
    return this.withSession(() => this.client.getProjectMediaImport(projectId, importOperationId));
  }

  /** Canonical Runtime generation page; the opaque cursor is caller-owned. */
  async listGenerations(projectId: string, cursor?: string, limit = 50): Promise<Page<Generation>> {
    return this.withDocumentSession((client, authority) => client.listGenerations(projectId, cursor, limit, {}, authority));
  }

  async getGeneration(generationId: string): Promise<Generation> {
    return this.withSession(() => this.client.getGeneration(generationId));
  }

  /** Canonical Runtime variant page; the opaque cursor is caller-owned. */
  async listVariants(generationId: string, cursor?: string, limit = 50): Promise<Page<GenerationVariant>> {
    return this.withDocumentSession((client, authority) => client.listVariants(generationId, cursor, limit, authority));
  }

  async markVariantViewed(variantId: string): Promise<MutationResult<GenerationVariant>> {
    return this.withMutation(() => this.client.markVariantViewed(variantId, idempotencyKey()));
  }

  async markGenerationVariantsViewed(generationId: string): Promise<MutationResult<Record<string, unknown>>> {
    return this.withMutation(() => this.client.markGenerationVariantsViewed(generationId, idempotencyKey()));
  }

  /** Capability discovery is read-only and supplies the digest for admission. */
  async listCapabilities(cursor?: string, limit = 50): Promise<Page<Capability>> {
    return this.withSession(() => this.client.listCapabilities(cursor, limit));
  }

  /** Browser admission only. Claim, execution, and settlement remain host-owned. */
  async admitTask(
    input: Parameters<WorkspaceClient['admitTask']>[0],
    admissionKey: string,
  ): Promise<MutationResult<Task>> {
    return this.withMutation(() => this.client.admitTask(input, admissionKey));
  }

  async getTask(taskId: string): Promise<Task> {
    return this.withDocumentSession((client, authority) => client.getTask(taskId, authority));
  }

  async listProjectTasks(projectId: string, cursor?: string, limit = 50): Promise<Page<Task>> {
    return this.withDocumentSession((client, authority) =>
      client.listProjectTasks(projectId, cursor, limit, undefined, undefined, authority));
  }

  /** Read the global event feed through the frozen Runtime document session. */
  async listEvents(cursor?: string, fromLatest = false): Promise<Page<Event>> {
    return this.withDocumentSession((client, authority) =>
      client.listEvents(cursor, 50, undefined, fromLatest ? 'latest' : undefined, authority));
  }

  /** Read lifecycle events for one task without exposing raw event payloads to callers. */
  async listTaskEvents(taskId: string, cursor?: string, limit = 50): Promise<Page<Event>> {
    return this.withDocumentSession((client, authority) => client.listEvents(cursor, limit, taskId, undefined, authority));
  }

  async cancelTask(taskId: string, admissionKey: string, expectedVersion?: number): Promise<MutationResult<Task>> {
    return this.withMutation(() => this.client.cancelTask(taskId, admissionKey, expectedVersion));
  }

  async retryTask(taskId: string, admissionKey: string, expectedVersion?: number): Promise<MutationResult<Task>> {
    return this.withMutation(() => this.client.retryTask(taskId, admissionKey, expectedVersion));
  }

  /** Canonical managed-output associations for one completed task. */
  async listManagedOutputs(taskId: string, cursor?: string, limit = 50): Promise<Page<ManagedOutput>> {
    return this.withSession(() => this.client.listManagedOutputs(taskId, cursor, limit));
  }

  /** Canonical readback of one managed-output association. */
  async getManagedOutput(associationId: string): Promise<ManagedOutput> {
    return this.withSession(() => this.client.getManagedOutput(associationId));
  }

  /** Export one selected Runtime-managed output; Runtime owns the destination and receipt. */
  async exportManagedOutput(
    associationId: string,
    destinationFilename: string,
    expected?: Record<string, unknown>,
  ): Promise<MutationResult<ManagedOutputExportReceipt>> {
    return this.withMutation(() => this.client.exportManagedOutput(
      associationId,
      destinationFilename,
      idempotencyKey(),
      expected,
    ));
  }

  /** Read a Runtime-owned thumbnail selected from a source video frame. */
  async getSourceFrameThumbnail(
    projectId: string,
    sourceObjectId: string,
    sourceTimeSeconds: number,
    recipeVersion = 1,
  ): Promise<Record<string, unknown> | null> {
    return this.withSession(() => this.client.getSourceFrameThumbnail(
      projectId,
      sourceObjectId,
      sourceTimeSeconds,
      recipeVersion,
    ));
  }

  /** Ensure a typed source-frame thumbnail relation exists, idempotently. */
  async ensureSourceFrameThumbnail(
    projectId: string,
    thumbnail: Record<string, unknown>,
    idempotencyKeyValue: string,
  ): Promise<MutationResult<Record<string, unknown>>> {
    return this.withMutation(() => this.client.ensureSourceFrameThumbnail(
      projectId,
      thumbnail,
      idempotencyKeyValue,
    ));
  }

  /** Authenticated generated Runtime media read with optional byte range. */
  async getObject(objectId: string, byteRange?: [number, number?]): Promise<ByteResponse> {
    return this.withSession(() => this.client.getObject(objectId, byteRange));
  }

  /** Authenticated generated Runtime media metadata read with optional range. */
  async headObject(objectId: string, byteRange?: [number, number?]): Promise<ByteResponse> {
    return this.withSession(() => this.client.headObject(objectId, byteRange));
  }

  objectContentUrl(objectId: string): string {
    return `${this.baseUrl.replace(/\/+$/, '')}/v1/objects/${encodeURIComponent(objectId)}`;
  }
}

function idempotencyKey(): string {
  return globalThis.crypto?.randomUUID?.() ?? `astrid-${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

export { PROTOCOL };
