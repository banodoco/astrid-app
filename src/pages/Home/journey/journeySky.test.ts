import { describe, expect, it, vi } from 'vitest';
import { createPublicAstridSkySession } from '../publicAstridSkySession';
import { createPublicAstridSkyRasterCache, DUSK_SWITCH, renderPublicAstridSky, skyDiscCentre, skyState } from '../publicAstridSkyRender';
import { journeySkyFrame, journeySkyOpacity, setJourneySky } from './journeySky';

const environment = { visible: true, phone: false, reducedMotion: false };
const noon = Date.UTC(2026, 2, 20, 12);
function createSession(overrides = {}, now = () => noon) {
  const session = createPublicAstridSkySession({
    environment: { ...environment, ...overrides },
    now,
  });
  session.patchSettings({ location: 'Europe/London' });
  return session;
}

describe('journey sky', () => {
  it('keeps the artwork faint during twilight', () => {
    expect(journeySkyOpacity(0)).toEqual({ onLight: 1, onDark: 0.15 });
    expect(journeySkyOpacity(DUSK_SWITCH.at)).toEqual({
      onLight: 0.15,
      onDark: 0.15,
    });
    expect(journeySkyOpacity(1)).toEqual({ onLight: 0.15, onDark: 0.85 });
    const closing = journeySkyOpacity(DUSK_SWITCH.at, 1);
    expect(closing.onLight).toBeGreaterThan(0.35);
    expect(closing.onDark).toBeGreaterThan(0.45);
    expect(journeySkyOpacity(0, 1).onLight).toBe(1);
    expect(journeySkyOpacity(1, 1).onDark).toBe(0.85);
    const evening = Array.from({ length: 101 }, (_, i) => journeySkyOpacity(i / 100));
    for (const [i, level] of evening.entries()) {
      if (i === 0) continue;
      expect(level.onLight).toBeLessThanOrEqual(evening[i - 1].onLight);
      expect(level.onDark).toBeGreaterThanOrEqual(evening[i - 1].onDark);
    }
  });

  it.each([
    [0, 'moon'],
    [8, 'sun'],
    [12, 'sun'],
    [17, 'sun'],
    [23, 'moon'],
  ])('frames the local body at %i without moving the clock or its palette', (hour, body) => {
    const session = createSession({}, () => noon + (Number(hour) - 12) * 3600000);
    const start = session.getSnapshot();
    const controls = vi.fn();
    const raster = vi.fn();
    session.subscribeControls(controls);
    session.subscribeRaster(raster);
    for (let i = 1; i <= 48; i++) {
      setJourneySky(session, i / 48);
      setJourneySky(session, i / 48 + 0.001);
    }
    const end = session.getSnapshot();
    expect(end.hours).toBe(hour);
    expect(end.state).toBe(start.state);
    expect(end.palette).toBe(start.palette);
    expect(session.getControlsSnapshot().hours).toBe(hour);
    expect(raster).toHaveBeenCalledTimes(48);
    expect(controls).not.toHaveBeenCalled();
    for (const [width, height, rows] of [
      [100, 220, 280],
      [360, 225, 225],
    ]) {
      const frame = journeySkyFrame(end, width, height, rows);
      expect(frame.state.body).toBe(body);
      expect(frame.state.progress).toBe(0.5);
      expect(frame.size * rows * 2).toBeLessThan(Math.min(width, height));
    }
    setJourneySky(session, 0);
    expect(session.getSnapshot()).toEqual(start);
    session.destroy();
  });

  it('keeps local time across Vision, Back, a manual choice and Now', () => {
    let time = noon;
    const session = createSession({}, () => time);
    setJourneySky(session, 1);
    time += 3600000;
    const release = session.registerPaletteTarget(document.createElement('main'), 'vision');
    setJourneySky(session, 1);
    expect(session.getSnapshot().journeyFocus).toBe(0);
    expect(session.getSnapshot().hours).toBe(13);
    release();
    setJourneySky(session, 1);
    expect(session.getSnapshot().hours).toBe(13);
    session.setManualHours(22);
    expect(journeySkyFrame(session.getSnapshot(), 90, 180, 230).state.body).toBe('moon');
    session.setNow();
    expect(session.getSnapshot().hours).toBe(13);
    expect(journeySkyFrame(session.getSnapshot(), 90, 180, 230).state.body).toBe('sun');
    session.destroy();
  });

  it.each([2, 9, 15, 22])('carries the centred closing disc forward from %i:00 without a reframing', (hour) => {
    const session = createSession();
    session.setManualHours(hour);
    setJourneySky(session, 1);
    const sky = session.getSnapshot();
    const frame = (replayOffset: number) => {
      const state = skyState((hour + replayOffset) % 24, sky.times);
      return journeySkyFrame({ ...sky, state, replayOffset }, 180, 120, 120);
    };
    const start = frame(0);
    expect(start.state.progress).toBe(0.5);
    expect(frame(0.25).state.progress).toBeGreaterThan(0.5);
    expect(frame(23.75).state.progress).toBeLessThan(0.5);
    const bodies = new Set<string>();
    let prior = start;
    for (let i = 1; i <= 240; i++) {
      const current = frame(i / 10);
      bodies.add(current.state.body);
      expect(current.size).toBe(start.size);
      expect(current.lift).toBe(start.lift);
      if (current.state.body === prior.state.body) {
        expect(current.state.progress).toBeGreaterThanOrEqual(prior.state.progress);
      } else {
        expect(prior.state.progress).toBeGreaterThan(0.94);
        expect(current.state.progress).toBeLessThan(0.06);
      }
      prior = current;
    }
    expect(bodies).toEqual(new Set(['sun', 'moon']));
    expect(frame(24)).toEqual(start);
    expect(session.getSnapshot().journeyFocus).toBe(1);
    session.destroy();
  });

  it.each([2, 7, 12, 17, 22])('moves directly to the centre at %i:00 and retraces the same path', (hours) => {
    const session = createSession();
    session.setManualHours(hours);
    const snap = session.getSnapshot();
    for (const [w, h, rows] of [[65, 150, 190], [254, 172, 172]]) {
      const frame = (journeyFocus: number) => journeySkyFrame({ ...snap, journeyFocus }, w, h, rows);
      const hero = frame(0);
      const start = skyDiscCentre(hero.state, hero.path, hero.size * (hero.state.body === 'moon' ? hero.moonScale : 1), hero.lift);
      const end = frame(1).centre!;
      expect(end.x).toBeCloseTo(0.5);
      expect(end.y).toBeCloseTo(0.5 - 0.05 * h / rows);
      for (const f of [0.01, 0.25, 0.5, 0.75, 1, 0.25, 0.01]) {
        const pose = frame(f);
        expect(pose.centre!.x).toBeCloseTo(start.x + f * (end.x - start.x));
        expect(pose.centre!.y).toBeCloseTo(start.y + f * (end.y - start.y));
        expect(pose.state.night).toBe(hero.state.night);
        expect(pose.state.hours).toBe(hero.state.hours);
      }
    }
    session.destroy();
  });

  it.each(['dusk', 'dawn'])('keeps the horizon empty at the top and shows one continuous disc at %s', (side) => {
    const session = createSession();
    const cache = createPublicAstridSkyRasterCache();
    const times = { sunrise: 6, sunset: 18 };
    const snap = session.getSnapshot();
    const frame = (minutes: number, journeyFocus = 1) => {
      const hours = side === 'dusk' ? 18 + minutes / 60 : 6 - minutes / 60;
      const state = skyState(hours, times);
      return journeySkyFrame({ ...snap, state, times, journeyFocus }, 180, 120, 120);
    };
    const draw = (pose: ReturnType<typeof frame>) => renderPublicAstridSky({
      ...pose, columns: 180, rows: 120, layer: 'sky', phase: 0.4, intensity: 0.4,
    }, undefined, cache);
    expect(frame(20, 0).state.body).toBe('none');
    expect(draw(frame(20, 0)).some(Boolean)).toBe(false);
    expect(frame(0).twilightSun).toBeCloseTo(1);
    expect(frame(22.5).twilightSun).toBeCloseTo(0.5);
    expect(frame(44.99).twilightSun).toBeCloseTo(0);
    const origin = frame(2, 0.5).centre!;
    expect(origin.x > 0.5).toBe(side === 'dusk');
    for (const minutes of [-1, 0, 10, 22.5, 35, 44.99, 46]) {
      const pose = frame(minutes);
      expect(pose.centre!.x).toBeCloseTo(0.5);
      expect(pose.centre!.y).toBeCloseTo(0.45);
      expect(draw(pose)[4 * (54 * 180 + 90) + 3]).toBeGreaterThan(0);
    }
    const map = cache.moon;
    expect(map).toBeTruthy();
    for (const f of [0.04, 0.25, 0.5, 0.75, 1]) {
      draw(frame(15, f));
      expect(cache.moon).toBe(map);
    }
    session.destroy();
  });
});
