import { useStore } from 'zustand';
import { createStore } from 'zustand/vanilla';
import type { CanonicalShotOccurrence } from '@/tools/video-editor/data/shotCompositionAdapter';

/**
 * What the open timeline editor publishes for the Shots panel, which renders outside the editor
 * runtime provider. `occurrences` is null while no timeline editor is mounted.
 */
export interface TimelineShotsState {
  occurrences: readonly CanonicalShotOccurrence[] | null;
  /** Moves the editor's playhead to a time in seconds; null while no editor is mounted. */
  seek: ((seconds: number) => void) | null;
}

export const timelineShotsStore = createStore<TimelineShotsState>(() => ({
  occurrences: null,
  seek: null,
}));

export function publishTimelineShots(next: TimelineShotsState): void {
  timelineShotsStore.setState(next);
}

export function clearTimelineShots(): void {
  timelineShotsStore.setState({ occurrences: null, seek: null });
}

export function useTimelineShots(): TimelineShotsState {
  return useStore(timelineShotsStore);
}
