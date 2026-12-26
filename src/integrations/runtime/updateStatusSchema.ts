/**
 * The App's own schema for the read-only `GET /v1/update/status` payload.
 *
 * It is deliberately kept OUTSIDE the versioned Runtime contract. The App's versioned contract is the
 * generated metadata mirrored from the Runtime's `contract/` (`generated-contract-metadata.ts`): that is
 * what `SCHEMA_DIGEST`, `RUNTIME_ACCEPTED_SCHEMA_DIGESTS` and `supportsFullV2Commit()` key off. Listing
 * this route there would move `schema_digest` and switch off the full-v2 Timeline ABI, so the update-status
 * schema lives here, beside the client that reads it, like `src/integrations/astrid/taskReadSchemas.ts`.
 *
 * The Runtime owns the wire shape; this module is the App's read-side check of it, and the client re-exports
 * it (the same arrangement `installerUpdateReasons.ts` uses). Two rules, matching `bridgeContract.ts`:
 *
 * 1. **Never coerce a malformed payload into a plausible one.** A payload that fails the schema throws, so a
 *    bad read surfaces as a read error instead of becoming a false "up to date" or a false update offer.
 * 2. **Never rewrite a valid payload.** A newer Runtime's keys (its `job_name`, `launch_*`, `cleanup_*`,
 *    residue, `remediation`, ...) stay on the value the caller receives; `parseInstallerUpdateStatus` returns
 *    the caller's own object, byte-for-byte.
 */
import { z } from 'zod';

/** Durable state the Runtime projects for an update. */
export const installerUpdateStatusStateSchema = z.enum(
  ['none', 'active', 'terminal', 'recovery-needed'],
  { error: 'invalid installer update status response' },
);
/** Terminal outcomes an accepted update can settle on. */
export const installerUpdateOutcomeSchema = z.enum(
  ['updated', 'rolled_back', 'failed'],
  { error: 'invalid installer update outcome' },
);

export type InstallerUpdateStatusState = z.infer<typeof installerUpdateStatusStateSchema>;
export type InstallerUpdateOutcome = z.infer<typeof installerUpdateOutcomeSchema>;

/**
 * Raw, read-only installer status returned by the Runtime producer.
 *
 * The object is loose on purpose: an older App must read a newer Runtime's status, so unknown keys are kept
 * and never rejected. Each field keeps the exact failure message the client used before this schema existed.
 */
export const installerUpdateStatusSchema = z.looseObject({
  /** Launcher presence only. It is true on platforms where the helper fails, so it never gates an in-app update. */
  available: z.boolean({ error: 'invalid installer update status response' }),
  /** True only when this Runtime can run the in-app update. A missing field reads as false. */
  self_update: z.boolean({ error: 'invalid installer update self-update flag' }).optional(),
  state: installerUpdateStatusStateSchema,
  operation_id: z.string({ error: 'invalid installer update operation id' }).optional(),
  result: z.string({ error: 'invalid installer update result' }).optional(),
  outcome: installerUpdateOutcomeSchema.optional(),
  target_release: z.union([z.string(), z.number()], { error: 'invalid installer update target release' }).optional(),
  accepted_at: z.union([z.string(), z.number()], { error: 'invalid installer update acceptance time' }).optional(),
  log_path: z.string({ error: 'invalid installer update log path' }).optional(),
  reason: z.string({ error: 'invalid installer update reason' }).min(1, { error: 'invalid installer update reason' }).optional(),
}, { error: 'invalid installer update status response' });

export type InstallerUpdateStatus = z.infer<typeof installerUpdateStatusSchema>;

/**
 * Validate one status payload and return the caller's own value.
 *
 * Throws the first failure's message; a non-object and a missing/!boolean `available` both read as
 * `invalid installer update status response`.
 */
export function parseInstallerUpdateStatus(value: unknown): InstallerUpdateStatus {
  const parsed = installerUpdateStatusSchema.safeParse(value);
  if (!parsed.success) {
    throw new Error(parsed.error.issues[0]?.message ?? 'invalid installer update status response');
  }
  return value as InstallerUpdateStatus;
}
