import { defineConfig, devices } from '@playwright/test';
import base from './playwright.config';

// The two desktop motion budgets use the same WebKit engine on the existing
// Apple runner. All phone, touch, dialog and other Vision cases remain here.
export const nativeDesktopBrand = /@native-desktop-brand\b/;

/** Native dialog and touch regression gate, including Safari's WebKit engine. */
export default defineConfig({
  ...base,
  grepInvert: nativeDesktopBrand,
  // Cold Vite transforms and full-width 3x WebKit screenshots share the CI CPU.
  // Run 43428020937 reached its final navigation after capturing at 58 seconds;
  // allow the complete capture-and-interaction case to finish, without retries.
  workers: 1,
  timeout: 90_000,
  testMatch: ['**/public-astrid-vision-aspirations.spec.ts', '**/public-astrid-vision-mobile-catalogs.spec.ts', '**/public-astrid-vision-polish.spec.ts', '**/public-astrid-vision-stability.spec.ts', '**/public-astrid-vision-entry.spec.ts'],
  use: { ...base.use, launchOptions: {} },
  projects: [
    { name: 'vision-webkit-phone', use: { ...devices['iPhone 13'], launchOptions: {} } },
  ],
});
