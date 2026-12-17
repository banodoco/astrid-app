import { defineConfig } from '@playwright/test';
import { title } from './config/testing/installed-editor-reporter.mjs';

// Dedicated entry point. No direct globalSetup, webServer, build or Runtime launch.
process.env.ASTRID_INSTALLED_EDITOR_CONFIG = '1';
export default defineConfig({
  testDir: './tests/e2e/local',
  testMatch: 'direct-journey.spec.ts',
  grep: new RegExp(title + '$'),
  outputDir: 'test-results/installed-editor',
  forbidOnly: true,
  workers: 1,
  retries: 0,
  repeatEach: 1,
  timeout: 600_000,
  expect: { timeout: 30_000 },
  reporter: [['list'], ['./config/testing/installed-editor-reporter.mjs']],
});
