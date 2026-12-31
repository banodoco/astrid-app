// @vitest-environment node
/** Plan 128 CR-6. Real source pack -> saved film -> host -> editor button. */
import { spawn, type ChildProcess } from 'node:child_process';
import { createServer, type Server } from 'node:http';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createInterface } from 'node:readline';
import { chromium, type Browser } from '@playwright/test';
import { expect, it } from 'vitest';
import { createWorkspaceRuntimeProxyOptions } from '../../../../config/vite/runtimeProxy';
import { buildRendererPackPage } from './fixtures/buildRendererPackPage';

const app = process.cwd();
const required = (name: string) => {
  const value = process.env[name];
  if (!value) throw new Error(`CR-6 integration requires ${name}; use the exact Agent/App tips and a compatible Runtime`);
  return path.resolve(value);
};

async function stopChild(child: ChildProcess) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  await new Promise<void>((resolve, reject) => {
    const kill = (signal: NodeJS.Signals) => {
      if (child.exitCode === null && child.pid) {
        try { process.kill(process.platform === 'win32' ? child.pid : -child.pid, signal); }
        catch (error) { if ((error as NodeJS.ErrnoException).code !== 'ESRCH') throw error; }
      }
    };
    const terminate = setTimeout(() => kill('SIGTERM'), 5_000);
    const force = setTimeout(() => kill('SIGKILL'), 10_000);
    child.once('exit', () => { clearTimeout(terminate); clearTimeout(force); resolve(); });
    child.stdin?.once('error', error => {
      // The fixture can exit between EOF and this best-effort stop message.
      if ((error as NodeJS.ErrnoException).code !== 'EPIPE') reject(error);
    });
    if (!child.stdin?.destroyed) child.stdin?.end('{"command":"stop"}\n');
  });
}

it('integration: discovers an ordinary renderer pack, saves and exports its world film, then renders and plays its clip from the editor', async () => {
  const agent = required('CR6_AGENT_ROOT');
  const python = required('CR6_AGENT_PYTHON');
  const runtime = required('CR6_RUNTIME_ROOT');
  const root = await mkdtemp(path.join(tmpdir(), 'cr6-renderer-'));
  let child: ChildProcess | undefined;
  let server: Server | undefined;
  let browser: Browser | undefined;
  try {
    child = spawn(python, [path.join(agent, 'tests/fixtures/renderer_packs/renderer_example_journey.py'), 'serve', path.join(root, 'journey')], {
      cwd: agent, env: { ...process.env, ASTRID_RUNTIME_CHECKOUT: runtime },
      detached: process.platform !== 'win32', stdio: ['pipe', 'pipe', 'pipe'],
    });
    let diagnostics = '';
    child.stderr!.on('data', data => { diagnostics += String(data); });
    const lines = createInterface({ input: child.stdout! });
    const iterator = lines[Symbol.asyncIterator]();
    let deadline: ReturnType<typeof setTimeout> | undefined;
    const ready = await Promise.race([
      iterator.next(),
      new Promise<never>((_, reject) => {
        deadline = setTimeout(() => reject(new Error(`Real CR-6 host did not become ready:\n${diagnostics}`)), Number(process.env.CR6_READY_TIMEOUT_MS ?? 180_000));
        child!.once('error', reject);
      }),
    ]).finally(() => { if (deadline) clearTimeout(deadline); });
    if (ready.done) throw new Error(`Real CR-6 host could not prepare the film:\n${diagnostics}`);
    const saved = JSON.parse(ready.value);
    expect(saved.descriptor.packId).toBe('hello_renderer');
    expect(saved.descriptor.renderability.preview).toBe('rendered');
    expect(saved.config.clips.map((clip: { id: string }) => clip.id)).toEqual(['hello-square-1', 'world-1']);
    expect(saved.config.app.canonicalComposition.headRevisionId).toBe(saved.revision);
    const exported = JSON.parse(await readFile(path.join(root, 'journey/film-export.json'), 'utf8'));
    expect(exported.ok).toBe(true);
    expect(exported.kernel_task_id).toBeTruthy();
    const film = JSON.parse(await readFile(path.join(root, 'journey/film-pixels.json'), 'utf8'));
    expect(film).toMatchObject({ frames: 24, python_element: true, world: true });

    const dist = await buildRendererPackPage(app, saved.source, root);

    // Same production rewrite as the source App. Only the server sees the
    // fixture credential; all replies, render tasks and media come from Runtime.
    const credential = JSON.parse(await readFile(saved.credentialFile, 'utf8'));
    expect(credential.scope).toBe('astrid');
    expect(credential.actor_id).toBe('cr6-browser');
    const proxy = createWorkspaceRuntimeProxyOptions(saved.endpoint, credential.token);
    const requests: { path: string; body: string }[] = [];
    const renderReplies: unknown[] = [];
    server = createServer(async (request, response) => {
      try {
        const url = new URL(request.url ?? '/', 'http://fixture');
        if (url.pathname === '/fixture.json') {
          response.writeHead(200, { 'Content-Type': 'application/json' });
          response.end(JSON.stringify({ project: saved.project, config: saved.config })); return;
        }
        if (url.pathname.startsWith('/api/runtime/')) {
          const chunks: Buffer[] = [];
          for await (const chunk of request) chunks.push(Buffer.from(chunk));
          const body = Buffer.concat(chunks);
          requests.push({ path: url.pathname, body: body.toString() });
          const headers: Record<string, string> = { ...proxy.headers as Record<string, string> };
          for (const name of ['content-type', 'accept', 'idempotency-key', 'range', 'if-range']) {
            const value = request.headers[name]; if (typeof value === 'string') headers[name] = value;
          }
          const upstream = await fetch(saved.endpoint + proxy.rewrite!(url.pathname + url.search), {
            method: request.method, headers, body: body.length ? body : undefined, redirect: 'manual',
          });
          const bytes = Buffer.from(await upstream.arrayBuffer());
          if (url.pathname === '/api/runtime/v1/clip-renders' && upstream.ok) renderReplies.push(JSON.parse(bytes.toString()));
          const outgoing: Record<string, string> = {};
          for (const name of ['content-type', 'content-length', 'content-range', 'accept-ranges', 'cache-control', 'etag', 'x-content-digest']) {
            const value = upstream.headers.get(name); if (value) outgoing[name] = value;
          }
          response.writeHead(upstream.status, outgoing).end(bytes); return;
        }
        const file = path.resolve(dist, url.pathname === '/' ? 'index.html' : url.pathname.slice(1));
        if (!file.startsWith(dist + path.sep)) { response.writeHead(403).end(); return; }
        const bytes = await readFile(file);
        response.writeHead(200, { 'Content-Type': file.endsWith('.html') ? 'text/html' : 'text/javascript' }).end(bytes);
      } catch (error) { response.writeHead(500).end(String(error)); }
    });
    await new Promise<void>(resolve => server!.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Missing CR-6 browser listener');
    browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH, args: ['--no-sandbox'] });
    const page = await browser.newPage();
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(`http://127.0.0.1:${address.port}`);
    await page.getByText('Render to see this clip', { exact: true }).waitFor({ timeout: 120_000 });
    expect(requests.filter(row => row.path === '/api/runtime/v1/clip-renders')).toHaveLength(0);
    await page.getByRole('button', { name: 'Render clip', exact: true }).click();
    await page.locator('[data-testid="rendered-clip"][data-clip-id="hello-square-1"][data-copy-state="current"]').waitFor({ timeout: 90_000 });
    await page.getByTestId('clip-copy-video').waitFor();
    const admissions = requests.filter(row => row.path === '/api/runtime/v1/clip-renders');
    expect(admissions.length).toBeGreaterThan(0);
    for (const admission of admissions) {
      // The saved selector plus the preview quality EA-2g admits automatically (EA-2f identity).
      expect(JSON.parse(admission.body)).toEqual({
        project: saved.project, revision: saved.revision, clip: saved.clip, quality: 'preview',
      });
    }
    const completed = renderReplies.map(value => (value as { data: any }).data).find(value => value.phase === 'complete');
    expect(completed).toBeTruthy();
    expect(completed.copy.current).toBe(true);
    expect(completed.copy.task_id).not.toBe(exported.kernel_task_id);
    for (const port of ['clip_copy', 'contact_sheet']) expect(completed.copy.outputs[port].object_id).toBeTruthy();
    await page.evaluate(() => (window as any).cr6Player.play());
    await page.waitForFunction(() => {
      const video = document.querySelector('[data-testid="clip-copy-video"] video, video');
      return video instanceof HTMLVideoElement && video.readyState >= 2 && video.currentTime > 0.1;
    });
    await page.evaluate(() => { (window as any).cr6Player.pause(); (window as any).cr6Player.seekTo(12); });
    await page.waitForFunction(() => {
      const video = document.querySelector('video');
      return video && !video.seeking && Math.abs(video.currentTime - 1) < 0.15;
    });
    const pixels = await page.getByTestId('clip-copy-video').evaluate(video => {
      const canvas = document.createElement('canvas'); canvas.width = 160; canvas.height = 90;
      const context = canvas.getContext('2d')!; context.drawImage(video as HTMLVideoElement, 0, 0);
      return { square: [...context.getImageData(80, 35, 1, 1).data], clear: [...context.getImageData(5, 5, 1, 1).data] };
    });
    const pixel = pixels.square;
    expect(pixel[0]).toBeGreaterThan(220); expect(pixel[1]).toBeGreaterThan(190);
    expect(pixel[2]).toBeLessThan(40); expect(pixel[3]).toBeGreaterThan(250);
    expect(pixels.clear[3]).toBeLessThan(5);
    expect(errors).toEqual([]);
  } finally {
    await browser?.close();
    await new Promise<void>(resolve => server ? server.close(() => resolve()) : resolve());
    if (child) await stopChild(child);
    await rm(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 250 });
  }
}, Number(process.env.CR6_TEST_TIMEOUT_MS ?? 300_000));
