import { defineConfig } from '@playwright/test';

// Keep review recordings out of the acceptance suite and its report directory.
const configured = process.env.PLAYWRIGHT_BASE_URL;
const baseURL = configured || 'http://127.0.0.1:2222';

export default defineConfig({
  testDir: './scripts/capture',
  testMatch: '**/journey-capture.ts',
  outputDir: 'h0/test-results',
  workers: 1,
  timeout: 150_000,
  expect: { timeout: 15_000 },
  use: {
    baseURL,
    deviceScaleFactor: 2,
    timezoneId: 'UTC',
    launchOptions: {
      executablePath: process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE,
    },
  },
  projects: [
    { name: 'D', use: { viewport: { width: 1440, height: 900 } } },
    {
      name: 'P',
      use: {
        viewport: { width: 390, height: 844 },
        isMobile: true,
        hasTouch: true,
      },
    },
  ],
  webServer: configured
    ? undefined
    : {
        command: 'npm run dev -- --host 127.0.0.1 --port 2222 --strictPort',
        // The readiness probe has no HTML Accept header. Vite can interpret
        // /home as the Linux directory, so probe the origin just as the main suite does.
        url: baseURL,
        timeout: 120_000,
      },
});
