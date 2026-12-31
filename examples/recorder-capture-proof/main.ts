/**
 * The capture proof page: the Recorder pack's own modules, on a real browser's
 * real devices, answering the questions a test cannot.
 *
 * Nothing here re-implements the pack. Every measurement goes through
 * `audioSettings.ts` (what to ask the browser for, and what it said it did),
 * `localTakes.ts` (the pieces as they arrive, in IndexedDB), `webmLength.ts` (the
 * length written into a live WebM) and `clock.ts` (card wall times mapped into
 * the file). The engine itself is reached through the same page, so the engine's
 * own takes are measured against the same ground truth as the raw ones.
 *
 * ## The ground truth
 *
 * The fake camera's picture carries its own frame index as a strip of blocks, and
 * its sound carries a click on every second, so a moment can be recognised in the
 * picture and in the sound independently, and both can be found again inside the
 * finished file. The page taps the live preview with `requestVideoFrameCallback`,
 * reading the strip off each presented frame: that table — capture time, frame
 * index — says which frame of the source was being captured at each moment of the
 * page's own clock. The analyser reads the same strip, and the clicks, out of the
 * file. Comparing the two is what turns "the pack says the card was at 3.2 s"
 * into a measured error in frames.
 *
 * The page is driven a step at a time by `scripts/capture-proof/run.mjs`; every
 * entry point is on `window.captureProof` and returns plain data.
 */
import {
  captureConstraints,
  chooseDevice,
  chooseRecordingFormat,
  describeRecording,
  listInputDevices,
  recorderOptions,
  type RecordingReport,
} from '@astrid/packs/recorder/ui/recorder/audioSettings';
import {
  mapWebmMarks,
  type Chunk,
  type ClockResult,
  type WallMark,
} from '@astrid/packs/recorder/ui/recorder/clock';
import {
  openLocalTakes,
  type BeginTake,
  type LocalTake,
  type TakePrompt,
  type TakeScope,
  type TakeWriteRefusal,
} from '@astrid/packs/recorder/ui/recorder/localTakes';
import {
  measureWebmLength,
  writeWebmLength,
  type LengthRefusal,
  type LengthRepair,
  type WebmMeasure,
} from '@astrid/packs/recorder/ui/recorder/webmLength';
// The engine's own type, straight from the pack: `import type` is erased, so a
// pack commit without an engine still builds and the page says so instead.
import type { RecorderEngine } from '@astrid/packs/recorder/ui/recorder/engine';
import { ENGINE_AT, ENGINE_PRESENT, createRecorderEngine } from 'virtual:recorder-engine';
// The same for the automatic copy: the pack's services, its copy of a take and the
// file a take is downloaded as. A pack commit that predates them builds, and says so.
import { COPY_PRESENT, copyOutcome, copyTake, createServices, fileName, playable } from 'virtual:recorder-copy';
import { counterReader, type BarcodeRead, type CounterReading } from './counter';
import { hashBlob, sha256 } from './hash';
import { workletCheck } from './worklet';

/** What `media.json` says about one generated device file. */
interface DeviceFile {
  readonly y4m: string;
  readonly wav: string;
  readonly width: number;
  readonly height: number;
  readonly frames: number;
  readonly seconds: number;
  readonly read: BarcodeRead;
}

interface MediaManifest {
  readonly fps: number;
  readonly loop_frames: number;
  readonly probe: DeviceFile;
  readonly long: DeviceFile;
}

// The page records its own takes through the store under its own scope, so the
// engine's interrupted-take recovery never has to reason about the harness's own
// takes — the engine is scoped to `person-proof` and this to `person-harness`.
const SCOPE: TakeScope = { personId: 'person-harness', workspaceId: 'workspace-harness', projectId: 'project-harness' };
const PIECE_MS = 1000;
const PROMPTS: readonly TakePrompt[] = [
  {
    id: 'prompt-1',
    card_id: 'card-1',
    pickup_id: null,
    lines: [{ id: 'line-1', label: 'Opening', text: 'The first card is on screen.' }],
    points: [{ id: 'point-1', text: 'Look at the camera', emphasis: null }],
  },
  {
    id: 'prompt-2',
    card_id: 'card-2',
    pickup_id: null,
    lines: [{ id: 'line-2', label: 'Second', text: 'The second card is on screen.' }],
    points: [{ id: 'point-2', text: 'Slow down here', emphasis: 'slow' }],
  },
  {
    id: 'prompt-3',
    card_id: 'card-3',
    pickup_id: null,
    lines: [{ id: 'line-3', label: 'Third', text: 'The third card is on screen.' }],
    points: [],
  },
];

let manifest: MediaManifest;
const store = openLocalTakes({ indexedDB, storage: navigator.storage });
const preview = document.getElementById('preview') as HTMLVideoElement;

function shown(text: string): void {
  const say = document.getElementById('say');
  if (say !== null) say.textContent = `${say.textContent ?? ''}${text}\n`;
}

function failed(error: unknown): { name: string; message: string; reason?: TakeWriteRefusal } {
  if (error instanceof Error) {
    const reason = (error as { reason?: TakeWriteRefusal }).reason;
    return { name: error.name, message: error.message, ...(reason === undefined ? {} : { reason }) };
  }
  return { name: 'unknown', message: String(error) };
}

const wait = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));

/** One presented frame of the live preview, with the strip read off it. */
interface FrameRow {
  readonly wallMs: number;
  readonly captureTime: number | null;
  readonly presented: number | null;
  readonly mediaTime: number | null;
  readonly frame: number | null;
  readonly clarity: number;
}

/** A tap on a live stream: every presented frame, with its frame index. */
interface Tap {
  rows: FrameRow[];
  stop(): void;
}

function tapStream(stream: MediaStream, device: DeviceFile, element: HTMLVideoElement = preview): Tap {
  const read = counterReader(device.read);
  const rows: FrameRow[] = [];
  const tapping = { live: true };
  element.srcObject = stream;
  void element.play().catch(() => undefined);
  const next = (): void => {
    if (!tapping.live) return;
    element.requestVideoFrameCallback((_now, metadata) => {
      if (!tapping.live) return;
      const meta = metadata as { captureTime?: number; presentedFrames?: number; mediaTime?: number };
      const counter: CounterReading = read(element);
      rows.push({
        wallMs: performance.now(),
        captureTime: typeof meta.captureTime === 'number' ? meta.captureTime : null,
        presented: typeof meta.presentedFrames === 'number' ? meta.presentedFrames : null,
        mediaTime: typeof meta.mediaTime === 'number' ? meta.mediaTime : null,
        frame: counter.frame,
        clarity: Math.round(counter.clarity * 100) / 100,
      });
      next();
    });
  };
  next();
  return { rows, stop: () => (tapping.live = false) };
}

/**
 * The frame being captured at a wall moment: the last one presented at or before
 * it. A moment before the first presentation — the take's start — answers with
 * that first frame, which is the picture the file opens on.
 */
function frameAt(rows: readonly FrameRow[], wallMs: number): FrameRow | null {
  let found: FrameRow | null = null;
  for (const row of rows) {
    if (row.frame === null || row.captureTime === null) continue;
    if (row.captureTime <= wallMs) found = row;
    else {
      if (found === null) found = row;
      break;
    }
  }
  return found;
}

interface Card {
  readonly id: string;
  readonly promptId: string;
  startMs: number;
  endMs: number | null;
}

interface TakeRun {
  readonly id: string;
  readonly label: string;
  readonly requestedSeconds: number;
  readonly device: string;
  readonly startedMs: number;
  readonly endMs: number;
  readonly format: string | null;
  readonly report: RecordingReport | null;
  readonly settings: Record<string, unknown> | null;
  readonly chunks: readonly ChunkRow[];
  readonly pieces: { readonly count: number; readonly bytes: number; readonly hashes: readonly string[] };
  readonly joined: string;
  /** The same, over only the pieces the store really took: what survives a failure. */
  readonly writtenPieces: number;
  readonly writtenBytes: number;
  readonly writtenJoined: string;
  readonly writtenThrough: number;
  readonly marks: readonly { readonly id: string; readonly startMs: number; readonly endMs: number; readonly promptId: string }[];
  readonly frames: readonly FrameRow[];
  readonly frameRows: number;
  readonly stoppedBy: string;
  readonly writeError: { name: string; message: string; reason?: TakeWriteRefusal } | null;
  readonly freeSpaceBefore: unknown;
  readonly freeSpaceAfter: unknown;
}

interface ChunkRow {
  readonly index: number;
  readonly arrivedMs: number;
  readonly timecodeMs: number | null;
  readonly size: number;
  /** How long `store.append` took for this piece: the wait for it to be saved. */
  appendedMs: number;
  /** The page's clock when the store had it, so arrival to saved includes any queueing before the write. */
  savedMs: number | null;
}

async function recordTake(options: {
  label: string;
  seconds: number;
  device: 'probe' | 'long';
  cards?: readonly { readonly atMs: number; readonly promptId: string }[];
  stopOnWriteError?: boolean;
}): Promise<TakeRun> {
  const device = options.device === 'probe' ? manifest.probe : manifest.long;
  const stream = await navigator.mediaDevices.getUserMedia(captureConstraints('camera'));
  const format = chooseRecordingFormat((candidate) => MediaRecorder.isTypeSupported(candidate));
  if (format === null) throw new Error('this browser supports none of the recording formats the pack asks for');
  const recorder = new MediaRecorder(stream, recorderOptions(format));
  const tap = tapStream(stream, device);
  const id = `proof-${options.label}-${Date.now().toString(36)}`;
  const freeSpaceBefore = await store.freeSpace().catch(() => null);
  const began: BeginTake = {
    id,
    scope: SCOPE,
    scriptId: 'script-proof',
    scriptVersion: 1,
    prompts: PROMPTS,
    capture: 'camera',
    mime: format,
  };
  await store.begin(began);

  const chunks: ChunkRow[] = [];
  const hashes: string[] = [];
  const joined = sha256();
  const written = sha256();
  let bytes = 0;
  let writtenBytes = 0;
  let writtenPieces = 0;
  let writtenThrough = -1;
  let writeError: { name: string; message: string; reason?: TakeWriteRefusal } | null = null;
  let flush: Promise<void> = Promise.resolve();
  let resolveStopped: () => void = () => undefined;
  const stopped = new Promise<void>((resolve) => (resolveStopped = resolve));

  const stopNow = (): void => {
    if (recorder.state !== 'inactive') recorder.stop();
  };

  recorder.ondataavailable = (event: BlobEvent) => {
    const arrivedMs = performance.now();
    const index = chunks.length;
    const row: ChunkRow = {
      index,
      arrivedMs,
      timecodeMs: typeof event.timecode === 'number' ? event.timecode : null,
      size: event.data.size,
      appendedMs: 0,
      savedMs: null,
    };
    chunks.push(row);
    flush = flush.then(async () => {
      const buffer = new Uint8Array(await event.data.arrayBuffer());
      hashes.push(await hashBlob(new Blob([buffer])));
      joined.update(buffer);
      bytes += buffer.length;
      if (writeError !== null) return;
      try {
        const at = performance.now();
        await store.append(id, index, event.data);
        row.savedMs = performance.now();
        row.appendedMs = row.savedMs - at;
        written.update(buffer);
        writtenBytes += buffer.length;
        writtenPieces += 1;
        writtenThrough = index;
      } catch (error) {
        writeError = failed(error);
        shown(`append ${index} refused: ${JSON.stringify(writeError)}`);
        if (options.stopOnWriteError === true) stopNow();
      }
    });
  };
  recorder.onstop = () => resolveStopped();

  const cards: Card[] = [];
  const open = (promptId: string, at: number): void => {
    const last = cards[cards.length - 1];
    if (last !== undefined && last.endMs === null) last.endMs = at;
    cards.push({ id: `mark-${cards.length + 1}`, promptId, startMs: at, endMs: null });
  };

  const startedMs = performance.now();
  recorder.start(PIECE_MS);
  const report = describeRecording(recorder, stream);
  const track = stream.getVideoTracks()[0];
  const settings = track === undefined ? null : { ...track.getSettings(), trackLabel: track.label };

  open(options.cards?.[0]?.promptId ?? PROMPTS[0]!.id, startedMs);
  await Promise.all(
    (options.cards ?? []).slice(1).map(async (card) => {
      await wait(card.atMs - (performance.now() - startedMs));
      open(card.promptId, performance.now());
    }),
  );
  await wait(options.seconds * 1000 - (performance.now() - startedMs));
  const endMs = performance.now();
  stopNow();
  await stopped;
  await flush;
  tap.stop();
  stream.getTracks().forEach((track) => track.stop());
  preview.srcObject = null;

  const marks = cards.map((card) => ({
    id: card.id,
    startMs: card.startMs,
    endMs: card.endMs ?? endMs,
    promptId: card.promptId,
  }));
  shown(`${id}: ${bytes} bytes in ${chunks.length} pieces, ${tap.rows.length} frames tapped`);
  return {
    id,
    label: options.label,
    requestedSeconds: options.seconds,
    device: options.device,
    startedMs,
    endMs,
    format,
    report,
    settings,
    chunks,
    pieces: { count: hashes.length, bytes, hashes },
    joined: joined.hex(),
    writtenPieces,
    writtenBytes,
    writtenJoined: written.hex(),
    writtenThrough,
    marks,
    frames: tap.rows,
    frameRows: tap.rows.length,
    stoppedBy: writeError === null ? 'timer' : 'write-error',
    writeError,
    freeSpaceBefore,
    freeSpaceAfter: await store.freeSpace().catch(() => null),
  };
}

/** What the strip says at each mark, from the live tap: the ground truth in frames. */
function countersAtMarks(run: TakeRun, device: DeviceFile): Record<string, unknown> {
  const rows = run.frames.filter((row) => row.frame !== null);
  const unreadable = run.frames.length - rows.length;
  const captureTimes = rows.map((row) => row.captureTime).filter((value): value is number => value !== null);
  const deltas = captureTimes.slice(1).map((value, at) => value - captureTimes[at]!);
  const sorted = [...deltas].sort((a, b) => a - b);
  return {
    frames: run.frames.length,
    readable: rows.length,
    unreadable,
    firstFrame: rows[0]?.frame ?? null,
    lastFrame: rows[rows.length - 1]?.frame ?? null,
    frameStep: sorted.length === 0 ? null : Number((sorted[Math.floor(sorted.length / 2)] ?? 0).toFixed(3)),
    frameStepMin: sorted.length === 0 ? null : Number((sorted[0] ?? 0).toFixed(3)),
    frameStepMax: sorted.length === 0 ? null : Number((sorted[sorted.length - 1] ?? 0).toFixed(3)),
    skipped: rows.length < 2 ? 0 : (rows[rows.length - 1]!.frame ?? 0) - (rows[0]!.frame ?? 0) + 1 - rows.length,
    expectedWidth: device.width,
    marks: run.marks.map((mark) => {
      const row = frameAt(run.frames, mark.startMs);
      return {
        id: mark.id,
        promptId: mark.promptId,
        startMs: mark.startMs,
        endMs: mark.endMs,
        frame: row?.frame ?? null,
        captureTime: row?.captureTime ?? null,
      };
    }),
  };
}

/**
 * What the browser will record and what it said it did: the pack's own choice of
 * format, the options it asks for, the inputs it lists, and one short take at the
 * high-resolution device with `describeRecording`'s report of it.
 */
async function probeFormats(): Promise<Record<string, unknown>> {
  const devices = await listInputDevices(navigator.mediaDevices);
  const supported: Record<string, boolean> = {};
  for (const candidate of [
    'video/webm;codecs=vp9,opus',
    'video/webm;codecs=vp8,opus',
    'video/webm',
    'video/mp4',
    'audio/webm;codecs=opus',
    'audio/ogg;codecs=opus',
  ]) {
    supported[candidate] = MediaRecorder.isTypeSupported(candidate);
  }
  const format = chooseRecordingFormat((candidate) => MediaRecorder.isTypeSupported(candidate));
  const take = await recordTake({ label: 'formats', seconds: 4, device: 'probe' });
  return {
    supported,
    format,
    options: format === null ? null : recorderOptions(format),
    devices,
    chooseGoneDevice: chooseDevice(devices.microphones, 'not-a-real-device'),
    take,
  };
}

/** The length written into a live WebM, and whether a `<video>` will have it. */
interface VideoProbe {
  readonly kind: string;
  readonly bytes: number;
  readonly duration: number | null;
  readonly finite: boolean;
  readonly seekableCount: number;
  readonly seekableRange: [number, number] | null;
  readonly seekedAt: number | null;
  readonly seekError: string | null;
  readonly playedToEnd: boolean;
  readonly playedSeconds: number | null;
  readonly failure: string | null;
}

async function probeVideo(blob: Blob, kind: string): Promise<VideoProbe> {
  const url = URL.createObjectURL(blob);
  const video = document.createElement('video');
  video.preload = 'metadata';
  video.muted = true;
  video.src = url;
  const result: {
    duration: number | null;
    seekableCount: number;
    seekableRange: [number, number] | null;
    seekedAt: number | null;
    seekError: string | null;
    playedToEnd: boolean;
    playedSeconds: number | null;
    failure: string | null;
  } = {
    duration: null,
    seekableCount: 0,
    seekableRange: null,
    seekedAt: null,
    seekError: null,
    playedToEnd: false,
    playedSeconds: null,
    failure: null,
  };
  const event = (name: string, ms = 8000): Promise<boolean> =>
    new Promise((resolve) => {
      const timer = setTimeout(() => resolve(false), ms);
      video.addEventListener(name, () => {
        clearTimeout(timer);
        resolve(true);
      }, { once: true });
    });
  try {
    if (!(await event('loadedmetadata'))) result.failure = 'no loadedmetadata within 8 s';
    result.duration = video.duration;
    result.seekableCount = video.seekable.length;
    result.seekableRange =
      video.seekable.length === 0 ? null : [video.seekable.start(0), video.seekable.end(video.seekable.length - 1)];
    if (Number.isFinite(video.duration) && video.duration > 0.5) {
      video.currentTime = video.duration - 0.25;
      if (await event('seeked')) result.seekedAt = video.currentTime;
      else result.seekError = 'no seeked within 8 s';
    } else {
      result.seekError = `duration is ${video.duration}, so there is no near-the-end to seek to`;
    }
    const played = performance.now();
    void video.play().catch((error: unknown) => (result.failure = `play: ${String(error)}`));
    result.playedToEnd = await event('ended', 15000);
    result.playedSeconds = (performance.now() - played) / 1000;
  } catch (error) {
    result.failure = String(error);
  } finally {
    video.src = '';
    URL.revokeObjectURL(url);
  }
  return { kind, bytes: blob.size, finite: Number.isFinite(result.duration), ...result };
}

/** Read a take back out of IndexedDB and hash it, piece by piece and joined. */
async function readBack(id: string): Promise<Record<string, unknown>> {
  const take = await store.get(id);
  const raw = await store.read(id);
  const repaired = await store.readRepaired(id);
  const pieces = take?.pieces ?? { count: 0, bytes: 0 };
  return {
    take,
    bytes: raw.size,
    joined: await hashBlob(raw),
    checkpoint: pieces,
    type: raw.type,
    repairedBytes: repaired?.size ?? null,
    repaired: repaired === null ? null : await hashBlob(repaired),
  };
}

/** What one finished take looks like before and after the pack writes its length in. */
interface FinishedTake {
  readonly takeId: string;
  readonly rawBytes: number;
  readonly rawType: string;
  readonly measuredBefore: WebmMeasure | LengthRefusal;
  readonly videoBefore: VideoProbe;
  readonly fixed: LengthRepair | LengthRefusal;
  readonly repairMs: number;
  readonly measuredAfter: WebmMeasure | LengthRefusal | null;
  readonly videoAfter: VideoProbe | null;
  readonly repairedBytes: number | null;
}

/** The pack's own order, as the engine runs it: measure, write the length in, save the copy beside it. */
async function finishAndProbe(id: string): Promise<FinishedTake> {
  const raw = await store.read(id);
  const measuredBefore = await measureWebmLength(raw);
  const videoBefore = await probeVideo(raw, 'raw');
  const wroteAt = performance.now();
  const fixed: LengthRepair | LengthRefusal = await writeWebmLength(raw);
  const repairMs = performance.now() - wroteAt;
  if (fixed.ok && fixed.status === 'repaired') await store.saveRepaired(id, fixed.blob);
  const repaired = await store.readRepaired(id);
  const measuredAfter = repaired === null ? null : await measureWebmLength(repaired);
  return {
    takeId: id,
    rawBytes: raw.size,
    rawType: raw.type,
    measuredBefore,
    videoBefore,
    fixed,
    repairMs,
    measuredAfter,
    videoAfter: repaired === null ? null : await probeVideo(repaired, 'repaired'),
    repairedBytes: repaired?.size ?? null,
  };
}

/** What `clock.ts` makes of one take's card times, given everything observed. */
function mapCards(input: {
  startedMs: number;
  endMs: number;
  lengthS: number;
  frameS: number;
  chunks: readonly Chunk[];
  firstSampleMs?: number;
  marks: readonly WallMark[];
}): ClockResult {
  return mapWebmMarks(
    {
      startedMs: input.startedMs,
      endMs: input.endMs,
      lengthS: input.lengthS,
      frameS: input.frameS,
      chunks: input.chunks,
      ...(input.firstSampleMs === undefined ? {} : { firstSampleMs: input.firstSampleMs }),
    },
    input.marks,
  );
}

/** Post a blob to the run's own server, which writes it into the artifacts directory. */
async function upload(name: string, blob: Blob): Promise<number> {
  const response = await fetch(`/upload/${encodeURIComponent(name)}`, { method: 'POST', body: blob });
  if (!response.ok) throw new Error(`${name}: the run's server answered ${response.status}`);
  return blob.size;
}

// ------------------------------------------------------------------ the engine

interface PendingWork {
  begin(work: { readonly status: string; readonly stop: () => void | Promise<void> }): () => void;
}

let engine: RecorderEngine | null = null;
let pendingStop: (() => void | Promise<void>) | null = null;
let pendingStatus: string | null = null;
let engineTap: Tap | null = null;

const engineApi = {
  present: ENGINE_PRESENT,
  at: ENGINE_AT,
  attach(): Record<string, unknown> {
    if (!ENGINE_PRESENT || engine !== null) return { present: engine !== null, at: ENGINE_AT };
    const pendingWork: PendingWork = {
      begin: (work) => {
        pendingStatus = work.status;
        pendingStop = work.stop;
        return () => {
          pendingStatus = null;
          pendingStop = null;
        };
      },
    };
    engine = createRecorderEngine({
      takes: openLocalTakes({ indexedDB, storage: navigator.storage }),
      pendingWork,
    });
    return { present: true, at: ENGINE_AT, snapshot: engine.getSnapshot() };
  },
  tap(device: 'probe' | 'long'): boolean {
    const stream = engine?.liveStream();
    if (stream === null || stream === undefined) return false;
    engineTap = tapStream(stream as unknown as MediaStream, device === 'probe' ? manifest.probe : manifest.long);
    return true;
  },
  untap(): readonly FrameRow[] {
    engineTap?.stop();
    const rows = engineTap?.rows ?? [];
    engineTap = null;
    return rows;
  },
  scope(scope: TakeScope | undefined): Promise<void> {
    if (engine === null) throw new Error('the engine is not attached');
    return engine.setScope(scope === undefined ? undefined : { person: scope.personId, workspace: scope.workspaceId, project: scope.projectId });
  },
  preview(capture: 'camera' | 'voice'): Promise<void> {
    if (engine === null) throw new Error('the engine is not attached');
    return engine.openPreview({ capture });
  },
  start(capture: 'camera' | 'voice'): Promise<void> {
    if (engine === null) throw new Error('the engine is not attached');
    return engine.start({
      capture,
      script: { id: 'script-proof', version: 1 },
      prompts: [...PROMPTS],
      promptId: PROMPTS[0]!.id,
    });
  },
  /** Show a card through the engine and answer the wall moment read just before it, as the mark's ground truth. */
  card(promptId: string): { promptId: string; wallMs: number; took: boolean } {
    if (engine === null) throw new Error('the engine is not attached');
    const wallMs = performance.now();
    return { promptId, wallMs, took: engine.showCard(promptId) };
  },
  stop(): Promise<unknown> {
    if (engine === null) throw new Error('the engine is not attached');
    return engine.stop();
  },
  stopFromTheStopBar(): Promise<unknown> {
    const stop = pendingStop;
    if (stop === null) throw new Error('the engine has not asked for a Stop-bar entry');
    return Promise.resolve(stop());
  },
  pendingStatus(): string | null {
    return pendingStatus;
  },
  level(): number {
    return engine?.level() ?? 0;
  },
  snapshot(): unknown {
    if (engine === null) throw new Error('the engine is not attached');
    return engine.getSnapshot();
  },
  dismiss(): void {
    engine?.dismiss();
  },
  dispose(): Promise<void> {
    return engine?.dispose() ?? Promise.resolve();
  },
  takes(): Promise<readonly LocalTake[]> {
    return store.list(SCOPE);
  },
};

/**
 * The automatic copy of a finished take, through the pack's own code: its
 * services (whose `files` is the pack's browser file sink — the object URL, the
 * hidden `<a download>` click and the revoke the Download button uses), and its
 * `copyTake`, which starts one download per take whatever the panel does after.
 */
let copyServices: ReturnType<typeof createServices> | null = null;

const copyApi = {
  present: COPY_PRESENT,
  /** Build the pack's services over this page's store and engine, with the editor stubbed to nothing. */
  prepare(): Record<string, unknown> {
    if (!COPY_PRESENT) return { present: false };
    if (engine === null) throw new Error('the engine is not attached');
    const stubContext = { creative: { pendingWork: { begin: () => () => undefined } } };
    copyServices = createServices(stubContext as never, { takes: store, engine });
    return { present: true };
  },
  /** What the copy of this take must hold: what `playable` reads, and the name the Download button would give it. */
  async expectation(id: string, title: string): Promise<{ name: string; type: string; bytes: number; sha256: string; repaired: boolean }> {
    const take = await store.get(id);
    if (take === null) throw new Error(`no take ${id}`);
    const blob = await playable(store, take);
    return {
      name: fileName(take, title, blob.type || take.mime),
      type: blob.type,
      bytes: blob.size,
      sha256: await hashBlob(blob),
      repaired: take.repaired !== null,
    };
  },
  /**
   * `copyTake` for a take that has just finished, and again — with the take read
   * afresh and the same store — the way a panel that is drawn a second time would.
   */
  async asked(id: string, title: string, times: number): Promise<{ outcomes: (string | null)[] }> {
    if (copyServices === null) throw new Error('the pack services were not built: call copy.prepare first');
    const outcomes: (string | null)[] = [];
    for (let at = 0; at < times; at += 1) {
      const take = await store.get(id);
      if (take === null) throw new Error(`no take ${id}`);
      copyTake({ takes: store, files: copyServices.files }, take, title);
      outcomes.push(copyOutcome({ takes: store, files: copyServices.files }, id));
      await wait(250);
    }
    return { outcomes };
  },
  outcome(id: string): string | null {
    if (copyServices === null) throw new Error('the pack services were not built: call copy.prepare first');
    return copyOutcome({ takes: store, files: copyServices.files }, id);
  },
};

async function uploadTakeFiles(id: string, name: string): Promise<{ raw: number; repaired: number | null; joined: string; repairedHash: string | null }> {
  const raw = await store.read(id);
  const repaired = await store.readRepaired(id);
  const rawBytes = await upload(`${name}.webm`, raw);
  const joined = await hashBlob(raw);
  if (repaired === null) return { raw: rawBytes, repaired: null, joined, repairedHash: null };
  return { raw: rawBytes, repaired: await upload(`${name}.repaired.webm`, repaired), joined, repairedHash: await hashBlob(repaired) };
}

/** One frame of a file, drawn to a PNG, so a person can see what the strip says. */
async function framePng(id: string, seconds: number, name: string, repaired = false): Promise<Record<string, unknown>> {
  const blob = repaired ? await store.readRepaired(id) : await store.read(id);
  if (blob === null) throw new Error(`no ${repaired ? 'repaired ' : ''}take ${id}`);
  const url = URL.createObjectURL(blob);
  const video = document.createElement('video');
  video.preload = 'auto';
  video.muted = true;
  video.src = url;
  const event = (name: string, ms = 10_000): Promise<boolean> =>
    new Promise((resolve) => {
      const timer = setTimeout(() => resolve(false), ms);
      video.addEventListener(name, () => {
        clearTimeout(timer);
        resolve(true);
      }, { once: true });
    });
  const ok = await event('loadedmetadata');
  video.currentTime = seconds;
  await event('seeked');
  const canvas = document.createElement('canvas');
  canvas.width = video.videoWidth;
  canvas.height = video.videoHeight;
  const context = canvas.getContext('2d');
  if (context === null || canvas.width === 0) throw new Error('the video element has no picture to draw');
  context.drawImage(video, 0, 0);
  const bytes = await new Promise<Uint8Array>((resolve) => {
    canvas.toBlob((png) => {
      void png?.arrayBuffer().then((buffer) => resolve(new Uint8Array(buffer)));
    }, 'image/png');
  });
  await upload(name, new Blob([bytes], { type: 'image/png' }));
  video.src = '';
  URL.revokeObjectURL(url);
  return { name, seconds, width: canvas.width, height: canvas.height, bytes: bytes.length, metadata: ok };
}

// ------------------------------------------------------------------ the page's face

const proof = {
  version: 1,
  enginePresent: ENGINE_PRESENT,
  engineAt: ENGINE_AT,
  ready: true,
  engine: engineApi,
  copy: copyApi,
  media: (): MediaManifest => manifest,
  upload: (name: string, text: string): Promise<number> => upload(name, new Blob([text], { type: 'application/json' })),
  probeFormats,
  recordTake,
  countersAtMarks,
  readBack,
  finishAndProbe,
  mapCards,
  probeVideo: (id: string, repaired: boolean): Promise<VideoProbe> =>
    (repaired ? store.readRepaired(id) : store.read(id)).then((blob) => {
      if (blob === null) throw new Error(`no take ${id}`);
      return probeVideo(blob, repaired ? 'repaired' : 'raw');
    }),
  networkQuotaTake: recordTake,
  workletCheck,
  uploadTakeFiles,
  framePng,
  takes: (): Promise<readonly LocalTake[]> => store.list(SCOPE),
  take: (id: string): Promise<LocalTake | null> => store.get(id),
  recover: (id: string): Promise<LocalTake> => store.recoverInterrupted(id),
  remove: (id: string): Promise<void> => store.remove(id),
  freeSpace: (): Promise<unknown> => store.freeSpace(),
  requestPersistence: (): Promise<boolean> => store.requestPersistence(),
  examine(id: string): Promise<Record<string, unknown>> {
    return store.get(id).then((take) => ({ take }));
  },
};

declare global {
  interface Window {
    captureProof: typeof proof;
  }
}

window.captureProof = proof;

/** The manifest is read before anything can be measured; the driver waits for `proof-ready`. */
async function boot(): Promise<void> {
  const response = await fetch('media.json');
  manifest = (await response.json()) as MediaManifest;
  document.documentElement.dataset.proofReady = 'ready';
  shown(`ready: engine ${ENGINE_PRESENT ? `present (${ENGINE_AT})` : 'absent'}`);
}

void boot().catch((error: unknown) => {
  document.documentElement.dataset.proofFailed = String(error);
  shown(`could not start: ${String(error)}`);
});
