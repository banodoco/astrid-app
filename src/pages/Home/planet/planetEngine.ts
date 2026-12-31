import type { PublicAstridSkySceneSnapshot } from '../publicAstridSkySession';
import { planetAngle, planetCamera, planetSun } from './planetTime';

export type PlanetTime = Pick<PublicAstridSkySceneSnapshot, 'hours' | 'times'>;
export interface PlanetCallbacks {
  onReady: () => void;
  onLost: () => void;
  onStudio: () => void;
  onTimeChange: (hours: number) => void;
}

/**
 * Living planet engine boundary.
 *
 * The scene is the standalone Astrid Living Planet build
 * (https://github.com/xliry/astrid-living-planet, vendored under
 * `public/living-planet/`; see its EMBED.md). It owns a full page of
 * global DOM, keyboard handling and a WebGL render loop, so it runs in a
 * same-origin iframe behind this boundary instead of inside the app page:
 * the host keeps the frame connected until disposal.
 */
export interface PlanetEngineAPI {
  setTimeOfDay: (time: PlanetTime) => void;
  finishDenoise: () => void;
  tune: (zoom: number, yawDeg: number) => void;
  setPaused: (paused: boolean) => void;
  dispose: () => void;
}

const FRAME_CLASS = 'astrid-vision-planet-frame';
const TIME_MESSAGE = 'living-planet:time';
const SET_TIME_MESSAGE = 'living-planet:set-time';

function wrapHours(hours: number): number {
  return ((hours % 24) + 24) % 24;
}

function frameSrc({ hours, times }: PlanetTime): string {
  const hour = wrapHours(hours);
  const params = new URLSearchParams({ angle: String(planetAngle(hour)), zoom: planetCamera.zoom.toFixed(2), hour: String(hour) });
  for (const [key, value] of Object.entries(planetSun(times))) params.set(key, String(value));
  return `living-planet/index.html?embed&${params}&v=31`;
}

export function initPlanetEngine(
  parent: HTMLDivElement,
  callbacks: PlanetCallbacks,
  initial: PlanetTime,
): PlanetEngineAPI {
  const frame = document.createElement('iframe');
  frame.className = FRAME_CLASS;
  frame.title = 'Astrid living planet, an interactive 3D scene';
  frame.src = `${import.meta.env.BASE_URL ?? '/'}${frameSrc(initial)}`;
  parent.append(frame);

  let disposed = false;
  let paused = false;
  const sendPause = () => frame.contentWindow?.postMessage({ type: 'living-planet:set-paused', paused }, location.origin);
  let current: Document | null = null;
  const lost = () => {
    if (!disposed) callbacks.onLost();
  };
  // The draw can precede iframe load or arrive while a route is hidden.
  // Read the durable state of the current document at every boundary.
  function reconcileReady() {
    if (!disposed && !paused && current === frame.contentDocument &&
      current?.documentElement.hasAttribute('data-drawn')) callbacks.onReady();
  }
  function detach() {
    current?.removeEventListener('webglcontextlost', lost, true);
    current?.defaultView?.removeEventListener('pagehide', lost);
  }
  function loaded() {
    if (current) lost();
    detach();
    current = frame.contentDocument;
    // postMessage alone can land after the compositor has cleared the iframe.
    current?.addEventListener('webglcontextlost', lost, true);
    current?.defaultView?.addEventListener('pagehide', lost);
    // Clock changes can predate the embed's message listener. Reconcile
    // them against the URL seed before asking for the first visible frame.
    const latest = { hours: lastHours, times: lastSun };
    lastHours = initial.hours;
    lastSun = initial.times;
    api.setTimeOfDay(latest);
    sendPause();
    reconcileReady();
  }
  frame.addEventListener('load', loaded);

  // The sky session synchronously publishes each scrub back to its subscribers.
  // Remember both directions at full precision, including sub-minute changes.
  let lastHours = initial.hours;
  let lastSun = initial.times;
  const onMessage = (event: MessageEvent) => {
    if (disposed || event.source !== frame.contentWindow || event.origin !== location.origin) return;
    const data = event.data as { type?: unknown; hours?: unknown; userDriven?: unknown } | null;
    if (data?.type === 'living-planet:lost') {
      if (!current?.documentElement.hasAttribute('data-drawn')) lost();
      return;
    }
    if (data?.type === 'living-planet:ready') {
      // A WindowProxy survives a reload; ignore queued replies from a retired document.
      reconcileReady();
      return;
    }
    if (!paused && data?.type === 'living-planet:studio' && current === frame.contentDocument) {
      callbacks.onStudio();
      return;
    }
    if (paused || data?.type !== TIME_MESSAGE || data.userDriven !== true ||
      typeof data.hours !== 'number' || !Number.isFinite(data.hours)) return;
    lastHours = wrapHours(data.hours);
    callbacks.onTimeChange(data.hours);
  };
  window.addEventListener('message', onMessage);

  const api: PlanetEngineAPI = {
    finishDenoise: () => {
      if (!disposed) frame.contentWindow?.postMessage({ type: 'living-planet:denoise-finish' }, location.origin);
    },
    setTimeOfDay: ({ hours, times }) => {
      if (disposed || !Number.isFinite(hours)) return;
      const next = wrapHours(hours);
      if (Math.abs(next - lastHours) < 1e-9 && lastSun.sunrise === times.sunrise && lastSun.sunset === times.sunset) return;
      lastSun = times;
      lastHours = next;
      frame.contentWindow?.postMessage({ type: SET_TIME_MESSAGE, hours: next, sun: planetSun(times) }, location.origin);
    },
    tune: (zoom, yawDeg) => {
      if (disposed) return;
      frame.contentWindow?.postMessage({ type: 'living-planet:tune', zoom, yawDeg, pitchDeg: 0 }, location.origin);
    },
    setPaused: (value) => {
      if (disposed || paused === value) return;
      paused = value;
      sendPause();
      if (!paused) reconcileReady();
    },
    dispose: () => {
      if (disposed) return;
      disposed = true;
      window.removeEventListener('message', onMessage);
      frame.removeEventListener('load', loaded);
      detach();
      frame.remove();
    },
  };
  return api;
}
