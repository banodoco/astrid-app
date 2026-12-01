const SEMVER = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

export interface ReleaseVersionMetadata {
  readonly version?: string;
  readonly versions?: Readonly<Record<string, string>>;
}

/** Version metadata is display-only; missing or malformed labels never affect update eligibility. */
export function readVersionMetadata(manifest: Record<string, unknown>): ReleaseVersionMetadata {
  const { version, versions } = manifest;
  const labels = versions && typeof versions === 'object' && !Array.isArray(versions)
    ? Object.fromEntries(Object.entries(versions).filter(([release, label]) =>
      /^(0|[1-9]\d*)$/.test(release) && typeof label === 'string' && SEMVER.test(label)))
    : undefined;
  return {
    ...(typeof version === 'string' && SEMVER.test(version) ? { version } : {}),
    ...(labels ? { versions: labels } : {}),
  };
}

/** Never infer a public version from an internal release number. */
export function versionLabel(release: number | undefined, versions?: Readonly<Record<string, string>>): string {
  const label = release === undefined ? undefined : versions?.[String(release)];
  return typeof label === 'string' && SEMVER.test(label) ? label : 'an earlier version';
}

export function updateAvailableVersionLine(release: number | undefined, versions?: Readonly<Record<string, string>>): string {
  const label = versionLabel(release, versions);
  return label === 'an earlier version' ? 'Update available: an earlier version' : `Update available: Astrid ${label}`;
}
