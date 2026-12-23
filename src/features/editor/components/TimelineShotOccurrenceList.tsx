import React, { useMemo } from 'react';
import type { CanonicalShotOccurrence } from '@/tools/video-editor/data/shotCompositionAdapter';
import { shotName } from '@/tools/travel-between-images/pages/localTimelineShotModel';

function formatSeconds(ms: number): string {
  const seconds = Math.max(0, ms) / 1000;
  const minutes = Math.floor(seconds / 60);
  return `${minutes}:${(seconds - minutes * 60).toFixed(2).padStart(5, '0')}`;
}

/** Read-only list of the open timeline's canonical shot occurrences, in timeline order. */
export function TimelineShotOccurrenceList({
  occurrences,
  onSeek,
}: {
  occurrences: readonly CanonicalShotOccurrence[];
  onSeek: ((seconds: number) => void) | null;
}) {
  const ordered = useMemo(
    () => [...occurrences].sort((a, b) => a.atMs - b.atMs || a.ordinal - b.ordinal),
    [occurrences],
  );

  return (
    <ol data-testid="timeline-shot-occurrences" className="flex h-full min-h-0 flex-col gap-1 overflow-y-auto p-2">
      {ordered.map((occurrence, index) => (
        <li key={occurrence.occurrenceId}>
          <button
            type="button"
            disabled={!onSeek}
            onClick={() => onSeek?.(occurrence.atMs / 1000)}
            title={`Occurrence ${occurrence.occurrenceId}`}
            className="flex w-full items-center gap-2 rounded-md border border-border bg-card/80 px-2 py-1 text-left text-xs hover:border-accent"
          >
            <span className="w-5 shrink-0 text-right text-[10px] text-muted-foreground">{index + 1}</span>
            <span className="min-w-0 flex-1 truncate text-foreground">{shotName(occurrence)}</span>
            <span className="shrink-0 tabular-nums text-[10px] text-muted-foreground">
              {formatSeconds(occurrence.atMs)}–{formatSeconds(occurrence.atMs + occurrence.durationMs)}
            </span>
          </button>
        </li>
      ))}
    </ol>
  );
}
