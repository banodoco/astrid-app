import type { AstridExtension } from '@astrid/editor-sdk';
import type { VideoEditorTelemetryHost } from './ports';

/** Frozen production admission allowlist; unreviewed extension IDs fail closed. */
export const REVIEWED_PRODUCTION_EXTENSION_IDS = Object.freeze([
  'haus.astrid.threejs-live-editor',
  'haus.astrid.transcript-lane',
  'haus.astrid.recorder',
] as const);
const REVIEWED_PRODUCTION_EXTENSION_ID_SET = new Set<string>(REVIEWED_PRODUCTION_EXTENSION_IDS);

/** Admit only reviewed bundled extensions in production. */
export function selectReviewedExtensions(
  extensions: readonly AstridExtension[],
): readonly AstridExtension[] {
  return Object.freeze(extensions.filter((extension) =>
    REVIEWED_PRODUCTION_EXTENSION_ID_SET.has(extension.manifest.id as string),
  ));
}

const readRevision = (value: unknown): string => {
  if (typeof value !== 'string') return 'unset';
  const normalized = value.trim();
  return /^[A-Za-z0-9._-]{1,64}$/.test(normalized) ? normalized : 'invalid';
};

export const EXTENSION_OPERATIONAL_EVENT_NAMES = Object.freeze([
  'host.activation',
  'extension.activation',
  'extension.disposal',
  'extension.command',
  'bridge.request',
  'persistence.conflict',
  'migration.outcome',
  'render.outcome',
  'lane.density',
] as const);

export type ExtensionOperationalEventName = (typeof EXTENSION_OPERATIONAL_EVENT_NAMES)[number];
export type ExtensionOperationalOutcome = 'success' | 'failure' | 'cancelled' | 'degraded';

export interface ExtensionOperationalEvent {
  readonly event: ExtensionOperationalEventName;
  readonly outcome: ExtensionOperationalOutcome;
  readonly releaseRevision: string;
  readonly extensionId?: string;
  readonly extensionVersion?: string;
  readonly schemaVersion?: string;
  readonly errorClass?: string;
  readonly durationMs?: number;
  readonly countBucket?: '0' | '1-10' | '11-100' | '101-1000' | '1001-10000' | '10001+';
  readonly browserFamily?: 'chrome' | 'edge' | 'firefox' | 'safari' | 'other';
}

const OUTCOMES = new Set<ExtensionOperationalOutcome>(['success', 'failure', 'cancelled', 'degraded']);
const EVENT_NAMES = new Set<string>(EXTENSION_OPERATIONAL_EVENT_NAMES);
const VERSION_TOKEN = /^(?:0|[1-9]\d*)(?:\.(?:0|[1-9]\d*)){0,2}(?:-[0-9A-Za-z.-]{1,32})?$/;

export const EXTENSION_OPERATIONAL_ERROR_CLASSES = Object.freeze([
  'activation.error',
  'command.handler_error',
  'bridge.timeout',
  'bridge.http_error',
  'bridge.invalid_response',
  'persistence.version_conflict',
  'persistence.unavailable',
  'migration.validation_error',
  'migration.write_error',
  'render.client_error',
  'render.export_error',
  'render.guard_blocked',
  'lane.budget_exceeded',
] as const);

export type ExtensionOperationalErrorClass = (typeof EXTENSION_OPERATIONAL_ERROR_CLASSES)[number];
const ERROR_CLASSES = new Set<string>(EXTENSION_OPERATIONAL_ERROR_CLASSES);
const EVENT_ERROR_CLASSES: Readonly<Record<ExtensionOperationalEventName, ReadonlySet<string>>> = Object.freeze({
  'host.activation': new Set<string>(),
  'extension.activation': new Set(['activation.error']),
  'extension.disposal': new Set<string>(),
  'extension.command': new Set(['command.handler_error']),
  'bridge.request': new Set(['bridge.timeout', 'bridge.http_error', 'bridge.invalid_response']),
  'persistence.conflict': new Set(['persistence.version_conflict', 'persistence.unavailable']),
  'migration.outcome': new Set(['migration.validation_error', 'migration.write_error']),
  'render.outcome': new Set(['render.client_error', 'render.export_error', 'render.guard_blocked']),
  'lane.density': new Set(['lane.budget_exceeded']),
});
const COUNT_BUCKETS = new Set(['0', '1-10', '11-100', '101-1000', '1001-10000', '10001+']);
const BROWSERS = new Set(['chrome', 'edge', 'firefox', 'safari', 'other']);
const MAX_OPERATIONAL_DURATION_MS = 86_400_000;

export interface ExtensionOperationalValidationPolicy {
  readonly releaseRevision: string;
  /** Exact manifest ID -> finite known versions owned by this host lifetime. */
  readonly extensionVersions: ReadonlyMap<string, ReadonlySet<string>>;
}

export const EXTENSION_OPERATIONAL_EVENT_DOM_NAME = 'astrid:extension-operational-event';

/** Validate a host-constructed event against the active release and manifests. */
export function sanitizeExtensionOperationalEvent(
  value: unknown,
  policy: ExtensionOperationalValidationPolicy,
): ExtensionOperationalEvent | null {
  try {
    if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
    const input = value as Record<string, unknown>;
    const allowed = new Set([
      'event', 'outcome', 'releaseRevision', 'extensionId', 'extensionVersion',
      'schemaVersion', 'errorClass', 'durationMs', 'countBucket', 'browserFamily',
    ]);
    if (Object.keys(input).some((key) => !allowed.has(key))) return null;
    if (!EVENT_NAMES.has(String(input.event)) || !OUTCOMES.has(input.outcome as ExtensionOperationalOutcome)) return null;
    const eventName = input.event as ExtensionOperationalEventName;
    if (readRevision(input.releaseRevision) !== policy.releaseRevision) return null;
    if (input.errorClass !== undefined && (
      !ERROR_CLASSES.has(String(input.errorClass))
      || !EVENT_ERROR_CLASSES[eventName].has(String(input.errorClass))
    )) return null;
    if (input.schemaVersion !== undefined && (
      typeof input.schemaVersion !== 'string' || !VERSION_TOKEN.test(input.schemaVersion)
    )) return null;
    if (input.extensionId !== undefined) {
      if (typeof input.extensionId !== 'string') return null;
      if (typeof input.extensionVersion !== 'string') return null;
      const ownedVersions = policy.extensionVersions.get(input.extensionId);
      if (
        !ownedVersions?.has(input.extensionVersion)
        || !VERSION_TOKEN.test(input.extensionVersion)
      ) return null;
    } else if (input.extensionVersion !== undefined) {
      return null;
    }
    if (input.durationMs !== undefined && (
      typeof input.durationMs !== 'number'
      || !Number.isFinite(input.durationMs)
      || input.durationMs < 0
      || input.durationMs > MAX_OPERATIONAL_DURATION_MS
    )) return null;
    if (input.countBucket !== undefined && !COUNT_BUCKETS.has(String(input.countBucket))) return null;
    if (input.browserFamily !== undefined && !BROWSERS.has(String(input.browserFamily))) return null;
    return Object.freeze({ ...input }) as unknown as ExtensionOperationalEvent;
  } catch {
    return null;
  }
}

export type ExtensionOperationalEventSink = (event: ExtensionOperationalEvent) => void;

export interface HostOwnedExtensionOperationalEmitter {
  emit(event: Omit<ExtensionOperationalEvent, 'releaseRevision'>): void;
}

/**
 * Only host code receives this adapter. It pins the release revision and exact
 * active manifest versions before forwarding to analytics.
 */
export function createHostOwnedExtensionOperationalEmitter(
  policy: ExtensionOperationalValidationPolicy,
  sink: ExtensionOperationalEventSink,
): HostOwnedExtensionOperationalEmitter {
  return Object.freeze({
    emit(event: Omit<ExtensionOperationalEvent, 'releaseRevision'>): void {
      const sanitized = sanitizeExtensionOperationalEvent({
        ...event,
        releaseRevision: policy.releaseRevision,
      }, policy);
      if (!sanitized) return;
      try {
        sink(sanitized);
      } catch {
        // Analytics availability cannot affect editor runtime behavior.
      }
    },
  });
}

export function operationalCountBucket(count: number): ExtensionOperationalEvent['countBucket'] {
  if (!Number.isFinite(count) || count <= 0) return '0';
  if (count <= 10) return '1-10';
  if (count <= 100) return '11-100';
  if (count <= 1_000) return '101-1000';
  if (count <= 10_000) return '1001-10000';
  return '10001+';
}

export interface ExtensionLifecycleObservation {
  readonly extensionId: string;
  readonly extensionVersion: string;
  /** Host-owned monotonic identity for reactivation of the same version. */
  readonly activationKey: string;
  readonly state: 'active' | 'failed' | 'inactive';
}

/**
 * Convert host lifecycle transitions into bounded operational records. Only a
 * state/version/activation identity change emits, preventing ordinary React
 * renders from inflating metrics. A live identity is disposed before removal,
 * disablement, replacement, or reactivation.
 */
export function buildExtensionLifecycleOperationalEvents(
  previous: readonly ExtensionLifecycleObservation[],
  current: readonly ExtensionLifecycleObservation[],
  releaseRevision: string,
): readonly ExtensionOperationalEvent[] {
  const before = new Map(previous.map((item) => [item.extensionId, item]));
  const after = new Map(current.map((item) => [item.extensionId, item]));
  const events: ExtensionOperationalEvent[] = [];

  for (const item of current) {
    const prior = before.get(item.extensionId);
    const identityChanged = Boolean(prior) && (
      prior?.extensionVersion !== item.extensionVersion
      || prior.activationKey !== item.activationKey
    );
    const stateChanged = Boolean(prior) && prior?.state !== item.state;
    if (prior?.state === 'active' && (identityChanged || stateChanged)) {
      events.push(Object.freeze({
        event: 'extension.disposal',
        outcome: 'success',
        releaseRevision,
        extensionId: prior.extensionId,
        extensionVersion: prior.extensionVersion,
      }));
    }
    if (
      item.state !== 'inactive'
      && (
        !prior
        || stateChanged
        || identityChanged
      )
    ) {
      events.push(Object.freeze({
        event: 'extension.activation',
        outcome: item.state === 'active' ? 'success' : 'failure',
        releaseRevision,
        extensionId: item.extensionId,
        extensionVersion: item.extensionVersion,
        ...(item.state === 'failed' ? { errorClass: 'activation.error' } : {}),
      }));
    }
  }

  for (const item of previous) {
    if (item.state === 'active' && !after.has(item.extensionId)) {
      events.push(Object.freeze({
        event: 'extension.disposal',
        outcome: 'success',
        releaseRevision,
        extensionId: item.extensionId,
        extensionVersion: item.extensionVersion,
      }));
    }
  }

  return Object.freeze(events);
}

/**
 * Browser boundary for the app's analytics adapter. The payload has already
 * passed the fixed privacy schema before it reaches this event, so listeners
 * cannot accidentally receive timeline content, prompts, paths, or URLs.
 * The App itself registers no listener: the event is kept deliberately as the
 * documented release-observability boundary (docs/extensions/extension-release-runbook.md,
 * "Observability and privacy boundary") for an embedding page or adapter to subscribe to.
 */
export function dispatchExtensionOperationalEvent(event: ExtensionOperationalEvent): void {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent(EXTENSION_OPERATIONAL_EVENT_DOM_NAME, { detail: event }));
}

/**
 * Runtime telemetry adapter exposed to extensions. Extension-authored logs are
 * intentionally not promoted into operational rollout metrics: only the
 * host-owned adapter above can attach a trusted manifest identity and revision.
 */
export function createPrivacySafeExtensionTelemetryHost(
): VideoEditorTelemetryHost {
  const drop = (..._args: unknown[]): void => {};
  return Object.freeze({ log: drop, warn: drop, error: drop });
}
