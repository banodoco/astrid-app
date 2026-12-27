// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createFakeIndexedDB } from 'fake-indexeddb';
import fixture from '@/tools/video-editor/data/shotComposition.fixture.json';
import { parseShotComposition, type ShotCompositionContract } from '@/tools/video-editor/data/shotComposition.ts';
import { createShotCompositionAdapter } from '@/tools/video-editor/data/shotCompositionAdapter.ts';
import { projectCanonicalComposition } from '@/tools/video-editor/data/shotCompositionProjection.ts';
import { assertVisualSeamAdmission, VisualSeamAdmissionError } from '@/tools/video-editor/data/visualSeamContract.ts';
import { loadTimelineDraft } from '@/tools/video-editor/data/timelineDraftIndexedDb.ts';
import { toast } from '@/shared/components/ui/runtime/sonner.tsx';
import { createShotTimelineDataProvider, shotTimelineRecoveryId } from './shotTimelineDataProvider.ts';

// Observe the move step's input and output on the real publish path.
const moveCalls = vi.hoisted(() => [] as Array<{ input: unknown; output: { graph: unknown; moves: readonly unknown[] } }>);
vi.mock('@/tools/video-editor/data/shotCompositionEditor.ts', async (importOriginal) => {
  const original = await importOriginal<typeof import('@/tools/video-editor/data/shotCompositionEditor.ts')>();
  return {
    ...original,
    moveContentEndPausesToCut: async (graph: Parameters<typeof original.moveContentEndPausesToCut>[0]) => {
      const output = await original.moveContentEndPausesToCut(graph);
      moveCalls.push({ input: graph, output });
      return output;
    },
  };
});

vi.mock('@/shared/components/ui/runtime/sonner.tsx', () => ({
  toast: Object.assign(vi.fn(), { info: vi.fn(), error: vi.fn(), success: vi.fn(), warning: vi.fn() }),
}));

beforeEach(() => {
  Object.defineProperty(globalThis, 'indexedDB', { configurable: true, value: createFakeIndexedDB() });
  if (globalThis.navigator === undefined) Object.defineProperty(globalThis, 'navigator', { configurable: true, value: {} });
  Object.defineProperty(globalThis.navigator, 'locks', {
    configurable: true,
    value: { request: async (_name: string, _options: unknown, work: (lock: object) => Promise<unknown>) => work({}) },
  });
  vi.mocked(toast.info).mockClear();
  moveCalls.length = 0;
});

afterEach(() => {
  vi.restoreAllMocks();
});

type Gap = { kind: string; track: string; startFrame: number; endFrame: number };

function pauses(graph: ShotCompositionContract): Gap[] {
  return (graph.parent_composition as { config: { app: { visualSeamContract: { gaps: Gap[] } } } })
    .config.app.visualSeamContract.gaps;
}

/**
 * A shot migrated from before Release 18: occ-3's child (2600 ms of content)
 * runs past its 2000 ms parent clip, and its declared pause still starts at
 * the old content end (frame 318) instead of the cut (frame 300).
 */
function migratedOverrun(): ShotCompositionContract {
  const source = structuredClone(fixture) as Record<string, any>;
  source.occurrences.find((occurrence: Record<string, any>) => occurrence.occurrence_id === 'occ-3').duration_ms = 2000;
  return parseShotComposition(source);
}

async function publishShotTimeline(graph: ShotCompositionContract, occurrenceId: string, timelineId: string) {
  const port = { load: vi.fn(), publish: vi.fn(async (request: { graph: unknown }) => request.graph) };
  const adapter = createShotCompositionAdapter(port);
  const composition = adapter.prepare(graph);
  const occurrence = composition.occurrences.find((candidate) => candidate.occurrenceId === occurrenceId)!;
  const projected = projectCanonicalComposition({ ...composition, occurrences: [occurrence] }).config;
  const provider = createShotTimelineDataProvider(projected, composition, occurrenceId, adapter);
  const loaded = await provider.loadTimeline(timelineId);
  await provider.saveTimeline(timelineId, loaded.config, loaded.configVersion);
  expect(port.publish).toHaveBeenCalledTimes(1);
  return { port, adapter, published: port.publish.mock.calls[0]![0].graph as ShotCompositionContract };
}

describe('SWN-11 shot-editor publish moves a content-end pause to the cut', () => {
  it('publishes a migrated overrun shot with its pause at the cut and shows the notice once', async () => {
    const graph = migratedOverrun();
    // Without the move, seam admission refuses the migrated graph.
    expect(() => assertVisualSeamAdmission(
      projectCanonicalComposition(createShotCompositionAdapter({ load: vi.fn() }).prepare(graph)).config,
      { enforceIntent: true },
    )).toThrow(VisualSeamAdmissionError);
    const log = vi.spyOn(console, 'info').mockImplementation(() => {});

    const { published } = await publishShotTimeline(graph, 'occ-3', 'swn11-overrun');

    expect(pauses(published)[2]).toEqual({ kind: 'pause', track: 'video', startFrame: 300, endFrame: 330 });
    expect(pauses(published).filter((_, index) => index !== 2)).toEqual(pauses(graph).filter((_, index) => index !== 2));
    // The row still bounds the picture; it is not raised to the content.
    expect(published.occurrences.find((occurrence) => occurrence.occurrence_id === 'occ-3')).toMatchObject({ duration_ms: 2000 });
    expect(toast.info).toHaveBeenCalledTimes(1);
    expect(toast.info).toHaveBeenCalledWith("pause moved to the shot's end at 0:10.0");
    expect(log).toHaveBeenCalledWith('[ShotTimelinePublish] seam pause moved to cut', expect.objectContaining({
      moves: [{ track: 'video', occurrenceId: 'occ-3', fps: 30, fromStartFrame: 318, toStartFrame: 300, endFrame: 330 }],
    }));
  });

  it('keeps the move in the publication receipt when the publish is refused', async () => {
    const graph = migratedOverrun();
    const port = { load: vi.fn(), publish: vi.fn().mockRejectedValue(new Error('runtime unavailable')) };
    const adapter = createShotCompositionAdapter(port);
    const composition = adapter.prepare(graph);
    const occurrence = composition.occurrences.find((candidate) => candidate.occurrenceId === 'occ-3')!;
    const projected = projectCanonicalComposition({ ...composition, occurrences: [occurrence] }).config;
    const provider = createShotTimelineDataProvider(projected, composition, 'occ-3', adapter);
    const loaded = await provider.loadTimeline('swn11-refused');
    await expect(provider.saveTimeline('swn11-refused', loaded.config, loaded.configVersion)).rejects.toThrow('runtime unavailable');

    const recovery = await loadTimelineDraft(shotTimelineRecoveryId(composition.parentDocumentId, 'occ-3'));
    const receipt = (recovery?.draft as { canonicalPublication?: { seamPauseMoves?: unknown; graph: ShotCompositionContract } })
      .canonicalPublication;
    expect(receipt?.seamPauseMoves).toEqual([
      { track: 'video', occurrenceId: 'occ-3', fps: 30, fromStartFrame: 318, toStartFrame: 300, endFrame: 330 },
    ]);
    expect(pauses(receipt!.graph)[2]).toMatchObject({ startFrame: 300, endFrame: 330 });
    // Refused: no notice that the move took effect.
    expect(toast.info).not.toHaveBeenCalled();
  });

  it('publishes a normal document with its parent composition byte-identical and no notice', async () => {
    const graph = parseShotComposition(fixture);
    const log = vi.spyOn(console, 'info').mockImplementation(() => {});

    const { published } = await publishShotTimeline(graph, 'occ-3', 'swn11-normal');

    // The publish sends exactly the graph the shot edit produced before
    // SWN-11: the move step returns its input object, no pause changes.
    expect(moveCalls).toHaveLength(1);
    expect(moveCalls[0]!.output.moves).toEqual([]);
    expect(moveCalls[0]!.output.graph).toBe(moveCalls[0]!.input);
    expect(JSON.stringify(published)).toBe(JSON.stringify(moveCalls[0]!.input));
    expect(JSON.stringify(published.parent_composition)).toBe(JSON.stringify(graph.parent_composition));
    expect(toast.info).not.toHaveBeenCalled();
    expect(log).not.toHaveBeenCalledWith('[ShotTimelinePublish] seam pause moved to cut', expect.anything());
  });

  it('leaves a pause already at the cut untouched', async () => {
    const source = structuredClone(migratedOverrun()) as Record<string, any>;
    source.parent_composition.config.app.visualSeamContract.gaps[2].startFrame = 300;
    const graph = parseShotComposition(source);

    const { published } = await publishShotTimeline(graph, 'occ-3', 'swn11-inside');

    expect(moveCalls[0]!.output.graph).toBe(moveCalls[0]!.input);
    expect(JSON.stringify(published)).toBe(JSON.stringify(moveCalls[0]!.input));
    expect(JSON.stringify(published.parent_composition)).toBe(JSON.stringify(graph.parent_composition));
    expect(toast.info).not.toHaveBeenCalled();
  });
});
