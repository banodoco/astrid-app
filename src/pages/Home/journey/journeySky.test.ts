import { describe, expect, it, vi } from 'vitest';
import { createPublicAstridSkySession } from '../publicAstridSkySession';
import { DUSK_SWITCH, skyState } from '../publicAstridSkyRender';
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

  it('brings up the moon through the short gap after sunset', () => {
    const session = createSession();
    session.setManualHours(session.getSnapshot().times.sunset + 0.1);
    expect(session.getSnapshot().state.body).toBe('none');
    setJourneySky(session, 1);
    expect(journeySkyFrame(session.getSnapshot(), 180, 120, 120).state.body).toBe('moon');
    session.destroy();
  });
});
