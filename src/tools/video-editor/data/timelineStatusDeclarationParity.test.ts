import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { outputTimeline, projectOutputTimelineConfig } from './timelineOutputProjection.ts';

// Plan 126 RS1.9. The same bytes are at astrid-runtime tests/fixtures/ and
// astrid-agent tests/fixtures/timeline-status/.
const FIXTURE = resolve(import.meta.dirname, '../../../../tests/fixtures/timeline-status/timeline_status_declaration_parity.json');
const FIXTURE_SHA256 = '218f05d167c623d4899936e2fc99f03591140ed933934dc4bf1e0c7648b33ab3';

type Row = Record<string, unknown>;
type Case = { id: string; declarations: null | unknown[]; kept?: string[]; refused?: boolean };

function cases(): { id: string; timeline: Row; expected: string[] | null }[] {
  const bytes = readFileSync(FIXTURE);
  expect(createHash('sha256').update(bytes).digest('hex')).toBe(FIXTURE_SHA256);
  const fixture = JSON.parse(bytes.toString()) as { document: Row; cases: Case[] };
  return fixture.cases.map((entry) => {
    const meta = entry.declarations === null ? {} : { meta: { astrid: { statuses: structuredClone(entry.declarations) } } };
    return { id: entry.id, timeline: { ...structuredClone(fixture.document), ...meta }, expected: entry.refused ? null : entry.kept! };
  });
}

/** The kept clip ids of `outputTimeline`, or null when it refuses the document. */
function kept(timeline: Row): string[] | null {
  try {
    return (outputTimeline(timeline).clips as Row[]).map((clip) => clip.id as string);
  } catch {
    return null;
  }
}

describe('timeline status declaration parity (Plan 126 RS1.9)', () => {
  it.each(cases())('keeps the fixture clips or refuses like Runtime and Agent: $id', ({ timeline, expected }) => {
    expect(kept(timeline)).toEqual(expected);
    if (expected === null) {
      expect(() => projectOutputTimelineConfig(timeline as never)).toThrow();
      return;
    }
    expect(projectOutputTimelineConfig(timeline as never).config.clips.map((clip) => clip.id)).toEqual(expected);
  });

  it('grants rendering only from the document, never from an undeclared status', () => {
    // RS1.7 is unchanged: the custom clip without a declaration in meta is not output.
    const document = JSON.parse(readFileSync(FIXTURE, 'utf8')).document as Row;
    expect(kept(structuredClone(document))).toEqual(['output-clip']);
  });
});
