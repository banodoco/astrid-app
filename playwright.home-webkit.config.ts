import { defineConfig } from '@playwright/test';
import vision, { nativeDesktopBrand } from './playwright.vision.config';

/** Original Home media, mobile disclosures and desktop brand motion, run on Apple-platform WebKit. */
export default defineConfig({
  ...vision,
  testMatch: ['**/public-astrid-home-chips.spec.ts', '**/public-astrid-vision-entry.spec.ts'],
  grepInvert: [],
  grep: [/public-astrid-home-chips\.spec\.ts\b/, nativeDesktopBrand],
});
