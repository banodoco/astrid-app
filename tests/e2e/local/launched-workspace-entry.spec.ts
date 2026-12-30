/**
 * Plan 155, card LE-5 — the clean-profile journey through the person's own local workspace launcher.
 *
 * Everything here is real: an `astrid_runtime run` daemon over a throwaway SQLite realm started by this spec, the
 * person's actual `node scripts/dev-local-workspace.mjs` (once in dev, once as a prebuilt `--preview`), and Chromium
 * profiles that have never seen this workspace before. The journey proves a launcher-served document owns its own
 * surface — no marketing page, no tour, no run-mode chooser, no hosted install help, no permission prompt — and that the
 * project that opens is decided by the Runtime's own selection, or by an explicit work link, and never by a starter
 * project the resume path invented.
 *
 *   npx --no-install playwright test --config playwright.launcher-entry.config.ts
 *
 * Isolation: every workspace is a fresh `mkdtemp` root (data root, Runtime home, realm and, for the preview group, its
 * build output), every server is on a free loopback port, each child is killed by process group, and the launcher's Vite
 * optimizer cache is its own temp directory (the worktree's `node_modules` is a symlink, so Vite's default cache dir
 * would be the developer's live one). The developer's live Runtime and editor (`~/Astrid/r19-data`, port 5180) are never
 * touched, and this config never uses the hosted `global-setup.ts`. This venue is deliberately independent of
 * `tests/e2e/local/support/harness.ts` too: that harness builds and serves a hosted door bundle, which a launcher
 * journey must not do. Everything it needs is in `support/localLauncher.ts`, including the private checkout it launches
 * from (the launcher is the machine's only local update coordinator and refuses to start beside the developer's own).
 *
 * One realm this venue cannot construct: an archived-only one. This Runtime keeps no archive state for projects
 * (`runtime_protocol/store.py` has no `archived_at` on `projects`, and its project resource always reports
 * `archived: false`), so the chooser that realm shows is pinned instead by `src/app/onboarding/prepareStarterProject.test.ts`
 * and `src/app/onboarding/StarterProjectHandoff.test.tsx` ("with only archived projects").
 * The empty realm, which is reachable, is covered here.
 */
import { chromium, expect, test, type Browser, type BrowserContext, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { existsSync, lstatSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';
import { packageManagerInvocation } from '../../../scripts/node-package-manager.mjs';
import { LOCAL_WORKSPACE_ORIGIN_HEADER, WORKSPACE_RUNTIME_CONFIG_PATH } from '../../../src/integrations/runtime/workspaceRuntimeConfig.ts';
import { APP_ROOT, LocalLauncher, TempRuntime, createAppWorktree, fetchRawDocument, portIsOpen, removeAppWorktree, waitForNoProcesses, type SeedProject } from './support/localLauncher.ts';
import { readLocalNetworkState } from './support/permission.ts';

const OLDER: SeedProject = { name: 'Older Project', slug: 'older-project', timelineId: 'older-main', timelineName: 'Main' };
const NEWER: SeedProject = { name: 'Newer Project', slug: 'newer-project', timelineId: 'newer-main', timelineName: 'Main' };
/** The canonical local handoff the launcher prints and the Pinokio menu opens. */
const CANONICAL_CONNECT_PATH = '/tools/video-editor?connect=1';
/**
 * The Pinokio launcher's menu target, as a pinned contract witness.
 *
 * The menu item is built by the pinned checkout `banodoco/astrid-pinokio@1e4c1e77` (`pinokio/lib.js:520-527`), which
 * turns the launcher's own local-app line into the item's `href`. The witness is that pin: the menu opens exactly the
 * URL this journey parses, byte for byte, so a journey that follows the printed line is following the menu.
 */
const PINOKIO_MENU_CONTRACT = { commit: 'banodoco/astrid-pinokio@1e4c1e77', file: 'pinokio/lib.js:520-527' } as const;
/** Injected serve-time only, by the Vite plugin, into the document a launcher-served page gets. */
const WITNESS_META = '<meta name="astrid-local-workspace-entry" content="1">';
/** Every stale welcome record a returning browser can still carry; none of them may own a launcher-served page. */
const STALE_WELCOME_PHASES = ['local', 'setup', 'tour', 'choose'] as const;
/** The words an acquisition surface uses, in the order a person meets them; none may ever reach a launcher-served DOM. */
const ACQUISITION_MARKERS = [
  'Push local AI',
  'Have your agent set it up',
  'Welcome to Astrid',
  'How do you want to run Astrid?',
  'Connect to Astrid on this computer',
] as const;
/** Where the observer leaves its recording in the page, and where the developer's live Vite optimizer cache sits. */
const OBSERVATION_KEY = '__astridLauncherObservation';
const DEVELOPER_VITE_CACHE = path.join(APP_ROOT, 'node_modules', '.vite');

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** The editor is mounted on `project` in the terminal URL the launcher journey ends on. */
async function expectEditorMounted(page: Page, project: SeedProject, projectId: string): Promise<void> {
  await expect(page.getByRole('combobox', { name: 'Select project' })).toContainText(project.name);
  await expect(page.getByRole('combobox', { name: 'Select timeline' })).toBeVisible();
  await expect(page.getByRole('textbox', { name: 'Track name' }).first()).toBeVisible();
  // The gate has handed over: it is neither covering the editor nor claiming the Runtime is down.
  await expect(page.locator('[data-testid="runtime-not-connected"]')).toHaveCount(0);
  await expect(page.locator('[data-testid="runtime-connection-status"]')).toHaveAttribute('data-state', 'connected');
  const landed = new URL(page.url());
  expect(landed.pathname).toBe('/tools/video-editor');
  expect(landed.searchParams.get('project')).toBe(projectId);
  expect(landed.searchParams.get('timeline')).toBe(project.timelineId);
}

/**
 * What one clean profile recorded for the whole navigation lifecycle, merged across every document it loaded.
 *
 * Nothing here is inferred from the assertions: the permission queries are the page's own calls to
 * `navigator.permissions.query`, the acquisition markers are the words that appeared in the DOM, and the workspace
 * config is the launcher's own response.
 */
interface LauncherObservation {
  installed: boolean;
  permissionQueries: Array<{ name: string; state: string }>;
  acquisitionMarkers: string[];
  workspaceConfig: { status: number; localWorkspaceOrigin: string | null } | null;
}

/** What the observer left on `window` in one document (a reload starts a new document, hence `sync`). */
interface DocumentObservation {
  installed?: boolean;
  probe?: boolean;
  permissionQueries?: Array<{ name: string; state: string }>;
  acquisitionMarkers?: string[];
}

/**
 * One clean profile with the launcher observer installed for the whole navigation lifecycle.
 *
 * The observer is passive by design: it delegates `navigator.permissions.query` unchanged and only records the call, and
 * a MutationObserver scans the document for acquisition markers without touching a node. It cannot reveal, hide or
 * rewrite anything, so "no acquisition UI appeared" stays a claim about the page. The workspace-config response is read
 * from Playwright's own response event, which is outside the page entirely.
 */
class ObservedProfile {
  readonly observation: LauncherObservation = { installed: false, permissionQueries: [], acquisitionMarkers: [], workspaceConfig: null };

  private constructor(readonly context: BrowserContext, readonly page: Page) {}

  static async open(browser: Browser, staleWelcomePhase?: (typeof STALE_WELCOME_PHASES)[number]): Promise<ObservedProfile> {
    const context = await browser.newContext();
    await context.addInitScript(({ markers, stalePhase, key }) => {
      const observation = { installed: false, probe: false, permissionQueries: [] as Array<{ name: string; state: string }>, acquisitionMarkers: [] as string[] };
      (window as unknown as Record<string, unknown>)[key] = observation;
      try {
        const permissions = navigator.permissions;
        const original = permissions.query.bind(permissions);
        const patch = {
          configurable: true,
          writable: true,
          value: async (descriptor: PermissionDescriptor) => {
            const status = await original(descriptor);
            if (!observation.probe) observation.permissionQueries.push({ name: String(descriptor?.name), state: status.state });
            return status;
          },
        };
        // A platform object is not always extensible; its prototype is the fallback that still sees every call.
        if (Object.isExtensible(permissions)) Object.defineProperty(permissions, 'query', patch);
        else Object.defineProperty(Object.getPrototypeOf(permissions), 'query', patch);
        observation.installed = true;
      } catch { /* A page whose Permissions object cannot be watched reports `installed: false`, never a broken page. */ }
      const record = () => {
        const text = `${document.body?.innerText ?? ''}\n${document.body?.textContent ?? ''}`;
        for (const marker of markers) if (text.includes(marker) && !observation.acquisitionMarkers.includes(marker)) observation.acquisitionMarkers.push(marker);
      };
      new MutationObserver(record).observe(document, { childList: true, subtree: true, characterData: true });
      document.addEventListener('DOMContentLoaded', record, { once: true });
      if (stalePhase) {
        const stale: Record<string, string> = {
          'astrid:welcome-v1': stalePhase,
          'astrid:welcome-run-mode-v1': 'local',
          'astrid:onboarding:pending-project-v1': 'deadbeef',
          'astrid:prefers-app': '1',
          // The retired keys `welcomeProgress.ts` still treats as evidence of a returning person (its `LEGACY_KEYS`),
          // the real `astrid:lastOpenedLocalProjectSlug` a person's older local build wrote included.
          'astrid:lastOpenedLocalProjectSlug': 'stale-project',
          'astrid:last-opened-local-project': 'stale-project',
          'astrid-setup-complete': '1',
          'astrid-editor-tour-v1': '1',
          'astrid.runtime.connectedBefore': '1',
        };
        for (const [name, value] of Object.entries(stale)) window.localStorage.setItem(name, value);
      }
    }, { markers: [...ACQUISITION_MARKERS], stalePhase: staleWelcomePhase ?? null, key: OBSERVATION_KEY });
    const page = await context.newPage();
    const profile = new ObservedProfile(context, page);
    page.on('response', (response) => {
      if (!response.url().endsWith(WORKSPACE_RUNTIME_CONFIG_PATH)) return;
      profile.observation.workspaceConfig = {
        status: response.status(),
        localWorkspaceOrigin: response.headers()[LOCAL_WORKSPACE_ORIGIN_HEADER] ?? null,
      };
    });
    return profile;
  }

  /** Merge the current document's recording into this profile's, so a reload never loses what the previous one saw. */
  async sync(): Promise<void> {
    const recorded = await this.page.evaluate((key) => {
      const value = (window as unknown as Record<string, DocumentObservation | undefined>)[key];
      if (!value) return null;
      return {
        installed: value.installed === true,
        permissionQueries: [...(value.permissionQueries ?? [])],
        acquisitionMarkers: [...(value.acquisitionMarkers ?? [])],
      };
    }, OBSERVATION_KEY);
    if (!recorded) return;
    this.observation.installed = this.observation.installed || recorded.installed;
    for (const query of recorded.permissionQueries) {
      if (!this.observation.permissionQueries.some((seen) => seen.name === query.name && seen.state === query.state)) this.observation.permissionQueries.push(query);
    }
    for (const marker of recorded.acquisitionMarkers) {
      if (!this.observation.acquisitionMarkers.includes(marker)) this.observation.acquisitionMarkers.push(marker);
    }
  }

  /** The state the page itself reads, marked as this venue's probe so the recording stays the page's own traffic. */
  async permissionState(): Promise<string> {
    const setProbe = (probe: boolean) => this.page.evaluate(({ key, value }) => {
      const observation = (window as unknown as Record<string, { probe?: boolean } | undefined>)[key];
      if (observation) observation.probe = value;
    }, { key: OBSERVATION_KEY, value: probe });
    await setProbe(true);
    try {
      return await readLocalNetworkState(this.page);
    } finally {
      await setProbe(false);
    }
  }

  /** Nothing on a launcher-served page may offer marketing, onboarding, hosted install help or a permission prompt. */
  async expectNoOnboarding(): Promise<void> {
    const page = this.page;
    await expect(page.getByText('Push local AI')).toHaveCount(0);
    await expect(page.locator('main[aria-label="Lantern Valley guided demo"]')).toHaveCount(0);
    await expect(page.getByText('Welcome to Astrid')).toHaveCount(0);
    await expect(page.locator('main[aria-label="How to run Astrid"]')).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'How do you want to run Astrid?' })).toHaveCount(0);
    await expect(page.locator('main[aria-label="Set up Astrid with your agent"]')).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'Have your agent set it up' })).toHaveCount(0);
    await expect(page.locator('[aria-label="Astrid setup"]')).toHaveCount(0);
    await expect(page.getByRole('heading', { name: 'Connect to Astrid on this computer' })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Connect' })).toHaveCount(0);
    expect(await this.permissionState(), 'a launcher-served page must never have been granted local-network access').not.toBe('granted');
    // The same claim across the whole navigation lifecycle, not just at this instant.
    await this.sync();
    expect(this.observation.installed, 'the launcher observer must be watching every document of this profile').toBe(true);
    expect(this.observation.permissionQueries, 'a launcher-served page must never ask the browser for local-network access').toEqual([]);
    expect(this.observation.acquisitionMarkers, 'no acquisition surface may ever appear in a launcher-served document').toEqual([]);
  }

  async close(): Promise<void> {
    await this.context.close();
  }
}

/**
 * Run every cleanup step, even after one fails, and return the failures instead of throwing at the first: a leaked
 * worktree must never be hidden by a leaked process, or the other way round.
 */
async function runCleanups(steps: ReadonlyArray<readonly [string, () => void | Promise<void>]>): Promise<Error[]> {
  const failures: Error[] = [];
  for (const [what, run] of steps) {
    try {
      await run();
    } catch (error) {
      failures.push(new Error(`${what}: ${error instanceof Error ? error.message : String(error)}`));
    }
  }
  return failures;
}

/**
 * Tear one workspace down completely, then prove nothing of it is still running, listening or on disk. `undefined` is a
 * group whose setup failed before it got that far: the rest of the teardown still has to run.
 */
async function disposeWorkspace(browser: Browser | undefined, launcher: LocalLauncher | undefined, runtime: TempRuntime | undefined): Promise<void> {
  let runtimePort = 0;
  try {
    runtimePort = runtime ? Number(new URL(runtime.endpoint).port) : 0;
  } catch { /* Already stopped by the test itself. */ }
  const failures = await runCleanups([
    ['browser.close', async () => { await browser?.close(); }],
    ['launcher.dispose', async () => { await launcher?.dispose(); }],
    ['runtime.dispose', async () => { await runtime?.dispose(); }],
    ['runtime orphans', async () => {
      if (runtime) expect(await waitForNoProcesses(runtime.dataRoot), 'no Runtime may outlive its temp workspace').toEqual([]);
    }],
    ['runtime port', async () => {
      if (runtime && runtimePort) expect(await portIsOpen(runtimePort), `Runtime endpoint ${runtimePort} still answers`).toBe(false);
    }],
    ['launcher port', async () => {
      if (launcher) expect(await portIsOpen(launcher.port), `the launcher's editor still answers on ${launcher.port}`).toBe(false);
    }],
    ['launcher worktree', async () => {
      if (launcher?.ownsWorktree) expect(existsSync(launcher.appRoot), `the launcher's worktree ${launcher.appRoot} is still on disk`).toBe(false);
    }],
    ['launcher vite cache', async () => {
      if (launcher) expect(existsSync(launcher.viteCacheDir), `the launcher's private Vite cache ${launcher.viteCacheDir} is still on disk`).toBe(false);
    }],
  ]);
  if (failures.length) throw new AggregateError(failures, `Tearing down this workspace left ${failures.length} problem(s)`);
}

/**
 * Every entry under a Vite optimizer cache, with the size and mtime a shared directory would let this journey's Vite
 * rewrite. Comparing two of these is how the spec shows the developer's own cache was never written to.
 */
function snapshotViteOptimizerCache(): string[] {
  const entries: string[] = [];
  const walk = (directory: string, prefix: string) => {
    let names: string[] = [];
    try {
      names = readdirSync(directory);
    } catch {
      return;
    }
    for (const name of names.sort()) {
      const full = path.join(directory, name);
      const stats = statSync(full, { throwIfNoEntry: false });
      if (!stats) continue;
      const relative = prefix ? `${prefix}/${name}` : name;
      entries.push(`${relative} ${stats.isDirectory() ? 'dir' : 'file'} ${stats.size} ${Math.round(stats.mtimeMs)}`);
      if (stats.isDirectory()) walk(full, relative);
    }
  };
  walk(DEVELOPER_VITE_CACHE, '');
  return entries;
}

test.describe("the person's own dev:local launcher on a two-project workspace", () => {
  let runtime: TempRuntime;
  let launcher: LocalLauncher;
  let browser: Browser;
  let olderId: string;
  let developerViteCacheBefore: string[];

  test.beforeAll(async () => {
    // Taken before this journey's launcher exists: its Vite must write into its own cache directory, not this one.
    developerViteCacheBefore = snapshotViteOptimizerCache();
    runtime = await TempRuntime.start({ hostedOrigin: 'https://astrid.haus', projects: [OLDER, NEWER], selectName: OLDER.name });
    olderId = runtime.projectId(OLDER.name);
    launcher = await LocalLauncher.start({ dataRoot: runtime.dataRoot, mode: 'dev', hostedOrigin: 'hosted' });
    browser = await chromium.launch();
  });

  test.afterAll(async () => {
    await disposeWorkspace(browser, launcher, runtime);
  });

  test('the isolated Runtime holds two real projects, older first, and the workspace selection is the older one', async () => {
    const projects = await runtime.listProjects();
    expect(projects.map((project) => project.name)).toEqual([OLDER.name, NEWER.name]);
    expect(Date.parse(projects[0].created_at)).toBeLessThanOrEqual(Date.parse(projects[1].created_at));
    expect(projects[0].project_id).toBe(olderId);
    for (const project of [OLDER, NEWER]) {
      const timelines = await runtime.listTimelines(runtime.projectId(project.name));
      expect(timelines.map((timeline) => timeline.timeline_id)).toEqual([project.timelineId]);
      expect(timelines[0].head_revision_id, 'the Runtime installs the canonical boot header').toBeTruthy();
    }
    const selection = await runtime.workspaceSelection();
    expect(selection?.scope).toBe('workspace');
    expect(selection?.project.project_id).toBe(olderId);
  });

  test("the launcher's printed URL opens the older project for a clean browser profile", async () => {
    expect(launcher.stdout).toContain(`Open ${launcher.origin}${CANONICAL_CONNECT_PATH}`);
    expect(launcher.stderr, 'the printed handoff is a stdout contract; stderr must not have to carry it').not.toContain('Open http://');
    expect(launcher.url, 'the URL is parsed from stdout alone').toBe(`${launcher.origin}${CANONICAL_CONNECT_PATH}`);
    const profile = await ObservedProfile.open(browser);
    try {
      await profile.page.goto(launcher.url);
      await expectEditorMounted(profile.page, OLDER, olderId);
      await profile.expectNoOnboarding();
      expect(await runtime.projectCount(), 'resuming a workspace must never create a project').toBe(2);

      // A reload is the same clean profile coming back: it must land on the same project, not on setup.
      await profile.page.reload();
      await expectEditorMounted(profile.page, OLDER, olderId);
      await profile.expectNoOnboarding();
      expect(await runtime.projectCount()).toBe(2);
    } finally {
      await profile.close();
    }
  });

  /**
   * R1.1 made the declared-local gate keep only a config that carries the launcher's own origin attestation
   * (`loadWorkspaceRuntimeConfig` compares `x-astrid-local-workspace-origin` with the page's origin, and
   * `readLocalWorkspace` refuses a reading without it). The real Vite proxy is what emits it, so this is proved over the
   * real launcher origin: first the response itself, then the read the page actually booted from.
   */
  test('the launcher origin attests the workspace config the page boots from', async () => {
    const response = await fetchRawDocument(launcher.port, WORKSPACE_RUNTIME_CONFIG_PATH);
    expect(response.status, `${WORKSPACE_RUNTIME_CONFIG_PATH} status`).toBe(200);
    expect(response.headers[LOCAL_WORKSPACE_ORIGIN_HEADER], 'the proxy must attest its own origin').toBe(launcher.origin);

    const profile = await ObservedProfile.open(browser);
    try {
      await profile.page.goto(launcher.url);
      await expectEditorMounted(profile.page, OLDER, olderId);
      await profile.sync();
      expect(profile.observation.workspaceConfig, 'the page must have booted from the launcher proxy').toEqual({
        status: 200,
        localWorkspaceOrigin: launcher.origin,
      });
    } finally {
      await profile.close();
    }
  });

  test('stale welcome storage in a clean profile cannot send a launcher-served page into onboarding', async () => {
    for (const phase of STALE_WELCOME_PHASES) {
      for (const pathname of ['/', '/tools/video-editor', CANONICAL_CONNECT_PATH]) {
        const profile = await ObservedProfile.open(browser, phase);
        try {
          await profile.page.goto(`${launcher.origin}${pathname}`);
          await expectEditorMounted(profile.page, OLDER, olderId);
          await profile.expectNoOnboarding();
          expect(await runtime.projectCount(), `${pathname} with a "${phase}" welcome record created a project`).toBe(2);
        } finally {
          await profile.close();
        }
      }
    }
  });

  test('an explicit work link keeps its own project instead of the workspace selection', async () => {
    expect((await runtime.workspaceSelection())?.project.project_id, 'the selection this link must beat is the older project').toBe(olderId);
    const profile = await ObservedProfile.open(browser);
    try {
      await profile.page.goto(`${launcher.origin}/tools/video-editor?project=${runtime.projectId(NEWER.name)}&timeline=${NEWER.timelineId}`);
      await expectEditorMounted(profile.page, NEWER, runtime.projectId(NEWER.name));
      await profile.expectNoOnboarding();
      expect(await runtime.projectCount()).toBe(2);
    } finally {
      await profile.close();
    }
  });

  test('a stopped Runtime shows local recovery, and a restarted one fences the page until it is reloaded', async () => {
    const instanceBefore = runtime.instanceId;
    // The editor records the project it opens as the workspace selection; pin it so this resume is the older project.
    await runtime.selectWorkspaceProject(olderId);
    const profile = await ObservedProfile.open(browser);
    try {
      await profile.page.goto(launcher.url);
      await expectEditorMounted(profile.page, OLDER, olderId);

      await runtime.stop();
      const panel = profile.page.locator('[data-testid="runtime-not-connected"]');
      await expect(panel).toHaveAttribute('data-state', 'local_unavailable', { timeout: 120_000 });
      await expect(profile.page.getByRole('heading', { name: "Astrid isn't answering on this computer" })).toBeVisible();
      await expect(profile.page.getByRole('button', { name: 'Retry connection' })).toBeVisible();
      await expect(profile.page.getByText('astrid.haus/install')).toHaveCount(0);
      await expect(profile.page.locator('[aria-label="Astrid setup"]')).toHaveCount(0);
      await expect(profile.page.getByRole('button', { name: 'Back' })).toHaveCount(0);

      await runtime.start();
      expect(runtime.instanceId, 'a restart is a new Runtime instance over the same realm').not.toBe(instanceBefore);
      // The page was connected to the old instance: it must fence, never silently resume against the new one.
      await expect(panel).toHaveAttribute('data-state', 'local_instance-changed', { timeout: 120_000 });
      await expect(profile.page.getByRole('heading', { name: 'Astrid restarted' })).toBeVisible();
      const reload = profile.page.getByRole('button', { name: 'Reload' });
      await expect(reload).toBeVisible();
      await reload.click();

      await expectEditorMounted(profile.page, OLDER, olderId);
      await profile.expectNoOnboarding();
      expect(await runtime.projectCount()).toBe(2);
    } finally {
      await profile.close();
    }
  });

  /**
   * R1.1 also widened the query keys that make a page a Runtime document (`RUNTIME_DOCUMENT_SELECTOR_KEYS`: the
   * canonical `project`/`timeline` pair, plus the legacy `runtime`, `runtimeProject`, `runtimeTimeline`, `localProject`
   * and `localTimeline`). A launcher-served page reached through one of those old links is still the workspace, and the
   * selector is resolved to the canonical URL rather than the person being sent to setup. It opens the project the link
   * names, which is not the workspace selection, and a page that lands on a project records it — so this case runs last.
   */
  test('a legacy work link is still a workspace document and resolves to the canonical URL', async () => {
    const profile = await ObservedProfile.open(browser);
    try {
      await profile.page.goto(`${launcher.origin}/tools/video-editor?localProject=${runtime.projectId(NEWER.name)}&localTimeline=${NEWER.timelineId}`);
      await expectEditorMounted(profile.page, NEWER, runtime.projectId(NEWER.name));
      await profile.expectNoOnboarding();
      expect(await runtime.projectCount()).toBe(2);
    } finally {
      await profile.close();
    }
  });

  /**
   * The isolated launcher runs from a git worktree whose `node_modules` is a symlink to this checkout's, so Vite's
   * default optimizer cache directory would be the developer's own `node_modules/.vite` — and this worktree's different
   * root hash would rewrite the cache their running editor depends on. The launcher gives Vite a private directory
   * instead, and this test is the proof: the private directory is the one that got optimized into, and the developer's
   * cache is byte-for-byte (and mtime-for-mtime) what it was before this journey started.
   */
  test("the isolated launcher optimizes into its own cache directory, not the developer checkout's", async () => {
    expect(lstatSync(path.join(launcher.appRoot, 'node_modules')).isSymbolicLink(), 'this is why the cache had to move').toBe(true);
    expect(launcher.viteCacheDir).not.toBe(DEVELOPER_VITE_CACHE);
    expect(launcher.viteCacheDir.startsWith(realpathSync(tmpdir())), `${launcher.viteCacheDir} must be a temp directory`).toBe(true);
    // Vite 5.4 optimizes into `<cacheDir>/deps_temp_<hash>` and only renames it to `deps` when it commits, so what shows
    // the private directory is the one in use is the optimizer output itself: a `deps*` directory with chunks in it.
    const optimizedChunks = () => readdirSync(launcher.viteCacheDir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && entry.name.startsWith('deps'))
      .reduce((total, entry) => total + readdirSync(path.join(launcher.viteCacheDir, entry.name)).length, 0);
    const deadline = Date.now() + 120_000;
    while (optimizedChunks() === 0 && Date.now() < deadline) await delay(250);
    expect(optimizedChunks(), `Vite must have optimized into ${launcher.viteCacheDir}`).toBeGreaterThan(0);
    expect(snapshotViteOptimizerCache(), "the developer checkout's node_modules/.vite must be untouched").toEqual(developerViteCacheBefore);
  });
});

test.describe('a genuinely empty realm', () => {
  let runtime: TempRuntime;
  let launcher: LocalLauncher;
  let browser: Browser;

  test.beforeAll(async () => {
    runtime = await TempRuntime.start({ hostedOrigin: 'https://astrid.haus' });
    launcher = await LocalLauncher.start({ dataRoot: runtime.dataRoot, mode: 'dev', hostedOrigin: 'hosted' });
    browser = await chromium.launch();
  });

  test.afterAll(async () => {
    await disposeWorkspace(browser, launcher, runtime);
  });

  test('two tabs launched at once land on one starter project with one timeline', async () => {
    expect(await runtime.projectCount(), 'the realm starts empty').toBe(0);
    const first = await ObservedProfile.open(browser);
    const second = await ObservedProfile.open(browser);
    try {
      await Promise.all([first.page.goto(launcher.url), second.page.goto(launcher.url)]);
      const landed = (url: URL) => url.pathname === '/tools/video-editor' && url.searchParams.has('project') && url.searchParams.has('timeline');
      await Promise.all([
        first.page.waitForURL(landed, { timeout: 300_000 }),
        second.page.waitForURL(landed, { timeout: 300_000 }),
      ]);
      const firstSelection = new URL(first.page.url());
      const secondSelection = new URL(second.page.url());
      expect(firstSelection.searchParams.get('project')).toBe(secondSelection.searchParams.get('project'));
      expect(firstSelection.searchParams.get('timeline')).toBe(secondSelection.searchParams.get('timeline'));

      const projects = await runtime.listProjects();
      expect(projects.map((project) => project.name)).toEqual(['My first project']);
      const timelines = await runtime.listTimelines(projects[0].project_id);
      expect(timelines.map((timeline) => timeline.timeline_id)).toEqual([firstSelection.searchParams.get('timeline')]);
      expect(timelines[0].head_revision_id).toBeTruthy();

      const starter: SeedProject = { name: projects[0].name, slug: projects[0].slug, timelineId: timelines[0].timeline_id, timelineName: 'Main' };
      await Promise.all([
        expectEditorMounted(first.page, starter, projects[0].project_id),
        expectEditorMounted(second.page, starter, projects[0].project_id),
      ]);
      await Promise.all([first.expectNoOnboarding(), second.expectNoOnboarding()]);
      expect(await runtime.projectCount(), 'one empty workspace is one project, however many tabs asked').toBe(1);
    } finally {
      await first.close();
      await second.close();
    }
  });
});

test.describe('the prebuilt preview launcher (a from-source install with no hosted door)', () => {
  let scratch: string;
  let previewDirectory: string;
  let appRoot: string;
  let runtime: TempRuntime;
  let launcher: LocalLauncher;
  let browser: Browser;

  test.beforeAll(async () => {
    scratch = realpathSync(mkdtempSync(path.join(tmpdir(), 'astrid-launcher-preview-')));
    previewDirectory = path.join(scratch, 'dist');
    // A clean production build, in this journey's own checkout and into its own directory: neither the developer's
    // checkout nor its `dist` is touched.
    appRoot = createAppWorktree();
    const build = packageManagerInvocation('npm', ['run', 'build', '--', '--outDir', previewDirectory, '--emptyOutDir'], { env: process.env });
    execFileSync(build.command, build.args, {
      cwd: appRoot,
      env: { ...process.env, NODE_OPTIONS: '--max-old-space-size=4096' },
      stdio: 'pipe',
      maxBuffer: 64 * 1024 * 1024,
    });
    expect(existsSync(path.join(previewDirectory, 'index.html')), 'the build emitted a served document').toBe(true);
    runtime = await TempRuntime.start({ hostedOrigin: 'off', projects: [OLDER, NEWER], selectName: OLDER.name });
    launcher = await LocalLauncher.start({ dataRoot: runtime.dataRoot, mode: 'preview', previewDirectory, hostedOrigin: 'off', appRoot });
    browser = await chromium.launch();
  });

  test.afterAll(async () => {
    // Every step runs whatever the one before it did: a preview build that will not go is no reason to keep the Runtime.
    const failures = await runCleanups([
      ['workspace dispose', async () => { await disposeWorkspace(browser, launcher, runtime); }],
      ['app worktree', async () => { if (appRoot) removeAppWorktree(appRoot); }],
      ['preview scratch', async () => { if (scratch) rmSync(scratch, { recursive: true, force: true }); }],
    ]);
    if (failures.length) throw new AggregateError(failures, `Tearing down the preview workspace left ${failures.length} problem(s)`);
    expect(existsSync(path.join(scratch, 'dist')), 'the preview build is gone').toBe(false);
  });

  test('the preview sends the workspace witness in gzipped HTML and never bakes it into the built document', async () => {
    expect(
      readFileSync(path.join(previewDirectory, 'index.html'), 'utf8'),
      'the built document must not carry the serve-time witness',
    ).not.toContain('astrid-local-workspace-entry');
    for (const pathname of ['/', CANONICAL_CONNECT_PATH]) {
      const response = await fetchRawDocument(launcher.port, pathname);
      expect(response.status, `${pathname} status`).toBe(200);
      expect(response.headers['content-type'], `${pathname} content type`).toContain('text/html');
      expect(response.headers['content-encoding'], `${pathname} is served gzipped`).toBe('gzip');
      expect(String(response.headers.vary), `${pathname} varies by encoding`).toContain('Accept-Encoding');
      expect(gunzipSync(response.body).toString('utf8'), `${pathname} carries the witness`).toContain(WITNESS_META);
    }
  });

  test("the preview's printed URL and the Pinokio menu target both open the older project", async () => {
    expect(launcher.stdout).toContain(`Local App: ${launcher.origin}${CANONICAL_CONNECT_PATH}`);
    expect(launcher.url, 'the URL is parsed from stdout alone').toBe(`${launcher.origin}${CANONICAL_CONNECT_PATH}`);
    // The pinned menu contract above builds exactly this string; the from-source install has no hosted door behind it.
    expect(launcher.url, `${PINOKIO_MENU_CONTRACT.commit} (${PINOKIO_MENU_CONTRACT.file}) opens this URL`).toBe(`${launcher.origin}${CANONICAL_CONNECT_PATH}`);
    const pinokioMenuTarget = `${launcher.origin}${CANONICAL_CONNECT_PATH}`;
    for (const url of [launcher.url, pinokioMenuTarget]) {
      const profile = await ObservedProfile.open(browser);
      try {
        await profile.page.goto(url);
        await expectEditorMounted(profile.page, OLDER, runtime.projectId(OLDER.name));
        await profile.expectNoOnboarding();
        expect(await runtime.projectCount()).toBe(2);
      } finally {
        await profile.close();
      }
    }
  });
});
