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
      expect(status.resolution).toMatchObject({ installedRelease: 15, servedRelease: 16, requiredRelease: 15 });
      expect(status.resolution.versions).toEqual(served.versions);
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

  it('uses zero for an absent installed release and queries the live build and manifest without cache', async () => {
    const fetcher = vi.fn<typeof fetch>()
      .mockResolvedValueOnce(response({ app: 'served-build', release: 4 }))
      .mockResolvedValueOnce(response({ release: 4 }));
    const result = await checkHostedUpdate(health(), fetcher);
    expect(fetcher.mock.calls.map(([url, options]) => [url, options?.cache])).toEqual([
      ['/build.json', 'no-store'], ['/install-manifest.json', 'no-store'],
    ]);
    expect(result.release).toBe(0);
    expect(result.behind).toBe(true);
    expect(result.resolution.installedRelease).toBe(0);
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
    expect(withoutRelease).toMatchObject({ release: 0, behind: true });
    const malformed = await checkHostedUpdate({ ...(health() as object), release: '4' } as never, served());
    expect(malformed).toMatchObject({ release: 0, behind: true });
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
      .mockResolvedValueOnce(response({ release: 4, required: { release: 5, reason: 'Security fix' } }));
    const required = await checkHostedUpdate(health(3), fetcher);
    expect(required.resolution).toMatchObject({ requiredRelease: 5, requiredReason: 'Security fix' });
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
});
