// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';

// Same-origin page: no separate Runtime origin, so the page reads the launcher's status.
vi.mock('@/integrations/runtime/connection.ts', () => ({ runtimeOrigin: () => '', runtimeApiBase: () => '/api/runtime' }));

import { loadPageUpdateStatus } from './pageUpdateStatus.ts';

const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { 'Content-Type': 'application/json' } });
const launcherBody = { app: 'a'.repeat(40), release: 11, servedApp: 'b'.repeat(40), servedRelease: 11, behind: false, self_update: true };
const healthBody = { status: 'ok', protocol: 'workspace.v1', schema_digest: 'schema-test', runtime_instance_id: 'instance-a', runtime_session_id: 's', runtime_epoch: 1, identity: { managed_by: 'pinokio', release: 11 } };

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('the launcher path names the install manager from the Runtime identity', () => {
  it('a Pinokio-managed Runtime gives managedBy pinokio, since the launcher status does not report the manager', async () => {
    vi.stubEnv('VITE_ASTRID_LOCAL_UPDATE_STATUS', '1');
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      if (url.endsWith('/__astrid/local-update-status')) return json(launcherBody);
      if (url.endsWith('/v1/health')) return json(healthBody);
      return new Response('{}', { status: 404 });
    }));
    expect((await loadPageUpdateStatus())?.managedBy).toBe('pinokio');
  });
});

describe('the fully local page has one page operation', () => {
  it('serves the page notice and the update hook from one launcher status read, never a second time', async () => {
    // One status read per page load: a fresh module is a fresh page.
    vi.resetModules();
    const [{ loadPageUpdateStatus: load }, { pageUpdateOperation }] = await Promise.all([import('./pageUpdateStatus.ts'), import('./updateOperation.ts')]);
    const urls: string[] = [];
    vi.stubEnv('VITE_ASTRID_LOCAL_UPDATE_STATUS', '1');
    vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request) => {
      const url = String(input);
      urls.push(url);
      if (url.endsWith('/__astrid/local-update-status')) return json(launcherBody);
      if (url.endsWith('/v1/health')) return json(healthBody);
      return new Response('{}', { status: 404 });
    }));
    const status = await load();
    // The update hook mounts and refreshes the shared operation: the same page load. Health is the live instance
    // watch and may be re-read; the launcher's status is read once per page load and never a second time.
    await pageUpdateOperation('/api/runtime').refresh();
    expect(await load()).toBe(status);
    expect(urls.filter((url) => url.endsWith('/__astrid/local-update-status'))).toHaveLength(1);
    expect(urls.filter((url) => url.endsWith('/v1/health'))).toHaveLength(2);
  });
});
