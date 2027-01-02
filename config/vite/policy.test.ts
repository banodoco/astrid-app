import { describe, expect, it } from 'vitest';
import { manualVendorChunk } from './policy';

it('isolates extension settings validation from shared SDK helpers', () => {
  expect(manualVendorChunk('/app/src/sdk/extensionSettingsService.ts')).toBe('vendor-extension-settings');
  expect(manualVendorChunk('/app/node_modules/ajv/lib/ajv.js')).toBe('vendor-extension-settings');
  expect(manualVendorChunk('/app/src/sdk/diagnostics.ts')).toBeUndefined();
  expect(manualVendorChunk('/app/node_modules/ajv-other/index.js')).toBeUndefined();
});

it('separates the generated public and installed descriptor catalogs', () => {
  const root = '/app/astrid/packs/rendering/elements/';
  expect(manualVendorChunk(root + 'catalog.ts')).toBe('editor-catalog');
  expect(manualVendorChunk(root + 'public-catalog.ts')).toBe('public-catalog');
  expect(manualVendorChunk('/app/src/tools/video-editor/runtime/astrid-element-catalog.ts')).toBeUndefined();
});

it('isolates media input without bringing muxers or the web exporter into playback', () => {
  const pkg = '/app/node_modules/mediabunny/dist/modules/src/';
  expect(manualVendorChunk(pkg + 'media-sink.js')).toBe('vendor-media-input');
  expect(manualVendorChunk(pkg + 'output.js')).toBeUndefined();
  expect(manualVendorChunk('/app/node_modules/@remotion/web-renderer/dist/esm/index.mjs')).toBeUndefined();
  expect(manualVendorChunk('/app/node_modules/other/media-sink.js')).toBeUndefined();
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
