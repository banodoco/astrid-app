import { afterEach, describe, expect, it } from 'vitest';
import { recordLatestTimelineSavedBadgeMark, recordTimelineSaveMark, timelineSaveJsonBytes, type TimelineSaveMarkSizes } from './timeline-save-marks.ts';

const PREFIX = 'astrid.save.';

afterEach(() => {
  for (const entry of performance.getEntriesByType('mark')) {
    if (entry.name.startsWith(PREFIX)) performance.clearMarks(entry.name);
  }
});

function savedMarks(): Array<{ name: string; detail: unknown }> {
  return performance.getEntriesByType('mark')
    .filter((entry) => entry.name.startsWith(PREFIX))
    .map((entry) => ({ name: entry.name, detail: (entry as PerformanceMark).detail }));
}

describe('timeline save timing marks', () => {
  it('correlates the four milestones without exposing the internal trace ID', () => {
    const privateTraceId = 'private-timeline-identifier';
    recordTimelineSaveMark(privateTraceId, 'gesture-end');
    recordTimelineSaveMark(privateTraceId, 'post-sent');
    recordTimelineSaveMark(privateTraceId, '200');
    recordLatestTimelineSavedBadgeMark();

    const marks = performance.getEntriesByType('mark').filter((entry) => entry.name.startsWith(PREFIX));
    expect(marks.map(({ name }) => name.split('.').at(-1))).toEqual([
      'gesture-end', 'post-sent', '200', 'saved-badge',
    ]);
    const correlations = new Set(marks.map(({ name }) => name.match(/^astrid\.save\.(\d+)\./)?.[1]));
    expect(correlations.size).toBe(1);
    expect([...correlations][0]).toMatch(/^\d+$/);
    expect(marks.every(({ name }) => !name.includes(privateTraceId))).toBe(true);
  });

  it('retains at most sixteen save correlations', () => {
    let firstCorrelation = '';
    for (let index = 0; index < 17; index += 1) {
      recordTimelineSaveMark(`bounded-save-${index}`, 'post-sent');
      if (index === 0) {
        const firstMark = performance.getEntriesByType('mark').find((entry) => entry.name.startsWith(PREFIX));
        firstCorrelation = firstMark?.name.match(/^astrid\.save\.(\d+)\./)?.[1] ?? '';
      }
    }

    const marks = performance.getEntriesByType('mark').filter((entry) => entry.name.startsWith(PREFIX));
    expect(marks).toHaveLength(16);
    expect(firstCorrelation).not.toBe('');
    expect(marks.some(({ name }) => name.startsWith(`${PREFIX}${firstCorrelation}.`))).toBe(false);
  });

  it('records browser-kept once and dedupes a repeated phase', () => {
    recordTimelineSaveMark('browser-kept-trace', 'browser-kept');
    recordTimelineSaveMark('browser-kept-trace', 'browser-kept');
    recordTimelineSaveMark('browser-kept-trace', 'post-sent');

    expect(savedMarks().map(({ name }) => name.split('.').at(-1))).toEqual(['browser-kept', 'post-sent']);
  });

  it('attaches the measured byte sizes to the phase detail', () => {
    recordTimelineSaveMark('sized-trace', 'post-sent', { documentBytes: 321 });
    recordTimelineSaveMark('sized-trace', '200', { replyBytes: 654 });
    recordTimelineSaveMark('sized-trace', 'browser-kept', { browserWriteBytes: 987 });

    expect(savedMarks().map(({ name, detail }) => [name.split('.').at(-1), detail])).toEqual([
      ['post-sent', { correlation: expect.any(Number), phase: 'post-sent', sizes: { documentBytes: 321 } }],
      ['200', { correlation: expect.any(Number), phase: '200', sizes: { replyBytes: 654 } }],
      ['browser-kept', { correlation: expect.any(Number), phase: 'browser-kept', sizes: { browserWriteBytes: 987 } }],
    ]);
  });

  it('omits sizes that were not measured', () => {
    recordTimelineSaveMark('unsized-trace', 'post-sent');
    recordTimelineSaveMark('unsized-trace', '200', { replyBytes: undefined });

    expect(savedMarks().map(({ detail }) => detail)).toEqual([
      { correlation: expect.any(Number), phase: 'post-sent' },
      { correlation: expect.any(Number), phase: '200' },
    ]);
  });

  it('drops malformed sizes instead of throwing', () => {
    const malformed = {
      documentBytes: Number.NaN,
      replyBytes: Number.POSITIVE_INFINITY,
      browserWriteBytes: -1,
    } as TimelineSaveMarkSizes;
    expect(() => recordTimelineSaveMark('malformed-trace', 'post-sent', malformed)).not.toThrow();

    recordTimelineSaveMark('malformed-trace', 'browser-kept', { browserWriteBytes: 2.5 });
    recordTimelineSaveMark('malformed-trace', '200', { documentBytes: 12, replyBytes: -1 });

    expect(savedMarks().map(({ detail }) => detail)).toEqual([
      { correlation: expect.any(Number), phase: 'post-sent' },
      { correlation: expect.any(Number), phase: 'browser-kept' },
      { correlation: expect.any(Number), phase: '200', sizes: { documentBytes: 12 } },
    ]);
  });

  it('keeps the sixty-four mark retention bound when phases carry sizes', () => {
    for (let index = 0; index < 17; index += 1) {
      const traceId = `sized-bounded-save-${index}`;
      recordTimelineSaveMark(traceId, 'gesture-end', { browserWriteBytes: index });
      recordTimelineSaveMark(traceId, 'post-sent', { documentBytes: index });
      recordTimelineSaveMark(traceId, 'browser-kept', { browserWriteBytes: index });
      recordTimelineSaveMark(traceId, '200', { replyBytes: index });
    }

    const marks = savedMarks();
    expect(marks).toHaveLength(64);
    expect(new Set(marks.map(({ name }) => name.match(/^astrid\.save\.(\d+)\./)?.[1])).size).toBe(16);
  });

  it('measures a payload in UTF-8 bytes and reports an unserializable value as absent', () => {
    expect(timelineSaveJsonBytes({ label: 'a' })).toBe(13);
    expect(timelineSaveJsonBytes('é')).toBe(4);
    const circular: Record<string, unknown> = {};
    circular.self = circular;
    expect(timelineSaveJsonBytes(circular)).toBeUndefined();
  });
});
