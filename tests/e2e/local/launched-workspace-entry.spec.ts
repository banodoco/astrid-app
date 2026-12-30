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
 * build output), every server is on a free loopback port, and each child is killed by process group. The developer's
 * live Runtime and editor (`~/Astrid/r19-data`, port 5180) are never touched, and this config never uses the hosted
 * `global-setup.ts`. This venue is deliberately independent of `tests/e2e/local/support/harness.ts` too: that harness
 * builds and serves a hosted door bundle, which a launcher journey must not do. Everything it needs is in
 * `support/localLauncher.ts`, including the private checkout it launches from (the launcher is the machine's only local
 * update coordinator and refuses to start beside the developer's own).
 *
 * One realm this venue cannot construct: an archived-only one. This Runtime keeps no archive state for projects
 * (`runtime_protocol/store.py` has no `archived_at` on `projects`, and its project resource always reports
 * `archived: false`), so the chooser that realm shows is pinned instead by `src/app/onboarding/prepareStarterProject.test.ts`
 * and `src/app/onboarding/StarterProjectHandoff.test.tsx` ("with only archived projects").
 * The empty realm, which is reachable, is covered here.
 */
import { chromium, expect, test, type Browser, type Page } from '@playwright/test';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';
import { packageManagerInvocation } from '../../../scripts/node-package-manager.mjs';
import { LocalLauncher, TempRuntime, createAppWorktree, fetchRawDocument, portIsOpen, removeAppWorktree, waitForNoProcesses, type SeedProject } from './support/localLauncher.ts';
import { readLocalNetworkState } from './support/permission.ts';

const OLDER: SeedProject = { name: 'Older Project', slug: 'older-project', timelineId: 'older-main', timelineName: 'Main' };
const NEWER: SeedProject = { name: 'Newer Project', slug: 'newer-project', timelineId: 'newer-main', timelineName: 'Main' };
/** The canonical local handoff the launcher prints and the Pinokio menu opens. */
const CANONICAL_CONNECT_PATH = '/tools/video-editor?connect=1';
/** Injected serve-time only, by the Vite plugin, into the document a launcher-served page gets. */
const WITNESS_META = '<meta name="astrid-local-workspace-entry" content="1">';
/** Every stale welcome record a returning browser can still carry; none of them may own a launcher-served page. */
const STALE_WELCOME_PHASES = ['local', 'setup', 'tour', 'choose'] as const;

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

/** Nothing on a launcher-served page may offer marketing, onboarding, hosted install help or a permission prompt. */
async function expectNoOnboarding(page: Page): Promise<void> {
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
  expect(await readLocalNetworkState(page), 'a launcher-served page must never have been granted local-network access').not.toBe('granted');
}

/** A clean profile whose welcome records all say something else: the Launcher must not read them as an instruction. */
async function openWithStaleWelcome(page: Page, phase: (typeof STALE_WELCOME_PHASES)[number]): Promise<void> {
  await page.addInitScript((stalePhase: string) => {
    const stale: Record<string, string> = {
      'astrid:welcome-v1': stalePhase,
      'astrid:welcome-run-mode-v1': 'local',
      'astrid:onboarding:pending-project-v1': 'deadbeef',
      'astrid:prefers-app': '1',
      'astrid:last-opened-local-project': 'stale-project',
    };
    for (const [key, value] of Object.entries(stale)) window.localStorage.setItem(key, value);
  }, phase);
}

/**
 * Tear one workspace down completely, then prove nothing of it is still running or listening. `undefined` is a group
 * whose setup failed before it got that far: the rest of the teardown still has to run.
 */
async function disposeWorkspace(browser: Browser | undefined, launcher: LocalLauncher | undefined, runtime: TempRuntime | undefined): Promise<void> {
  let runtimePort = 0;
  try {
    runtimePort = runtime ? Number(new URL(runtime.endpoint).port) : 0;
  } catch { /* Already stopped by the test itself. */ }
  await browser?.close();
  await launcher?.stop();
  await runtime?.dispose();
  if (runtime) {
    expect(await waitForNoProcesses(runtime.dataRoot), 'no Runtime may outlive its temp workspace').toEqual([]);
    if (runtimePort) expect(await portIsOpen(runtimePort), `Runtime endpoint ${runtimePort} still answers`).toBe(false);
  }
  if (launcher) expect(await portIsOpen(launcher.port), `the launcher's editor still answers on ${launcher.port}`).toBe(false);
}

test.describe("the person's own dev:local launcher on a two-project workspace", () => {
  let runtime: TempRuntime;
  let launcher: LocalLauncher;
  let browser: Browser;
  let olderId: string;

  test.beforeAll(async () => {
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
    expect(launcher.log).toContain(`Open ${launcher.origin}${CANONICAL_CONNECT_PATH}`);
    expect(launcher.url).toBe(`${launcher.origin}${CANONICAL_CONNECT_PATH}`);
    const context = await browser.newContext();
    const page = await context.newPage();
    try {
      await page.goto(launcher.url);
      await expectEditorMounted(page, OLDER, olderId);
      await expectNoOnboarding(page);
      expect(await runtime.projectCount(), 'resuming a workspace must never create a project').toBe(2);

      // A reload is the same clean profile coming back: it must land on the same project, not on setup.
      await page.reload();
      await expectEditorMounted(page, OLDER, olderId);
      await expectNoOnboarding(page);
      expect(await runtime.projectCount()).toBe(2);
    } finally {
      await context.close();
    }
  });

  test('stale welcome storage in a clean profile cannot send a launcher-served page into onboarding', async () => {
    for (const phase of STALE_WELCOME_PHASES) {
      for (const pathname of ['/', '/tools/video-editor', CANONICAL_CONNECT_PATH]) {
        const context = await browser.newContext();
        const page = await context.newPage();
        try {
          await openWithStaleWelcome(page, phase);
          await page.goto(`${launcher.origin}${pathname}`);
          await expectEditorMounted(page, OLDER, olderId);
          await expectNoOnboarding(page);
          expect(await runtime.projectCount(), `${pathname} with a "${phase}" welcome record created a project`).toBe(2);
        } finally {
          await context.close();
        }
      }
    }
  });

  test('an explicit work link keeps its own project instead of the workspace selection', async () => {
    expect((await runtime.workspaceSelection())?.project.project_id, 'the selection this link must beat is the older project').toBe(olderId);
    const context = await browser.newContext();
    const page = await context.newPage();
    try {
      await page.goto(`${launcher.origin}/tools/video-editor?project=${runtime.projectId(NEWER.name)}&timeline=${NEWER.timelineId}`);
      await expectEditorMounted(page, NEWER, runtime.projectId(NEWER.name));
      await expectNoOnboarding(page);
      expect(await runtime.projectCount()).toBe(2);
    } finally {
      await context.close();
    }
  });

  test('a stopped Runtime shows local recovery, and a restarted one fences the page until it is reloaded', async () => {
    const instanceBefore = runtime.instanceId;
    // The editor records the project it opens as the workspace selection; pin it so this resume is the older project.
    await runtime.selectWorkspaceProject(olderId);
    const context = await browser.newContext();
    const page = await context.newPage();
    try {
      await page.goto(launcher.url);
      await expectEditorMounted(page, OLDER, olderId);

      await runtime.stop();
      const panel = page.locator('[data-testid="runtime-not-connected"]');
      await expect(panel).toHaveAttribute('data-state', 'local_unavailable', { timeout: 120_000 });
      await expect(page.getByRole('heading', { name: "Astrid isn't answering on this computer" })).toBeVisible();
      await expect(page.getByRole('button', { name: 'Retry connection' })).toBeVisible();
      await expect(page.getByText('astrid.haus/install')).toHaveCount(0);
      await expect(page.locator('[aria-label="Astrid setup"]')).toHaveCount(0);
      await expect(page.getByRole('button', { name: 'Back' })).toHaveCount(0);

      await runtime.start();
      expect(runtime.instanceId, 'a restart is a new Runtime instance over the same realm').not.toBe(instanceBefore);
      // The page was connected to the old instance: it must fence, never silently resume against the new one.
      await expect(panel).toHaveAttribute('data-state', 'local_instance-changed', { timeout: 120_000 });
      await expect(page.getByRole('heading', { name: 'Astrid restarted' })).toBeVisible();
      const reload = page.getByRole('button', { name: 'Reload' });
      await expect(reload).toBeVisible();
      await reload.click();

      await expectEditorMounted(page, OLDER, olderId);
      await expectNoOnboarding(page);
      expect(await runtime.projectCount()).toBe(2);
    } finally {
      await context.close();
    }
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
    const first = await browser.newContext();
    const second = await browser.newContext();
    const firstPage = await first.newPage();
    const secondPage = await second.newPage();
    try {
      await Promise.all([firstPage.goto(launcher.url), secondPage.goto(launcher.url)]);
      const landed = (url: URL) => url.pathname === '/tools/video-editor' && url.searchParams.has('project') && url.searchParams.has('timeline');
      await Promise.all([
        firstPage.waitForURL(landed, { timeout: 300_000 }),
        secondPage.waitForURL(landed, { timeout: 300_000 }),
      ]);
      const firstSelection = new URL(firstPage.url());
      const secondSelection = new URL(secondPage.url());
      expect(firstSelection.searchParams.get('project')).toBe(secondSelection.searchParams.get('project'));
      expect(firstSelection.searchParams.get('timeline')).toBe(secondSelection.searchParams.get('timeline'));

      const projects = await runtime.listProjects();
      expect(projects.map((project) => project.name)).toEqual(['My first project']);
      const timelines = await runtime.listTimelines(projects[0].project_id);
      expect(timelines.map((timeline) => timeline.timeline_id)).toEqual([firstSelection.searchParams.get('timeline')]);
      expect(timelines[0].head_revision_id).toBeTruthy();

      const starter: SeedProject = { name: projects[0].name, slug: projects[0].slug, timelineId: timelines[0].timeline_id, timelineName: 'Main' };
      await Promise.all([
        expectEditorMounted(firstPage, starter, projects[0].project_id),
        expectEditorMounted(secondPage, starter, projects[0].project_id),
      ]);
      await Promise.all([expectNoOnboarding(firstPage), expectNoOnboarding(secondPage)]);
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
    await disposeWorkspace(browser, launcher, runtime);
    if (appRoot) removeAppWorktree(appRoot);
    if (scratch) rmSync(scratch, { recursive: true, force: true });
    expect(existsSync(path.join(scratch ?? 'nonexistent', 'dist')), 'the preview build is gone').toBe(false);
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
    expect(launcher.log).toContain(`Local App: ${launcher.origin}${CANONICAL_CONNECT_PATH}`);
    expect(launcher.url).toBe(`${launcher.origin}${CANONICAL_CONNECT_PATH}`);
    const pinokioMenuTarget = `${launcher.origin}${CANONICAL_CONNECT_PATH}`;
    for (const url of [launcher.url, pinokioMenuTarget]) {
      const context = await browser.newContext();
      const page = await context.newPage();
      try {
        await page.goto(url);
        await expectEditorMounted(page, OLDER, runtime.projectId(OLDER.name));
        await expectNoOnboarding(page);
        expect(await runtime.projectCount()).toBe(2);
      } finally {
        await context.close();
      }
    }
  });
});
