/**
 * Plan 75 FS-1 capture: the editor's own save for a one-clip timeline at 3 and 300 history entries.
 *
 * The direct harness (tasks/2026-10-16-plan-a-same-machine-direct.md) runs the production build against a real Runtime
 * on the same machine, so the App's autosave really crosses the door. For each depth the capture authors the seeded
 * timeline as one media clip holding exactly `depth` accepted commits, opens the editor, makes one edit, and reads both
 * halves of the measurement from the same run:
 *   - the page's `astrid.save.*` marks, each phase with its serialized document/reply/browser-write sizes; and
 *   - the Runtime's own `runtime.timeline_commit.timing` records for that commit.
 * One baseline row per depth is appended to `test-results/fs1-baseline.json` (override with ASTRID_FS1_CAPTURE_OUT) and
 * attached to the test as an `fs1-baseline` annotation.
 *
 * Not part of `npm test`. Run: npm run test:e2e:save-latency
 */
// throwaway re-pin run: proof/75/fs1-capture-pins-v2 (release-19-lead 2026-12-22T1148Z, step 2) — this line exists only to match direct-journey.yml's paths: trigger.
import { expect, type Page } from '@playwright/test';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { editFirstTrackName, expectConnected, openApp, openSeededTimeline, test } from './support/app.ts';
import { skipWhen } from '../support/declaredSkip.ts';

/** The depths the plan fixes: a near-empty timeline, and the plan's worst case. */
const DEPTHS = [3, 300] as const;

test.describe.configure({ mode: 'serial' });
test.beforeEach(() => { skipWhen('direct-journey-harness'); });

interface SaveMark {
  name: string;
  startTime: number;
  detail?: { correlation?: number; phase?: string; sizes?: Record<string, number> };
}

interface SavePhase { phase: string | undefined; ms: number; sizes: Record<string, number> | null }

/** The page's `astrid.save.*` marks, exactly as the installed harness recorded them. */
async function saveMarks(page: Page): Promise<SaveMark[]> {
  return page.evaluate(() => performance.getEntriesByType('mark')
    .filter((entry) => entry.name.startsWith('astrid.save.'))
    .map((entry) => ({ name: entry.name, startTime: entry.startTime, detail: (entry as PerformanceMark).detail })));
}

/** Waits until one more save than `seen` has completed (its `saved-badge` mark recorded) and returns the mark list. */
async function waitForCompletedSave(page: Page, seen: number): Promise<SaveMark[]> {
  let marks: SaveMark[] = [];
  await expect.poll(async () => {
    marks = await saveMarks(page);
    return marks.length > seen && marks.at(-1)?.name.endsWith('.saved-badge') === true;
  }, { message: 'the editor must complete one save', timeout: 60_000 }).toBe(true);
  return marks;
}

/** The newest save's phases, each with its offset (ms) from the save's `gesture-end` and its observed sizes. */
function newestSave(marks: SaveMark[]): { correlation: string | undefined; phases: SavePhase[] } {
  const correlation = marks.at(-1)?.name.match(/^astrid\.save\.(\d+)\./)?.[1];
  const own = marks.filter((mark) => mark.name.startsWith(`astrid.save.${correlation}.`));
  const start = own.find((mark) => mark.name.endsWith('.gesture-end'))?.startTime ?? own[0]?.startTime ?? 0;
  return {
    correlation,
    phases: own.map((mark) => ({
      phase: mark.name.split('.').at(-1),
      ms: Math.round((mark.startTime - start) * 1000) / 1000,
      sizes: mark.detail?.sizes ?? null,
    })),
  };
}

function writeBaseline(row: Record<string, unknown>): void {
  const file = process.env.ASTRID_FS1_CAPTURE_OUT ?? path.join('test-results', 'fs1-baseline.json');
  mkdirSync(path.dirname(file), { recursive: true });
  const existing: unknown[] = (() => { try { return JSON.parse(readFileSync(file, 'utf8')); } catch { return []; } })();
  existing.push(row);
  writeFileSync(file, `${JSON.stringify(existing, null, 2)}\n`);
}

for (const depth of DEPTHS) {
  test(`one-clip save at ${depth} history entries`, async ({ page, harness }) => {
    const seeded = await harness.seedOneClipHistory(depth);
    const timingSeen = harness.runtimeTimingLines().length;

    await openApp(page, harness);
    await expectConnected(page);
    await openSeededTimeline(page, harness);

    const seen = (await saveMarks(page)).length;
    await editFirstTrackName(page, `FS-1 ${depth} ${Date.now()}`);
    const marks = await waitForCompletedSave(page, seen);
    const runtimeTiming = harness.runtimeTimingLines().slice(timingSeen);
    const save = newestSave(marks);

    const row = { depth, commits: seeded.commits, headRevisionId: seeded.headRevisionId, save, runtimeTiming };
    writeBaseline(row);
    test.info().annotations.push({ type: 'fs1-baseline', description: JSON.stringify(row) });

    expect(save.correlation).toBeDefined();
    expect(save.phases.map(({ phase }) => phase)).toContain('200');
    expect(save.phases.map(({ phase }) => phase)).toContain('browser-kept');
    // The Runtime instrumented the same commit the page measured.
    expect(runtimeTiming.length).toBeGreaterThan(0);
  });
}
