import { describe, expect, it, vi } from 'vitest';
import { createPublicAstridSkySession, journeyHoursSpan } from '../publicAstridSkySession';
import { DUSK_SWITCH } from '../publicAstridSkyRender';
import { journeySkyOpacity, setJourneySky } from './journeySky';

const environment = { visible: true, phone: false, reducedMotion: false };
const noon = Date.UTC(2026, 2, 20, 12);
function createSession(overrides = {}, now = () => noon) {
  const session = createPublicAstridSkySession({ environment: { ...environment, ...overrides }, now });
  session.patchSettings({ location: 'Europe/London' });
  return session;
}

describe('journey sky', () => {
  it('keeps the artwork faint while the moving sky and the reading palette disagree', () => {
    expect(journeySkyOpacity(0)).toEqual({ onLight: 1, onDark: 0.15 });
    expect(journeySkyOpacity(DUSK_SWITCH.at)).toEqual({ onLight: 0.15, onDark: 0.15 });
    expect(journeySkyOpacity(1)).toEqual({ onLight: 0.15, onDark: 0.85 });
    const evening = Array.from({ length: 101 }, (_, i) => journeySkyOpacity(i / 100));
    for (const [i, level] of evening.entries()) {
      if (i === 0) continue;
      expect(level.onLight).toBeLessThanOrEqual(evening[i - 1].onLight);
      expect(level.onDark).toBeGreaterThanOrEqual(evening[i - 1].onDark);
    }
  });

  it('distinguishes dawn, dusk, midnight and polar extremes', () => {
    const times = { sunrise: 6, sunset: 18 };
    expect(journeyHoursSpan(5.99, times)).toBeCloseTo(18.01);
    expect(journeyHoursSpan(18.01, times)).toBeCloseTo(17.99);
    expect(journeyHoursSpan(23, times)).toBe(13);
    expect(journeyHoursSpan(3, { sunrise: 12, sunset: 12 })).toBe(12);
    expect(journeyHoursSpan(3, { sunrise: -0.01, sunset: 24.01 })).toBe(12);
  });

  it('previews the next theme from the held arc without advancing the sky', () => {
    const session = createSession();
    setJourneySky(session, 1 / 48, 0);
    const controls = vi.fn();
    const raster = vi.fn();
    session.subscribeControls(controls);
    session.subscribeRaster(raster);
    const original = session.getSnapshot();
    expect(session.changesThemeAt(1 / 3)).toBe(false);
    expect(session.changesThemeAt(2 / 3)).toBe(true);
    expect(session.getSnapshot()).toBe(original);
    expect(controls).not.toHaveBeenCalled();
    expect(raster).not.toHaveBeenCalled();

    // It is still noon in the picture, but the chapter has night ink.
    setJourneySky(session, 1 / 48, 2 / 3);
    expect(session.changesThemeAt(1 / 3)).toBe(true);
    expect(session.changesThemeAt(1)).toBe(false);
    session.setManualHours(12);
    expect(session.changesThemeAt(1)).toBe(false);
    setJourneySky(session, 0);
    expect(session.changesThemeAt(1)).toBe(false);
    session.destroy();
  });

  it('updates the raster once per step and the reading palette only at boundaries', () => {
    const session = createSession();
    const home = document.createElement('main');
    session.registerPaletteTarget(home, 'home');
    const controls = vi.fn();
    const raster = vi.fn();
    session.subscribeControls(controls);
    session.subscribeRaster(raster);
    for (let i = 1; i <= 48; i++) {
      setJourneySky(session, i / 48, 0);
      setJourneySky(session, i / 48 + 0.001, 0);
    }
    expect(raster).toHaveBeenCalledTimes(48);
    expect(controls).not.toHaveBeenCalled();
    expect(session.getSnapshot().state.body).toBe('moon');
    expect(home.dataset.theme).toBe('light');
    setJourneySky(session, 1, 1);
    expect(controls).toHaveBeenCalledTimes(1);
    expect(home.dataset.theme).toBe('dark');
    expect(home.style.getPropertyValue('--astrid-paper')).toBe(session.getControlsSnapshot().palette.paper);
    session.destroy();
  });

  it('restores clock time for Vision and reuses the original arc after returning', () => {
    let time = noon;
    const session = createSession({}, () => time);
    setJourneySky(session, 0.5);
    const midpoint = session.getSnapshot().hours;
    time += 3600000;
    const vision = document.createElement('main');
    const release = session.registerPaletteTarget(vision, 'vision');
    setJourneySky(session, 1);
    expect(session.getSnapshot().hours).toBe(13);
    release();
    setJourneySky(session, 0.5);
    expect(session.getSnapshot().hours).toBe(midpoint);
    setJourneySky(session, 0);
    expect(session.getSnapshot().hours).toBe(13);
    session.destroy();
  });

  it('holds the whole finale at its chapter stop for reduced motion', () => {
    const session = createSession({ phone: true, reducedMotion: true });
    setJourneySky(session, 2 / 3, 2 / 3);
    const edit = session.getSnapshot();
    setJourneySky(session, 34 / 48, 2 / 3);
    expect(session.getSnapshot()).toBe(edit);
    setJourneySky(session, 40 / 48, 1);
    const end = session.getSnapshot();
    setJourneySky(session, 1, 1);
    expect(session.getSnapshot()).toBe(end);
    session.destroy();
  });

  it.each([{ phone: true }, { reducedMotion: true }])(
    'steps by section with %o and respects manual hours',
    (options) => {
      const session = createSession(options);
      setJourneySky(session, 0.4, 1 / 3);
      const first = session.getSnapshot();
      setJourneySky(session, 0.5, 1 / 3);
      expect(session.getSnapshot()).toBe(first);
      session.setManualHours(9);
      setJourneySky(session, 1);
      expect(session.getSnapshot().hours).toBe(9);
      session.setNow();
      expect(session.getSnapshot().state.body).toBe('moon');
      session.destroy();
    },
  );
});
