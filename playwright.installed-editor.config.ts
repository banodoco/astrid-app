import { defineConfig } from '@playwright/test';
import direct from './playwright.direct.config.ts';
import { readFileSync } from 'node:fs';
import { loadQuickDescriptor } from './tests/e2e/local/support/quick-descriptor.ts';
import { requireInstalledInputs, validateInstalledBuild } from './tests/e2e/local/support/installed-editor-preflight.mjs';

// Opt-in only. The regular direct journey retains all existing prerequisites.
// Refuse before globalSetup can build or a fixture can start a source Runtime.
requireInstalledInputs(process.env);
const descriptor = loadQuickDescriptor(process.env.ASTRID_QUICK_DESCRIPTOR!);
const discovery = JSON.parse(readFileSync(descriptor.discoveryFile, 'utf8'));
validateInstalledBuild({ dist: process.env.ASTRID_APP_DIRECT_DIST!, receiptFile: process.env.ASTRID_INSTALLED_EDITOR_RECEIPT!, descriptor, discovery, ledgerAnchorFile: process.env.ASTRID_INSTALLED_EDITOR_LEDGER_ANCHOR!, ledgerAnchorSha256: process.env.ASTRID_INSTALLED_EDITOR_LEDGER_ANCHOR_SHA256! });
process.env.ASTRID_INSTALLED_EDITOR_CONFIG = '1';
export default defineConfig(direct, {
  testMatch: ['direct-journey.spec.ts'],
  grep: /App: open the seeded project, edit, save, reload byte-identical/,
  retries: 0,
  reporter: [['list'], ['./config/testing/playwrightSkipGuard.ts'], ['./config/testing/installed-editor-reporter.mjs']],
});
