import { stageExtensionContext } from './extensionActivationTransaction';
/**
 * Extension lifecycle state machine and diagnostics service.
 *
 * Manages per-extension lifecycle (inactive → activating → active → deactivating → disposed)
 * with idempotent transitions, synchronous cleanup via DisposeHandle, dev-console grouping,
 * failure capture, and provider-scoped cleanup when extensions are removed or unmounted.
 *
 * This module is host-owned: the provider creates one ExtensionLifecycleHost per render
 * and calls synchronize() when the extensions prop changes.
 */

import type {
  AstridExtension,
  ExtensionContext,
  DisposeHandle,
  ExtensionDiagnostic,
  ExtensionDiagnosticsService,
  DiagnosticSeverity,
} from '@astrid/editor-sdk';
import { disposeExtensionContextServices, DIAGNOSTIC_SOURCE_EXTENSION } from '@astrid/editor-sdk';
import type { LiveDataRegistry } from '@/tools/video-editor/runtime/liveDataRegistry.ts';

// ---------------------------------------------------------------------------
// Lifecycle state
// ---------------------------------------------------------------------------

/**
 * Ordered lifecycle states for a single extension.
 *
 *   inactive → activating → active ──┐
 *                ↓                   ↓
 *              failed → deactivating → disposed
 *
 * `disposed` is terminal; all operations on a disposed lifecycle are no-ops.
 */
export type ExtensionLifecycleState =
  | 'inactive'
  | 'activating'
  | 'active'
  | 'failed'
  | 'deactivating'
  | 'disposed';

/** Human-readable ordering for diagnostics / assertions. */
export const LIFECYCLE_STATE_ORDER: Record<ExtensionLifecycleState, number> = {
  inactive: 0,
  activating: 1,
  active: 2,
  failed: 2, // same "post-activation" tier as active
  deactivating: 3,
  disposed: 4,
};

// ---------------------------------------------------------------------------
// Per-extension lifecycle
// ---------------------------------------------------------------------------

/**
 * A managed lifecycle for a single extension.
 *
 * All transition methods are idempotent:
 * - Calling activate() on an already-active extension is a no-op.
 * - Calling deactivate() or dispose() on a disposed extension is a no-op.
 * - dispose() always succeeds and never throws.
 */
export interface ExtensionLifecycle {
  /** Current lifecycle state (readonly). */
  readonly state: ExtensionLifecycleState;

  /** The extension this lifecycle manages (frozen by defineExtension). */
  readonly extension: AstridExtension;

  /** The extension ID (derived from manifest). */
  readonly extensionId: string;

  /** Structured diagnostics emitted by this extension (including lifecycle events). */
  readonly diagnostics: readonly ExtensionDiagnostic[];

  /** The diagnostics service passed to this extension during activation. */
  readonly diagnosticsService: ExtensionDiagnosticsService;

  /** If state === 'failed', the error that caused the failure. Otherwise null. */
  readonly failure: Error | null;

  /**
   * Activate the extension with the given context.
   *
   * Idempotent: if already active, activating, deactivating, or disposed, this is a no-op.
   * If previously failed, deactivate() must be called first to reset before re-activation
   * (the failed state preserves the error for diagnostics).
   *
   * Dev-console grouping is emitted around the activation call.
   */
  activate(ctx: ExtensionContext): void;

  /**
   * Synchronously deactivate the extension.
   *
   * Calls dispose() on the handle returned by activate(), then transitions to disposed.
   * Idempotent and never throws — errors during cleanup are captured as diagnostics.
   */
  deactivate(): void;

  /**
   * Dispose the extension immediately (terminal).
   *
   * If active or failed, calls the stored DisposeHandle first. After this call the
   * lifecycle is permanently disposed and all further operations are no-ops.
   * Idempotent and never throws.
   */
  dispose(): void;
}

// ---------------------------------------------------------------------------
// Concrete diagnostics service
// ---------------------------------------------------------------------------

/**
 * Create a mutable diagnostics service for a single extension.
 *
 * The returned service auto-fills `extensionId` on every reported diagnostic.
 * It is owned by the ExtensionLifecycle and should not be shared across extensions.
 */
export function createExtensionDiagnosticsService(
  extensionId: string,
): ExtensionDiagnosticsService {
  const diagnostics: ExtensionDiagnostic[] = [];

  const service: ExtensionDiagnosticsService = {
    report(diag: Omit<ExtensionDiagnostic, 'extensionId' | 'source'>): void {
      const full: ExtensionDiagnostic = Object.freeze({
        ...diag,
        extensionId,
        source: DIAGNOSTIC_SOURCE_EXTENSION,
      });
      diagnostics.push(full);
    },

    get diagnostics(): readonly ExtensionDiagnostic[] {
      return diagnostics;
    },
  };

  return service;
}

// ---------------------------------------------------------------------------
// Admitted lifecycle identity
// ---------------------------------------------------------------------------

/**
 * What makes one admitted revision of an extension the same running revision as
 * another: the extension, the exact executable the Runtime admitted, the
 * manifest it was admitted under, and the Runtime authority generation it was
 * admitted by. Object identity of a freshly imported module says nothing about
 * any of these, so a refresh that re-imports an unchanged revision must not
 * look like a new one, and changed executable bytes under an identical manifest
 * must not look like the old one.
 */
export interface AdmittedLifecycleIdentity {
  readonly extensionId: string;
  /** Digest of the admitted executable (the artifact entry). */
  readonly executableDigest: string;
  /** Digest of the canonical admitted manifest. */
  readonly manifestDigest: string;
  /** Epoch of the host's Runtime authority; a new Runtime connection starts a new generation. */
  readonly hostAuthorityGeneration: number;
}

const admittedIdentities = new WeakMap<AstridExtension, AdmittedLifecycleIdentity>();

/** Record the admitted identity of an extension the loader has just imported. */
export function stampAdmittedLifecycleIdentity(extension: AstridExtension, identity: AdmittedLifecycleIdentity): void {
  admittedIdentities.set(extension, Object.freeze({ ...identity }));
}

const assetLeases = new WeakMap<AstridExtension, () => void>();

/** Record how to return the Runtime lease an imported extension instance holds. `release` must be idempotent. */
export function bindAdmittedExtensionAssets(extension: AstridExtension, release: () => void): void {
  assetLeases.set(extension, release);
}

/**
 * Return the lease of an instance that will not run. Every import takes its own lease, and only a running instance's
 * disposal returns it, so whoever decides not to run an instance releases it here.
 */
export function releaseAdmittedExtensionAssets(extension: AstridExtension): void {
  assetLeases.get(extension)?.();
}

/** The stable reconcile key of an admitted extension, or null for extensions the Runtime did not admit. */
export function admittedLifecycleKey(extension: AstridExtension): string | null {
  const identity = admittedIdentities.get(extension);
  return identity
    ? JSON.stringify([identity.extensionId, identity.executableDigest, identity.manifestDigest, identity.hostAuthorityGeneration])
    : null;
}

/**
 * Whether `next` is the revision `current` already runs. Admitted extensions
 * compare by their admitted identity; host-supplied extensions, which carry no
 * admission, keep comparing by their frozen manifest reference.
 */
export function isSameLifecycleRevision(current: AstridExtension, next: AstridExtension): boolean {
  const currentKey = admittedLifecycleKey(current);
  const nextKey = admittedLifecycleKey(next);
  if (currentKey !== null || nextKey !== null) return currentKey === nextKey;
  return current.manifest === next.manifest;
}

// ---------------------------------------------------------------------------
// Lifecycle factory
// ---------------------------------------------------------------------------

/**
 * Create a new ExtensionLifecycle in the `inactive` state.
 *
 * The returned lifecycle is NOT activated — the caller must call `activate(ctx)`.
 */
export function createExtensionLifecycle(extension: AstridExtension): ExtensionLifecycle {
  const extensionId = extension.manifest.id as string;
  const diagnosticsService = createExtensionDiagnosticsService(extensionId);

  let state: ExtensionLifecycleState = 'inactive';
  let failure: Error | null = null;
  let disposeHandle: DisposeHandle | null = null;
  /** The context passed to activate() — stored so host-service cleanup
   *  (settings localStorage, chrome subscriptions) can run on deactivation. */
  let activeContext: ExtensionContext | null = null;

  // ---- internal helpers ---------------------------------------------------

  function emitLifecycleDiagnostic(
    severity: DiagnosticSeverity,
    code: string,
    message: string,
    detail?: Record<string, unknown>,
  ): void {
    diagnosticsService.report({ severity, code, message, detail });
  }

  function safeDisposeHandle(): void {
    if (!disposeHandle) {
      // Even without an extension-returned handle, clean up host services
      if (activeContext) {
        try {
          disposeExtensionContextServices(activeContext);
        } catch {
          // disposeExtensionContextServices is internally safe
        }
        activeContext = null;
      }
      return;
    }
    const h = disposeHandle;
    disposeHandle = null;
    try {
      if (typeof h.dispose === 'function') {
        h.dispose();
      }
    } catch (err) {
      emitLifecycleDiagnostic(
        'error',
        'lifecycle/dispose-handle-error',
        `Error during DisposeHandle.dispose(): ${String(err)}`,
        { originalError: String(err) },
      );
    }
    // Also honour Symbol.dispose if present
    try {
      if (typeof h[Symbol.dispose] === 'function') {
        (h[Symbol.dispose] as () => void)();
      }
    } catch (err) {
      emitLifecycleDiagnostic(
        'error',
        'lifecycle/symbol-dispose-error',
        `Error during DisposeHandle[Symbol.dispose](): ${String(err)}`,
        { originalError: String(err) },
      );
    }
    // Clean up host-owned services (settings localStorage, chrome subscriptions)
    if (activeContext) {
      try {
        disposeExtensionContextServices(activeContext);
      } catch {
        // disposeExtensionContextServices is internally safe
      }
      activeContext = null;
    }
  }

  function transition(newState: ExtensionLifecycleState): void {
    state = newState;
  }

  // ---- public API ---------------------------------------------------------

  function activate(ctx: ExtensionContext): void {
    // Idempotency guard
    if (state === 'active' || state === 'activating' || state === 'deactivating') {
      // Already in a running or transitioning state — no-op
      return;
    }

    if (state === 'disposed') {
      // Cannot activate a disposed extension
      emitLifecycleDiagnostic(
        'warning',
        'lifecycle/activate-disposed',
        `Cannot activate disposed extension "${extensionId}".`,
      );
      return;
    }

    // failed → allow re-activation (deactivate was already called implicitly via dispose path,
    // but if someone calls activate on a failed extension, we let it retry)
    // Actually, per the task: "failed" means activation threw. The user can call
    // deactivate() to clean up, then activate() to retry. But we should also allow
    // direct activate() from failed as a convenience — it implies deactivate first.

    if (state === 'failed') {
      // Clean up any stale state before retrying
      safeDisposeHandle();
      failure = null;
      emitLifecycleDiagnostic(
        'info',
        'lifecycle/retry-activate',
        `Retrying activation for extension "${extensionId}" after previous failure.`,
      );
    }

    // Transition to activating
    transition('activating');
    emitLifecycleDiagnostic(
      'info',
      'lifecycle/activating',
      `Extension "${extensionId}" is activating.`,
    );

    // Dev-console grouping
    const groupLabel = `Extension [${extensionId}]: activating`;
    const useGroupCollapsed = typeof console.groupCollapsed === 'function';
    const useGroup = typeof console.group === 'function';

    if (useGroupCollapsed) console.groupCollapsed(groupLabel);
    else if (useGroup) console.group(groupLabel);

    // Store the context so host-service cleanup runs on deactivation
    activeContext = ctx;

    try {
      // Call the extension's activate function if it exists
      if (typeof extension.activate === 'function') {
        const result = extension.activate(ctx);
        if (result && typeof result === 'object') {
          disposeHandle = result as DisposeHandle;
        }
      }

      transition('active');
      emitLifecycleDiagnostic(
        'info',
        'lifecycle/activated',
        `Extension "${extensionId}" activated successfully.`,
      );
    } catch (err) {
      transition('failed');
      failure = err instanceof Error ? err : new Error(String(err));
      emitLifecycleDiagnostic(
        'error',
        'lifecycle/activation-failed',
        `Extension "${extensionId}" activation failed: ${String(err)}`,
        { originalError: String(err), stack: failure.stack },
      );
      // Log to dev console within the group
      console.error(`Extension [${extensionId}] activation failed:`, err);
    } finally {
      if (useGroupCollapsed || useGroup) {
        console.groupEnd();
      }
    }
  }

  function deactivate(): void {
    // Idempotency guard
    if (state === 'disposed') return;
    if (state === 'inactive') {
      // Never activated — transition directly to disposed for consistency
      transition('disposed');
      emitLifecycleDiagnostic(
        'info',
        'lifecycle/disposed-inactive',
        `Extension "${extensionId}" disposed (was never activated).`,
      );
      return;
    }
    if (state === 'deactivating') return; // already deactivating

    // Move to deactivating
    const prevState = state;
    transition('deactivating');
    emitLifecycleDiagnostic(
      'info',
      'lifecycle/deactivating',
      `Extension "${extensionId}" is deactivating (from ${prevState}).`,
    );

    // Dev-console grouping
    const groupLabel = `Extension [${extensionId}]: deactivating`;
    const useGroupCollapsed = typeof console.groupCollapsed === 'function';
    const useGroup = typeof console.group === 'function';

    if (useGroupCollapsed) console.groupCollapsed(groupLabel);
    else if (useGroup) console.group(groupLabel);

    try {
      safeDisposeHandle();
      transition('disposed');
      emitLifecycleDiagnostic(
        'info',
        'lifecycle/disposed',
        `Extension "${extensionId}" disposed.`,
      );
    } catch (err) {
      // safeDisposeHandle already catches, but double-guard
      transition('disposed');
      emitLifecycleDiagnostic(
        'error',
        'lifecycle/deactivation-error',
        `Extension "${extensionId}" deactivation error: ${String(err)}`,
        { originalError: String(err) },
      );
    } finally {
      if (useGroupCollapsed || useGroup) {
        console.groupEnd();
      }
    }
  }

  function dispose(): void {
    // Idempotency guard
    if (state === 'disposed') return;

    if (state === 'inactive') {
      // Never activated — just mark disposed
      transition('disposed');
      emitLifecycleDiagnostic(
        'info',
        'lifecycle/disposed-inactive',
        `Extension "${extensionId}" disposed (was never activated).`,
      );
      return;
    }

    // For active/failed/activating/deactivating — clean up then mark disposed
    const prevState = state;
    transition('deactivating');

    const groupLabel = `Extension [${extensionId}]: disposing`;
    const useGroupCollapsed = typeof console.groupCollapsed === 'function';
    const useGroup = typeof console.group === 'function';

    if (useGroupCollapsed) console.groupCollapsed(groupLabel);
    else if (useGroup) console.group(groupLabel);

    try {
      safeDisposeHandle();
    } finally {
      transition('disposed');
      emitLifecycleDiagnostic(
        'info',
        'lifecycle/disposed',
        `Extension "${extensionId}" disposed (was ${prevState}).`,
      );
      if (useGroupCollapsed || useGroup) {
        console.groupEnd();
      }
    }
  }

  // ---- assemble ------------------------------------------------------------

  const lifecycle: ExtensionLifecycle = {
    get state() {
      return state;
    },
    get extension() {
      return extension;
    },
    get extensionId() {
      return extensionId;
    },
    get diagnostics() {
      return diagnosticsService.diagnostics;
    },
    get diagnosticsService() {
      return diagnosticsService;
    },
    get failure() {
      return failure;
    },
    activate,
    deactivate,
    dispose,
  };

  return lifecycle;
}

// ---------------------------------------------------------------------------
// Lifecycle host — manages a collection of lifecycles
// ---------------------------------------------------------------------------

/**
 * Host-owned manager for a collection of ExtensionLifecycle instances.
 *
 * Created once per provider render.  The provider calls `synchronize()` whenever
 * the extensions prop changes; the host diffs the list and activates new
 * extensions while deactivating removed ones.
 *
 * On provider unmount, call `disposeAll()` to synchronously clean up every
 * managed extension.
 */
export interface ExtensionLifecycleHost {
  /** All managed lifecycles, keyed by extension ID. */
  readonly lifecycles: ReadonlyMap<string, ExtensionLifecycle>;

  /** Aggregated diagnostics from all managed lifecycles. */
  readonly diagnostics: readonly ExtensionDiagnostic[];

  /**
   * Synchronize the managed set with a new extension list.
   *
   * - New extensions (not yet managed) are registered and activated.
   * - Removed extensions are deactivated and disposed.
   * - Existing extensions with changed manifests are deactivated and re-activated
   *   (the old lifecycle is disposed, a new one created).
   *
   * @param extensions  The current extension list from the provider props.
   * @param contextFactory  Creates an ExtensionContext for a given extension.
   */
  synchronize(
    extensions: readonly AstridExtension[],
    contextFactory: (ext: AstridExtension) => ExtensionContext,
  ): void;

  /** Dispose all managed lifecycles. Idempotent. */
  disposeAll(): void;

  /**
   * Register a callback invoked whenever a managed lifecycle is disposed
   * (whether via synchronize removal, manifest change, or disposeAll).
   * Called exactly once per lifecycle with its extension ID.
   */
  onLifecycleDisposed(callback: (extensionId: string) => void): DisposeHandle;

  /**
   * Get the current recovery key for an extension.
   *
   * The recovery key is a monotonic string token owned by the lifecycle host.
   * It increments on activation, manifest replacement, re-add, or explicit
   * retry, and stays stable across unrelated parent re-renders or unchanged
   * active synchronization. Returns "0" for unknown extension IDs.
   *
   * Upstream consumers (e.g. ContributionErrorBoundary) use the recovery key
   * to detect when a crashed contribution should attempt a fresh render
   * without unrelated remount churn.
   */
  getRecoveryKey(extensionId: string): string;

  /**
   * Explicitly increment the recovery key for an extension.
   *
   * This is the programmatic retry signal: after incrementing, any
   * ContributionErrorBoundary that receives the new key will clear its
   * error state and attempt a fresh render. Returns the new key string.
   * No-op for unknown or disposed extension IDs (returns "0").
   */
  incrementRecoveryKey(extensionId: string): string;

  /** The live data registry associated with this host (if any). */
  readonly liveDataRegistry: LiveDataRegistry | undefined;
}

/**
 * Create a new ExtensionLifecycleHost.
 *
 * @param liveDataRegistry  Optional live data registry. When provided, the host
 *   will orphan-dispose live sources owned by extensions when they are removed
 *   or when the host itself is disposed. Tombstones are preserved so that
 *   orphaned/disposed bindings continue to be diagnosed after remount.
 *
 *   NOTE: The live data registry is future-only scaffolding. It is not yet
 *   exposed as a public extension contribution system. Extension-authored live
 *   data sources are not supported in the current release.
 */
export function createExtensionLifecycleHost(
  liveDataRegistry?: LiveDataRegistry,
): ExtensionLifecycleHost {
  const lifecycles = new Map<string, ExtensionLifecycle>();
  const registrationStages = new WeakMap<ExtensionLifecycle, ReturnType<typeof stageExtensionContext>>();
  /**
   * The admitted revision whose replacement activation failed, per extension.
   * The same admitted identity fails the same way, so it is not retried (and
   * its diagnostic not repeated) on every later synchronize; a different
   * admitted identity, or withdrawal, clears it.
   */
  const failedReplacements = new Map<string, string>();
  const hostDiagnostics: ExtensionDiagnostic[] = [];
  const disposedCallbacks = new Set<(extensionId: string) => void>();
  let disposed = false;
  /** Monotonic recovery-key counter per extension ID. Never decrements. */
  const recoveryKeys = new Map<string, number>();

  /** Notify all registered disposal callbacks that a lifecycle was disposed. */
  function notifyLifecycleDisposed(extensionId: string): void {
    for (const cb of disposedCallbacks) {
      try {
        cb(extensionId);
      } catch {
        // Callback errors are silently dropped.
      }
    }
  }

  function computeDiagnostics(): readonly ExtensionDiagnostic[] {
    const all: ExtensionDiagnostic[] = [...hostDiagnostics];
    for (const lc of lifecycles.values()) {
      all.push(...lc.diagnostics);
    }
    return Object.freeze(all);
  }

  function synchronize(
    extensions: readonly AstridExtension[],
    contextFactory: (ext: AstridExtension) => ExtensionContext,
  ): void {
    if (disposed) {
      // Host is disposed — log warning but don't crash
      if (typeof console !== 'undefined' && console.warn) {
        console.warn(
          'ExtensionLifecycleHost.synchronize() called after dispose. Ignoring.',
        );
      }
      return;
    }

    const incomingIds = new Set<string>();
    const toActivate: ExtensionLifecycle[] = [];

    for (const ext of extensions) {
      const id = ext.manifest.id as string;
      incomingIds.add(id);

      const existing = lifecycles.get(id);
      if (existing) {
        const incomingKey = admittedLifecycleKey(ext);
        if (isSameLifecycleRevision(existing.extension, ext)) {
          // Same admitted revision: the running instance stays (recovery key stable) and a re-imported one never runs.
          failedReplacements.delete(id);
          if (ext !== existing.extension) releaseAdmittedExtensionAssets(ext);
        } else if (incomingKey !== null && failedReplacements.get(id) === incomingKey) {
          // This admitted revision already failed to replace the running one; the prior instance keeps serving.
          releaseAdmittedExtensionAssets(ext);
        } else {
          // Activate against deferred registrations while the old revision is
          // still serving the editor. Failed activation disposes only the stage.
          const replacement = createExtensionLifecycle(ext);
          let stage: ReturnType<typeof stageExtensionContext> | undefined;
          const previousStage = registrationStages.get(existing);
          let suspended = false;
          try {
            stage = stageExtensionContext(contextFactory(ext));
            replacement.activate(stage.context);
            if (replacement.state !== 'active') {
              hostDiagnostics.push(...replacement.diagnostics);
              replacement.dispose();
              stage.dispose();
              releaseAdmittedExtensionAssets(ext);
              if (incomingKey !== null) failedReplacements.set(id, incomingKey);
              continue;
            }
            suspended = true;
            failedReplacements.delete(id);
            previousStage?.suspend();
            notifyLifecycleDisposed(id);
            stage.commit();
            existing.dispose();
            if (liveDataRegistry && !liveDataRegistry.isDisposed) {
              try { liveDataRegistry.disposeExtensionSources(id); } catch { /* Keep disposing. */ }
            }
            lifecycles.set(id, replacement);
            registrationStages.set(replacement, stage);
            recoveryKeys.set(id, (recoveryKeys.get(id) ?? 0) + 1);
          } catch (error) {
            replacement.dispose();
            stage?.dispose();
            // A context that could not be created never activated the instance, so its disposal returned nothing.
            releaseAdmittedExtensionAssets(ext);
            if (suspended) {
              notifyLifecycleDisposed(id);
              previousStage?.restore();
            }
            if (incomingKey !== null) failedReplacements.set(id, incomingKey);
            hostDiagnostics.push(Object.freeze({ severity: 'error',
              code: 'lifecycle/replacement-failed', extensionId: id,
              message: `Replacement activation failed: ${String(error)}` }));
          }
        }
      } else {
        // New extension (or re-add after prior removal)
        const lc = createExtensionLifecycle(ext);
        lifecycles.set(id, lc);
        // Increment recovery key for first activation or re-add
        const prevRk = recoveryKeys.get(id) ?? 0;
        recoveryKeys.set(id, prevRk + 1);
        toActivate.push(lc);
      }
    }

    // Remove extensions no longer in the list
    for (const [id, lc] of lifecycles) {
      if (!incomingIds.has(id)) {
        failedReplacements.delete(id);
        const removedId = lc.extensionId;
        lc.dispose();
        lifecycles.delete(id);
        // Orphan-dispose live sources owned by this extension
        if (liveDataRegistry && !liveDataRegistry.isDisposed) {
          try {
            liveDataRegistry.disposeExtensionSources(removedId);
          } catch {
            // Swallow registry errors during lifecycle cleanup
          }
        }
        notifyLifecycleDisposed(removedId);
      }
    }

    // Activate new/changed extensions
    for (const lc of toActivate) {
      let stage: ReturnType<typeof stageExtensionContext> | undefined;
      try {
        stage = stageExtensionContext(contextFactory(lc.extension));
        registrationStages.set(lc, stage);
        // Initial activation has no prior revision to protect. Preserve service
        // validation/diagnostics while still owning every registration handle.
        stage.commit();
        lc.activate(stage.context);
        if (lc.state !== 'active') stage.dispose();
      } catch (err) {
        stage?.dispose();
        // Context factory threw — capture in both the lifecycle's diagnostics
        // and the persistent host diagnostics so they survive lifecycle removal.
        const diag: ExtensionDiagnostic = Object.freeze({
          severity: 'error' as const,
          code: 'lifecycle/context-factory-error',
          message: `Failed to create context for extension "${lc.extensionId}": ${String(err)}`,
          extensionId: lc.extensionId,
          detail: { originalError: String(err) },
        });
        lc.diagnosticsService.report({
          severity: diag.severity,
          code: diag.code,
          message: diag.message,
          detail: diag.detail,
        });
        hostDiagnostics.push(diag);
        // Force-dispose and remove the lifecycle since we can't activate it
        lc.dispose();
        releaseAdmittedExtensionAssets(lc.extension);
        lifecycles.delete(lc.extensionId);
      }
    }
  }

  function disposeAll(): void {
    if (disposed) return;
    disposed = true;

    const disposedIds: string[] = [];
    for (const lc of lifecycles.values()) {
      disposedIds.push(lc.extensionId);
      try {
        lc.dispose();
      } catch {
        // dispose() itself is already safe, but double-guard
      }
    }
    lifecycles.clear();

    // Orphan-dispose all live sources for all disposed extensions
    if (liveDataRegistry && !liveDataRegistry.isDisposed) {
      for (const id of disposedIds) {
        try {
          liveDataRegistry.disposeExtensionSources(id);
        } catch {
          // Swallow registry errors during bulk cleanup
        }
      }
    }

    for (const id of disposedIds) {
      notifyLifecycleDisposed(id);
    }
  }

  const host: ExtensionLifecycleHost = {
    get lifecycles() {
      return lifecycles as ReadonlyMap<string, ExtensionLifecycle>;
    },
    get diagnostics() {
      return computeDiagnostics();
    },
    get liveDataRegistry() {
      return liveDataRegistry;
    },
    getRecoveryKey(extensionId: string): string {
      const key = recoveryKeys.get(extensionId);
      return key !== undefined ? String(key) : '0';
    },
    incrementRecoveryKey(extensionId: string): string {
      if (disposed) return '0';
      if (!lifecycles.has(extensionId)) return '0';
      const current = recoveryKeys.get(extensionId) ?? 0;
      const next = current + 1;
      recoveryKeys.set(extensionId, next);
      return String(next);
    },
    synchronize,
    disposeAll,
    onLifecycleDisposed(callback: (extensionId: string) => void): DisposeHandle {
      disposedCallbacks.add(callback);
      return {
        dispose(): void {
          disposedCallbacks.delete(callback);
        },
      };
    },
  };

  return host;
}
