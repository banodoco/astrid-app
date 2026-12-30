#!/usr/bin/env node
/**
 * The Recorder panel's screenshots, taken from the page in
 * `examples/recorder-panel-shots`: the pack's own extension, mounted through the
 * App's real panel host, with the App's stylesheet and theme.
 *
 * It serves the built page with the repository's own Vite and drives Chromium
 * through the installed Playwright. Every shot is one page load, so no state
 * leaks from one to the next. Beside the images it writes what the page measured
 * about itself — how each view overflows, if it does — so a claim about clipped
 * or spilling text can be read rather than guessed.
 *
 *   ASTRID_CHECKOUT=/path/to/astrid-agent \
 *   npx vite build --config examples/recorder-panel-shots/vite.config.ts && \
 *   ASTRID_CHECKOUT=/path/to/astrid-agent node scripts/shots/recorder-panel-shots.mjs
 */
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from '@playwright/test';

const repoRoot = path.resolve(fileURLToPath(new URL('../..', import.meta.url)));
const configPath = path.join(repoRoot, 'examples/recorder-panel-shots/vite.config.ts');
const viteBin = path.join(repoRoot, 'node_modules/vite/bin/vite.js');
const outDir = process.env.SHOTS_OUT_DIR?.trim() || path.join(repoRoot, 'artifacts/recorder-panel-shots');
const port = Number(process.env.SHOTS_PORT?.trim() || 4321);
const origin = `http://127.0.0.1:${port}`;

/** A sidebar, as the docked panel gets it, and the host's full-screen frame. */
const SIDEBAR = { width: 320, height: 800 };
const FULL_SCREEN = { width: 1440, height: 900 };

/** Every state to photograph in the sidebar, and the ones worth seeing full screen too. */
const SIDEBAR_SHOTS = [
  { name: 'start-empty', scenario: 'empty' },
  { name: 'import-preview', scenario: 'import' },
  { name: 'script', scenario: 'script' },
  { name: 'line-editing', scenario: 'editing' },
  { name: 'conflict', scenario: 'conflict' },
  { name: 'rehearse', scenario: 'rehearse' },
  { name: 'pickups', scenario: 'pickups' },
  { name: 'load-error', scenario: 'load-error' },
];
const FULL_SCREEN_SHOTS = ['script', 'rehearse', 'pickups'];
const THEMES = ['light', 'dark'];

/** The panel's own node, and the frame the host moves it into. */
const PANEL = '[data-testid="astrid-recorder-panel"]';

/**
 * What the page measures about itself, so "text runs off the edge" is a reading
 * rather than an opinion: every box inside the panel whose content is cut off by
 * its own overflow, and every box that reaches past the panel it sits in.
 */
async function measureOverflow(page) {
  return page.evaluate(() => {
    const panel = document.querySelector('[data-testid="astrid-recorder-panel"]');
    if (panel === null) return ['the panel is not on screen'];
    const edge = panel.getBoundingClientRect();
    const findings = [
      `panel ${Math.round(edge.width)}x${Math.round(edge.height)}px, content ${panel.scrollWidth}x${panel.scrollHeight}px`,
    ];
    const name = (element) => {
      const id = element.getAttribute('aria-label') ?? element.getAttribute('data-testid') ?? '';
      const words = (element.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 40);
      return `${element.tagName.toLowerCase()}${id === '' ? '' : `[${id}]`}${words === '' ? '' : ` “${words}”`}`;
    };
    for (const element of panel.querySelectorAll('*')) {
      const style = getComputedStyle(element);
      const box = element.getBoundingClientRect();
      const cut = element.scrollWidth - element.clientWidth;
      const scrolls = style.overflowY === 'auto' || style.overflowY === 'scroll';
      const clipped = (style.overflowX === 'hidden' || style.overflowX === 'clip') && cut > 1;
      const spills = box.width > 0 && box.right > edge.right + 1;
      if (scrolls && element.scrollHeight - element.clientHeight > 1) {
        findings.push(
          `scrolls ${element.scrollHeight}px of content in ${element.clientHeight}px: ${name(element)}`,
        );
      } else if (clipped) {
        findings.push(`cut by ${cut}px: ${name(element)}`);
      } else if (spills) {
        findings.push(`spills ${Math.round(box.right - edge.right)}px past the panel: ${name(element)}`);
      }
    }
    return findings;
  });
}

async function serverReady(deadlineMs, logPath) {
  const deadline = Date.now() + deadlineMs;
  for (;;) {
    try {
      const response = await fetch(`${origin}/`);
      if (response.ok) return;
    } catch {
      // Not listening yet.
    }
    if (Date.now() > deadline) {
      throw new Error(`the shot page never answered on ${origin}\n${readTail(logPath)}`);
    }
    await settle(250);
  }
}

/**
 * The preview server, in its own process group with its output in a file: the
 * step that runs this script must end when the script does, and a server left
 * holding the step's own output stream keeps a hosted job alive until its limit.
 */
function startServer(logPath) {
  const log = fs.openSync(logPath, 'w');
  const server = spawn(
    process.execPath,
    [viteBin, 'preview', '--config', configPath, '--host', '127.0.0.1', '--port', String(port), '--strictPort'],
    { cwd: repoRoot, env: process.env, stdio: ['ignore', log, log], detached: true },
  );
  server.unref();
  return server;
}

function stopServer(server) {
  if (server.pid === undefined) return;
  for (const signal of ['SIGTERM', 'SIGKILL']) {
    try {
      process.kill(-server.pid, signal);
    } catch {
      // Already gone.
    }
  }
}

function readTail(file, lines = 20) {
  try {
    return fs.readFileSync(file, 'utf8').split('\n').slice(-lines).join('\n');
  } catch {
    return '(no server log)';
  }
}

function settle(milliseconds) {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

/** The Agent commit the shots show, so the images carry their provenance. */
function agentCommit() {
  const checkout = process.env.ASTRID_CHECKOUT?.trim();
  if (!checkout) return 'unknown (ASTRID_CHECKOUT was not set)';
  return execFileSync('git', ['-C', checkout, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
}

async function main() {
  fs.mkdirSync(outDir, { recursive: true });
  const logPath = path.join(outDir, 'preview.log');
  const server = startServer(logPath);
  const shots = [
    ...SIDEBAR_SHOTS.map((shot) => ({ ...shot, viewport: SIDEBAR, fullscreen: false })),
    ...SIDEBAR_SHOTS.filter((shot) => FULL_SCREEN_SHOTS.includes(shot.scenario)).map((shot) => ({
      ...shot,
      viewport: FULL_SCREEN,
      fullscreen: true,
    })),
  ];

  const written = [];
  const overflowing = [];
  const texts = [];
  const browser = await chromium.launch();
  try {
    await serverReady(60_000, logPath);
    for (const theme of THEMES) {
      for (const shot of shots) {
        const size = shot.fullscreen ? 'fullscreen' : 'sidebar';
        const label = `${shot.name} (${theme}, ${size})`;
        const file = path.join(outDir, `recorder-panel--${shot.name}--${theme}--${size}.png`);
        const page = await browser.newPage({ viewport: shot.viewport, deviceScaleFactor: 1 });
        const problems = [];
        page.on('pageerror', (error) => problems.push(`page error: ${error.message}`));
        page.on('console', (message) => {
          if (message.type() === 'error') problems.push(`console error: ${message.text()}`);
        });
        const url = `${origin}/?scenario=${shot.scenario}&theme=${theme}${shot.fullscreen ? '&fullscreen=1' : ''}`;
        try {
          await page.goto(url, { waitUntil: 'load' });
          await page.waitForFunction(
            () =>
              document.documentElement.dataset.shotsReady === 'ready' ||
              document.documentElement.dataset.shotsFailed !== undefined,
            undefined,
            { timeout: 60_000 },
          );
          const failed = await page.evaluate(() => document.documentElement.dataset.shotsFailed ?? null);
          if (failed !== null) throw new Error(`the page could not reach the state: ${failed}`);
          await page.waitForSelector(PANEL);
          await page.screenshot({ path: file });
          const findings = await measureOverflow(page);
          written.push(path.relative(repoRoot, file));
          overflowing.push(`== ${label}\n${findings.map((line) => `  ${line}`).join('\n')}`);
          if (!shot.fullscreen) {
            const reading = await page.evaluate((selector) => document.querySelector(selector)?.innerText ?? '', PANEL);
            texts.push(`== ${label}\n${reading}`);
          }
        } catch (error) {
          throw new Error(`${label}: ${error.message}${problems.length > 0 ? `\n  ${problems.join('\n  ')}` : ''}`);
        } finally {
          await page.close();
        }
      }
    }
  } finally {
    await browser.close();
    stopServer(server);
  }

  const commit = agentCommit();
  fs.writeFileSync(
    path.join(outDir, 'agent-commit.txt'),
    `astrid-agent ${commit}\n${written.length} screenshots\n${written.join('\n')}\n`,
  );
  fs.writeFileSync(
    path.join(outDir, 'text.txt'),
    `What each sidebar view reads, as text (astrid-agent ${commit}).\n\n${texts.join('\n\n')}\n`,
  );
  fs.writeFileSync(
    path.join(outDir, 'overflow.txt'),
    `What the page measured about itself, one block per shot (astrid-agent ${commit}).\n` +
      'A box is "cut" when its own overflow hides content, and "spills" when it reaches past the panel.\n\n' +
      `${overflowing.join('\n\n')}\n`,
  );

  fs.writeSync(
    1,
    `Recorder panel shots: ${written.length} images of astrid-agent ${commit} in ${outDir}\n` +
      written.map((file) => `  ${file}\n`).join('') +
      `  ${path.relative(repoRoot, path.join(outDir, 'text.txt'))}\n` +
      `  ${path.relative(repoRoot, path.join(outDir, 'overflow.txt'))}\n`,
  );
  // The images are on disk; nothing this script started is needed any more.
  process.exit(0);
}

await main();
