#!/usr/bin/env node
/**
 * The Recorder panel recording in a real Chrome, with the pack's real engine.
 *
 * The page is `examples/recorder-panel-shots?scenario=live`: the pack's own extension,
 * mounted through the App's panel host, with its real recording engine, IndexedDB,
 * Web Locks, MediaRecorder and audio worklet. Chromium supplies the camera and the
 * microphone (`--use-fake-device-for-media-stream`), and says yes to the permission
 * prompt (`--use-fake-ui-for-media-stream`). Only the documents surface and the
 * editor's Stop bar are stand-ins. This script drives the page with real input —
 * clicks and key presses — and reads back what the browser kept.
 *
 * It takes, for each of light and dark and for the 320 px sidebar and the 1440 px full
 * screen, one camera take from the Record tab to the takes list, and checks it. It
 * also takes one voice-only take, one take that goes full screen and back in the
 * middle, and the permission-refused state in a browser that is not allowed the devices.
 *
 * Lens view is proved here too, in a real window: at 1440x900 and 900x600, light and dark, with the
 * browser's own picture and with a bright one made on a canvas (to see the words over it), one
 * take from the sidebar through lens view to the saved take, asserting where the first line is
 * (12 px or less from the top of the window), that the preview is playing, that Stop is
 * visible and not covered, what Show me does, and that the take saves complete. A take that
 * enters lens view and is left with Escape in the middle is proved as the full-screen one is.
 *
 * Nothing is asserted about how any of it looks. The images are there to be looked at.
 *
 *   ASTRID_CHECKOUT=/path/to/astrid-agent \
 *   npx vite build --config examples/recorder-panel-shots/vite.config.ts && \
 *   ASTRID_CHECKOUT=/path/to/astrid-agent node scripts/shots/recorder-live-proof.mjs
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';
import { previewServer, settle } from './previewServer.mjs';

const repoRoot = path.resolve(fileURLToPath(new URL('../..', import.meta.url)));
const configPath = path.join(repoRoot, 'examples/recorder-panel-shots/vite.config.ts');
const outDir = path.join(process.env.SHOTS_OUT_DIR?.trim() || path.join(repoRoot, 'artifacts/recorder-panel-shots'), 'live');
const port = Number(process.env.SHOTS_PORT?.trim() || 4322);
const preview = previewServer({ repoRoot, configPath, port });

const SIDEBAR = { width: 320, height: 800 };
const FULL_SCREEN = { width: 1440, height: 900 };
const WINDOW_SMALL = { width: 900, height: 600 };
const SIZES = { sidebar: SIDEBAR, fullscreen: FULL_SCREEN, '1440x900': FULL_SCREEN, '900x600': WINDOW_SMALL };
const THEMES = ['light', 'dark'];

const RECORD_ROOT = '[data-testid="astrid-recorder-record"]';
const SETUP = '[data-testid="astrid-recorder-setup"]';
const LIVE = '[data-testid="astrid-recorder-live"]';
const AREA = `${LIVE} [role="group"]`;
const AFTER = '[data-testid="astrid-recorder-after"]';
const TAKES = '[data-testid="astrid-recorder-takes"]';
const COUNTDOWN = '[data-testid="astrid-recorder-countdown"]';
const HEARD = '[data-testid="astrid-recorder-heard"]';
const LEVEL = '[data-testid="astrid-recorder-level"]';
const PREVIEW = '[data-testid="astrid-recorder-preview"]';
const POSITION = '[data-testid="astrid-recorder-position"]';
const TROUBLE = '[data-testid="astrid-recorder-trouble"]';
const FULLSCREEN_BUTTON = '[aria-label="Full screen Recorder"]';
const EXIT_BUTTON = '[aria-label="Back to sidebar"]';
const FRAME = '[data-panel-fullscreen-frame]';
const BAR = '[data-testid="astrid-recorder-lens-bar"]';
const PICTURE = '[data-testid="astrid-recorder-lens-picture"]';
const WORDS_LINE = '[data-testid="astrid-recorder-words"] li';
const LENS_PANEL = '[data-testid="astrid-recorder-panel"][data-lens="true"]';
const LENS_KEY = 'astrid.recorder.lens.v1';
const STAGE = (name) => `${RECORD_ROOT}[data-stage="${name}"]`;

/** Chromium's own camera and microphone, and a yes to the prompt for them. */
const DEVICE_FLAGS = [
  '--use-fake-device-for-media-stream',
  '--use-fake-ui-for-media-stream',
  '--autoplay-policy=no-user-gesture-required',
];

/**
 * Runs before the page's own code: notes every device request and every track it
 * hands back, and every MediaRecorder with the events it fires, so the proof can say
 * what the browser was asked for and what it did. Nothing here changes behaviour.
 */
const WATCH_MEDIA = () => {
  const watch = { calls: [], tracks: [], recorders: [] };
  Object.defineProperty(window, '__media', { value: watch });
  const devices = navigator.mediaDevices;
  const ask = devices.getUserMedia.bind(devices);
  devices.getUserMedia = async (constraints) => {
    watch.calls.push({ video: Boolean(constraints.video), audio: Boolean(constraints.audio), at: Math.round(performance.now()) });
    const stream = await ask(constraints);
    for (const track of stream.getTracks()) watch.tracks.push(track);
    return stream;
  };
  const Native = window.MediaRecorder;
  window.MediaRecorder = class extends Native {
    constructor(stream, options) {
      super(stream, options);
      const log = { mime: options?.mimeType ?? '', events: [] };
      watch.recorders.push(log);
      for (const type of ['start', 'stop', 'error', 'pause', 'resume']) {
        this.addEventListener(type, () => log.events.push({ type, at: Math.round(performance.now()) }));
      }
    }
  };
};

/**
 * A bright picture in place of the camera's own: a pale canvas with a moving band, so the words can be
 * judged over the brightest thing a camera shows. The microphone is the browser's own.
 */
const BRIGHT_CAMERA = () => {
  const devices = navigator.mediaDevices;
  const ask = devices.getUserMedia.bind(devices);
  devices.getUserMedia = async (constraints) => {
    const stream = await ask(constraints);
    if (!constraints.video) return stream;
    const canvas = document.createElement('canvas');
    canvas.width = 1280;
    canvas.height = 720;
    const context = canvas.getContext('2d');
    let frame = 0;
    const draw = () => {
      const fill = context.createLinearGradient(0, 0, 1280, 720);
      fill.addColorStop(0, '#ffffff');
      fill.addColorStop(1, '#fff3b0');
      context.fillStyle = fill;
      context.fillRect(0, 0, 1280, 720);
      context.fillStyle = '#ffe9a8';
      context.fillRect((frame * 8) % 1280, 0, 120, 720);
      frame += 1;
    };
    draw();
    window.setInterval(draw, 33);
    for (const track of stream.getVideoTracks()) {
      stream.removeTrack(track);
      track.stop();
    }
    stream.addTrack(canvas.captureStream(30).getVideoTracks()[0]);
    return stream;
  };
};

const checks = [];
const measured = [];
const written = [];

function check(journey, name, ok, detail = '') {
  checks.push({ journey, name, ok: Boolean(ok), detail: String(detail) });
}

function measure(journey, name, value) {
  measured.push({ journey, name, value });
}

async function openLive(browser, { theme, size, journey, bright = false }) {
  const page = await browser.newPage({ viewport: SIZES[size], deviceScaleFactor: 1 });
  const problems = [];
  page.on('pageerror', (error) => problems.push(`page error: ${error.message}`));
  page.on('console', (message) => {
    if (message.type() === 'error') problems.push(`console error: ${message.text()}`);
  });
  await page.addInitScript(WATCH_MEDIA);
  if (bright) await page.addInitScript(BRIGHT_CAMERA);
  await page.goto(`${preview.origin}/?scenario=live&theme=${theme}`, { waitUntil: 'load' });
  await page.waitForFunction(
    () => document.documentElement.dataset.shotsReady === 'ready' || document.documentElement.dataset.shotsFailed !== undefined,
    undefined,
    { timeout: 60_000 },
  );
  const failed = await page.evaluate(() => document.documentElement.dataset.shotsFailed ?? null);
  if (failed !== null) throw new Error(`${journey}: the page could not start: ${failed}`);
  return { page, problems };
}

async function shot(page, name, theme, size) {
  const file = path.join(outDir, `recorder-live--${name}--${theme}--${size}.png`);
  await page.screenshot({ path: file });
  written.push(path.relative(repoRoot, file));
}

async function goFullScreen(page) {
  await page.locator(FULLSCREEN_BUTTON).click();
  await page.waitForSelector(FRAME);
}

async function openRecordTab(page) {
  await page.locator('nav[aria-label="Views"]').getByRole('button', { name: 'Record', exact: true }).click();
  await page.waitForSelector(SETUP);
}

/** What the browser's database holds: every take of the panel, without its bytes. */
async function storedTakes(page) {
  return page.evaluate(
    () =>
      new Promise((resolve, reject) => {
        const open = indexedDB.open('astrid.recorder.takes');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const all = db.transaction('takes').objectStore('takes').getAll();
          all.onsuccess = () => {
            db.close();
            resolve(all.result);
          };
          all.onerror = () => reject(all.error);
        };
      }),
  );
}

/** The saved file of a take (the repaired copy when there is one) written to disk, so it can be played elsewhere. */
async function saveTakeFile(page, take, name) {
  const encoded = await page.evaluate(
    (id) =>
      new Promise((resolve, reject) => {
        const open = indexedDB.open('astrid.recorder.takes');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const db = open.result;
          const get = db.transaction('repairs').objectStore('repairs').get(id);
          get.onsuccess = () => {
            db.close();
            const reader = new FileReader();
            reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '');
            reader.onerror = () => reject(reader.error);
            if (get.result?.blob) reader.readAsDataURL(get.result.blob);
            else resolve('');
          };
          get.onerror = () => reject(get.error);
        };
      }),
    take.id,
  );
  if (encoded === '') return;
  const file = path.join(outDir, name);
  fs.writeFileSync(file, Buffer.from(encoded, 'base64'));
  written.push(path.relative(repoRoot, file));
}

const mediaState = (page) =>
  page.evaluate(() => ({
    calls: window.__media.calls,
    tracks: window.__media.tracks.map((track) => ({ kind: track.kind, state: track.readyState })),
    recorders: window.__media.recorders,
  }));

/**
 * Play the take where the panel shows it: wait for its length, press play, and let it run.
 * `kind` is the element the take plays in.
 */
async function playTake(page, kind) {
  return page.evaluate(async (selector) => {
    const element = document.querySelector(selector);
    if (element === null) return { found: false };
    if (element.readyState < 1) {
      await new Promise((resolve) => element.addEventListener('loadedmetadata', resolve, { once: true }));
    }
    const duration = element.duration;
    await element.play();
    await new Promise((resolve) => setTimeout(resolve, 1500));
    const result = {
      found: true,
      duration,
      currentTime: element.currentTime,
      playing: !element.paused && !element.ended,
      width: element.videoWidth ?? 0,
      height: element.videoHeight ?? 0,
    };
    element.pause();
    return result;
  }, `${AFTER} ${kind}[aria-label="Take"]`);
}

/** One camera take, from the Record tab to the takes list, with every check and every shot. */
async function cameraJourney(browser, { theme, size, holdMs = 2500, long = false }) {
  const journey = long ? `camera, long take, ${theme}, ${size}` : `camera, ${theme}, ${size}`;
  // The long take is for the numbers, not the pictures.
  const picture = async (name) => {
    if (!long) await shot(page, name, theme, size);
  };
  const { page, problems } = await openLive(browser, { theme, size, journey });
  try {
    if (size === 'fullscreen') await goFullScreen(page);
    await openRecordTab(page);
    await picture('1-setup');
    check(journey, 'nothing was asked of the camera or microphone before a click', (await mediaState(page)).calls.length === 0);

    await page.getByRole('button', { name: 'Turn on camera', exact: true }).click();
    await page.waitForSelector(PREVIEW, { timeout: 20_000 });
    await page.waitForFunction(
      (selector) => document.querySelector(selector)?.textContent?.includes('We can hear you') === true,
      HEARD,
      { timeout: 20_000 },
    );
    const preview = await page.evaluate((selector) => {
      const video = document.querySelector(selector);
      return { width: video.videoWidth, height: video.videoHeight, mirrored: video.style.transform };
    }, PREVIEW);
    check(journey, 'the preview shows frames from the camera, mirrored', preview.width > 0 && preview.mirrored === 'scaleX(-1)', JSON.stringify(preview));
    const level = await page.locator(LEVEL).getAttribute('aria-valuenow');
    measure(journey, 'microphone level when "We can hear you" appeared (0–100)', level);
    await picture('2-preview');

    await page.locator(SETUP).getByRole('button', { name: 'Record', exact: true }).click();
    await page.waitForSelector(COUNTDOWN, { timeout: 20_000 });
    await picture('3-count');
    await page.waitForSelector(STAGE('recording'), { timeout: 20_000 });
    const recording = await mediaState(page);
    check(journey, 'recording started once the count was over, on the camera already on', recording.calls.length === 1 && recording.recorders.length === 1, JSON.stringify(recording.calls));
    const focused = await page.evaluate((selector) => document.activeElement === document.querySelector(selector), AREA);
    check(journey, 'the words have the keyboard when recording starts', focused);

    await settle(holdMs);
    await picture('4-recording-card-1');
    await page.keyboard.press('ArrowRight');
    await page.waitForFunction((selector) => document.querySelector(selector)?.textContent?.startsWith('2 of'), POSITION, { timeout: 5000 });
    check(journey, 'the right arrow moved to the second card', true);
    await settle(holdMs);
    await picture('5-recording-card-2');

    await page.locator(LIVE).getByRole('button', { name: 'Stop', exact: true }).click();
    await page.waitForSelector(STAGE('after'), { timeout: 60_000 });
    await page.waitForSelector(`${AFTER} video[aria-label="Take"]`, { timeout: 20_000 });

    const [take, ...others] = await storedTakes(page);
    check(journey, 'one take is stored', take !== undefined && others.length === 0, `${others.length + (take ? 1 : 0)} take(s)`);
    check(journey, 'the take is complete', take?.state === 'complete', `${take?.state}: ${take?.partial_reason ?? ''}`);
    check(journey, 'one mark for each card shown (two)', take?.marks?.length === 2 && new Set(take.marks.map((mark) => mark.prompt_id)).size === 2, JSON.stringify(take?.marks));
    check(journey, 'no note that the cards could not be matched', take?.cards_note === null, String(take?.cards_note));
    measure(journey, 'why the cards could not be matched, if they could not', take?.cards_note ?? 'they could be');
    measure(journey, 'take length the engine measured (s)', take?.duration_seconds);
    measure(journey, 'marks (s)', JSON.stringify(take?.marks?.map((mark) => [Number(mark.start.toFixed(2)), Number(mark.end.toFixed(2))])));
    measure(journey, 'pieces, bytes', `${take?.pieces?.count}, ${take?.pieces?.bytes}`);

    const played = await playTake(page, 'video');
    measure(journey, 'video element duration (s)', played.duration);
    measure(journey, 'video element time after 1.5 s of play (s)', played.currentTime);
    check(journey, 'the video element has a length within 0.5 s of the measured take', Number.isFinite(played.duration) && Math.abs(played.duration - take.duration_seconds) <= 0.5, `${played.duration} vs ${take?.duration_seconds}`);
    check(journey, 'the video element plays', played.playing && played.currentTime > 0.5 && played.width > 0, JSON.stringify(played));
    const jumps = page.locator(`${AFTER} ul[aria-label="Jump to a card"] button`);
    check(journey, 'one jump point for each card', (await jumps.count()) === 2, String(await jumps.count()));
    if ((await jumps.count()) === 2) {
      await jumps.nth(1).click();
      const at = await page.evaluate((selector) => document.querySelector(selector).currentTime, `${AFTER} video[aria-label="Take"]`);
      check(journey, 'the second jump point seeks to its card', Math.abs(at - take.marks[1].start) <= 0.35, `${at} vs ${take.marks[1].start}`);
    }
    await picture('6-after');

    const after = await mediaState(page);
    check(journey, 'every media track is ended after Stop', after.tracks.length >= 2 && after.tracks.every((track) => track.state === 'ended'), JSON.stringify(after.tracks));
    check(journey, 'the recorder started once and stopped once', after.recorders[0]?.events.map((event) => event.type).join(',') === 'start,stop', JSON.stringify(after.recorders[0]?.events));
    if (theme === 'light' && size === 'sidebar') await saveTakeFile(page, take, long ? 'take-camera-long.webm' : 'take-camera.webm');

    await page.getByRole('button', { name: 'Done', exact: true }).click();
    await page.waitForSelector(STAGE('setup'));
    await page.locator(TAKES).scrollIntoViewIfNeeded();
    const list = (await page.locator(TAKES).innerText()).replace(/\s+/g, ' ');
    check(journey, 'the take is in the list, as a complete camera take', /Camera/.test(list) && /Complete/.test(list), list.slice(0, 160));
    await picture('7-takes');
  } catch (error) {
    check(journey, 'the journey ran to its end', false, `${error.message}${problems.length > 0 ? ` | ${problems.join(' | ')}` : ''}`);
    await page.screenshot({ path: path.join(outDir, `failed--${journey.replace(/\W+/g, '-')}.png`) }).catch(() => undefined);
  } finally {
    if (problems.length > 0) check(journey, 'the page logged no error', false, problems.join(' | '));
    await page.close();
  }
}

/** One voice-only take: the camera is never asked for, and what is kept is a WAV that plays. */
async function voiceJourney(browser, { theme, size }) {
  const journey = `voice only, ${theme}, ${size}`;
  const { page, problems } = await openLive(browser, { theme, size, journey });
  try {
    if (size === 'fullscreen') await goFullScreen(page);
    await openRecordTab(page);
    await page.getByLabel('Voice only', { exact: true }).click();
    await shot(page, 'voice-1-setup', theme, size);
    await page.getByRole('button', { name: 'Turn on microphone', exact: true }).click();
    await page.waitForFunction((selector) => document.querySelector(selector)?.textContent?.includes('We can hear you') === true, HEARD, { timeout: 20_000 });
    check(journey, 'no picture is shown', (await page.locator('video').count()) === 0);
    await shot(page, 'voice-2-preview', theme, size);
    await page.locator(SETUP).getByRole('button', { name: 'Record', exact: true }).click();
    await page.waitForSelector(STAGE('recording'), { timeout: 20_000 });
    await settle(2500);
    await page.keyboard.press('ArrowRight');
    await page.waitForFunction((selector) => document.querySelector(selector)?.textContent?.startsWith('2 of'), POSITION, { timeout: 5000 });
    await settle(2500);
    await shot(page, 'voice-3-recording', theme, size);
    await page.locator(LIVE).getByRole('button', { name: 'Stop', exact: true }).click();
    await page.waitForSelector(STAGE('after'), { timeout: 60_000 });
    await page.waitForSelector(`${AFTER} audio[aria-label="Take"]`, { timeout: 20_000 });

    const takes = await storedTakes(page);
    const [take] = takes;
    check(journey, 'one voice take is stored, complete', takes.length === 1 && take.capture === 'voice' && take.state === 'complete', `${takes.length}: ${take?.capture} ${take?.state} ${take?.partial_reason ?? ''}`);
    check(journey, 'one mark for each card shown (two)', take?.marks?.length === 2, `${JSON.stringify(take?.marks)} ${take?.cards_note ?? ''}`);
    measure(journey, 'why the cards could not be matched, if they could not', take?.cards_note ?? 'they could be');
    measure(journey, 'take length the engine measured (s)', take?.duration_seconds);
    const played = await playTake(page, 'audio');
    measure(journey, 'audio element duration (s)', played.duration);
    measure(journey, 'audio element time after 1.5 s of play (s)', played.currentTime);
    check(journey, 'the audio element has a length within 0.5 s of the measured take', Number.isFinite(played.duration) && Math.abs(played.duration - take.duration_seconds) <= 0.5, `${played.duration} vs ${take?.duration_seconds}`);
    check(journey, 'the audio element plays', played.playing && played.currentTime > 0.5, JSON.stringify(played));
    const after = await mediaState(page);
    check(journey, 'the camera was never asked for', after.calls.length > 0 && after.calls.every((call) => !call.video), JSON.stringify(after.calls));
    check(journey, 'every media track is ended after Stop', after.tracks.length >= 1 && after.tracks.every((track) => track.state === 'ended'), JSON.stringify(after.tracks));
    check(journey, 'no MediaRecorder was made', after.recorders.length === 0);
    await shot(page, 'voice-4-after', theme, size);
    await saveTakeFile(page, take, 'take-voice.wav');
  } catch (error) {
    check(journey, 'the journey ran to its end', false, `${error.message}${problems.length > 0 ? ` | ${problems.join(' | ')}` : ''}`);
    await page.screenshot({ path: path.join(outDir, `failed--${journey.replace(/\W+/g, '-')}.png`) }).catch(() => undefined);
  } finally {
    if (problems.length > 0) check(journey, 'the page logged no error', false, problems.join(' | '));
    await page.close();
  }
}

/** A take that goes full screen and back in the middle: one recorder, one permission, one unbroken take. */
async function midTakeJourney(browser, { theme }) {
  const journey = `full screen and back in the middle of a take, ${theme}`;
  const { page, problems } = await openLive(browser, { theme, size: 'sidebar', journey });
  try {
    await openRecordTab(page);
    await page.getByRole('button', { name: 'Turn on camera', exact: true }).click();
    await page.waitForSelector(PREVIEW, { timeout: 20_000 });
    await page.locator(SETUP).getByRole('button', { name: 'Record', exact: true }).click();
    await page.waitForSelector(STAGE('recording'), { timeout: 20_000 });
    // From here a sample of the stage every 100 ms: it must say "recording" the whole way through.
    await page.evaluate(() => {
      window.__stages = [];
      window.__sampler = setInterval(() => {
        const root = document.querySelector('[data-testid="astrid-recorder-record"]');
        const clock = document.querySelector('[data-testid="astrid-recorder-take-time"]')?.textContent ?? '';
        window.__stages.push({ stage: root?.dataset.stage ?? 'none', clock, at: Math.round(performance.now()) });
      }, 100);
    });
    await settle(2000);
    // The window is as wide as a full screen while the panel fills it, and narrow again when it goes back.
    await page.setViewportSize(FULL_SCREEN);
    await page.locator(FULLSCREEN_BUTTON).click();
    await page.waitForSelector(FRAME);
    await shot(page, 'midtake-1-fullscreen', theme, 'fullscreen');
    await settle(2000);
    await page.locator(EXIT_BUTTON).click();
    await page.waitForSelector(FRAME, { state: 'detached' });
    await page.setViewportSize(SIDEBAR);
    await settle(2000);
    await shot(page, 'midtake-2-back', theme, 'sidebar');
    const beforeStop = await page.evaluate(() => window.__stages.length);
    await page.locator(LIVE).getByRole('button', { name: 'Stop', exact: true }).click();
    await page.waitForSelector(STAGE('after'), { timeout: 60_000 });
    const sampled = await page.evaluate(() => {
      clearInterval(window.__sampler);
      return window.__stages;
    });
    // Everything up to the click on Stop: after it the stage goes on to saving, and then to the take.
    const during = sampled.slice(0, beforeStop);
    const stages = [...new Set(during.map((sample) => sample.stage))];
    check(journey, 'the stage said "recording" at every sample until Stop', stages.length === 1 && stages[0] === 'recording', `${during.length} samples: ${stages.join(', ')}`);

    const state = await mediaState(page);
    check(journey, 'one permission, one recorder', state.calls.length === 1 && state.recorders.length === 1, `${state.calls.length} request(s), ${state.recorders.length} recorder(s)`);
    const events = state.recorders[0]?.events ?? [];
    check(journey, 'the recorder started once and stopped once, at Stop', events.map((event) => event.type).join(',') === 'start,stop', JSON.stringify(events));
    check(journey, 'every media track is ended after Stop', state.tracks.length >= 2 && state.tracks.every((track) => track.state === 'ended'), JSON.stringify(state.tracks));

    const takes = await storedTakes(page);
    const [take] = takes;
    check(journey, 'one take is stored, complete', takes.length === 1 && take.state === 'complete', `${takes.length}: ${take?.state} ${take?.partial_reason ?? ''}`);
    const wallSeconds = events.length === 2 ? (events[1].at - events[0].at) / 1000 : NaN;
    measure(journey, 'recorder start to stop (s, the page clock)', wallSeconds);
    measure(journey, 'take length the engine measured (s)', take?.duration_seconds);
    check(journey, 'the take is as long as the recorder ran, to within 1 s', Number.isFinite(wallSeconds) && Math.abs(take.duration_seconds - wallSeconds) <= 1, `${take?.duration_seconds} vs ${wallSeconds}`);
    const pieces = take?.pieces?.count ?? 0;
    check(journey, 'a piece for about every second of it, none missing', pieces >= Math.floor(wallSeconds) && pieces <= Math.ceil(wallSeconds) + 2, `${pieces} piece(s) in ${wallSeconds} s`);
    const played = await playTake(page, 'video');
    measure(journey, 'video element duration (s)', played.duration);
    check(journey, 'the video element has a length within 0.5 s of the measured take', Number.isFinite(played.duration) && Math.abs(played.duration - take.duration_seconds) <= 0.5, `${played.duration} vs ${take?.duration_seconds}`);
    check(journey, 'the video element plays', played.playing && played.currentTime > 0.5, JSON.stringify(played));
  } catch (error) {
    check(journey, 'the journey ran to its end', false, `${error.message}${problems.length > 0 ? ` | ${problems.join(' | ')}` : ''}`);
    await page.screenshot({ path: path.join(outDir, `failed--${journey.replace(/\W+/g, '-')}.png`) }).catch(() => undefined);
  } finally {
    if (problems.length > 0) check(journey, 'the page logged no error', false, problems.join(' | '));
    await page.close();
  }
}

/** Is the picture playing: not paused, with frames, and its clock moving. */
async function previewPlaying(page) {
  const read = () =>
    page.evaluate((selector) => {
      const video = document.querySelector(selector);
      return video === null
        ? null
        : { paused: video.paused, ready: video.readyState, width: video.videoWidth, time: video.currentTime };
    }, PREVIEW);
  const before = await read();
  await settle(700);
  const after = await read();
  const playing = before !== null && after !== null && !after.paused && after.ready >= 2 && after.width > 0 && after.time > before.time;
  return { playing, before, after };
}

/** Where the first line of the words is, in the window, and what the window is. */
const firstLine = (page) =>
  page.evaluate((selector) => {
    const line = document.querySelector(selector);
    const box = line.getBoundingClientRect();
    const words = line.closest('[data-testid="astrid-recorder-words"]').getBoundingClientRect();
    return { top: box.top, columnWidth: words.width, left: words.left, right: words.right, fontSize: getComputedStyle(line.parentElement).fontSize, window: [innerWidth, innerHeight] };
  }, WORDS_LINE);

/** Whether Stop can be pressed: inside the window, and the thing at its middle is Stop. */
const stopVisible = (page) =>
  page.evaluate(() => {
    const stop = [...document.querySelectorAll('button')].find((button) => button.textContent?.trim() === 'Stop');
    if (stop === undefined) return { found: false };
    const box = stop.getBoundingClientRect();
    const middle = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
    return {
      found: true,
      inside: box.top >= 0 && box.left >= 0 && box.bottom <= innerHeight && box.right <= innerWidth,
      uncovered: middle === stop || stop.contains(middle),
      box: [box.left, box.top, box.width, box.height].map(Math.round),
    };
  });

/** What the picture is drawing now: how opaque, how big, where, and whether the pointer goes through it. */
const pictureState = (page) =>
  page.evaluate(
    ({ picture, preview }) => {
      const frame = document.querySelector(picture);
      const video = document.querySelector(preview);
      const box = video.getBoundingClientRect();
      const middle = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
      return {
        front: frame.dataset.front === 'true',
        opacity: Number(getComputedStyle(video).opacity),
        height: box.height,
        top: box.top,
        pointerEvents: getComputedStyle(frame).pointerEvents,
        pointerGoesThrough: middle !== video,
        window: [innerWidth, innerHeight],
      };
    },
    { picture: PICTURE, preview: PREVIEW },
  );

/**
 * One take through lens view, from the sidebar to the saved take: the camera is turned on in the sidebar, lens
 * view is entered from its button, and the take is made, looked at with Show me, and stopped there.
 */
async function lensJourney(browser, { theme, size, bright }) {
  const journey = `lens view, ${bright ? 'bright picture, ' : ''}${theme}, ${size}`;
  const prefix = bright ? 'lens-bright' : 'lens';
  const { page, problems } = await openLive(browser, { theme, size, journey, bright });
  try {
    await openRecordTab(page);
    await page.getByRole('button', { name: 'Turn on camera', exact: true }).click();
    await page.waitForSelector(PREVIEW, { timeout: 20_000 });
    await page.waitForFunction((selector) => document.querySelector(selector)?.textContent?.includes('We can hear you') === true, HEARD, { timeout: 20_000 });

    await page.getByRole('button', { name: 'Lens view', exact: true }).click();
    await page.waitForSelector(LENS_PANEL, { timeout: 10_000 });
    await settle(600);
    const bare = await page.evaluate(() => ({
      titleBar: document.querySelector('[data-panel-fullscreen-titlebar]') !== null,
      frame: document.querySelector('[data-panel-fullscreen-frame]')?.getBoundingClientRect().toJSON(),
      native: document.fullscreenElement !== null,
      window: [innerWidth, innerHeight],
    }));
    measure(journey, "the browser's own full screen was granted", String(bare.native));
    check(journey, 'the frame has no title bar and covers the whole window', !bare.titleBar && bare.frame.left === 0 && bare.frame.top === 0 && bare.frame.width === bare.window[0] && bare.frame.height === bare.window[1], JSON.stringify(bare));
    const entered = await previewPlaying(page);
    check(journey, 'the preview is playing after entering lens view', entered.playing, JSON.stringify(entered));
    const setupLine = await firstLine(page);
    check(journey, 'in setup the first line is 12 px or less from the top of the window', setupLine.top <= 12, JSON.stringify(setupLine));
    check(journey, 'the column is about 700 px wide at most', setupLine.columnWidth <= 701, String(setupLine.columnWidth));
    await shot(page, `${prefix}-1-setup`, theme, size);

    await page.locator(BAR).locator('div > button:text-is("Record")').click();
    await page.waitForSelector(COUNTDOWN, { timeout: 20_000 });
    await page.waitForSelector(STAGE('recording'), { timeout: 20_000 });
    await settle(1500);
    const line = await firstLine(page);
    check(journey, 'recording: the first line is 12 px or less from the top of the window', line.top <= 12, JSON.stringify(line));
    check(journey, 'recording: the words are centred', Math.abs(line.left + line.columnWidth / 2 - line.window[0] / 2) <= 2, JSON.stringify(line));
    measure(journey, 'first line top / type size / column width', `${line.top.toFixed(1)} px / ${line.fontSize} / ${line.columnWidth.toFixed(0)} px`);
    const playing = await previewPlaying(page);
    check(journey, 'recording: the preview is playing', playing.playing, JSON.stringify(playing));
    const stop = await stopVisible(page);
    check(journey, 'recording: Stop is in the window and nothing covers it', stop.found && stop.inside && stop.uncovered, JSON.stringify(stop));
    const behind = await pictureState(page);
    const wanted = Math.min(260, Math.max(182, line.window[0] * 0.2));
    check(journey, 'the picture is behind the words, see-through, and the pointer goes through it', !behind.front && Math.abs(behind.opacity - 0.45) < 0.01 && behind.pointerGoesThrough && behind.pointerEvents === 'none', JSON.stringify(behind));
    check(journey, 'the picture is about 20% of the width high, between 182 and 260 px, at the top', Math.abs(behind.height - wanted) <= 3 && behind.top <= 2, `${behind.height} vs ${wanted}, top ${behind.top}`);
    const focused = await page.evaluate((selector) => document.activeElement === document.querySelector(selector), AREA);
    check(journey, 'the words have the keyboard', focused);
    await shot(page, `${prefix}-2-recording-card-1`, theme, size);

    // Show me: in front while the pointer is on it, back at once when it leaves, the words where they were.
    const button = page.locator(BAR).getByRole('button', { name: 'Show me', exact: true });
    await button.hover();
    await page.waitForSelector(`${PICTURE}[data-front="true"]`, { timeout: 3000 });
    await settle(400);
    const shown = await pictureState(page);
    const lineWhileShown = await firstLine(page);
    check(journey, 'Show me: the picture is in front, opaque, larger, at the top, still playing', shown.front && shown.opacity === 1 && shown.height > behind.height && shown.height <= shown.window[1] * 0.6 + 2 && shown.top <= 2 && (await previewPlaying(page)).playing, JSON.stringify(shown));
    check(journey, 'Show me: the words did not move', Math.abs(lineWhileShown.top - line.top) < 0.5, `${lineWhileShown.top} vs ${line.top}`);
    const keptFocus = await page.evaluate((selector) => document.activeElement === document.querySelector(selector), AREA);
    check(journey, 'Show me: hovering left the keyboard on the words', keptFocus);
    await shot(page, `${prefix}-3-show-me`, theme, size);
    await page.mouse.move(Math.round(line.window[0] / 2), 4);
    await page.waitForSelector(`${PICTURE}:not([data-front="true"])`, { timeout: 3000 });
    const back = await pictureState(page);
    check(journey, 'Show me: moving away puts the picture back', !back.front && Math.abs(back.opacity - 0.45) < 0.01, JSON.stringify(back));

    await button.click();
    check(journey, 'Show me: a click pins it', (await button.getAttribute('aria-pressed')) === 'true' && (await pictureState(page)).front);
    await page.mouse.move(Math.round(line.window[0] / 2), 4);
    check(journey, 'Show me: it stays in front when the pointer leaves', (await pictureState(page)).front);
    await button.click();
    await page.mouse.move(Math.round(line.window[0] / 2), 4);
    check(journey, 'Show me: a second click puts it back', (await button.getAttribute('aria-pressed')) === 'false' && !(await pictureState(page)).front);
    await button.click();
    await page.keyboard.press('ArrowRight');
    await page.waitForFunction((selector) => document.querySelector(selector)?.textContent?.startsWith('2 of'), POSITION, { timeout: 5000 });
    check(journey, 'the right arrow still moved to the second card after Show me was pressed', true);
    await page.mouse.move(Math.round(line.window[0] / 2), 4);
    check(journey, 'moving to another card put the picture back', (await button.getAttribute('aria-pressed')) === 'false' && !(await pictureState(page)).front);
    await settle(1500);
    await shot(page, `${prefix}-4-recording-card-2`, theme, size);

    // How visible the picture is: remembered, and changing it never moves the words.
    const slider = page.locator(`${BAR} input[type="range"]`);
    await slider.fill('80');
    const moved = await firstLine(page);
    const remembered = await page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? 'null'), LENS_KEY);
    check(journey, 'the visibility is kept in this browser, and the words did not move', remembered?.visibility === 80 && remembered?.lens === true && Math.abs(moved.top - line.top) < 0.5, JSON.stringify({ remembered, top: moved.top }));
    check(journey, 'the picture is 80% visible', Math.abs((await pictureState(page)).opacity - 0.8) < 0.01);
    await slider.fill('45');

    await page.locator(BAR).getByRole('button', { name: 'Stop', exact: true }).click();
    await page.waitForSelector(STAGE('after'), { timeout: 60_000 });
    await page.waitForSelector(`${AFTER} video[aria-label="Take"]`, { timeout: 20_000 });
    const [take, ...others] = await storedTakes(page);
    check(journey, 'one take is stored, and it is complete', take !== undefined && others.length === 0 && take.state === 'complete', `${others.length + (take ? 1 : 0)}: ${take?.state} ${take?.partial_reason ?? ''}`);
    check(journey, 'one mark for each card shown (two)', take?.marks?.length === 2 && new Set(take.marks.map((mark) => mark.prompt_id)).size === 2, JSON.stringify(take?.marks));
    check(journey, 'no note that the cards could not be matched', take?.cards_note === null, String(take?.cards_note));
    const played = await playTake(page, 'video');
    check(journey, 'the saved take plays, with a length within 0.5 s of the measured one', played.playing && Number.isFinite(played.duration) && Math.abs(played.duration - take.duration_seconds) <= 0.5, JSON.stringify(played));
    const after = await mediaState(page);
    check(journey, 'one permission, one recorder started once and stopped once, every track ended', after.calls.length === 1 && after.recorders.length === 1 && after.recorders[0].events.map((event) => event.type).join(',') === 'start,stop' && after.tracks.every((track) => track.state === 'ended'), JSON.stringify({ calls: after.calls, events: after.recorders[0]?.events, tracks: after.tracks }));
    await shot(page, `${prefix}-5-after`, theme, size);

    await page.locator(BAR).getByRole('button', { name: 'Leave lens view', exact: true }).click();
    await page.waitForSelector(FRAME, { state: 'detached' });
    check(journey, 'leaving puts the panel back in the sidebar and closes the browser’s full screen', (await page.evaluate(() => document.fullscreenElement === null)) && (await page.locator(LENS_PANEL).count()) === 0);
    if (theme === 'light' && size === '1440x900' && !bright) await saveTakeFile(page, take, 'take-lens.webm');
  } catch (error) {
    check(journey, 'the journey ran to its end', false, `${error.message}${problems.length > 0 ? ` | ${problems.join(' | ')}` : ''}`);
    await page.screenshot({ path: path.join(outDir, `failed--${journey.replace(/\W+/g, '-')}.png`) }).catch(() => undefined);
  } finally {
    if (problems.length > 0) check(journey, 'the page logged no error', false, problems.join(' | '));
    await page.close();
  }
}

/** A take that goes into lens view in the middle and is left with Escape: one recorder, one unbroken take. */
async function lensMidTakeJourney(browser, { theme }) {
  const journey = `lens view entered and left with Escape in the middle of a take, ${theme}`;
  const { page, problems } = await openLive(browser, { theme, size: '1440x900', journey });
  try {
    await openRecordTab(page);
    await page.getByRole('button', { name: 'Turn on camera', exact: true }).click();
    await page.waitForSelector(PREVIEW, { timeout: 20_000 });
    await page.locator(SETUP).getByRole('button', { name: 'Record', exact: true }).click();
    await page.waitForSelector(STAGE('recording'), { timeout: 20_000 });
    await page.evaluate(() => {
      window.__stages = [];
      window.__sampler = setInterval(() => {
        const root = document.querySelector('[data-testid="astrid-recorder-record"]');
        window.__stages.push({ stage: root?.dataset.stage ?? 'none', lens: document.querySelector('[data-lens="true"]') !== null, at: Math.round(performance.now()) });
      }, 100);
    });
    await settle(1500);
    await page.getByRole('button', { name: 'Lens view', exact: true }).click();
    await page.waitForSelector(LENS_PANEL, { timeout: 10_000 });
    await settle(1500);
    check(journey, 'the preview is playing in lens view, in the middle of the take', (await previewPlaying(page)).playing);
    await page.keyboard.press('ArrowRight');
    await page.waitForFunction((selector) => document.querySelector(selector)?.textContent?.startsWith('2 of'), POSITION, { timeout: 5000 });
    await shot(page, 'lens-midtake-1-in', theme, '1440x900');
    await page.keyboard.press('Escape');
    await page.waitForFunction(() => document.querySelector('[data-lens="true"]') === null, undefined, { timeout: 5000 });
    await settle(1500);
    check(journey, 'Escape left lens view and the stage still says recording', (await page.locator(STAGE('recording')).count()) === 1);
    check(journey, 'the preview is playing back in the sidebar', (await previewPlaying(page)).playing);
    await shot(page, 'lens-midtake-2-out', theme, '1440x900');
    const beforeStop = await page.evaluate(() => window.__stages.length);
    await page.locator(LIVE).getByRole('button', { name: 'Stop', exact: true }).click();
    await page.waitForSelector(STAGE('after'), { timeout: 60_000 });
    const sampled = await page.evaluate(() => {
      clearInterval(window.__sampler);
      return window.__stages;
    });
    const during = sampled.slice(0, beforeStop);
    const stages = [...new Set(during.map((sample) => sample.stage))];
    check(journey, 'the stage said "recording" at every sample until Stop', stages.length === 1 && stages[0] === 'recording', `${during.length} samples: ${stages.join(', ')}`);
    check(journey, 'the samples include lens view and not lens view', during.some((sample) => sample.lens) && during.some((sample) => !sample.lens));
    const state = await mediaState(page);
    const events = state.recorders[0]?.events ?? [];
    check(journey, 'one permission, one recorder, started once and stopped once, at Stop', state.calls.length === 1 && state.recorders.length === 1 && events.map((event) => event.type).join(',') === 'start,stop', JSON.stringify(events));
    const [take, ...others] = await storedTakes(page);
    check(journey, 'one take is stored, complete, with a mark for each card', take !== undefined && others.length === 0 && take.state === 'complete' && take.marks?.length === 2, `${take?.state} ${JSON.stringify(take?.marks)}`);
    const played = await playTake(page, 'video');
    check(journey, 'the saved take plays', played.playing && Math.abs(played.duration - take.duration_seconds) <= 0.5, JSON.stringify(played));
  } catch (error) {
    check(journey, 'the journey ran to its end', false, `${error.message}${problems.length > 0 ? ` | ${problems.join(' | ')}` : ''}`);
    await page.screenshot({ path: path.join(outDir, `failed--${journey.replace(/\W+/g, '-')}.png`) }).catch(() => undefined);
  } finally {
    if (problems.length > 0) check(journey, 'the page logged no error', false, problems.join(' | '));
    await page.close();
  }
}

/** A browser that is not allowed the devices: what the panel says, and that nothing is left on. */
async function refusedJourney(browser, { theme, size }) {
  const journey = `permission refused, ${theme}, ${size}`;
  const { page, problems } = await openLive(browser, { theme, size, journey });
  try {
    if (size === 'fullscreen') await goFullScreen(page);
    await openRecordTab(page);
    await page.getByRole('button', { name: 'Turn on camera', exact: true }).click();
    await page.waitForSelector(TROUBLE, { timeout: 30_000 });
    const said = (await page.locator(TROUBLE).innerText()).replace(/\s+/g, ' ');
    measure(journey, 'what the panel said', said);
    check(journey, 'the panel says in words that the browser blocked it, and what to do', /blocked the camera and microphone/.test(said) && /Allow it for this site/.test(said), said);
    check(journey, 'no preview, and the button can be pressed again', (await page.locator(PREVIEW).count()) === 0 && (await page.getByRole('button', { name: 'Turn on camera', exact: true }).isEnabled()));
    const state = await mediaState(page);
    check(journey, 'nothing was recorded', state.recorders.length === 0 && (await storedTakes(page)).length === 0);
    await shot(page, 'permission-refused', theme, size);
  } catch (error) {
    check(journey, 'the journey ran to its end', false, `${error.message}${problems.length > 0 ? ` | ${problems.join(' | ')}` : ''}`);
    await page.screenshot({ path: path.join(outDir, `failed--${journey.replace(/\W+/g, '-')}.png`) }).catch(() => undefined);
  } finally {
    await page.close();
  }
}

async function launch(args) {
  try {
    // The new headless mode, which is the same browser as the one with a window.
    return await chromium.launch({ channel: 'chromium', args });
  } catch {
    return chromium.launch({ args });
  }
}

async function main() {
  fs.mkdirSync(outDir, { recursive: true });
  const logPath = path.join(outDir, 'preview.log');
  const server = preview.start(logPath);
  let version = 'unknown';
  try {
    await preview.ready(60_000, logPath);

    const granted = await launch(DEVICE_FLAGS);
    try {
      version = granted.version();
      for (const theme of THEMES) {
        for (const size of ['sidebar', 'fullscreen']) await cameraJourney(granted, { theme, size });
      }
      await cameraJourney(granted, { theme: 'light', size: 'sidebar', holdMs: 8000, long: true });
      await voiceJourney(granted, { theme: 'light', size: 'sidebar' });
      await voiceJourney(granted, { theme: 'dark', size: 'fullscreen' });
      await midTakeJourney(granted, { theme: 'light' });
      for (const bright of [false, true]) {
        for (const theme of THEMES) {
          for (const size of ['1440x900', '900x600']) await lensJourney(granted, { theme, size, bright });
        }
      }
      await lensMidTakeJourney(granted, { theme: 'light' });
    } finally {
      await granted.close();
    }

    // No yes for the prompt, and prompts are turned down: the browser says no.
    const refused = await launch(['--use-fake-device-for-media-stream', '--deny-permission-prompts']);
    try {
      for (const theme of THEMES) {
        for (const size of ['sidebar', 'fullscreen']) await refusedJourney(refused, { theme, size });
      }
    } finally {
      await refused.close();
    }
  } finally {
    preview.stop(server);
  }

  const failed = checks.filter((entry) => !entry.ok);
  const report = [
    `Recorder panel recording, in Chromium ${version}, with the pack's real engine and the browser's fake camera and microphone.`,
    `${checks.length - failed.length} of ${checks.length} checks passed.`,
    '',
    '== Checks',
    ...checks.map((entry) => `${entry.ok ? 'ok  ' : 'FAIL'} [${entry.journey}] ${entry.name}${entry.detail === '' || entry.ok ? '' : ` — ${entry.detail}`}`),
    '',
    '== Measured',
    ...measured.map((entry) => `[${entry.journey}] ${entry.name}: ${entry.value}`),
    '',
    '== Files',
    ...written,
    '',
  ].join('\n');
  fs.writeFileSync(path.join(outDir, 'results.txt'), report);
  fs.writeFileSync(path.join(outDir, 'results.json'), `${JSON.stringify({ chromium: version, checks, measured, files: written }, null, 2)}\n`);
  fs.writeSync(1, `${report}\n`);
  process.exit(failed.length === 0 ? 0 : 1);
}

await main();
