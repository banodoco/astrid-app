import { defineConfig } from '@playwright/test';
import direct from './playwright.direct.config.ts';

// The Recorder's Add to Astrid / Add to timeline buttons in the real editor (production build, hosted-style origin, real Runtime
// through its browser door) with Chromium's simulated camera and microphone. Same harness as the direct journey; the door's port
// is shared with it, so never run both at once.
// Needs ASTRID_CHECKOUT (the Agent holding the Recorder pack), ASTRID_PYTHON and ASTRID_RUNTIME_CHECKOUT, as the direct journey does.
export default defineConfig({
  ...direct,
  testMatch: 'recorder-add-live.spec.ts',
  outputDir: process.env.PLAYWRIGHT_OUTPUT_DIR ?? 'test-results/recorder-add-live',
  timeout: 420_000,
  workers: 1,
  expect: { timeout: 20_000 },
  use: { ...direct.use, actionTimeout: 30_000 },
  reporter: [['list'], ['json', { outputFile: process.env.PLAYWRIGHT_JSON_OUTPUT_NAME ?? 'test-results/recorder-add-live.json' }]],
});
