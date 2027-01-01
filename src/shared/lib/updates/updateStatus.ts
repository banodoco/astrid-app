import type { InstallerUpdateHealth } from '@/integrations/runtime/client.ts';
import type { UpdateResolutionInput } from './resolveUpdate.ts';
import { APP_BUILD, fetchBuildInfo } from './appBuildWatch.ts';
import { installedReleaseOf, isReleaseNumber } from './installedRelease.ts';
import { readVersionMetadata, type ReleaseVersionMetadata } from './releaseVersion.ts';

export interface UpdateStatus extends ReleaseVersionMetadata {
  readonly release: number;
  readonly app: string;
  readonly servedRelease: number;
  readonly servedApp: string;
  readonly behind: boolean;
  /** False when the installed release reading had no valid number (absent or malformed): the direction is then unknown, never behind. Absent from hand-built statuses, which carry their numbers directly. */
  readonly installedReleaseKnown?: boolean;
  /** The Runtime's startup identity `managed_by` (`source`, `pinokio`, or null for a native install); null for the local launcher. */
  readonly managedBy: string | null;
  /** The fully local launcher's report: true only when an installed backend can run the update. Absent for the hosted check. */
  readonly selfUpdate?: boolean;
  readonly resolution: UpdateResolutionInput;
}

/** The one direction rule for hosted and local alike: behind only when both releases are known numbers and the installed one is lower. Unknown is never behind. */
function releaseBehind(installedRelease: number | undefined, servedRelease: number | undefined): boolean {
  return isReleaseNumber(installedRelease) && isReleaseNumber(servedRelease) && installedRelease < servedRelease;
}

function releaseNumber(value: unknown): number {
  if (!isReleaseNumber(value)) throw new Error('Release information was invalid');
  return value;
}

async function readManifest(fetchImpl: typeof fetch): Promise<Record<string, unknown>> {
  const response = await fetchImpl('/install-manifest.json', { cache: 'no-store', redirect: 'error', headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(8000) });
  if (!response.ok) throw new Error(`Update check returned HTTP ${response.status}`);
  const value: unknown = await response.json();
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Update check response was invalid');
  return value as Record<string, unknown>;
}

export async function checkHostedUpdate(health: InstallerUpdateHealth, fetchImpl: typeof fetch = fetch): Promise<UpdateStatus> {
  const [build, manifest] = await Promise.all([fetchBuildInfo(fetchImpl), readManifest(fetchImpl)]);
  if (!build) throw new Error('App build information was invalid');
  const servedRelease = manifest.release === undefined ? 0 : releaseNumber(manifest.release);
  // The raw reading decides direction: absent (for example a pre-release-number Runtime) or malformed is
  // unknown, not 0/behind. The 0 below is a display fallback for `release` only.
  const rawInstalledRelease = installedReleaseOf(health);
  const installedReleaseKnown = rawInstalledRelease !== undefined;
  const installedRelease = rawInstalledRelease ?? 0;
  const manifestRequired = manifest.required;
  let requiredRelease: number | undefined;
  let requiredReason: string | undefined;
  if (manifestRequired !== undefined) {
    if (!manifestRequired || typeof manifestRequired !== 'object' || Array.isArray(manifestRequired)) throw new Error('Required update information was invalid');
    const required = manifestRequired as Record<string, unknown>;
    requiredRelease = releaseNumber(required.release);
    if (requiredRelease > servedRelease || typeof required.reason !== 'string' || !required.reason.trim()) throw new Error('Required update information was invalid');
    requiredReason = required.reason;
  }
  const metadata = readVersionMetadata(manifest);
  const behind = releaseBehind(rawInstalledRelease, servedRelease);
  const app = APP_BUILD || build.app;
  const managedBy = health.identity?.managed_by;
  return {
    release: installedRelease, app, servedRelease, servedApp: build.app, behind, installedReleaseKnown,
    ...metadata,
    managedBy: typeof managedBy === 'string' ? managedBy : null,
    resolution: { ...(installedReleaseKnown ? { installedRelease } : {}), servedRelease,
      ...(metadata.versions === undefined ? {} : { versions: metadata.versions }),
      ...(requiredRelease === undefined ? {} : { requiredRelease, requiredReason }),
      releaseBehind: behind },
  };
}

export async function checkLocalUpdate(fetchImpl: typeof fetch = fetch): Promise<UpdateStatus> {
  const response = await fetchImpl('/__astrid/local-update-status', { method: 'POST', body: '', cache: 'no-store', redirect: 'error', headers: { Accept: 'application/json', 'Content-Type': 'application/json' }, signal: AbortSignal.timeout(8000) });
  if (!response.ok) throw new Error(`Update check returned HTTP ${response.status}`);
  const parsed: unknown = await response.json();
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('Local launcher update status was invalid');
  const body = parsed as Record<string, unknown>;
  // `app` is the checkout's own HEAD and is empty on a checkout with no Git history. The launcher's `behind` is
  // not read: the page derives direction from the releases, so one rule serves hosted and local alike.
  if (typeof body.app !== 'string' || typeof body.servedApp !== 'string' || !body.servedApp) {
    throw new Error('Local launcher update status was invalid');
  }
  const rawInstalledRelease = installedReleaseOf(body);
  const installedReleaseKnown = rawInstalledRelease !== undefined;
  const release = rawInstalledRelease ?? 0;
  const servedRelease = body.servedRelease === undefined ? 0 : releaseNumber(body.servedRelease);
  const requiredRelease = body.requiredRelease === undefined ? undefined : releaseNumber(body.requiredRelease);
  const requiredReason = typeof body.requiredReason === 'string' ? body.requiredReason : undefined;
  if (requiredRelease === undefined ? body.requiredReason !== undefined
    : requiredRelease > servedRelease || !requiredReason?.trim()) {
    throw new Error('Required update information was invalid');
  }
  const metadata = readVersionMetadata(body);
  const behind = releaseBehind(rawInstalledRelease, servedRelease);
  // The launcher says why an install cannot update itself (today only "source"); keep it so the one line can explain it.
  const updateReason = body.reason === 'source' ? 'source' as const : undefined;
  return { release, app: body.app, servedRelease, servedApp: body.servedApp, behind, installedReleaseKnown, managedBy: null, selfUpdate: body.self_update === true,
    ...metadata,
    resolution: { ...(installedReleaseKnown ? { installedRelease: release } : {}), servedRelease,
      ...(metadata.versions === undefined ? {} : { versions: metadata.versions }), ...(requiredRelease === undefined ? {} : { requiredRelease, requiredReason }), releaseBehind: behind,
      ...(updateReason ? { updateReason } : {}) } };
}
