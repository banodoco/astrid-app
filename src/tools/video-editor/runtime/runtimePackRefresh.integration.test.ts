// @vitest-environment node
import { expect, it } from 'vitest';
import { createServer } from 'node:http';
import { mkdtemp, mkdir, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { execFile, spawn } from 'node:child_process';
import { promisify } from 'node:util';
import { createInterface } from 'node:readline';
import { chromium } from '@playwright/test';
import { createWorkspaceRuntimeProxyOptions } from '../../../../config/vite/runtimeProxy';

it('renders a real M1-installed effect in the open editor and retains the working revision through refused updates', async () => {
  const rewrite = createWorkspaceRuntimeProxyOptions('http://127.0.0.1:1', null).rewrite!;
  expect(rewrite('/api/runtime/packs/inventory')).toBe('/api/runtime/packs/inventory');
  expect(rewrite('/api/runtime/v1/projects')).toBe('/v1/projects');
  const app = process.cwd();
  const root = await realpath(await mkdtemp(path.join(tmpdir(), 'installed-pack-journey-')));
  const dist = path.join(root, 'dist');
  let child: ReturnType<typeof spawn> | undefined;
  let browser: Awaited<ReturnType<typeof chromium.launch>> | undefined;
  let server: ReturnType<typeof createServer> | undefined;
  let packHost: ReturnType<typeof spawn> | undefined;
  try {
    await mkdir(path.join(root, 'src'));
    await writeFile(path.join(root, 'package-lock.json'), await readFile(path.join(app, 'package-lock.json')));
    await writeFile(path.join(root, 'index.html'), '<html><head></head><body><div id="root"></div><script type="module" src="/src/main.tsx"></script></body></html>');
    await writeFile(path.join(root, 'src/main.tsx'), `
      import React,{useEffect,useState,useSyncExternalStore} from 'react';
      import {createRoot} from 'react-dom/client';
      import {Player} from '@remotion/player';
      import {defineExtension} from '@astrid/editor-sdk';
      import {useRuntimePackExtensions} from '@/tools/video-editor/runtime/useRuntimePackExtensions';
      import {PackageCard} from '@/tools/video-editor/components/ExtensionManager/PackageCard';
      import {PackManagementSection} from '@/shared/components/SettingsModal/sections/ExtensionsSection';
      import {createExtensionLifecycleHost,createExtensionDiagnosticsService} from '@/tools/video-editor/runtime/extensionLifecycle';
      import {createExtensionContext} from '@/tools/video-editor/runtime/extensionContextFactory';
      import {createEffectRegistrationService} from '@/tools/video-editor/runtime/effectRegistrationService';
      import {createEffectRegistry} from '@/tools/video-editor/effects/registry/EffectRegistry';
      import {createCommandRegistry} from '@/tools/video-editor/runtime/commandRegistry';
      import {onExtensionContextCommit} from '@/tools/video-editor/runtime/extensionActivationTransaction';
      import {EffectLayerSequence} from '@/tools/video-editor/compositions/EffectLayerSequence';
      const effects=createEffectRegistry(), commands=createCommandRegistry(), host=createExtensionLifecycleHost();
      window.proof={effects,commands,host,mounts:0};
      window.hostSingletons={React,defineExtension};
      async function packRequest(request){
        const response=await fetch('/api/runtime/packs/management',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(request)});
        if(!response.ok)throw new Error('pack management '+response.status);
        return await response.json();
      }
      const packClient={
        async packManagementAvailability(){return {available:true}},
        async readPackManagementView(){const envelope=await packRequest({version:1,action:'view'});window.proof.packView=envelope.view;return envelope.view},
        async readPackManagementChoices(){return (await packRequest({version:1,action:'choices'})).choices},
        async previewPackManagement(selection){return (await packRequest({version:1,action:'preview',revision:selection.revision,selected:[...selection.selected],declined:[...selection.declined],...(selection.restored?.length && {restored:[...selection.restored]})})).preview},
        async commitPackManagement(commit){return (await packRequest({version:1,action:'commit',revision:commit.revision,selected:[...commit.selected],declined:[...commit.declined],...(commit.restored?.length && {restored:[...commit.restored]}),identities:{...commit.identities},attempt_id:commit.attemptId})).receipt},
        async cancelPackManagement(attemptId){return await packRequest({version:1,action:'cancel',attempt_id:attemptId})},
      };
      host.onLifecycleDisposed(id=>{commands.unregisterAll(id);effects.unregisterOwner(id)});
      function context(extension){
        const id=extension.manifest.id;
        const ctx=createExtensionContext(extension,undefined,
          {registerCommand:(...args)=>commands.registerCommand(id,...args)},
          createEffectRegistrationService({extension,effectRegistry:effects,diagnosticsService:createExtensionDiagnosticsService(id)}));
        onExtensionContextCommit(ctx,()=>{for(const c of extension.manifest.contributions)if(c.kind==='command')commands.ingestCommandContribution(id,c)});
        return ctx;
      }
      const subscribe=cb=>{const h=effects.subscribe(cb);return ()=>h.dispose()};
      function Composition(){
        const snapshot=useSyncExternalStore(subscribe,()=>effects.getSnapshot());
        return React.createElement(EffectLayerSequence,{clip:{id:'live',clipType:'effect-layer',track:'V1',at:0,hold:2,
          continuous:{type:'installed-effect',intensity:1,params:{}}},fps:30,effectRegistrySnapshot:snapshot},
          React.createElement('span',{'data-testid':'editor-content'},'Editor already open'));
      }
      function App(){
        const wiring=useRuntimePackExtensions(undefined,100);
        const [packKey,setPackKey]=useState(0);
        useEffect(()=>{window.proof.reloadPacks=()=>{window.proof.packView=undefined;setPackKey(key=>key+1)}},[]);
        useEffect(()=>{window.proof.mounts++;return ()=>host.disposeAll()},[]);
        useEffect(()=>{
          if(wiring.isResolving)return;
          host.synchronize(wiring.resolvedExtensions,context);
          window.proof.diagnostics=wiring.diagnostics;
          window.proof.packageStates=wiring.packageStateEntries;
          window.proof.error=wiring.error?.message;
        },[wiring.resolvedExtensions,wiring.isResolving,wiring.error]);
        return React.createElement(React.Fragment,null,
          React.createElement(Player,{component:Composition,durationInFrames:60,fps:30,compositionWidth:320,
            compositionHeight:180,style:{width:320,height:180},controls:false}),
          wiring.packageStateEntries.map(entry=>React.createElement(PackageCard,{key:entry.extensionId,entry,
            repository:wiring.repository,onToggleRequest:wiring.triggerExtensionRefresh,contributionSummary:null})),
          React.createElement(PackManagementSection,{key:packKey,isMobile:false,isOpen:true,client:packClient}));
      }
      createRoot(document.getElementById('root')).render(React.createElement(App));
    `);
    const buildScript = path.join(root, 'build.mts');
    await writeFile(buildScript, `
      import {build} from ${JSON.stringify(path.join(app, 'node_modules/vite/dist/node/index.js'))};
      import {createExtensionImportMapPlugin} from ${JSON.stringify(path.join(app, 'config/vite/extensionImportMap.ts'))};
      await build({configFile:false,root:${JSON.stringify(root)},publicDir:false,logLevel:'error',
        plugins:[createExtensionImportMapPlugin()],esbuild:{jsx:'automatic'},resolve:{alias:${JSON.stringify({
          '@': path.join(app, 'src'), '@astrid/editor-sdk': path.join(app, 'src/sdk/index.ts'),
          '@astrid': path.join(process.env.M4_TEST_AGENT_ROOT!, 'astrid'),
          react: path.join(app, 'node_modules/react'), 'react-dom': path.join(app, 'node_modules/react-dom'),
          remotion: path.join(app, 'node_modules/remotion'), '@remotion/player': path.join(app, 'node_modules/@remotion/player'),
          '@remotion/layout-utils': path.join(app, 'node_modules/@remotion/layout-utils'),
          '@remotion/media': path.join(app, 'node_modules/@remotion/media'),
          // @banodoco/timeline-composition resolves through its package exports, as in config/vite/vite.config.ts
          // (pre-main ships it built under dist/; the old typescript/src subpath aliases no longer exist).
          '@workspace-effects': path.join(app, 'vendor/banodoco-effects'),
          '@workspace-animations': path.join(app, 'vendor/banodoco-animations'),
          '@workspace-transitions': path.join(app, 'vendor/banodoco-transitions'),
        })},dedupe:['react','react-dom','remotion']},build:{outDir:${JSON.stringify(dist)},target:'esnext',minify:false}});
    `);
    const env = Object.fromEntries(['PATH', 'TMPDIR', 'LANG', 'PLAYWRIGHT_BROWSERS_PATH']
      .filter(key => process.env[key] !== undefined).map(key => [key, process.env[key]!]));
    await promisify(execFile)(process.execPath, ['--import', path.join(app, 'node_modules/tsx/dist/loader.mjs'), buildScript], { env, maxBuffer: 2_000_000 });
    const required = (key: string) => { const value = process.env[key]; if (!value) throw new Error(`Set explicit ${key} for the frozen integration tuple`); return value; };
    child = spawn(required('M4_TEST_PYTHON'), ['-B', '-S', path.join(app, 'src/tools/video-editor/runtime/fixtures/runtime_pack_journey.py'), root,
      required('M4_TEST_AGENT_ROOT'), required('M4_TEST_RUNTIME_ROOT'), required('M4_TEST_PYTHON_SITE'),
      process.execPath, path.join(app, 'node_modules/esbuild/bin/esbuild'), path.join(dist, 'extension-shared-modules.json')], { env, stdio: ['pipe', 'pipe', 'pipe'] });
    const lines = createInterface({ input: child.stdout! })[Symbol.asyncIterator]();
    let stderr = '';
    child.stderr!.on('data', data => { stderr += data.toString(); });
    async function next() {
      const line = await lines.next();
      if (line.done) throw new Error(`Runtime fixture exited: ${stderr}`);
      return JSON.parse(line.value);
    }
    const runtime = await next();
    const runtimeProxy = createWorkspaceRuntimeProxyOptions(runtime.endpoint, runtime.token);
    async function command(command: string) {
      child!.stdin!.write(JSON.stringify({ command }) + '\n');
      const result = await next();
      if (!result.ok) throw new Error(result.error);
      return result.result;
    }
    // The App Settings pack-management client (PK-3) is served by the real Agent
    // operation (PK-9-agent) over the same installed collection the Runtime daemon
    // and the CLI inspection read. HOME points at a link to that collection, so the
    // CLI inspection resolves the identical root.
    await mkdir(path.join(root, 'home', 'Astrid'), { recursive: true });
    await symlink(path.join(root, 'installed'), path.join(root, 'home', 'Astrid', 'packs'));
    const packHostScript = path.join(root, 'pack_host.py');
    await writeFile(packHostScript, `
import contextlib
import io
import json
import sys
from pathlib import Path

root, agent, runtime, site = map(Path, sys.argv[1:5])
sys.path[:0] = [str(runtime), str(runtime / 'packages/python'), str(agent), str(site)]
installed = root / 'installed'

from astrid.core.pack import cli_inspect
from astrid.core.pack.pack_management import handle
from astrid.core.pack.transaction import read_group


def inspect(pack_id):
    revision = read_group(installed).revision
    buffer = io.StringIO()
    try:
        with contextlib.redirect_stdout(buffer):
            cli_inspect._inspect_relationships(pack_id=pack_id, json_output=True)
    except Exception as exc:
        return {'found': False, 'error': type(exc).__name__ + ': ' + str(exc), 'revision': revision}
    return {'found': True, 'inspection': json.loads(buffer.getvalue()), 'revision': revision}


for line in sys.stdin:
    try:
        message = json.loads(line)
        if message['op'] == 'management':
            result = handle(message['request'], packs_root=installed)
        else:
            result = inspect(message['pack'])
        print(json.dumps({'ok': True, 'result': result}), flush=True)
    except Exception as exc:
        print(json.dumps({'ok': False, 'error': type(exc).__name__ + ': ' + str(exc)}), flush=True)
    `);
    packHost = spawn(required('M4_TEST_PYTHON'), ['-B', '-S', packHostScript, root,
      required('M4_TEST_AGENT_ROOT'), required('M4_TEST_RUNTIME_ROOT'), required('M4_TEST_PYTHON_SITE')],
      { env: { ...env, HOME: path.join(root, 'home') }, stdio: ['pipe', 'pipe', 'pipe'] });
    const packLines = createInterface({ input: packHost.stdout! })[Symbol.asyncIterator]();
    let packStderr = '';
    packHost.stderr!.on('data', data => { packStderr += data.toString(); });
    async function packCommand(message: unknown): Promise<any> {
      packHost!.stdin!.write(JSON.stringify(message) + '\n');
      const line = await packLines.next();
      if (line.done) throw new Error(`Pack host exited: ${packStderr}`);
      return JSON.parse(line.value);
    }
    const requests: string[] = [];
    server = createServer(async (request, response) => {
      const url = request.url ?? '/';
      requests.push(url);
      if (url === '/api/runtime/packs/management') {
        const body = await new Promise<string>((resolve) => {
          let data = '';
          request.on('data', (chunk) => { data += chunk; });
          request.on('end', () => resolve(data));
        });
        const reply = await packCommand({ op: 'management', request: JSON.parse(body) });
        if (!reply.ok) { response.writeHead(400, { 'Content-Type': 'application/json' }).end(JSON.stringify({ reason: 'refused', message: reply.error })); return; }
        response.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }).end(JSON.stringify(reply.result));
        return;
      }
      if (url.startsWith('/api/runtime/')) {
        try {
          const upstream = await fetch(runtime.endpoint + runtimeProxy.rewrite!(url), { method: request.method,
            headers: runtimeProxy.headers as Record<string, string>, redirect: 'manual' });
          response.writeHead(upstream.status, { 'Content-Type': upstream.headers.get('content-type') ?? 'application/json', 'Cache-Control': 'no-store' });
          response.end(Buffer.from(await upstream.arrayBuffer()));
        } catch (error) { response.writeHead(502).end(String(error)); }
        return;
      }
      try {
        const filename = path.resolve(dist, url === '/' ? 'index.html' : url.slice(1));
        if (!filename.startsWith(dist + path.sep)) { response.writeHead(403).end(); return; }
        // Read before writing headers, so a missing file is still a clean 404 (never a second writeHead).
        const body = await readFile(filename);
        response.writeHead(200, { 'Content-Type': filename.endsWith('.html') ? 'text/html' : 'text/javascript' });
        response.end(body);
      } catch { if (!response.headersSent) response.writeHead(404).end(); }
    });
    await new Promise<void>(resolve => server!.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Missing App listener');
    browser = await chromium.launch({ executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH, headless: true, args: ['--no-sandbox'] });
    const page = await browser.newPage();
    const errors: string[] = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.goto(`http://127.0.0.1:${address.port}`);
    await page.getByTestId('editor-content').waitFor();
    expect(await page.getByTestId('installed-effect').count()).toBe(0);
    // The App Settings journey joins the CLI inspection after every change: the
    // client's view and `astrid packs inspect --relationships` must agree on the
    // collection revision and the pack row, or the join is not real.
    async function joinPackManagement(label: string) {
      await page.evaluate(() => (window as any).proof.reloadPacks());
      await page.waitForFunction(() => (window as any).proof.packView !== undefined);
      const view = await page.evaluate(() => (window as any).proof.packView);
      const reply = await packCommand({ op: 'inspect', pack: 'native_effect' });
      expect(reply.ok, `${label}: pack host inspection`).toBe(true);
      expect(reply.result.revision, `${label}: collection revision`).toBe(view.revision);
      const row = view.packs.find((pack: any) => pack.pack_id === 'native_effect');
      // This fixture installs a root directly. It has no staged release offer.
      // Compare the visible inventory row to the CLI, including after removal.
      const management = page.getByRole('heading', { name: 'Pack management', exact: true }).locator('..');
      await management.getByRole('button', { name: 'Choose add-ons' }).waitFor();
      const packName = management.getByText('native_effect', { exact: true });
      expect(await management.getByRole('checkbox', { name: 'Include native_effect' }).count()).toBe(0);
      if (reply.result.found) {
        expect(row, `${label}: App Settings lists the inspected pack`).toBeTruthy();
        expect(reply.result.inspection.pack, `${label}: CLI row`).toEqual(row);
        await expect.poll(() => packName.count()).toBe(1);
      } else {
        expect(row, `${label}: App Settings hides the removed pack`).toBeUndefined();
        await expect.poll(() => packName.count()).toBe(0);
      }
    }
    const first = await command('install');
    await page.getByTestId('installed-effect').waitFor();
    expect(await page.getByTestId('installed-effect').getAttribute('data-revision')).toBe('v1');
    expect(await page.getByTestId('installed-effect').evaluate(node => getComputedStyle(node).backgroundColor)).toBe('rgb(25, 95, 175)');
    if (process.env.M4_PROOF_DIR) {
      await mkdir(process.env.M4_PROOF_DIR, { recursive: true });
      await page.screenshot({ path: path.join(process.env.M4_PROOF_DIR, 'installed-effect-v1.png') });
    }
    expect(await page.evaluate(() => (window as any).proof.commands.executeCommand('com.test.installed-effect.ping'))).toBe(true);
    expect(await page.evaluate(() => (window as any).pings)).toBe(1);
    const oldPrefix = `/api/runtime/packs/assets/native_effect/${first.admission.digest}/`;
    expect(requests.filter(url => url.startsWith(oldPrefix)).every(url => url.endsWith('/index.js'))).toBe(true);
    await joinPackManagement('installed');
    expect((await command('compileFail')).failedBuild).toBe(true);
    for (const mode of ['activateFail', 'badIdentity', 'badApi']) {
      await command(mode);
      await page.waitForFunction(mode => {
        const proof = (window as any).proof;
        if (mode === 'activateFail') return proof.host.diagnostics.some((d: any) => d.code === 'lifecycle/activation-failed');
        if (mode === 'badIdentity') return proof.diagnostics?.some((d: any) => d.code === 'loader/module-identity');
        return proof.packageStates?.some((state: any) => state.packageState === 'incompatible')
          || proof.diagnostics?.some((d: any) => d.code === 'loader/module-identity' && d.detail?.revision === null);
      }, mode);
      expect(await page.getByTestId('installed-effect').getAttribute('data-revision')).toBe('v1');
    }
    await command('hash');
    await page.waitForFunction(() => !!(window as any).proof.error);
    expect(await page.getByTestId('installed-effect').getAttribute('data-revision')).toBe('v1');
    expect(await page.evaluate(() => (window as any).loadInstalledLazy())).toBe('late-v1');
    expect(requests.some(url => url.startsWith(oldPrefix) && !url.endsWith('/index.js'))).toBe(true);
    const traversal = await page.request.get(`http://127.0.0.1:${address.port}${oldPrefix}%2e%2e/secret.js`);
    expect([400, 404]).toContain(traversal.status());
    // Restore a valid install, then prove a successful same-version replacement.
    await command('v2');
    await page.waitForFunction(() => document.querySelector('[data-revision="v2"]') !== null);
    if (process.env.M4_PROOF_DIR) await page.screenshot({ path: path.join(process.env.M4_PROOF_DIR, 'installed-effect-v2.png') });
    await joinPackManagement('refreshed');
    await page.getByRole('button', { name: 'Disable com.test.installed-effect', exact: true }).click();
    await page.waitForFunction(() => !(window as any).proof.effects.resolve('installed-effect'));
    expect(await page.getByTestId('installed-effect').count()).toBe(0);
    expect(await page.evaluate(() => (window as any).proof.commands.executeCommand('com.test.installed-effect.ping'))).toBe(false);
    await expect.poll(() => command('leases')).toBe(0);
    await page.getByRole('button', { name: 'Enable com.test.installed-effect', exact: true }).click();
    await page.getByTestId('installed-effect').waitFor();
    await command('uninstall');
    await page.waitForFunction(() => !(window as any).proof.effects.resolve('installed-effect'));
    expect(await page.evaluate(() => (window as any).proof.mounts)).toBe(1);
    expect(errors).toEqual([]);
    const old = await page.request.get(`http://127.0.0.1:${address.port}${oldPrefix}index.js`);
    expect(old.status()).toBe(404);
    await joinPackManagement('removed');
  } finally {
    await browser?.close();
    await new Promise<void>(resolve => server ? server.close(() => resolve()) : resolve());
    if (child) {
      child.stdin?.end();
      if (child.exitCode === null) await new Promise<void>(resolve => child!.once('exit', () => resolve()));
    }
    if (packHost) {
      packHost.stdin?.end();
      if (packHost.exitCode === null) await new Promise<void>(resolve => packHost!.once('exit', () => resolve()));
    }
    await rm(root, { recursive: true, force: true });
  }
}, 120_000);
