import { z } from 'zod';

// The install manifest crosses astrid-dev → App → Agent installers, so this is the one schema
// every reader and `manifest-check` validate against. It is `passthrough`, so a field added
// later never breaks an App that is already deployed. Every field is optional and validated
// only when present: an App must still read an older manifest that predates a field.
const commitSha = z.string().regex(/^[0-9a-f]{40}$/, 'must be a full lowercase commit SHA');
const semver = z.string().regex(/^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/, 'must be a MAJOR.MINOR.PATCH version');
const releaseNumber = z.number().refine((value) => Number.isSafeInteger(value) && value >= 0, 'must be a non-negative integer');
const schemaDigest = z.string().regex(/^sha256:[0-9a-fA-F]{64}$/, 'must be a sha256 digest');

export const installManifestSchema = z.object({
  schema_version: z.number().int().optional(),
  release: releaseNumber.optional(),
  agent: z.object({ sha: commitSha }).passthrough().optional(),
  runtime: z.object({ sha: commitSha, schema_digest: schemaDigest }).passthrough().optional(),
  packs: z.record(z.string(), z.unknown()).optional(),
  tools: z.record(z.string(), z.unknown()).optional(),
  vibecomfy: z.object({ sha: commitSha }).passthrough().optional(),
  lifecycle: z.object({ repo: z.string(), sha: commitSha, version: z.string() }).passthrough().optional(),
  version: semver.optional(),
  versions: z.record(z.string().regex(/^(0|[1-9]\d*)$/, 'must be a release number'), semver).optional(),
  // The App build identity: `{ sha }` in the manifest, but a bare SHA string is accepted too, because a
  // host that serves the `/build.json` body for this path presents it that way and a reader must not fail.
  app: z.union([z.object({ sha: commitSha }).passthrough(), z.string()]).optional(),
  source: z.object({ repo: z.string(), sha: commitSha }).passthrough().optional(),
  // `required` is validated where the release it is compared against is known: `checkManifest`
  // and the update readers, which own the `required.release <= release` rule and its wording.
  required: z.unknown().optional(),
}).passthrough();

/** Validate one install manifest. Throws with every invalid field named, so a caller can show one line. */
export function parseInstallManifest(value) {
  const result = installManifestSchema.safeParse(value);
  if (result.success) return result.data;
  const issues = result.error.issues.map((issue) => `${issue.path.join('.') || '(root)'}: ${issue.message}`).join('; ');
  throw new Error(`Invalid install manifest: ${issues}`);
}
