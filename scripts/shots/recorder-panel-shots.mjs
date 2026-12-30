#!/usr/bin/env node
/**
 * The Recorder panel's screenshots, taken from the page in
 * `examples/recorder-panel-shots`: the pack's own extension, mounted through the
 * App's real panel host, with the App's stylesheet and theme.
 *
 * It serves the built page with the repository's own Vite and drives Chromium
 * through the installed Playwright. Every shot is one page load, so no state
 * leaks from one to the next.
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

async function serverReady(deadlineMs) {
  const deadline = Date.now() + deadlineMs;
  for (;;) {
    try {
      const response = await fetch(`${origin}/`);
      if (response.ok) return;
    } catch {
      // Not listening yet.
    }
    if (Date.now() > deadline) throw new Error(`the shot page never answered on ${origin}`);
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}

function startServer() {
  const server = spawn(
    'npx',
    ['vite', 'preview', '--config', configPath, '--host', '127.0.0.1', '--port', String(port), '--strictPort'],
    { cwd: repoRoot, env: process.env, stdio: ['ignore', 'pipe', 'pipe'] },
  );
  server.stdout.on('data', (chunk) => process.stdout.write(`[preview] ${chunk}`));
  server.stderr.on('data', (chunk) => process.stderr.write(`[preview] ${chunk}`));
  return server;
}

/** The Agent commit the shots show, so the images carry their provenance. */
function agentCommit() {
  const checkout = process.env.ASTRID_CHECKOUT?.trim();
  if (!checkout) return 'unknown (ASTRID_CHECKOUT was not set)';
  return execFileSync('git', ['-C', checkout, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim();
}

async function main() {
  fs.mkdirSync(outDir, { recursive: true });
  const server = startServer();
  const shots = [
    ...SIDEBAR_SHOTS.map((shot) => ({ ...shot, viewport: SIDEBAR, fullscreen: false })),
    ...SIDEBAR_SHOTS.filter((shot) => FULL_SCREEN_SHOTS.includes(shot.scenario)).map((shot) => ({
      ...shot,
      viewport: FULL_SCREEN,
      fullscreen: true,
    })),
  ];

  const written = [];
  const browser = await chromium.launch();
  try {
    await serverReady(60_000);
    for (const theme of THEMES) {
      for (const shot of shots) {
        const size = shot.fullscreen ? 'fullscreen' : 'sidebar';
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
        } catch (error) {
          throw new Error(`${shot.name} (${theme}, ${size}): ${error.message}${problems.length > 0 ? `\n  ${problems.join('\n  ')}` : ''}`);
        } finally {
          await page.close();
        }
        written.push(path.relative(repoRoot, file));
      }
    }
  } finally {
    await browser.close();
    server.kill('SIGTERM');
  }

  const commit = agentCommit();
  fs.writeFileSync(
    path.join(outDir, 'agent-commit.txt'),
    `astrid-agent ${commit}\n${written.length} screenshots\n${written.join('\n')}\n`,
  );
  console.log(`Recorder panel shots: ${written.length} images of astrid-agent ${commit} in ${outDir}`);
  for (const file of written) console.log(`  ${file}`);
}

await main();
