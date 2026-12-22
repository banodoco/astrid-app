import { useSyncExternalStore } from 'react';

/**
 * How this viewer listens to and watches the preview: listening volume, mute and playback
 * speed. They belong to the person at this screen, never to the timeline, so they
 * change only the preview Player (Remotion multiplies its own volume into every clip's level)
 * and never the timeline's audio levels or an export.
 *
 * Plan 24 `R1.16` — every live player keeps its own volume, mute and speed. The store is
 * keyed by panel id, so two players side by side are independent: moving one slider or
 * choosing a speed touches only that player, and each keeps its own settings when focus
 * moves between them. A player that belongs to no panel uses `STANDALONE_PREVIEW_PANEL_ID`.
 *
 * Volume and mute are remembered on this device, per panel, the way a video site remembers
 * them. Speed lasts for the session: a film that plays fast on the next visit would surprise.
 */
export interface PreviewPlaybackPreferences {
  /** Listening level, 0 to 1. */
  volume: number;
  muted: boolean;
  /** Player speed; 1 is real time. */
  rate: number;
}

export const PREVIEW_PLAYBACK_STORAGE_KEY = 'astrid:previewPlayback';
/** The panel key a player that belongs to no panel registry keeps its settings under. */
export const STANDALONE_PREVIEW_PANEL_ID = 'preview:standalone';
export const PREVIEW_PLAYBACK_RATES = [0.5, 0.75, 1, 1.25, 1.5, 2] as const;

const DEFAULT_PREFERENCES: PreviewPlaybackPreferences = { volume: 1, muted: false, rate: 1 };

function clampVolume(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : null;
}

/** Persisted shape: one `{ volume, muted }` per panel id. Speed stays session-only. */
type StoredPreferences = Record<string, { volume: number; muted: boolean }>;

function readStored(): StoredPreferences {
  try {
    const raw = window.localStorage.getItem(PREVIEW_PLAYBACK_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, { volume?: unknown; muted?: unknown } | null> | null;
    const stored: StoredPreferences = {};
    for (const [panelId, value] of Object.entries(parsed ?? {})) {
      if (!value || typeof value !== 'object') continue;
      stored[panelId] = {
        volume: clampVolume(value.volume) ?? DEFAULT_PREFERENCES.volume,
        muted: value.muted === true,
      };
    }
    return stored;
  } catch {
    return {};
  }
}

function writeStored(stored: StoredPreferences): void {
  try {
    window.localStorage.setItem(PREVIEW_PLAYBACK_STORAGE_KEY, JSON.stringify(stored));
  } catch {
    // Private windows and blocked storage keep the choice for this page only.
  }
}

// Panel ids are runtime values (a shell invents them), so the store is a Map rather than a
// fixed record; entries are added on first write and read back per panel.
let current: Map<string, PreviewPlaybackPreferences> | null = null;
const listeners = new Set<() => void>();

function store(): Map<string, PreviewPlaybackPreferences> {
  if (current === null) {
    const stored = typeof window === 'undefined' ? {} : readStored();
    current = new Map(
      Object.entries(stored).map(([panelId, value]) => [panelId, { ...DEFAULT_PREFERENCES, ...value }]),
    );
  }
  return current;
}

export function getPreviewPlaybackPreferences(panelId: string): PreviewPlaybackPreferences {
  return store().get(panelId) ?? DEFAULT_PREFERENCES;
}

export function setPreviewPlaybackPreferences(panelId: string, patch: Partial<PreviewPlaybackPreferences>): void {
  const previous = getPreviewPlaybackPreferences(panelId);
  const volume = patch.volume === undefined ? previous.volume : (clampVolume(patch.volume) ?? previous.volume);
  const rate = patch.rate !== undefined && Number.isFinite(patch.rate) && patch.rate > 0 ? patch.rate : previous.rate;
  const next = { ...previous, ...patch, volume, rate };
  if (next.volume === previous.volume && next.muted === previous.muted && next.rate === previous.rate) return;
  const panels = store();
  panels.set(panelId, next);
  if (next.volume !== previous.volume || next.muted !== previous.muted) {
    const persisted: StoredPreferences = {};
    for (const [key, prefs] of panels) persisted[key] = { volume: prefs.volume, muted: prefs.muted };
    writeStored(persisted);
  }
  for (const listener of listeners) listener();
}

/** Mute toggles back to the last audible level; unmuting at zero brings the level back to half. */
export function togglePreviewMuted(panelId: string): void {
  const { muted, volume } = getPreviewPlaybackPreferences(panelId);
  if (muted || volume === 0) setPreviewPlaybackPreferences(panelId, { muted: false, volume: volume === 0 ? 0.5 : volume });
  else setPreviewPlaybackPreferences(panelId, { muted: true });
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function usePreviewPlaybackPreferences(panelId: string): PreviewPlaybackPreferences {
  return useSyncExternalStore(subscribe, () => getPreviewPlaybackPreferences(panelId), () => DEFAULT_PREFERENCES);
}

/** Tests only: forget the in-memory copy so the next read comes from storage again. */
export function resetPreviewPlaybackPreferencesForTests(): void {
  current = null;
}

/**
 * Plan 24 `LW-4` — auto-solo. With two or more live players side by side, only the panel
 * the artist is working in is audible, so one live video is never deafened or hijacked by
 * another; every other live player keeps decoding its frame and its own state and simply
 * stays silent until focus returns to it.
 *
 * Plan 24 `R1.16` — the caller passes the *resolved* focus (the focused panel, or the
 * primary panel when nothing is focused yet). Exactly one player is therefore audible on
 * initial mount and after the focused player is removed, instead of every player being
 * audible while focus is null. A standalone player that belongs to no panel registry keeps
 * its own `audible` default and never calls this.
 */
export function isPreviewPanelAudible(audiblePanelId: string | null | undefined, panelId: string): boolean {
  return Boolean(audiblePanelId) && audiblePanelId === panelId;
}
