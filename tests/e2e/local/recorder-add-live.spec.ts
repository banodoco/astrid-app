/**
 * The Recorder's "Add to Astrid" and "Add to timeline" buttons, in a real Chromium, in the real editor,
 * against a real Runtime.
 *
 *   production build of this App (the Recorder is not bundled into it)
 *     -> the Agent's own `packs add` installs the Recorder from banodoco/poms_packs
 *       -> hosted-style HTTPS origin -> the Runtime's browser door -> a real Runtime daemon on throwaway SQLite
 *
 * Chromium supplies a simulated camera and microphone (`--use-fake-device-for-media-stream`) and says yes to the
 * permission prompt for them. Everything else is the product: the pack's own recording engine, IndexedDB, Web Locks and
 * MediaRecorder; the editor's asset panel and its video adapter (`importMedia`, `placeMedia`); the App's Runtime data
 * provider; the Runtime's media import, documents and timeline commit; the editor's timeline, history and Undo.
 *
 * Every check is recorded by name with what was observed, so a failing run says which one and why. The pictures are
 * dark-theme screenshots of the takes list before adding, while adding, after adding, after placing, and a refusal.
 *
 *   ASTRID_CHECKOUT=/path/to/astrid-agent ASTRID_RUNTIME_CHECKOUT=/path/to/astrid-runtime \
 *   ASTRID_POMS_CHECKOUT=/path/to/poms_packs [ASTRID_POMS_REF=<commit>] \
 *   npx playwright test -c playwright.recorder-live.config.ts
 */
import { chromium, expect, test as base, type Browser, type BrowserContext, type Locator, type Page, type Request, type Route } from '@playwright/test';
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { DirectHarness, DIST_DIR, REPO_ROOT, startDirectHarness } from './support/harness.ts';
import { APP_ENTRY_ROUTE, expectConnected, firstTrackName } from './support/app.ts';
import { clickRulerAndReadTime, currentPreviewTime } from '../support/previewRuler.ts';

// ---------------------------------------------------------------------------------------------
// Where things are

const OUT = path.resolve(process.env.RECORDER_LIVE_OUT?.trim() || path.join(REPO_ROOT, 'artifacts/recorder-add-live'));
const SCRIPT_ID = 'document:recorder-live-script';
const SCRIPT_KIND = 'recorder.script';
const TAKE_KIND = 'recorder.take';

const PANEL = '[data-testid="astrid-recorder-panel"]';
const RECORD_ROOT = '[data-testid="astrid-recorder-record"]';
const SETUP = '[data-testid="astrid-recorder-setup"]';
const LIVE = '[data-testid="astrid-recorder-live"]';
const AFTER = '[data-testid="astrid-recorder-after"]';
const TAKES = '[data-testid="astrid-recorder-takes"]';
const HEARD = '[data-testid="astrid-recorder-heard"]';
const PREVIEW = '[data-testid="astrid-recorder-preview"]';
const PLACE_NOTE = '[data-testid="astrid-recorder-place-note"]';
const ADD_PROBLEM = '[data-testid="astrid-recorder-add-problem"]';
const DOCK = '[data-testid="video-editor-right-panel-dock"]';
const STAGE = (name: string) => `${RECORD_ROOT}[data-stage="${name}"]`;

/** Chromium's own camera and microphone, and a yes to the prompt for them. */
const DEVICE_FLAGS = [
  '--use-fake-device-for-media-stream',
  '--use-fake-ui-for-media-stream',
  '--autoplay-policy=no-user-gesture-required',
];

// ---------------------------------------------------------------------------------------------
// Fixtures: the harness's real Runtime and hosted build, with a browser that has a camera and a microphone

const test = base.extend<object, { harness: DirectHarness; browser: Browser }>({
  // eslint-disable-next-line no-empty-pattern
  harness: [async ({}, use) => {
    const harness = await startDirectHarness();
    try { await use(harness); } finally { await harness.stop(); }
  }, { scope: 'worker', timeout: 300_000 }],
  browser: [async ({ harness }, use) => {
    const args = [...harness.chromiumArgs, ...DEVICE_FLAGS];
    // The new headless mode is the same browser as the one with a window; the headless shell is the fallback.
    const browser = await chromium.launch({ channel: 'chromium', args }).catch(() => chromium.launch({ args }));
    try { await use(browser); } finally { await browser.close(); }
  }, { scope: 'worker' }],
  context: async ({ browser, harness }, use) => {
    const options = harness.contextOptions as Parameters<Browser['newContext']>[0] & { permissions?: string[] };
    const context = await browser.newContext({
      ...options,
      permissions: [...(options?.permissions ?? []), 'camera', 'microphone'] as never,
      viewport: { width: 1440, height: 900 },
      deviceScaleFactor: 1,
      colorScheme: 'dark',
    });
    // The App's own time-of-day theme, fixed at midnight: dark paper, every run.
    await context.addInitScript(() => { try { localStorage.setItem('theme-hour', '0'); } catch { /* storage blocked */ } });
    try { await use(context); } finally { await context.close(); }
  },
});

// ---------------------------------------------------------------------------------------------
// Results: every check by name

interface Check { journey: string; name: string; ok: boolean; detail: string }
const checks: Check[] = [];
const measured: Array<{ journey: string; name: string; value: string }> = [];
const written: string[] = [];

class Journey {
  readonly failures: Check[] = [];
  constructor(readonly name: string) {}
  check(name: string, ok: unknown, detail: unknown = ''): boolean {
    const entry = { journey: this.name, name, ok: Boolean(ok), detail: typeof detail === 'string' ? detail : JSON.stringify(detail) };
    checks.push(entry);
    if (!entry.ok) this.failures.push(entry);
    return entry.ok;
  }
  measure(name: string, value: unknown): void {
    measured.push({ journey: this.name, name, value: typeof value === 'string' ? value : JSON.stringify(value) });
  }
}

/** Run one journey: a thrown error is a failed check with the page's picture, and the test then fails with every failed check named. */
async function journey(name: string, page: Page | null, body: (j: Journey) => Promise<void>, problems: string[] = []): Promise<void> {
  const j = new Journey(name);
  try {
    await body(j);
  } catch (error) {
    j.check('the journey ran to its end', false, `${error instanceof Error ? error.stack ?? error.message : String(error)}${problems.length > 0 ? ` | page: ${problems.join(' | ')}` : ''}`);
    if (page) {
      const seen = await page.locator(DOCK).innerText({ timeout: 3000 }).catch(() => '(no right panel)');
      j.check('what the right panel showed when it stopped', false, seen.replace(/\s+/g, ' ').slice(0, 600));
      mkdirSync(OUT, { recursive: true });
      const file = path.join(OUT, `failed--${name.replace(/\W+/g, '-')}.png`);
      await page.screenshot({ path: file }).then(() => written.push(path.relative(REPO_ROOT, file))).catch(() => undefined);
    }
  }
  flushRecords(name);
  expect(j.failures.map((entry) => `${entry.name}: ${entry.detail}`), `failed checks of "${name}"`).toEqual([]);
}

/**
 * A failed test restarts the worker, so what each journey found is written down when it ends, and the report is made
 * from everything written so far.
 */
function flushRecords(name: string): void {
  const records = path.join(OUT, 'records');
  mkdirSync(records, { recursive: true });
  const file = path.join(records, `${String(Date.now()).padStart(15, '0')}-${name.replace(/\W+/g, '-')}.json`);
  writeFileSync(file, JSON.stringify({ checks: checks.splice(0), measured: measured.splice(0), files: written.splice(0) }));
}

test.afterAll(() => {
  const records = path.join(OUT, 'records');
  mkdirSync(records, { recursive: true });
  const all = readdirSync(records).sort().map((name) => JSON.parse(readFileSync(path.join(records, name), 'utf8')) as { checks: Check[]; measured: Array<{ journey: string; name: string; value: string }>; files: string[] });
  const everyCheck = all.flatMap((record) => record.checks);
  const failed = everyCheck.filter((entry) => !entry.ok);
  const report = [
    `Recorder add-to-Astrid live proof: ${everyCheck.length - failed.length} of ${everyCheck.length} checks passed.`,
    '',
    '== Checks',
    ...everyCheck.map((entry) => `${entry.ok ? 'ok  ' : 'FAIL'} [${entry.journey}] ${entry.name}${entry.detail === '' || entry.ok ? '' : ` \u2014 ${entry.detail}`}`),
    '',
    '== Measured',
    ...all.flatMap((record) => record.measured).map((entry) => `[${entry.journey}] ${entry.name}: ${entry.value}`),
    '',
    '== Files',
    ...all.flatMap((record) => record.files),
    '',
  ].join('\n');
  writeFileSync(path.join(OUT, 'results.txt'), report);
  writeFileSync(path.join(OUT, 'results.json'), `${JSON.stringify({ checks: everyCheck, measured: all.flatMap((record) => record.measured), files: all.flatMap((record) => record.files) }, null, 2)}\n`);
  process.stdout.write(`\n${report}\n`);
});

// ---------------------------------------------------------------------------------------------
// The script the panel records against

function script(projectId: string) {
  const card = (n: number, title: string, text: string) => ({
    id: `c${n}`,
    label: String(n),
    title,
    lines: [{ id: `l${n}a`, label: `${n}a`, text }],
    points: [],
    direction: null,
    target_seconds: 6,
    visual: { note: 'Wide, from the door', media: null, from: null, to: null },
  });
  return {
    schema: 'recorder.script/v1',
    subject: { kind: 'project', id: projectId },
    title: 'Bench build, live proof',
    cards: [
      card(1, 'The bench', 'This bench is the one thing in the workshop I have never once thought about replacing.'),
      card(2, 'The vice', 'It opens wider than it looks.'),
    ],
    pickups: [],
    archived_at: null,
  };
}

// ---------------------------------------------------------------------------------------------
// What the Runtime holds, read straight from the Runtime

/** The parts of what the Runtime and the browser hold that these journeys read. */
interface Clip {
  id: string; at: number; from: number; to: number; speed?: number; track: string; asset: string;
  muted?: boolean; volume?: number; app?: { recorder?: { take_id?: string } };
}
interface Payload {
  clips?: Clip[];
  config?: { tracks?: Array<{ id: string; kind?: string }>; output?: { fps?: number } };
  registry?: { assets?: Record<string, { media_id?: string } | undefined> };
}
interface TakeContent { capture?: string; duration_seconds?: number; generation?: { id?: string } }
interface RuntimeItem {
  document_id?: string; id?: string; generation_id?: string; is_current_head?: boolean; revision_id?: string; content?: TakeContent;
}
interface LocalTake {
  id: string; state?: string; partial_reason?: string | null; duration_seconds?: number; capture?: string;
  add_request?: { import_id?: string; document_id?: string; media: { generation_id?: string } | null } | null;
}

const itemsOf = (body: unknown): RuntimeItem[] => {
  const shape = body as { items?: RuntimeItem[]; data?: { items?: RuntimeItem[] } | RuntimeItem[] } | RuntimeItem[] | null;
  if (Array.isArray(shape)) return shape;
  if (Array.isArray(shape?.items)) return shape.items;
  const data = shape?.data;
  if (Array.isArray(data)) return data;
  return data?.items ?? [];
};

async function runtimeTakes(harness: DirectHarness): Promise<RuntimeItem[]> {
  const found = await harness.runtimeJson('GET', `/v1/projects/${harness.seed.projectId}/documents?kind=${TAKE_KIND}&limit=200`);
  if (found.status !== 200) throw new Error(`list take documents: ${found.status} ${JSON.stringify(found.body)}`);
  return itemsOf(found.body);
}

async function runtimeGenerations(harness: DirectHarness): Promise<RuntimeItem[]> {
  const found = await harness.runtimeJson('GET', `/v1/projects/${harness.seed.projectId}/generations?limit=200`);
  if (found.status !== 200) throw new Error(`list generations: ${found.status} ${JSON.stringify(found.body)}`);
  return itemsOf(found.body);
}

const documentIdOf = (item: RuntimeItem): string => String(item.document_id ?? item.id);

async function headRevision(harness: DirectHarness, timelineId: string): Promise<string> {
  const found = await harness.runtimeJson('GET', `/v1/projects/${harness.seed.projectId}/timelines/${timelineId}/composition-revisions?limit=100`);
  const head = itemsOf(found.body).find((item) => item.is_current_head);
  if (head?.revision_id === undefined) throw new Error('the timeline has no current head');
  return head.revision_id;
}

async function headPayload(harness: DirectHarness, timelineId: string): Promise<{ revision: string; payload: Payload }> {
  const revision = await headRevision(harness, timelineId);
  const found = await harness.runtimeJson<{ payload: Payload }>('GET', `/v1/projects/${harness.seed.projectId}/timelines/${timelineId}/composition-revisions/${revision}`);
  if (found.status !== 200) throw new Error(`read revision ${revision}: ${found.status}`);
  return { revision, payload: found.body.payload };
}

const trackIds = (payload: Payload): string[] => (payload.config?.tracks ?? []).map((track) => String(track.id));
const clipsOf = (payload: Payload): Clip[] => payload.clips ?? [];

/** Stream facts of a stored object, read with ffprobe, so "picture" and "sound" are about the file and not a guess. */
async function probeObject(harness: DirectHarness, objectId: string): Promise<{ streams: Array<{ codec_type: string; codec_name: string; duration?: string }>; duration: number | null }> {
  const response = await harness.runtimeFetch(`/v1/objects/${encodeURIComponent(objectId)}`);
  if (!response.ok) throw new Error(`read object ${objectId}: ${response.status}`);
  const dir = mkdtempSync(path.join(tmpdir(), 'recorder-probe-'));
  try {
    const file = path.join(dir, 'media');
    writeFileSync(file, Buffer.from(await response.arrayBuffer()));
    const out = execFileSync('ffprobe', ['-v', 'error', '-show_entries', 'stream=codec_type,codec_name,duration:format=duration', '-of', 'json', file], { encoding: 'utf8' });
    const parsed = JSON.parse(out);
    const duration = Number(parsed.format?.duration);
    return { streams: parsed.streams ?? [], duration: Number.isFinite(duration) ? duration : null };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// ---------------------------------------------------------------------------------------------
// The network between the page and the Runtime: park a request, or let the Runtime act and drop its answer

type Matcher = (request: Request) => boolean;
const pathOf = (request: Request) => new URL(request.url()).pathname;
const isImport: Matcher = (request) => request.method() === 'POST' && /\/v1\/projects\/[^/]+\/media-imports$/.test(pathOf(request));
const isTakeCreate: Matcher = (request) =>
  request.method() === 'POST' && /\/v1\/projects\/[^/]+\/documents$/.test(pathOf(request)) && (request.postData() ?? '').includes(`"${TAKE_KIND}"`);

interface Rule {
  readonly match: Matcher;
  readonly mode: 'hold' | 'drop';
  /** Requests that matched while the rule was live. */
  hits: number;
  live: boolean;
  arrive?: () => void;
  gate?: Promise<void>;
}

class Wire {
  private readonly rules: Rule[] = [];
  private constructor(private readonly page: Page, private readonly origin: string) {}

  static async on(page: Page, origin: string): Promise<Wire> {
    const wire = new Wire(page, origin);
    await page.route(/\/v1\/projects\/[^/]+\/(media-imports|documents)$/, (route) => wire.handle(route));
    return wire;
  }

  /** Park the first matching request before it is sent. `arrived` settles when it is parked; `release` sends it. */
  hold(match: Matcher): { arrived: Promise<void>; release: () => void } {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => { release = resolve; });
    const arrived = new Promise<void>((resolve) => {
      this.rules.push({ match, mode: 'hold', hits: 0, live: true, arrive: resolve, gate });
    });
    return { arrived, release };
  }

  /** The Runtime receives and acts on every matching request while this is live; the page never sees an answer. */
  drop(match: Matcher): { count: () => number; stop: () => void } {
    const rule: Rule = { match, mode: 'drop', hits: 0, live: true };
    this.rules.push(rule);
    return { count: () => rule.hits, stop: () => { rule.live = false; } };
  }

  private async handle(route: Route): Promise<void> {
    const request = route.request();
    const rule = this.rules.find((candidate) => candidate.live && candidate.match(request));
    if (rule === undefined) return route.continue();
    rule.hits += 1;
    if (rule.mode === 'hold') {
      rule.live = false;
      rule.arrive?.();
      await rule.gate;
      return route.continue();
    }
    const headers: Record<string, string> = { ...(await request.allHeaders()), origin: this.origin };
    for (const name of ['host', 'content-length', 'connection']) delete headers[name];
    const response = await route.fetch({ headers });
    await response.body();
    return route.abort('connectionreset');
  }
}

// ---------------------------------------------------------------------------------------------
// The page

/** One picture of the page and one of the right panel, with the row it is about scrolled to the bottom of the panel. */
async function shot(page: Page, name: string, focus?: Locator): Promise<void> {
  mkdirSync(OUT, { recursive: true });
  if (focus) {
    await focus.evaluate((element) => element.scrollIntoView({ block: 'end' })).catch(() => undefined);
    await page.waitForTimeout(250);
  }
  const whole = path.join(OUT, `${name}--dark.png`);
  await page.screenshot({ path: whole });
  written.push(path.relative(REPO_ROOT, whole));
  const dock = page.locator(DOCK);
  if (await dock.isVisible().catch(() => false)) {
    const crop = path.join(OUT, `${name}--dark--panel.png`);
    await dock.screenshot({ path: crop }).then(() => written.push(path.relative(REPO_ROOT, crop))).catch(() => undefined);
  }
}

async function openEditor(page: Page, harness: DirectHarness, timelineId: string): Promise<void> {
  await page.goto(`${harness.origin}${APP_ENTRY_ROUTE}?project=${encodeURIComponent(harness.seed.projectId)}&timeline=${encodeURIComponent(timelineId)}`);
  await expectConnected(page);
  await expect(firstTrackName(page)).toBeVisible();
  await expect(page.locator('.clip-action[data-clip-id="journey-image-clip"]').first()).toBeVisible();
}

/** The right dock's Extensions tab, showing the Recorder. */
async function openRecorder(page: Page): Promise<void> {
  const tab = page.getByRole('tab', { name: 'Extensions' });
  await tab.click();
  const panel = page.locator(PANEL);
  if (!(await panel.isVisible().catch(() => false))) {
    await page.getByRole('button', { name: 'Displayed extension' }).click();
    await page.getByRole('menuitemradio', { name: /Recorder/ }).click();
  }
  await expect(panel).toBeVisible({ timeout: 30_000 });
}

async function openRecordView(page: Page): Promise<void> {
  await openRecorder(page);
  await page.locator('nav[aria-label="Views"]').getByRole('button', { name: 'Record', exact: true }).click();
  await page.waitForSelector(SETUP, { timeout: 30_000 });
}

/** What the browser's database holds: every take on this device, without its bytes. */
async function storedTakes(page: Page): Promise<LocalTake[]> {
  return page.evaluate(
    () =>
      new Promise<LocalTake[]>((resolve, reject) => {
        const open = indexedDB.open('astrid.recorder.takes');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const all = db.transaction('takes').objectStore('takes').getAll();
          all.onsuccess = () => { db.close(); resolve(all.result); };
          all.onerror = () => reject(all.error);
        };
      }),
  );
}

/** One take, from the Record view to the takes list. */
async function recordTake(page: Page, options: { voice: boolean; holdMs?: number }): Promise<void> {
  await openRecordView(page);
  if (options.voice) {
    await page.getByLabel('Voice only', { exact: true }).click();
    await page.getByRole('button', { name: 'Turn on microphone', exact: true }).click();
  } else {
    await page.getByRole('button', { name: 'Turn on camera', exact: true }).click();
    await page.waitForSelector(PREVIEW, { timeout: 30_000 });
  }
  await page.waitForFunction((selector) => document.querySelector(selector)?.textContent?.includes('We can hear you') === true, HEARD, { timeout: 30_000 });
  await page.locator(SETUP).getByRole('button', { name: 'Record', exact: true }).click();
  await page.waitForSelector(STAGE('recording'), { timeout: 30_000 });
  await page.waitForTimeout(options.holdMs ?? 4000);
  await page.locator(LIVE).getByRole('button', { name: 'Stop', exact: true }).click();
  await page.waitForSelector(STAGE('after'), { timeout: 60_000 });
  await page.getByRole('button', { name: 'Done', exact: true }).click();
  await page.waitForSelector(STAGE('setup'), { timeout: 30_000 });
  await page.locator(TAKES).scrollIntoViewIfNeeded();
}

const safe = (id: string) => id.replace(/[^A-Za-z0-9._~-]/g, '-');
const documentIdFor = (takeId: string) => `document:take-${safe(takeId)}`;
const localRow = (page: Page, takeId: string) => page.locator(`li[data-take="${takeId}"]`);
const astridRow = (page: Page, takeId: string) => page.locator(`li[data-take-document="${documentIdFor(takeId)}"]`);

/** A take's row, wherever the panel lists it. */
const rowOf = (page: Page, takeId: string) => page.locator(`li[data-take="${takeId}"], li[data-take-document="${documentIdFor(takeId)}"]`).first();

/** The only take on this device (every journey has a context of its own). */
async function onlyLocalTake(page: Page, j: Journey): Promise<LocalTake> {
  const takes = await storedTakes(page);
  j.check('one take is stored on this device', takes.length === 1, `${takes.length}`);
  const [take] = takes;
  j.check('the take is complete', take?.state === 'complete', `${take?.state} ${take?.partial_reason ?? ''}`);
  j.measure('take length the engine measured (s)', take?.duration_seconds);
  return take;
}

interface Counts { gens: number; docs: number }
async function counts(harness: DirectHarness): Promise<Counts> {
  return { gens: (await runtimeGenerations(harness)).length, docs: (await runtimeTakes(harness)).length };
}

const settledText = async (page: Page, selector: string) => ((await page.locator(selector).first().innerText().catch(() => '')) || '').replace(/\s+/g, ' ').trim();

// ---------------------------------------------------------------------------------------------
// Placing on the timeline

async function trackCount(page: Page): Promise<number> {
  return page.getByRole('textbox', { name: 'Track name' }).count();
}

async function putPlayheadAt(page: Page, seconds: number, fps: number): Promise<number> {
  const clip = await page.locator('.clip-action[data-clip-id="journey-image-clip"]').first().boundingBox();
  if (!clip) throw new Error('the seeded clip has no box to measure the timeline by');
  const time = await clickRulerAndReadTime(page, clip.x + clip.width * (seconds / 5), fps);
  // Settled: the same frame for a moment.
  await expect.poll(async () => (await currentPreviewTime(page)) === time, { timeout: 5_000 }).toBe(true);
  return time;
}

/** Press Add to timeline for one take that is in Astrid, and check what it did. */
async function placeAndUndo(page: Page, harness: DirectHarness, j: Journey, options: { takeId: string; timelineId: string; voice: boolean; shotName: string }): Promise<void> {
  const { takeId, timelineId, voice } = options;
  const documentId = documentIdFor(takeId);
  const taken = (await runtimeTakes(harness)).find((item) => documentIdOf(item) === documentId);
  const take = taken?.content;
  j.check('the take document is in the Runtime', take !== undefined, documentId);
  const length = Number(take?.duration_seconds);

  const before = await headPayload(harness, timelineId);
  const fps = Number(before.payload?.config?.output?.fps ?? 30);
  const frame = 1 / fps;
  const tracksBefore = trackIds(before.payload);
  const clipsBefore = clipsOf(before.payload).length;
  const uiTracksBefore = await trackCount(page);
  j.measure('timeline frame rate', fps);

  const playhead = await putPlayheadAt(page, 2, fps);
  j.measure('playhead before adding (s)', playhead);
  await astridRow(page, takeId).scrollIntoViewIfNeeded();
  await astridRow(page, takeId).getByRole('button', { name: 'Add to timeline', exact: true }).click();
  await expect(page.locator(PLACE_NOTE)).toContainText('Added at the playhead', { timeout: 30_000 });
  j.check('the panel says it was added at the playhead, and that Undo removes it', /Added at the playhead\. Undo removes it\./.test(await settledText(page, PLACE_NOTE)));

  // The editor saves by itself: the Runtime's head moves to the revision with the clip.
  await expect.poll(async () => (await headRevision(harness, timelineId)) !== before.revision, { timeout: 45_000 }).toBe(true);
  const after = await headPayload(harness, timelineId);
  const placed = clipsOf(after.payload).filter((clip) => clip.app?.recorder?.take_id === documentId);
  j.check('exactly one new clip carries this take\'s reference', placed.length === 1 && clipsOf(after.payload).length === clipsBefore + 1, `${placed.length} clip(s) of ${clipsOf(after.payload).length}`);
  const clip = placed[0];
  if (clip) {
    const placedLength = (Number(clip.to) - Number(clip.from)) / (Number(clip.speed) || 1);
    j.measure('placed clip', { at: clip.at, from: clip.from, to: clip.to, track: clip.track, asset: clip.asset });
    j.check('the clip starts at the playhead, to within one frame', Math.abs(Number(clip.at) - playhead) <= frame + 1e-6, `${clip.at} vs playhead ${playhead} (frame ${frame.toFixed(4)})`);
    j.check('the clip is as long as the take, to within one frame', Math.abs(placedLength - length) <= frame + 1e-6, `${placedLength} vs take ${length}`);
    const tracksAfter = trackIds(after.payload);
    const created = tracksAfter.filter((id) => !tracksBefore.includes(id));
    j.measure('tracks the placement created', created);
    const track = (after.payload.config?.tracks ?? []).find((candidate) => candidate.id === clip.track);
    j.check('the clip is on a track of the right kind', track?.kind === (voice ? 'audio' : 'visual'), JSON.stringify(track));

    // Picture and sound: the stored file has them, the clip does not silence them, and the preview draws the picture.
    const asset = after.payload?.registry?.assets?.[clip.asset];
    j.check('the clip names a stored recording', typeof asset?.media_id === 'string', JSON.stringify(asset));
    if (typeof asset?.media_id === 'string') {
      const probed = await probeObject(harness, asset.media_id);
      const kinds = probed.streams.map((stream) => stream.codec_type);
      j.measure('stored recording streams', probed.streams.map((stream) => `${stream.codec_type}:${stream.codec_name}`));
      j.check('the stored recording has sound', kinds.includes('audio'), kinds);
      j.check(voice ? 'a voice-only recording has no picture' : 'the stored recording has a picture', voice ? !kinds.includes('video') : kinds.includes('video'), kinds);
      if (probed.duration !== null) {
        j.check('the stored recording is as long as the take, to within one frame', Math.abs(probed.duration - length) <= frame + 1e-6, `${probed.duration} vs ${length}`);
      }
    }
    j.check('the clip is not silenced', clip.muted !== true && !(typeof clip.volume === 'number' && clip.volume <= 0), JSON.stringify({ muted: clip.muted, volume: clip.volume }));
    await expect(page.locator(`.clip-action[data-clip-id="${clip.id}"]`).first()).toBeVisible({ timeout: 15_000 });
    let withClip: Buffer | null = null;
    if (!voice) {
      const mediaId = String(asset?.media_id ?? '');
      // The preview's own evidence: a clip of the preview says which media it decoded a frame of.
      const decoded = await page.waitForFunction(
        (id) => [...document.querySelectorAll('[data-testid="video-editor-preview-surface"] span[data-preview-decoded-frame="true"]')].some((element) => {
          const src = element.getAttribute('data-preview-media-src') ?? '';
          return src.includes(id) || src.includes(encodeURIComponent(id));
        }),
        mediaId,
        { timeout: 30_000 },
      ).then(() => true, () => false);
      j.check('the preview decoded a frame of this recording', decoded, mediaId);
      withClip = await page.locator('[data-testid="video-editor-preview-surface"] .__remotion-player').first().screenshot({ animations: 'disabled' });
      mkdirSync(OUT, { recursive: true });
      writeFileSync(path.join(OUT, `${options.shotName}--preview-with-clip.png`), withClip);
      written.push(path.relative(REPO_ROOT, path.join(OUT, `${options.shotName}--preview-with-clip.png`)));
    }
    j.check('the editor shows the new track(s)', (await trackCount(page)) === uiTracksBefore + created.length, `${await trackCount(page)} vs ${uiTracksBefore} + ${created.length}`);
    await shot(page, options.shotName, astridRow(page, takeId));

    // One Undo removes the clip, and any track it made.
    await page.getByRole('button', { name: 'Undo', exact: true }).click();
    await expect(page.locator(`.clip-action[data-clip-id="${clip.id}"]`)).toHaveCount(0, { timeout: 15_000 });
    await expect.poll(() => trackCount(page), { timeout: 15_000 }).toBe(uiTracksBefore);
    j.check('one Undo removed the clip and the track(s) it created from the editor', true, `tracks ${uiTracksBefore}`);
    if (withClip !== null) {
      const player = page.locator('[data-testid="video-editor-preview-surface"] .__remotion-player').first();
      let without: Buffer = withClip;
      const deadline = Date.now() + 15_000;
      while (Date.now() < deadline) {
        without = await player.screenshot({ animations: 'disabled' });
        if (!without.equals(withClip)) break;
        await page.waitForTimeout(400);
      }
      mkdirSync(OUT, { recursive: true });
      writeFileSync(path.join(OUT, `${options.shotName}--preview-after-undo.png`), without);
      written.push(path.relative(REPO_ROOT, path.join(OUT, `${options.shotName}--preview-after-undo.png`)));
      j.check('the preview picture with the clip is not the picture without it', !without.equals(withClip), `${withClip.length} bytes with, ${without.length} bytes without`);
    }
    await expect.poll(async () => {
      const now = await headPayload(harness, timelineId);
      return clipsOf(now.payload).filter((candidate) => candidate.app?.recorder?.take_id === documentId).length === 0
        && JSON.stringify(trackIds(now.payload)) === JSON.stringify(tracksBefore)
        && clipsOf(now.payload).length === clipsBefore;
    }, { timeout: 45_000, message: 'the saved timeline is back to what it was before the placement' }).toBe(true);
    j.check('the saved timeline has neither the clip nor the track(s) after one Undo', true);
  }
}

/** After an Undo, the same take added to the timeline again: placed once more, not refused as a reused identity. */
async function placeAgainAfterUndo(page: Page, harness: DirectHarness, j: Journey, options: { takeId: string; timelineId: string }): Promise<void> {
  const { takeId, timelineId } = options;
  const documentId = documentIdFor(takeId);
  const before = await headPayload(harness, timelineId);
  const clipsBefore = clipsOf(before.payload).length;
  await putPlayheadAt(page, 3, Number(before.payload.config?.output?.fps ?? 30));
  await astridRow(page, takeId).scrollIntoViewIfNeeded();
  await astridRow(page, takeId).getByRole('button', { name: 'Add to timeline', exact: true }).click();
  await expect(page.locator(PLACE_NOTE)).toContainText('Added at the playhead', { timeout: 30_000 });
  await expect.poll(async () => (await headRevision(harness, timelineId)) !== before.revision, { timeout: 45_000 }).toBe(true);
  const after = await headPayload(harness, timelineId);
  const placed = clipsOf(after.payload).filter((clip) => clip.app?.recorder?.take_id === documentId);
  j.check('adding the same take again after an Undo placed it once more', placed.length === 1 && clipsOf(after.payload).length === clipsBefore + 1, `${placed.length} clip(s) of ${clipsOf(after.payload).length}`);
  j.check('the editor did not say the timeline changed somewhere else', (await page.getByText('This timeline changed somewhere else').count()) === 0);
  await page.getByRole('button', { name: 'Undo', exact: true }).click();
  await expect.poll(async () => {
    const now = await headPayload(harness, timelineId);
    return clipsOf(now.payload).length === clipsBefore && JSON.stringify(trackIds(now.payload)) === JSON.stringify(trackIds(before.payload));
  }, { timeout: 45_000 }).toBe(true);
  j.check('and one Undo took it off again', true);
}

// ---------------------------------------------------------------------------------------------
// Where the Recorder comes from: banodoco/poms_packs, installed through the Agent's own `packs add`

/**
 * The public pack repository this journey installs from. The workflow checks it out beside the App and names the exact
 * commit in `ASTRID_POMS_REF`, so `packs add --revision` is handed a commit, never a moving ref.
 */
const POMS_CHECKOUT = path.resolve(process.env.ASTRID_POMS_CHECKOUT?.trim() || path.join(REPO_ROOT, '..', 'poms_packs'));
const POMS_REF = process.env.ASTRID_POMS_REF?.trim() || '';
const RECORDER_PACK_ID = 'recorder';
/** The editor panel's own test id: the pack sets it, so finding it in the App's build would mean the build bundles the pack. */
const PANEL_MARKER = 'astrid-recorder-panel';

interface PacksCli { command: string; prefix: string[]; form: string; env: NodeJS.ProcessEnv }

/**
 * The Agent the journey installs through (`ASTRID_PACKS_AGENT`, the Agent environment's `astrid` binary), always against
 * the harness's temporary packs root and a temporary HOME. The verbs are `astrid packs <verb>`; an Agent whose console
 * does not route `packs` falls back to the same verbs as `python -m astrid.core.pack.cli` from that environment, and the
 * case records which form ran.
 */
function packsCli(harness: DirectHarness): PacksCli {
  const agent = process.env.ASTRID_PACKS_AGENT;
  if (!agent) throw new Error('Set ASTRID_PACKS_AGENT to the Agent environment\'s astrid binary');
  mkdirSync(harness.agentHome, { recursive: true });
  // An exact environment: no ASTRID_PACKS_PATH, no real HOME, nothing from the runner beyond PATH, locale and TMPDIR.
  const env: NodeJS.ProcessEnv = { HOME: harness.agentHome, PATH: process.env.PATH ?? '/usr/bin:/bin', LANG: process.env.LANG ?? 'C.UTF-8', TMPDIR: process.env.TMPDIR ?? '/tmp', NO_COLOR: '1' };
  const probe = spawnSync(agent, ['packs', '--help'], { cwd: harness.tmp, env, encoding: 'utf8', timeout: 120_000 });
  if (probe.status === 0 && /\badd\b/.test(probe.stdout) && /\bremove\b/.test(probe.stdout)) return { command: agent, prefix: ['packs'], form: `${agent} packs`, env };
  const python = path.join(path.dirname(agent), 'python');
  return { command: python, prefix: ['-m', 'astrid.core.pack.cli'], form: `${python} -m astrid.core.pack.cli`, env };
}

function runPacks(harness: DirectHarness, cli: PacksCli, args: string[], input = '') {
  const result = spawnSync(cli.command, [...cli.prefix, ...args], { cwd: harness.tmp, env: cli.env, input, encoding: 'utf8', timeout: 300_000 });
  const transcript = `$ ${cli.form} ${args.join(' ')}\nexit ${result.status}\n--- stdout\n${result.stdout}\n--- stderr\n${result.stderr}`;
  test.info().annotations.push({ type: 'packs-cli', description: transcript.slice(0, 4000) });
  return { status: result.status, transcript };
}

/**
 * The release-pinned browser build toolchain the Agent builds the pack's editor panel with (`packs add --toolchain`):
 * exactly the nine fields `astrid.core.pack.cli_manage._TOOLCHAIN_FIELDS` names — this Node, the App's own esbuild
 * 0.27.7, and the App build's shared-module lock with the digest the Agent re-checks before it builds. The lock is what
 * makes the panel's `react-dom` import resolve to the host's own React, so it is never a copy made by hand.
 */
function recorderToolchain(harness: DirectHarness): string {
  const sha256File = (file: string) => createHash('sha256').update(readFileSync(file)).digest('hex');
  const esbuild = path.join(REPO_ROOT, 'node_modules', 'esbuild', 'bin', 'esbuild');
  const esbuildVersion = JSON.parse(readFileSync(path.join(REPO_ROOT, 'node_modules', 'esbuild', 'package.json'), 'utf8')).version as string;
  const sharedModulesLock = path.join(DIST_DIR, 'extension-shared-modules.json');
  if (!existsSync(sharedModulesLock)) throw new Error(`no App shared-module lock at ${sharedModulesLock}: build the App first`);
  const lock = {
    version: 1,
    node_path: process.execPath,
    node_version: process.version.replace(/^v/, ''),
    node_sha256: sha256File(process.execPath),
    esbuild_path: esbuild,
    esbuild_version: esbuildVersion,
    esbuild_sha256: sha256File(esbuild),
    shared_modules_lock: sharedModulesLock,
    shared_modules_lock_sha256: sha256File(sharedModulesLock),
  };
  const file = path.join(harness.tmp, 'recorder-toolchain.json');
  writeFileSync(file, `${JSON.stringify(lock, null, 2)}\n`);
  test.info().annotations.push({ type: 'packs-toolchain', description: JSON.stringify(lock) });
  return file;
}

/** The checkout's own commit, so a run says exactly which pack revision it installed. */
function pomsCommit(): string {
  try {
    return execFileSync('git', ['-C', POMS_CHECKOUT, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
  } catch {
    return 'unknown (not a git checkout)';
  }
}

/** Install the Recorder the way anyone else would: the pack repository, the pack's subpath, and no bundling. */
function installRecorder(harness: DirectHarness) {
  const cli = packsCli(harness);
  test.info().annotations.push({ type: 'packs-agent', description: cli.form });
  test.info().annotations.push({ type: 'poms-source', description: `${POMS_CHECKOUT} @ ${pomsCommit()}${POMS_REF === '' ? ' (no --revision)' : ` --revision ${POMS_REF}`}` });
  return runPacks(harness, cli, [
    'add', POMS_CHECKOUT, '--pack-id', RECORDER_PACK_ID, '--subpath', RECORDER_PACK_ID,
    ...(POMS_REF === '' ? [] : ['--revision', POMS_REF]),
    '--toolchain', recorderToolchain(harness), '--yes',
  ]);
}

let appBundle: string | undefined;

/** Every JavaScript file of the App's own production build, as one string. */
function builtAppBundle(): string {
  if (appBundle !== undefined) return appBundle;
  const assets = path.join(DIST_DIR, 'assets');
  if (!existsSync(assets)) throw new Error(`no production build at ${DIST_DIR} (run npm run build, or npm run test:e2e:direct)`);
  appBundle = readdirSync(assets).filter((name) => name.endsWith('.js')).map((name) => readFileSync(path.join(assets, name), 'utf8')).join('\n');
  return appBundle;
}

/** What the Agent left of the install, as the Runtime reads it. */
function recorderAdmission(harness: DirectHarness): string {
  const build = path.join(harness.packsRoot, RECORDER_PACK_ID, '.build');
  if (!existsSync(path.join(harness.packsRoot, RECORDER_PACK_ID))) return 'pack folder absent';
  if (!existsSync(build)) return 'no .build/ (the transaction built nothing, so the Runtime has nothing to admit)';
  return `.build/: ${readdirSync(build).sort().join(', ')}`;
}

// ---------------------------------------------------------------------------------------------
// The journeys

let mediaTimelineId = '';

test.beforeAll(async ({ harness }) => {
  const media = await harness.seedMedia();
  mediaTimelineId = media.timelineId;
  const created = await harness.runtimeJson('POST', `/v1/projects/${harness.seed.projectId}/documents`, {
    document_id: SCRIPT_ID, kind: SCRIPT_KIND, content: script(harness.seed.projectId),
  });
  if (created.status !== 201 && created.status !== 200) throw new Error(`seed the script: ${created.status} ${JSON.stringify(created.body)}`);
  // The Recorder is not bundled into this build: it is installed from banodoco/poms_packs through the Agent's own
  // `packs add`, into the harness's temporary pack collection, and reaches the page the way any other pack does.
  const installed = installRecorder(harness);
  expect(installed.status, `astrid packs add refused the Recorder from ${POMS_CHECKOUT}\n${installed.transcript}`).toBe(0);
  expect.soft(recorderAdmission(harness), 'the install committed a Runtime admission for the pack\'s editor panel').toMatch(/admission\.json/);
});

function watch(page: Page): string[] {
  const problems: string[] = [];
  page.on('pageerror', (error) => problems.push(`page error: ${error.message}`));
  return problems;
}

test('1. camera take: Add to Astrid once, then Add to timeline, then one Undo', async ({ page, harness }) => {
  test.setTimeout(420_000);
  const problems = watch(page);
  await journey('camera take', page, async (j) => {
    const wire = await Wire.on(page, harness.origin);
    await openEditor(page, harness, mediaTimelineId);
    await openRecorder(page);
    j.check('the App is drawn in its dark theme', await page.evaluate(() => document.documentElement.classList.contains('dark')));
    // The panel on screen is the pack's: the App's own build carries no Recorder panel at all, so this one was
    // installed from the pack repository.
    j.check('this build does not bundle the Recorder, so the panel came from the installed pack', !builtAppBundle().includes(PANEL_MARKER));
    j.check('the installed pack is in the harness\'s own pack collection', existsSync(path.join(harness.packsRoot, RECORDER_PACK_ID, 'pack.yaml')));
    await recordTake(page, { voice: false });
    const take = await onlyLocalTake(page, j);
    const takeId: string = take.id;
    const documentId = documentIdFor(takeId);

    await expect(localRow(page, takeId)).toBeVisible();
    await expect(localRow(page, takeId).getByRole('button', { name: 'Add to Astrid', exact: true })).toBeVisible();
    await shot(page, '1-takes-list-before-adding', localRow(page, takeId));
    const base = await counts(harness);

    // While the recording is being sent: nothing is in the project yet, and the take is still here.
    const sending = wire.hold(isImport);
    await localRow(page, takeId).getByRole('button', { name: 'Add to Astrid', exact: true }).click();
    await sending.arrived;
    const sendingText = await settledText(page, `li[data-take="${takeId}"]`);
    j.check('while sending, the row says the recording is being sent', /Sending the recording/.test(sendingText), sendingText);
    await shot(page, '2-adding-sending-the-recording', localRow(page, takeId));
    const midOne = await counts(harness);
    const requestWhileSending = (await storedTakes(page))[0]?.add_request;
    j.check('while sending, nothing is in the project yet', midOne.gens === base.gens && midOne.docs === base.docs, JSON.stringify({ base, midOne }));
    j.check('while sending, the take is still on this device with its request stored and no import result yet', (await storedTakes(page)).length === 1 && requestWhileSending?.media === null, JSON.stringify(requestWhileSending));
    j.check('the request carries the ids derived from the take', requestWhileSending?.import_id === `recorder-take-${safe(takeId)}` && requestWhileSending?.document_id === documentId, JSON.stringify(requestWhileSending));

    // After the import and before the take document: the recording is in the gallery once, and the copy here is still kept.
    const saving = wire.hold(isTakeCreate);
    sending.release();
    await saving.arrived;
    const savingText = await settledText(page, `li[data-take="${takeId}"]`);
    j.check('while saving the take, the row says so', /Saving the take/.test(savingText), savingText);
    await shot(page, '2b-adding-saving-the-take', localRow(page, takeId));
    const midTwo = await counts(harness);
    const requestWhileSaving = (await storedTakes(page))[0]?.add_request;
    j.check('after the import the gallery holds the recording once and there is no take document yet', midTwo.gens === base.gens + 1 && midTwo.docs === base.docs, JSON.stringify({ base, midTwo }));
    j.check('the local copy is not cleared before the take document exists', (await storedTakes(page)).length === 1 && typeof requestWhileSaving?.media?.generation_id === 'string', JSON.stringify(requestWhileSaving?.media));
    saving.release();

    await expect(astridRow(page, takeId)).toBeVisible({ timeout: 45_000 });
    await expect(localRow(page, takeId)).toHaveCount(0, { timeout: 30_000 });
    await shot(page, '3-takes-list-after-adding', astridRow(page, takeId));
    const done = await counts(harness);
    j.check('exactly one gallery item and one take document were made', done.gens === base.gens + 1 && done.docs === base.docs + 1, JSON.stringify({ base, done }));
    const stored = (await runtimeTakes(harness)).find((item) => documentIdOf(item) === documentId);
    j.check('the take document is under the id derived from the local take', stored !== undefined, documentId);
    const generationId = stored?.content?.generation?.id;
    j.check('the take document names the one gallery item it was imported as', (await runtimeGenerations(harness)).filter((item) => String(item.generation_id ?? item.id) === generationId).length === 1, String(generationId));
    j.check('the local copy is cleared afterwards', (await storedTakes(page)).length === 0);
    j.check('the row says In Astrid', /In Astrid/.test(await settledText(page, `li[data-take-document="${documentId}"]`)));

    // A reload: the take shows once, as In Astrid.
    await page.reload();
    await expectConnected(page);
    await expect(page.locator('.clip-action[data-clip-id="journey-image-clip"]').first()).toBeVisible();
    await openRecordView(page);
    await page.locator(TAKES).scrollIntoViewIfNeeded();
    await expect(astridRow(page, takeId)).toHaveCount(1, { timeout: 30_000 });
    await expect(localRow(page, takeId)).toHaveCount(0);
    j.check('after a reload the take shows once, as In Astrid', (await astridRow(page, takeId).count()) === 1 && /In Astrid/.test(await settledText(page, `li[data-take-document="${documentId}"]`)) && (await localRow(page, takeId).count()) === 0);
    j.check('after a reload nothing is left on this device', (await storedTakes(page)).length === 0);
    await shot(page, '3b-takes-list-after-reload', astridRow(page, takeId));

    await placeAndUndo(page, harness, j, { takeId, timelineId: mediaTimelineId, voice: false, shotName: '4-after-placing-camera-take' });
    await placeAgainAfterUndo(page, harness, j, { takeId, timelineId: mediaTimelineId });
    void wire;
  }, problems);
});

test('2. voice-only take: Add to Astrid once, then Add to timeline, then one Undo', async ({ page, harness }) => {
  test.setTimeout(420_000);
  const problems = watch(page);
  await journey('voice-only take', page, async (j) => {
    await openEditor(page, harness, mediaTimelineId);
    await recordTake(page, { voice: true });
    const take = await onlyLocalTake(page, j);
    j.check('it is a voice take', take?.capture === 'voice', take?.capture);
    const takeId: string = take.id;
    const documentId = documentIdFor(takeId);
    await shot(page, 'voice-1-takes-list-before-adding', localRow(page, takeId));
    const base = await counts(harness);

    await localRow(page, takeId).getByRole('button', { name: 'Add to Astrid', exact: true }).click();
    await expect(astridRow(page, takeId)).toBeVisible({ timeout: 45_000 });
    await expect(localRow(page, takeId)).toHaveCount(0, { timeout: 30_000 });
    const done = await counts(harness);
    j.check('exactly one gallery item and one take document were made', done.gens === base.gens + 1 && done.docs === base.docs + 1, JSON.stringify({ base, done }));
    const stored = (await runtimeTakes(harness)).find((item) => documentIdOf(item) === documentId);
    j.check('the take document says voice, and has the engine\'s length', stored?.content?.capture === 'voice' && Math.abs(Number(stored?.content?.duration_seconds) - Number(take.duration_seconds)) < 0.01, JSON.stringify({ capture: stored?.content?.capture, length: stored?.content?.duration_seconds, local: take.duration_seconds }));
    j.check('the local copy is cleared afterwards', (await storedTakes(page)).length === 0);
    await shot(page, 'voice-3-takes-list-after-adding', astridRow(page, takeId));

    await page.reload();
    await expectConnected(page);
    await expect(page.locator('.clip-action[data-clip-id="journey-image-clip"]').first()).toBeVisible();
    await openRecordView(page);
    await page.locator(TAKES).scrollIntoViewIfNeeded();
    await expect(astridRow(page, takeId)).toHaveCount(1, { timeout: 30_000 });
    j.check('after a reload the take shows once, as In Astrid', (await astridRow(page, takeId).count()) === 1 && /In Astrid/.test(await settledText(page, `li[data-take-document="${documentId}"]`)) && (await localRow(page, takeId).count()) === 0);

    await placeAndUndo(page, harness, j, { takeId, timelineId: mediaTimelineId, voice: true, shotName: 'voice-4-after-placing' });
  }, problems);
});

/** A take recorded and left on this device, ready to add. */
async function recordedTake(page: Page, harness: DirectHarness, j: Journey): Promise<{ takeId: string; documentId: string }> {
  await openEditor(page, harness, mediaTimelineId);
  await recordTake(page, { voice: false, holdMs: 3000 });
  const take = await onlyLocalTake(page, j);
  return { takeId: take.id, documentId: documentIdFor(take.id) };
}

test('3. the answer to the import is lost, then Try again: still one of each', async ({ page, harness }) => {
  test.setTimeout(420_000);
  const problems = watch(page);
  await journey('lost answer to the import', page, async (j) => {
    const wire = await Wire.on(page, harness.origin);
    const { takeId, documentId } = await recordedTake(page, harness, j);
    const base = await counts(harness);
    const lost = wire.drop(isImport);
    await localRow(page, takeId).getByRole('button', { name: 'Add to Astrid', exact: true }).click();
    await expect(localRow(page, takeId).locator(ADD_PROBLEM)).toBeVisible({ timeout: 60_000 });
    const said = await settledText(page, `li[data-take="${takeId}"] ${ADD_PROBLEM}`);
    j.measure('what the panel said when the answer was lost', said);
    j.measure('answers dropped', lost.count());
    j.check('the Runtime did receive the import (its answer was dropped)', lost.count() >= 1, lost.count());
    j.check('the panel says in words what happened, and that the take is still here', /Astrid did not take the recording/.test(said) && /still on this device/.test(said) && /try again/i.test(said), said);
    j.check('the take is still on this device, and the button reads Try again', (await storedTakes(page)).length === 1 && (await localRow(page, takeId).getByRole('button', { name: 'Try again', exact: true }).count()) === 1);
    await shot(page, '5-refusal-answer-lost-before-retry', rowOf(page, takeId));
    const stalled = await counts(harness);
    j.check('the Runtime holds the recording once even though the page never heard', stalled.gens === base.gens + 1 && stalled.docs === base.docs, JSON.stringify({ base, stalled }));

    lost.stop();
    await localRow(page, takeId).getByRole('button', { name: 'Try again', exact: true }).click();
    await expect(astridRow(page, takeId)).toBeVisible({ timeout: 60_000 });
    await expect(localRow(page, takeId)).toHaveCount(0, { timeout: 30_000 });
    const done = await counts(harness);
    j.check('after the retry there is still exactly one gallery item and one take document', done.gens === base.gens + 1 && done.docs === base.docs + 1, JSON.stringify({ base, done }));
    j.check('the local copy is cleared only after it was in Astrid', (await storedTakes(page)).length === 0);
    const stored = (await runtimeTakes(harness)).filter((item) => documentIdOf(item) === documentId);
    j.check('one take document under the derived id', stored.length === 1, stored.length);
    await shot(page, '5b-after-retry-answer-lost', astridRow(page, takeId));
  }, problems);
});

test('4. the answer to the take document is lost, then Try again: still one of each', async ({ page, harness }) => {
  test.setTimeout(420_000);
  const problems = watch(page);
  await journey('lost answer to the take document', page, async (j) => {
    const wire = await Wire.on(page, harness.origin);
    const { takeId, documentId } = await recordedTake(page, harness, j);
    const base = await counts(harness);
    const lost = wire.drop(isTakeCreate);
    await localRow(page, takeId).getByRole('button', { name: 'Add to Astrid', exact: true }).click();
    const problemAt = `li[data-take="${takeId}"] ${ADD_PROBLEM}, li[data-take-document="${documentId}"] ${ADD_PROBLEM}`;
    await expect(page.locator(problemAt).first()).toBeVisible({ timeout: 60_000 });
    const said = await settledText(page, problemAt);
    j.measure('what the panel said when the answer was lost', said);
    j.measure('answers dropped', lost.count());
    j.check('the Runtime did receive the take document (its answer was dropped)', lost.count() >= 1, lost.count());
    j.check('the panel says in words what happened, and that the take is still here', /did not answer while saving the take/.test(said) && /still on this device/.test(said), said);
    j.check('the take is still on this device', (await storedTakes(page)).length === 1);
    const stalled = await counts(harness);
    j.check('the Runtime holds the recording once and the take document once', stalled.gens === base.gens + 1 && stalled.docs === base.docs + 1, JSON.stringify({ base, stalled }));
    await shot(page, '5c-refusal-take-document-answer-lost', rowOf(page, takeId));

    lost.stop();
    // The take document is in Astrid by now, so the take is listed there once, and the button to finish is on that row.
    await page.locator(`li[data-take="${takeId}"], li[data-take-document="${documentId}"]`).getByRole('button', { name: 'Try again', exact: true }).first().click();
    await expect(astridRow(page, takeId)).toBeVisible({ timeout: 60_000 });
    await expect(localRow(page, takeId)).toHaveCount(0, { timeout: 30_000 });
    const done = await counts(harness);
    j.check('after the retry there is still exactly one gallery item and one take document', done.gens === base.gens + 1 && done.docs === base.docs + 1, JSON.stringify({ base, done }));
    await expect.poll(async () => (await storedTakes(page)).length, { timeout: 30_000 }).toBe(0);
    j.check('the local copy is cleared only after it was in Astrid', true);
    j.check('one take document under the derived id', (await runtimeTakes(harness)).filter((item) => documentIdOf(item) === documentId).length === 1);
    j.check('the take shows once, as In Astrid', (await astridRow(page, takeId).count()) === 1 && (await localRow(page, takeId).count()) === 0);
    await shot(page, '5e-after-retry-take-document-answer-lost', astridRow(page, takeId));
  }, problems);
});

test('5. two tabs press Add on the same take: still one of each', async ({ page, context, harness }) => {
  test.setTimeout(420_000);
  const problems = watch(page);
  await journey('two tabs', page, async (j) => {
    const wire = await Wire.on(page, harness.origin);
    const { takeId, documentId } = await recordedTake(page, harness, j);
    const base = await counts(harness);

    const other = await context.newPage();
    watch(other);
    await openEditor(other, harness, mediaTimelineId);
    await openRecordView(other);
    await other.locator(TAKES).scrollIntoViewIfNeeded();
    await expect(localRow(other, takeId)).toBeVisible({ timeout: 30_000 });

    // The first tab is partway through when the second presses Add.
    const sending = wire.hold(isImport);
    await localRow(page, takeId).getByRole('button', { name: 'Add to Astrid', exact: true }).click();
    await sending.arrived;
    await localRow(other, takeId).getByRole('button', { name: 'Add to Astrid', exact: true }).click();
    await expect(localRow(other, takeId).locator(ADD_PROBLEM)).toBeVisible({ timeout: 30_000 });
    const said = await settledText(other, `li[data-take="${takeId}"] ${ADD_PROBLEM}`);
    j.measure('what the second tab said', said);
    j.check('the second tab says the take is being added in another tab', /being added in another tab/.test(said), said);
    await shot(other, '6-two-tabs-second-tab-while-first-is-adding', localRow(other, takeId));
    const midway = await counts(harness);
    j.check('while the first tab is partway, the second made nothing', midway.gens === base.gens && midway.docs === base.docs, JSON.stringify({ base, midway }));
    sending.release();
    await expect(astridRow(page, takeId)).toBeVisible({ timeout: 60_000 });
    await expect(localRow(page, takeId)).toHaveCount(0, { timeout: 30_000 });

    // The second tab pressing again, now that the first has finished, finds the take in Astrid and makes nothing more.
    await other.reload();
    await expectConnected(other);
    await openRecordView(other);
    await other.locator(TAKES).scrollIntoViewIfNeeded();
    await expect(astridRow(other, takeId)).toHaveCount(1, { timeout: 30_000 });
    const done = await counts(harness);
    j.check('exactly one gallery item and one take document', done.gens === base.gens + 1 && done.docs === base.docs + 1, JSON.stringify({ base, done }));
    j.check('one take document under the derived id', (await runtimeTakes(harness)).filter((item) => documentIdOf(item) === documentId).length === 1);
    j.check('both tabs show the take once, as In Astrid, and nothing on this device', (await astridRow(page, takeId).count()) === 1 && (await astridRow(other, takeId).count()) === 1 && (await storedTakes(other)).length === 0);
    await other.close();
  }, problems);
});

test('6. two tabs press Add at the same moment: still one of each', async ({ page, context, harness }) => {
  test.setTimeout(420_000);
  const problems = watch(page);
  await journey('two tabs at once', page, async (j) => {
    const { takeId, documentId } = await recordedTake(page, harness, j);
    const base = await counts(harness);
    const other = await context.newPage();
    watch(other);
    await openEditor(other, harness, mediaTimelineId);
    await openRecordView(other);
    await other.locator(TAKES).scrollIntoViewIfNeeded();
    await expect(localRow(other, takeId)).toBeVisible({ timeout: 30_000 });
    const first = localRow(page, takeId).getByRole('button', { name: 'Add to Astrid', exact: true });
    const second = localRow(other, takeId).getByRole('button', { name: 'Add to Astrid', exact: true });
    await Promise.all([first.click(), second.click()]);
    await expect.poll(async () => (await runtimeTakes(harness)).filter((item) => documentIdOf(item) === documentId).length, { timeout: 60_000 }).toBe(1);
    await expect.poll(async () => (await storedTakes(page)).length, { timeout: 60_000 }).toBe(0);
    await page.reload();
    await other.reload();
    await Promise.all([expectConnected(page), expectConnected(other)]);
    await openRecordView(page);
    await openRecordView(other);
    await expect(astridRow(page, takeId)).toHaveCount(1, { timeout: 30_000 });
    await expect(astridRow(other, takeId)).toHaveCount(1, { timeout: 30_000 });
    const done = await counts(harness);
    j.check('exactly one gallery item and one take document', done.gens === base.gens + 1 && done.docs === base.docs + 1, JSON.stringify({ base, done }));
    j.check('one take document under the derived id', (await runtimeTakes(harness)).filter((item) => documentIdOf(item) === documentId).length === 1);
    j.check('both tabs show the take once, as In Astrid', (await astridRow(page, takeId).count()) === 1 && (await astridRow(other, takeId).count()) === 1);
    await other.close();
  }, problems);
});

test('7. Astrid already holds something else under the take\'s name: refused, nothing sent, take kept', async ({ page, harness }) => {
  test.setTimeout(300_000);
  const problems = watch(page);
  await journey('refusal', page, async (j) => {
    const { takeId, documentId } = await recordedTake(page, harness, j);
    // Something that is not a take, under the id this take would be stored as.
    const squatter = await harness.runtimeJson('POST', `/v1/projects/${harness.seed.projectId}/documents`, { document_id: documentId, kind: TAKE_KIND, content: { not: 'a take' } });
    j.check('the Runtime accepted the other document', squatter.status === 201 || squatter.status === 200, squatter.status);
    const base = await counts(harness);
    await localRow(page, takeId).scrollIntoViewIfNeeded();
    await localRow(page, takeId).getByRole('button', { name: 'Add to Astrid', exact: true }).click();
    await expect(localRow(page, takeId).locator(ADD_PROBLEM)).toBeVisible({ timeout: 45_000 });
    const said = await settledText(page, `li[data-take="${takeId}"] ${ADD_PROBLEM}`);
    j.measure('the refusal', said);
    j.check('the panel refuses in words, says nothing was sent, and that the take is still on this device', /nothing was sent/i.test(said) && /still on this device/.test(said), said);
    const after = await counts(harness);
    j.check('no recording was added to the gallery and no second document was made', after.gens === base.gens && after.docs === base.docs, JSON.stringify({ base, after }));
    j.check('the take is still on this device, playable', (await storedTakes(page)).length === 1 && (await localRow(page, takeId).getByRole('button', { name: 'Play', exact: true }).count()) === 1);
    await shot(page, '5d-refusal-astrid-holds-something-else', localRow(page, takeId));
  }, problems);
});
