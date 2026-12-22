import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  getPreviewPlaybackPreferences,
  PREVIEW_PLAYBACK_STORAGE_KEY,
  resetPreviewPlaybackPreferencesForTests,
  setPreviewPlaybackPreferences,
  togglePreviewMuted,
} from './previewPlaybackPreferences.ts';

// Plan 24 `R1.16` — volume, mute and speed belong to one panel, so every call names its player.
const MAIN = 'preview:main';
const SIDE = 'preview:side';

beforeEach(() => {
  window.localStorage.clear();
  resetPreviewPlaybackPreferencesForTests();
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('previewPlaybackPreferences', () => {
  it('starts with the viewer defaults', () => {
    expect(getPreviewPlaybackPreferences(MAIN)).toEqual({ volume: 1, muted: false, rate: 1 });
  });

  it('persists volume and mute per panel and reads them again after resetting module state', () => {
    setPreviewPlaybackPreferences(MAIN, { volume: 0.4, muted: true });

    expect(JSON.parse(window.localStorage.getItem(PREVIEW_PLAYBACK_STORAGE_KEY)!)).toEqual({
      [MAIN]: { volume: 0.4, muted: true },
    });

    resetPreviewPlaybackPreferencesForTests();
    expect(getPreviewPlaybackPreferences(MAIN)).toEqual({ volume: 0.4, muted: true, rate: 1 });
  });

  it('keeps each panel independent, so one player never changes another', () => {
    setPreviewPlaybackPreferences(MAIN, { volume: 0.4, muted: true });
    setPreviewPlaybackPreferences(SIDE, { volume: 0.8, rate: 1.5 });

    expect(getPreviewPlaybackPreferences(MAIN)).toEqual({ volume: 0.4, muted: true, rate: 1 });
    expect(getPreviewPlaybackPreferences(SIDE)).toEqual({ volume: 0.8, muted: false, rate: 1.5 });

    // Both survive a reload: the persisted map holds a row per panel.
    resetPreviewPlaybackPreferencesForTests();
    expect(getPreviewPlaybackPreferences(MAIN)).toEqual({ volume: 0.4, muted: true, rate: 1 });
    expect(getPreviewPlaybackPreferences(SIDE)).toEqual({ volume: 0.8, muted: false, rate: 1 });
  });

  it('keeps rate in memory without writing it to storage', () => {
    setPreviewPlaybackPreferences(MAIN, { rate: 1.5 });

    expect(getPreviewPlaybackPreferences(MAIN)).toEqual({ volume: 1, muted: false, rate: 1.5 });
    expect(window.localStorage.getItem(PREVIEW_PLAYBACK_STORAGE_KEY)).toBeNull();
  });

  it('falls back on corrupt JSON and clamps numeric volumes from storage', () => {
    window.localStorage.setItem(PREVIEW_PLAYBACK_STORAGE_KEY, '{bad json');
    resetPreviewPlaybackPreferencesForTests();
    expect(getPreviewPlaybackPreferences(MAIN)).toEqual({ volume: 1, muted: false, rate: 1 });

    window.localStorage.setItem(PREVIEW_PLAYBACK_STORAGE_KEY, JSON.stringify({ [MAIN]: { volume: 2, muted: true } }));
    resetPreviewPlaybackPreferencesForTests();
    expect(getPreviewPlaybackPreferences(MAIN)).toEqual({ volume: 1, muted: true, rate: 1 });

    window.localStorage.setItem(PREVIEW_PLAYBACK_STORAGE_KEY, JSON.stringify({ [MAIN]: { volume: -0.25 } }));
    resetPreviewPlaybackPreferencesForTests();
    expect(getPreviewPlaybackPreferences(MAIN).volume).toBe(0);
  });

  it('keeps reads and writes safe when localStorage throws', () => {
    vi.spyOn(window.localStorage, 'getItem').mockImplementation(() => { throw new Error('storage blocked'); });
    expect(getPreviewPlaybackPreferences(MAIN)).toEqual({ volume: 1, muted: false, rate: 1 });

    vi.spyOn(window.localStorage, 'setItem').mockImplementation(() => { throw new Error('storage blocked'); });
    expect(() => setPreviewPlaybackPreferences(MAIN, { volume: 0.35, muted: true })).not.toThrow();
    expect(getPreviewPlaybackPreferences(MAIN)).toEqual({ volume: 0.35, muted: true, rate: 1 });
  });

  it('toggles mute back to the previous volume and restores half volume from zero', () => {
    setPreviewPlaybackPreferences(MAIN, { volume: 0.7 });
    togglePreviewMuted(MAIN);
    expect(getPreviewPlaybackPreferences(MAIN)).toMatchObject({ volume: 0.7, muted: true });
    togglePreviewMuted(MAIN);
    expect(getPreviewPlaybackPreferences(MAIN)).toMatchObject({ volume: 0.7, muted: false });

    setPreviewPlaybackPreferences(MAIN, { volume: 0 });
    togglePreviewMuted(MAIN);
    expect(getPreviewPlaybackPreferences(MAIN)).toMatchObject({ volume: 0.5, muted: false });
  });
});
