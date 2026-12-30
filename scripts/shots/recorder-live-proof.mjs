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
const SIZES = { sidebar: SIDEBAR, fullscreen: FULL_SCREEN };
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

const checks = [];
const measured = [];
const written = [];

function check(journey, name, ok, detail = '') {
  checks.push({ journey, name, ok: Boolean(ok), detail: String(detail) });
}

function measure(journey, name, value) {
  measured.push({ journey, name, value });
}

async function openLive(browser, { theme, size, journey }) {
  const page = await browser.newPage({ viewport: SIZES[size], deviceScaleFactor: 1 });
  const problems = [];
  page.on('pageerror', (error) => problems.push(`page error: ${error.message}`));
  page.on('console', (message) => {
    if (message.type() === 'error') problems.push(`console error: ${message.text()}`);
  });
  await page.addInitScript(WATCH_MEDIA);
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
