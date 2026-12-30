/**
 * Bounded User Timing marks for the installed save-latency harness.
 *
 * Read with `performance.getEntriesByType('mark')` and filter names beginning
 * with `astrid.save.`. The numeric correlation joins phases without exposing
 * timeline IDs, payloads, or the internal trace ID. At most 16 saves (64 marks)
 * are retained; allocating the next correlation clears the oldest save's marks.
 *
 * A mark may carry `sizes`: the serialized byte counts observed at its phase.
 * Sizes are numbers only and never expose payload content.
 */
export type TimelineSaveMarkPhase = 'gesture-end' | 'post-sent' | 'browser-kept' | '200' | 'saved-badge';

/** Serialized byte counts observed at one save phase; unknown or malformed sizes stay absent. */
export type TimelineSaveMarkSizes = {
  /** Bytes of the serialized commit request body sent to the Runtime. */
  documentBytes?: number;
  /** Bytes of the serialized Runtime reply. */
  replyBytes?: number;
  /** Bytes of the local document write kept by the browser store. */
  browserWriteBytes?: number;
};

const SIZE_KEYS = ['documentBytes', 'replyBytes', 'browserWriteBytes'] as const;

const MARK_PREFIX = 'astrid.save.';
const MAX_RETAINED_SAVES = 16;

const encoder = new TextEncoder();

/**
 * UTF-8 byte length of one JSON payload, or undefined when it cannot be
 * serialized. Emit sites measure the value they actually sent, received or
 * wrote; a missing measurement stays absent rather than being guessed.
 */
export function timelineSaveJsonBytes(value: unknown): number | undefined {
  try {
    const json = JSON.stringify(value);
    return typeof json === 'string' ? encoder.encode(json).byteLength : undefined;
  } catch {
    return undefined;
  }
}

/** Only finite, non-negative whole byte counts survive; every other value is dropped. */
function observedSizes(sizes: TimelineSaveMarkSizes | undefined): TimelineSaveMarkSizes | undefined {
  if (!sizes) return undefined;
  const kept: TimelineSaveMarkSizes = {};
  for (const key of SIZE_KEYS) {
    const bytes = sizes[key];
    if (typeof bytes === 'number' && Number.isInteger(bytes) && bytes >= 0) kept[key] = bytes;
  }
  return Object.keys(kept).length ? kept : undefined;
}

type SaveMarkRecord = {
  correlation: number;
  phases: Set<TimelineSaveMarkPhase>;
};

const records = new Map<string, SaveMarkRecord>();
let nextCorrelation = 1;

function recordFor(traceId: string): SaveMarkRecord {
  const existing = records.get(traceId);
  if (existing) return existing;

  if (records.size >= MAX_RETAINED_SAVES) {
    const oldestTraceId = records.keys().next().value;
    if (oldestTraceId !== undefined) {
      const oldest = records.get(oldestTraceId);
      if (oldest) {
        for (const phase of oldest.phases) {
          performance.clearMarks(`${MARK_PREFIX}${oldest.correlation}.${phase}`);
        }
      }
      records.delete(oldestTraceId);
    }
  }

  const record = { correlation: nextCorrelation++, phases: new Set<TimelineSaveMarkPhase>() };
  records.set(traceId, record);
  return record;
}

function mark(record: SaveMarkRecord, phase: TimelineSaveMarkPhase, sizes?: TimelineSaveMarkSizes): void {
  if (record.phases.has(phase)) return;
  record.phases.add(phase);
  const observed = observedSizes(sizes);
  try {
    performance.mark(`${MARK_PREFIX}${record.correlation}.${phase}`, {
      detail: { correlation: record.correlation, phase, ...(observed ? { sizes: observed } : {}) },
    });
  } catch {
    // Timing marks are best-effort; a rejected mark must never reach the caller.
  }
}

export function recordTimelineSaveMark(traceId: string, phase: TimelineSaveMarkPhase, sizes?: TimelineSaveMarkSizes): void {
  mark(recordFor(traceId), phase, sizes);
}

/** Called after the save badge's Saved state has committed to the DOM. */
export function recordLatestTimelineSavedBadgeMark(): void {
  const latest = [...records.values()].at(-1);
  if (latest?.phases.has('200')) mark(latest, 'saved-badge');
}
