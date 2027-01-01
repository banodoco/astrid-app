import { describe, expect, it } from 'vitest';
import { manualVendorChunk } from './policy';

it('isolates extension settings validation from shared SDK helpers', () => {
  expect(manualVendorChunk('/app/src/sdk/extensionSettingsService.ts')).toBe('vendor-extension-settings');
  expect(manualVendorChunk('/app/node_modules/ajv/lib/ajv.js')).toBe('vendor-extension-settings');
  expect(manualVendorChunk('/app/src/sdk/diagnostics.ts')).toBeUndefined();
  expect(manualVendorChunk('/app/node_modules/ajv-other/index.js')).toBeUndefined();
});

describe('the shared React preload', () => {
  it('keeps React and its scheduler together, without editor-only packages', () => {
    for (const pkg of ['react', 'react-dom', 'scheduler']) {
      expect(manualVendorChunk('/app/node_modules/' + pkg + '/index.js')).toBe('vendor-react');
    }
    for (const pkg of ['@base-ui/react', '@floating-ui/react-dom', 'react-reconciler', 'scheduler-utils']) {
      expect(manualVendorChunk('/app/node_modules/' + pkg + '/index.js')).not.toBe('vendor-react');
    }
  });
});
