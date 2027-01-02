import { defineConfig } from '@playwright/test';
import direct from './playwright.direct.config.ts';

// The Recorder's Add to Astrid / Add to timeline buttons in the real editor (production build that does not bundle the pack,
// hosted-style origin, real Runtime through its browser door) with Chromium's simulated camera and microphone. The pack is
// installed from the public repository by the Agent's own `packs add`.
// Needs ASTRID_CHECKOUT (the Agent), ASTRID_PYTHON, ASTRID_RUNTIME_CHECKOUT and ASTRID_POMS_CHECKOUT (the banodoco/poms_packs
// checkout, with ASTRID_POMS_REF naming the exact commit when the checkout carries the history), as the direct journey does.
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
