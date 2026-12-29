import { describe, expect, it, vi } from 'vitest';
import { checkHostedUpdate, checkLocalUpdate } from './updateStatus.ts';
import { versionLabel } from './releaseVersion.ts';
import renderedManifest from './__fixtures__/rendered-install-manifest.json';

const health = (release?: number) => ({ status: 'ok', protocol: 'workspace.v1', schema_digest: 'digest', runtime_epoch: 1, runtime_session_id: 's', runtime_instance_id: 'i', ...(release === undefined ? {} : { release }) }) as never;
function response(value: unknown, status = 200) {
  return { ok: status >= 200 && status < 300, status, json: async () => value } as Response;
}

describe('update status queries', () => {
  it('carries the rendered manifest versions for hosted and local launcher status', async () => {
    const served = renderedManifest;
    const hosted = await checkHostedUpdate(health(15), vi.fn<typeof fetch>()
      .mockResolvedValueOnce(response({ app: served.app.sha, release: served.release }))
      .mockResolvedValueOnce(response(served)));
    const local = await checkLocalUpdate(vi.fn<typeof fetch>().mockResolvedValueOnce(response({
      app: 'local-head', servedApp: served.app.sha, release: 15, servedRelease: served.release,
      behind: true, version: served.version, versions: served.versions,
      requiredRelease: served.required.release, requiredReason: served.required.reason,
    })));
    for (const status of [hosted, local]) {
      expect(status).toMatchObject({ release: 15, servedRelease: 16, behind: true, version: '0.1.0', versions: served.versions });
      expect(versionLabel(status.release, status.versions)).toBe('0.0.15');
      expect(versionLabel(status.servedRelease, status.versions)).toBe('0.1.0');
      expect(versionLabel(0, status.versions)).toBe('an earlier version');
      expect(status.resolution).toMatchObject({ installedRelease: 15, servedRelease: 16, requiredRelease: 15, versions: served.versions });
      expect(versionLabel(1, status.resolution.versions)).toBe('0.0.1');
      expect(versionLabel(10, status.resolution.versions)).toBe('0.0.10');
      expect(versionLabel(16, status.resolution.versions)).toBe('0.1.0');
      expect(versionLabel(0, status.resolution.versions)).toBe('an earlier version');
    }
  });

  it('keeps old manifests usable without inventing labels', async () => {
    const hosted = await checkHostedUpdate(health(3), vi.fn<typeof fetch>()
      .mockResolvedValueOnce(response({ app: 'served-build', release: 4 }))
      .mockResolvedValueOnce(response({ release: 4 })));
    const local = await checkLocalUpdate(vi.fn<typeof fetch>().mockResolvedValueOnce(response({
      app: 'local-head', servedApp: 'served-head', release: 3, servedRelease: 4, behind: true,
    })));
    for (const status of [hosted, local]) {
      expect(status.behind).toBe(true);
      expect(status.versions).toBeUndefined();
      expect(status.resolution.versions).toBeUndefined();
      expect(status.version).toBeUndefined();
      expect(versionLabel(status.release, status.versions)).toBe('an earlier version');
    }
  });

  it('does not display malformed version labels or infer a version from the release integer', () => {
    expect(versionLabel(16, { '16': 'not a version' })).toBe('an earlier version');
    expect(versionLabel(15, { '16': '0.1.0' })).toBe('an earlier version');
  });

  it('treats an absent installed release as unknown and queries the live build and manifest without cache', async () => {
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(response({ app: 'served-build', release: 4 }))
      .mockResolvedValueOnce(response({ release: 4 }));
    const result = await checkHostedUpdate(health(), fetcher);
    expect(fetcher.mock.calls.map(([url, options]) => [url, options?.cache])).toEqual([
      ['/build.json', 'no-store'], ['/install-manifest.json', 'no-store'],
    ]);
    // Display fallback stays 0, but direction is unknown: never behind without a number.
    expect(result.release).toBe(0);
    expect(result.behind).toBe(false);
    expect(result.installedReleaseKnown).toBe(false);
    expect(result.resolution.installedRelease).toBeUndefined();
    expect(result.resolution.updateNowAvailable).toBeUndefined();
  });

  it('reads an optional release from the raw health payload and treats absent or malformed as unknown', async () => {
    const served = () => vi.fn<typeof fetch>()
      .mockResolvedValueOnce(response({ app: 'served-build', release: 4 }))
      .mockResolvedValueOnce(response({ release: 4 }));
    const withRelease = await checkHostedUpdate(health(4), served());
    expect(withRelease).toMatchObject({ release: 4, behind: false });
    expect(withRelease.resolution).toMatchObject({ installedRelease: 4, releaseBehind: false });
    const withoutRelease = await checkHostedUpdate(health(), served());
    expect(withoutRelease).toMatchObject({ release: 0, behind: false, installedReleaseKnown: false });
    expect(withoutRelease.resolution.installedRelease).toBeUndefined();
    const malformed = await checkHostedUpdate({ ...(health() as object), release: '4' } as never, served());
    expect(malformed).toMatchObject({ release: 0, behind: false, installedReleaseKnown: false });
    expect(malformed.resolution.installedRelease).toBeUndefined();
  });

  it('offers no update through checkHostedUpdate when the installed release is malformed or absent', async () => {
    const served = () => vi.fn<typeof fetch>()
      .mockResolvedValueOnce(response({ app: 'served-build', release: 4 }))
      .mockResolvedValueOnce(response({ release: 4 }));
    // Malformed: the field is present but is not a release number, so the direction is unknown, never behind.
    const malformed = await checkHostedUpdate({ ...(health() as object), release: '4' } as never, served());
    expect(malformed.behind).toBe(false);
    expect(malformed.resolution.installedRelease).toBeUndefined();
    expect(malformed.resolution.releaseBehind).toBeFalsy();
    expect(malformed.installedReleaseKnown).toBe(false);
    // Absent: a Runtime with no release field (for example a pre-release-number Runtime) is also unknown:
    // without a number there is no basis to claim it is behind, so no update is offered from numbers alone.
    const absent = await checkHostedUpdate(health(), served());
    expect(absent.behind).toBe(false);
    expect(absent.resolution.installedRelease).toBeUndefined();
    expect(absent.resolution.releaseBehind).toBeFalsy();
    expect(absent.installedReleaseKnown).toBe(false);
    // A valid number is known and compares normally.
    const known = await checkHostedUpdate(health(3), served());
    expect(known.installedReleaseKnown).toBe(true);
    expect(known.resolution.installedRelease).toBe(3);
    expect(known.behind).toBe(true);
    expect(known.resolution.releaseBehind).toBe(true);
  });

  it('handles equal, behind, ahead, and required release facts', async () => {
    for (const [installed, served, behind] of [[4, 4, false], [3, 4, true], [5, 4, false]] as const) {
      const fetcher = vi.fn<typeof fetch>()
        .mockResolvedValueOnce(response({ app: 'served-build', release: served }))
        .mockResolvedValueOnce(response({ release: served }));
      const result = await checkHostedUpdate(health(installed), fetcher);
      expect(result.behind).toBe(behind);
    }
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(response({ app: 'served-build', release: 4 }))
      .mockResolvedValueOnce(response({ release: 4, required: { release: 4, reason: 'Security fix' } }));
    const required = await checkHostedUpdate(health(3), fetcher);
    expect(required.resolution).toMatchObject({ requiredRelease: 4, requiredReason: 'Security fix' });
  });

  it('refuses a required release above the served release', async () => {
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(response({ app: 'served-build', release: 4 }))
      .mockResolvedValueOnce(response({ release: 4, required: { release: 5, reason: 'Security fix' } }));
    await expect(checkHostedUpdate(health(3), fetcher)).rejects.toThrow('Required update information was invalid');
  });

  it('accepts the renderer floor variants and refuses malformed hosted/local floors', async () => {
    // Dev's test_required renders each of these exact parsed manifest shapes.
    const { required: d3, ...noFloor } = renderedManifest;
    const zero = { release: 0, reason: 'No floor yet' };
    const hosted = (manifest: object) => checkHostedUpdate(health(1), vi.fn<typeof fetch>()
      .mockResolvedValueOnce(response({ app: renderedManifest.app.sha, release: 16 }))
      .mockResolvedValueOnce(response(manifest)));
    const local = (floor: object = {}) => checkLocalUpdate(vi.fn<typeof fetch>().mockResolvedValueOnce(response({
      app: 'local-head', servedApp: renderedManifest.app.sha, release: 1, servedRelease: 16,
      behind: true, version: renderedManifest.version, versions: renderedManifest.versions, ...floor,
    })));
    for (const required of [undefined, zero, d3]) {
      const manifest = required === undefined ? noFloor : { ...noFloor, required };
      const launcherFloor = required === undefined ? {} : { requiredRelease: required.release, requiredReason: required.reason };
      for (const status of [await hosted(manifest), await local(launcherFloor)]) {
        expect(status.resolution.requiredRelease).toBe(required?.release);
        expect(status.resolution.requiredReason).toBe(required?.reason);
        expect(versionLabel(status.resolution.installedRelease, status.resolution.versions)).toBe('0.0.1');
        expect(status).toMatchObject({ release: 1, servedRelease: 16, behind: true, version: '0.1.0', versions: renderedManifest.versions });
        if (required === undefined) {
          expect(status.resolution).not.toHaveProperty('requiredRelease');
          expect(status.resolution).not.toHaveProperty('requiredReason');
        }
      }
    }
    for (const invalid of [null, [], 0, {}, { release: -1, reason: 'fix' },
      { release: 17, reason: 'fix' }, { release: '15', reason: 'fix' },
      { release: true, reason: 'fix' }, { release: 15 },
      { release: 15, reason: '' }, { release: 15, reason: '  ' }]) {
      await expect(hosted({ ...noFloor, required: invalid })).rejects.toThrow();
    }
    for (const invalid of [{ requiredRelease: null, requiredReason: 'fix' },
      { requiredRelease: -1, requiredReason: 'fix' }, { requiredRelease: 17, requiredReason: 'fix' },
      { requiredRelease: '15', requiredReason: 'fix' }, { requiredRelease: 15 },
      { requiredRelease: true, requiredReason: 'fix' }, { requiredRelease: 15, requiredReason: '' },
      { requiredRelease: 15, requiredReason: '  ' }, { requiredReason: 'fix' }]) {
      await expect(local(invalid)).rejects.toThrow();
    }
  });

  it('asks only the local launcher for git based status and rejects failed status reads', async () => {
    const fetcher = vi.fn<typeof fetch>().mockResolvedValueOnce(response({ app: 'local-head', servedApp: 'served-head', release: 3, servedRelease: 4, behind: true }));
    const result = await checkLocalUpdate(fetcher);
    expect(fetcher.mock.calls[0]?.[0]).toBe('/__astrid/local-update-status');
    expect(fetcher.mock.calls[0]?.[1]).toMatchObject({ method: 'POST', body: '', cache: 'no-store' });
    expect(result).toMatchObject({ app: 'local-head', servedApp: 'served-head', behind: true });
    expect(result.resolution.updateNowAvailable).toBeUndefined();
    await expect(checkLocalUpdate(vi.fn<typeof fetch>().mockResolvedValue(response({ error: 'unavailable' }, 503)))).rejects.toThrow('HTTP 503');
  });

  it('reads the launcher self_update report, false unless it is exactly true', async () => {
    const base = { app: 'local-head', servedApp: 'served-head', release: 3, servedRelease: 4, behind: true };
    const read = (extra: object) => checkLocalUpdate(vi.fn<typeof fetch>().mockResolvedValueOnce(response({ ...base, ...extra })));
    expect((await read({ self_update: true })).selfUpdate).toBe(true);
    expect((await read({ self_update: false, reason: 'source' })).selfUpdate).toBe(false);
    expect((await read({ self_update: false, reason: 'source' })).resolution.updateReason).toBe('source');
    expect((await read({ self_update: true })).resolution.updateReason).toBeUndefined();
    expect((await read({})).selfUpdate).toBe(false);
  });

  it('derives behind from the release numbers on the local path exactly as on the hosted path', async () => {
    // The launcher's `behind` is a derived field: the page never trusts it over the releases it carries,
    // so one rule decides direction for hosted and local alike.
    for (const [installed, served, behind] of [[4, 4, false], [3, 4, true], [5, 4, false]] as const) {
      const read = (reportedBehind: boolean) => checkLocalUpdate(vi.fn<typeof fetch>().mockResolvedValueOnce(response({
        app: 'local-head', servedApp: 'served-head', release: installed, servedRelease: served, behind: reportedBehind,
      })));
      for (const reported of [true, false]) {
        const status = await read(reported);
        expect(status.behind, `${installed}<${served} reported ${reported}`).toBe(behind);
        expect(status.resolution.releaseBehind).toBe(behind);
      }
    }
  });

  it('treats an absent installed release as unknown on the local path as on the hosted path', async () => {
    // A launcher with no release for the checkout gives no basis to say behind: the direction is unknown,
    // never 0/behind, and the resolution carries no installed release.
    const status = await checkLocalUpdate(vi.fn<typeof fetch>().mockResolvedValueOnce(response({ app: 'local-head', servedApp: 'served-head', servedRelease: 4, behind: true })));
    expect(status).toMatchObject({ release: 0, servedRelease: 4, behind: false, installedReleaseKnown: false });
    expect(status.resolution.installedRelease).toBeUndefined();
    expect(status.resolution.releaseBehind).toBe(false);
  });
});
