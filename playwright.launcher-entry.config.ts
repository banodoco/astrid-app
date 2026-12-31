import { defineConfig } from '@playwright/test';

/**
 * Plan 155 (card LE-5): the clean-profile local workspace launcher journey, on its own venue.
 *
 * This config deliberately does not use `tests/e2e/local/global-setup.ts`: that setup builds and serves the hosted
 * bundle for the Runtime's browser door. Here the person's own launcher (`node scripts/dev-local-workspace.mjs`) starts
 * the editor on loopback against a throwaway Runtime started by the spec itself, so there is no hosted origin, no door
 * page and no `dist` on the host's behalf.
 *
 * Run with: npx --no-install playwright test --config playwright.launcher-entry.config.ts
 * `ASTRID_RUNTIME_PYTHON`, `ASTRID_RUNTIME_CHECKOUT` and `ASTRID_CHECKOUT` are auto-detected from the release checkout
 * beside the app, and may be set explicitly.
 */
export default defineConfig({
  testDir: './tests/e2e/local',
  testMatch: ['**/launched-workspace-entry.spec.ts'],
  outputDir: process.env.PLAYWRIGHT_OUTPUT_DIR ?? 'test-results/launcher-entry',
  // One test is one whole journey: a real Runtime daemon, a real Vite dev (or preview) server and real browser profiles.
  // The per-test budget covers a cold Vite compile; the assertions themselves use the `expect` budget below.
  timeout: 900_000,
  // A dev server transforms the app's whole module graph on first use, so the first mount of a fresh Vite server is
  // slow in a way a production build never is.
  expect: { timeout: 120_000 },
  fullyParallel: false,
  // A 16 GB machine runs one browser, one Vite and one Runtime at a time; the journeys are serial by construction.
  workers: 1,
  retries: 0,
  forbidOnly: !!process.env.CI,
  // The skip guard fails the run on any undeclared skip and on any test that never ran.
  reporter: [['list'], ['./config/testing/playwrightSkipGuard.ts']],
  use: {
    acceptDownloads: true,
    actionTimeout: 60_000,
    navigationTimeout: 180_000,
    trace: 'retain-on-failure',
  },
});
