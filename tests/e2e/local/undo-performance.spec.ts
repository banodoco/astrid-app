/**
 * US-PH / US-P: the installed three-product stack, real native history, and
 * actual keyboard events. The paint endpoint is the first animation frame
 * with the expected visible clip geometry, not an ACK or a state/store write.
 * All time values are browser-clock milliseconds. No 100 ms gate here.
 */
import { expect, type Page, type Route } from '@playwright/test';
import { cpus, platform, release, totalmem } from 'node:os';
import { APP_ENTRY_ROUTE, commandOutboxes, expectConnected, test } from './support/app.ts';
import { percentile } from './support/measure.ts';
import { revisionSet } from './support/astrid.ts';

const CEILING = 90_000;
const STALLED_OBSERVATION = 5_000; // observation ceiling, not the US-P speed gate
type Kind = 'Undo' | 'Redo';
type Probe = { key: Kind; expected: number; started: number | null; frame: number | null;
  historyRequests: number | null; historyPendingAtKeydown: number | null;
  initial: number | null; closed: boolean };
type Post = { request: any; status: number; accepted: any };
type BrowserProbe = { probes: Probe[]; reads: { started: number; ended: number | null }[];
  position: () => number | null };

async function installObserver(page: Page, timelineId: string) {
  await page.addInitScript(({ timelineId }) => {
    const probes: Probe[] = [];
    const reads: BrowserProbe['reads'] = [];
    const original = window.fetch.bind(window);
    window.fetch = (...args) => {
      const [input, init] = args;
      const method = init?.method ?? (input instanceof Request ? input.method : 'GET');
      const url = new URL(input instanceof Request ? input.url : String(input), location.href);
      if (method.toUpperCase() !== 'GET' || !url.pathname.endsWith('/timelines/' + timelineId + '/commits')) {
        return original(...args);
      }
      const entry = { started: performance.now(), ended: null as number | null };
      reads.push(entry);
      const pending = original(...args);
      void pending.then(() => { entry.ended = performance.now(); }, () => { entry.ended = performance.now(); });
      return pending;
    };
    const rect = (id: string) => {
      const el = document.querySelector<HTMLElement>('.clip-action[data-clip-id="' + id + '"][data-row-id="overlay"]');
      if (!el || el.getClientRects().length === 0 || getComputedStyle(el).visibility !== 'visible') return null;
      const r = el.getBoundingClientRect();
      return r.width > 0 && r.height > 0 && r.right > 0 && r.left < innerWidth
        && r.bottom > 0 && r.top < innerHeight ? r : null;
    };
    const position = () => {
      const clip = rect('parent-000'), a = rect('parent-001'), b = rect('parent-002');
      if (!clip || !a || !b || b.left - a.left < 6) return null;
      return 2 + (clip.left - a.left) * 3 / (b.left - a.left);
    };
    (window as any).__usP = { probes, reads, position };
    document.addEventListener('keydown', (event) => {
      if (!event.isTrusted || !(event.ctrlKey || event.metaKey)) return;
      const key = event.key.toLowerCase();
      const kind = key === 'z' ? (event.shiftKey ? 'Redo' : 'Undo') : key === 'y' ? 'Redo' : null;
      if (!kind) return;
      const probe = probes.find(item => item.started === null && !item.closed);
      if (!probe || probe.key !== kind) return;
      probe.started = performance.now();
      probe.historyPendingAtKeydown = reads.filter(r => r.ended === null).length;
      const initial = probe.initial = position();
      // Require a genuine visible transition; a pre-existing correct state
      // must not be reported as a successful response to this key.
      const observe = () => {
        if (probe.closed || probe.frame !== null) return;
        const actual = position();
        if (initial !== null && Math.abs(initial - probe.expected) > 0.25
          && actual !== null && Math.abs(actual - probe.expected) < 0.15) {
          probe.frame = performance.now();
          probe.historyRequests = reads.filter(r => r.started >= probe.started! && r.started <= probe.frame!).length;
        } else requestAnimationFrame(observe);
      };
      requestAnimationFrame(observe);
    }, { capture: true });
  }, { timelineId });
}
async function position(page: Page) {
  return page.evaluate(() => ((window as any).__usP as BrowserProbe).position());
}
async function visibleAt(page: Page, at: number) {
  await expect.poll(async () => {
    const value = await position(page);
    return value !== null && Math.abs(value - at) < 0.15;
  }, { timeout: CEILING, message: 'visible parent-000 at ' + at }).toBe(true);
}
async function armAndPress(page: Page, kind: Kind, expected: number) {
  const index = await page.evaluate(({ kind, expected }) => {
    const probe = (window as any).__usP as BrowserProbe;
    return probe.probes.push({ key: kind, expected, started: null, frame: null,
      historyRequests: null, historyPendingAtKeydown: null, initial: null, closed: false }) - 1;
  }, { kind, expected });
  await page.keyboard.press(kind === 'Undo' ? 'Control+z' : 'Control+Shift+z');
  return index;
}
async function observed(page: Page, index: number, timeout: number): Promise<Probe> {
  try {
    await page.waitForFunction(i => ((window as any).__usP as BrowserProbe).probes[i].frame !== null,
      index, { timeout, polling: 'raf' });
  } catch (error) {
    if (!(error instanceof Error) || error.name !== 'TimeoutError') throw error;
  }
  return page.evaluate(i => {
    const { probes, reads } = (window as any).__usP as BrowserProbe;
    const probe = probes[i];
    probe.closed = true;
    if (probe.started !== null && probe.frame === null) {
      probe.historyRequests = reads.filter(r => r.started >= probe.started!).length;
    }
    return probe;
  }, index);
}
function reportProbe(probe: Probe, soft = false) {
  const assertion = soft ? expect.soft : expect;
  assertion(probe.started, probe.key + ' trusted keydown observed').not.toBeNull();
  assertion(probe.frame, probe.key + ' first correct visible frame').not.toBeNull();
  assertion(probe.historyRequests, probe.key + ' history requests before frame').toBe(0);
  assertion(probe.historyPendingAtKeydown, probe.key + ' pending history requests at keydown').toBe(0);
  return probe.frame === null || probe.started === null ? null : probe.frame - probe.started;
}
function acceptedAt(post: Post) {
  return post.accepted?.data?.canonical_document?.parent_revision?.payload?.clips
    ?.find((clip: any) => clip.id === 'parent-000')?.at;
}
function checkPost(post: Post, at: number, previous: string, target: string) {
  expect(post.status).toBe(200);
  expect(post.accepted.data.status).toBe('accepted');
  expect(post.request.base_publication_id).toBe(previous);
  expect(post.accepted.data.previous_publication_id).toBe(previous);
  expect(post.request.commands).toHaveLength(1);
  expect(post.request.commands[0].op).toBe('timeline.inverse');
  expect(post.request.commands[0].args.publications[0], 'inverse targets the top of the independent history stack').toBe(target);
  expect(acceptedAt(post)).toBe(at);
  return post.accepted.receipt.receipt_id as string;
}

test('US-PH: 616 clips, 300 publications, 20 warm keys and stalled inverse ordering', async ({ page, harness }, testInfo) => {
  test.setTimeout(60 * 60_000);
  const seed = await test.step('load the Agent document and commit 300-entry history', () => harness.seedUndoPerformance());
  const routePath = '/v1/projects/' + seed.projectId + '/timelines/' + seed.timelineId;
  const match = (url: URL) => url.pathname.endsWith(routePath + '/commit');
  await installObserver(page, seed.timelineId);
  await page.goto(harness.origin + APP_ENTRY_ROUTE + '?project=' + encodeURIComponent(seed.projectId)
    + '&timeline=' + encodeURIComponent(seed.timelineId));
  await expectConnected(page);
  await expect.poll(() => new URL(page.url()).searchParams.get('timeline'), { timeout: CEILING }).toBe(seed.timelineId);
  const probeClip = page.locator('.clip-action[data-clip-id="parent-000"][data-row-id="overlay"]').first();
  await expect(probeClip).toBeVisible({ timeout: CEILING });
  // The timeline must actually display distinguishable positions. Zoom in
  // through the production control, rather than moving or scaling test DOM.
  for (let i = 0; i < 20 && await position(page) === null; i++) {
    await page.getByRole('button', { name: 'Zoom in timeline', exact: true }).click();
  }
  await visibleAt(page, seed.at);
  await probeClip.click();
  const settled = async () => {
    await expect.poll(async () => {
      const rows = await commandOutboxes(page, seed.timelineId);
      return rows.length > 0 && rows.every(row => !row.pending && !row.intents.length);
    }, { timeout: CEILING }).toBe(true);
    await expect.poll(() => page.evaluate(() =>
      ((window as any).__usP as BrowserProbe).reads.every(r => r.ended !== null)), { timeout: CEILING }).toBe(true);
  };
  await settled();
  let head = seed.head.publicationId;
  let at = seed.at;
  const undoStack = seed.edits.map(edit => edit.publicationId);
  const redoStack: string[] = [];
  function recordInverse(post: Post, kind: Kind, expected: number) {
    const from = kind === 'Undo' ? undoStack : redoStack;
    const to = kind === 'Undo' ? redoStack : undoStack;
    const target = from.at(-1);
    expect(target, 'independent ' + kind + ' stack is not empty').toBeTruthy();
    head = checkPost(post, expected, head, target!);
    from.pop();
    to.push(head);
    at = acceptedAt(post);
  }
  const previous = seed.edits.at(-2)!.at;
  const older = seed.edits.at(-3)!.at;
  const samples: (number | null)[] = [];
  const ordering: { name: string; observations: Probe[]; accepted: (number | undefined)[] }[] = [];
  const posts: Post[] = [];
  let gate: { release: () => void; waiting: Promise<void>; held: boolean } | null = null;
  const handler = async (route: Route) => {
    if (route.request().method() !== 'POST') { await route.continue(); return; }
    const request = route.request().postDataJSON();
    const hold = gate;
    const response = await route.fetch({ maxRetries: 0, timeout: CEILING });
    const post = { request, status: response.status(), accepted: await response.json().catch(() => null) };
    posts.push(post);
    if (hold && !hold.held) {
      hold.held = true; // Runtime accepted, response not yet delivered to App
      await hold.waiting;
    }
    await route.fulfill({ response });
  };
  await page.route(match, handler);
  async function ordinary(kind: Kind, next: number, sample: boolean) {
    await settled();
    await expect(page.getByRole('button', { name: kind, exact: true })).toBeEnabled({ timeout: CEILING });
    await visibleAt(page, at);
    const count = posts.length;
    const index = await armAndPress(page, kind, next);
    const observation = await observed(page, index, CEILING);
    await expect.poll(() => posts.length, { timeout: CEILING }).toBe(count + 1);
    recordInverse(posts[count], kind, next);
    if (sample) {
      const value = reportProbe(observation, true);
      samples.push(value);
      console.log(JSON.stringify({ usPWarmSample: samples.length, ...observation, milliseconds: value }));
    }
    await visibleAt(page, next);
    await settled();
  }
  async function pair(name: string, first: Kind, second: Kind, firstAt: number, secondAt: number) {
    await settled();
    await expect(page.getByRole('button', { name: first, exact: true })).toBeEnabled({ timeout: CEILING });
    const count = posts.length;
    let release!: () => void;
    const waiting = new Promise<void>(resolve => { release = resolve; });
    const held = { release, waiting, held: false };
    gate = held;
    let a!: Probe, b!: Probe;
    try {
      const i = await armAndPress(page, first, firstAt);
      await expect.poll(() => held.held, { timeout: CEILING }).toBe(true);
      a = await observed(page, i, STALLED_OBSERVATION);
      // The second trusted key is dispatched while the first *response*
      // remains held, even if the current product did not paint the first.
      const j = await armAndPress(page, second, secondAt);
      b = await observed(page, j, STALLED_OBSERVATION);
      expect(held.held).toBe(true);
      reportProbe(a, true);
      reportProbe(b, true);
      if (a.frame !== null && b.frame !== null) expect.soft(b.frame).toBeGreaterThan(a.frame);
    } finally {
      gate = null;
      held.release();
    }
    try {
      await expect.poll(() => posts.length, { timeout: 30_000 }).toBe(count + 2);
    } catch {
      expect.soft(posts.length, name + ' two committed inverses').toBe(count + 2);
    }
    await settled();
    const actual = posts.slice(count);
    ordering.push({ name, observations: [a, b], accepted: actual.map(acceptedAt) });
    console.log(JSON.stringify({ usPOrdering: ordering.at(-1) }));
    expect.soft(actual.map(acceptedAt), name + ' accepted positions in order').toEqual([firstAt, secondAt]);
    if (actual.length) recordInverse(actual[0], first, firstAt);
    if (actual.length === 2) {
      // A refused second command must fail this case, not prevent exercising
      // the other held-ACK ordering case on a restored setup.
      expect.soft(actual[1].status, name + ' second inverse accepted').toBe(200);
      if (actual[1].status === 200) recordInverse(actual[1], second, secondAt);
    }
    const current = await harness.runtimeJson('GET', routePath + '/commits?limit=1');
    expect(current.status).toBe(200);
    expect(current.body.head.publication_id).toBe(head);
    await visibleAt(page, at);
    expect.soft(at, name + ' eventual target after release').toBe(secondAt);
  }
  try {
    await test.step('20 warm keyboard presses; print every sample and p95', async () => {
      for (let i = 0; i < 20; i++) await ordinary(i % 2 === 0 ? 'Undo' : 'Redo', i % 2 === 0 ? previous : seed.at, true);
      expect(samples).toHaveLength(20);
      const finite = samples.filter((value): value is number => value !== null && Number.isFinite(value));
      expect.soft(finite).toHaveLength(20);
      console.log(JSON.stringify({ usPWarm: { rawMs: samples, p95Ms: finite.length === 20 ? percentile(finite, 95) : null,
        machine: { platform: platform(), release: release(), cpus: cpus().length, cpu: cpus()[0]?.model, memory: totalmem() },
        builds: revisionSet() } }));
    });
    await test.step('ordered double Undo and double Redo while first acknowledgement stalled', async () => {
      await pair('double Undo', 'Undo', 'Undo', previous, older);
      // Repair only the setup for the next independent case if the previous
      // assertion failed. This settled press is never counted as the held key.
      if (at === previous) await ordinary('Undo', older, false);
      await pair('double Redo', 'Redo', 'Redo', previous, seed.at);
      if (at === previous) await ordinary('Redo', seed.at, false);
    });
    await test.step('Undo then Redo while Undo acknowledgement stalled', async () => {
      await pair('Undo then Redo', 'Undo', 'Redo', previous, seed.at);
    });
  } finally {
    (gate as { release: () => void } | null)?.release();
    await page.unroute(match, handler);
    await testInfo.attach('us-p-harness.json', { contentType: 'application/json',
      body: JSON.stringify({ rawMs: samples, p95Ms: samples.length === 20 && samples.every(x => x !== null)
        ? percentile(samples as number[], 95) : null, ordering, builds: revisionSet() }, null, 2) });
  }
});
