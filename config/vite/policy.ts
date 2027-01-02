const DEFAULT_PORT = 2222;

export const PREVIEW_ALLOWED_HOSTS = [
  "healthcheck.railway.app",
  "astrid-production.up.railway.app",
  "astrid.haus",
  "www.astrid.haus",
] as const;

export function resolveVitePort(rawPort: string | undefined): number {
  if (!rawPort) {
    return DEFAULT_PORT;
  }

  const parsedPort = Number.parseInt(rawPort, 10);
  return Number.isFinite(parsedPort) ? parsedPort : DEFAULT_PORT;
}

export function manualVendorChunk(id: string): string | undefined {
  // Keep the installed extension settings service and its CommonJS validator
  // separate from SDK helpers shared by the read-only editor.
  if (id.endsWith('/src/sdk/extensionSettingsService.ts') || id.includes('/node_modules/ajv/')) {
    return 'vendor-extension-settings';
  }

  // These generated catalogs expose the same descriptor API. Keep the
  // implementations separate even when Rollup wraps them in namespace exports.
  if (id.endsWith('/packs/rendering/elements/catalog.ts')) return 'editor-catalog';
  if (id.endsWith('/packs/rendering/elements/public-catalog.ts')) return 'public-catalog';

  if (!id.includes("node_modules")) {
    return undefined;
  }

  // The decoder consumes the sinks and their input dependencies. Targeting
  // the entire package would also bring export-only muxers into playback.
  if (id.includes('/node_modules/mediabunny/') && id.endsWith('/media-sink.js')) {
    return 'vendor-media-input';
  }

  // The public pages preload React. A substring match on /react/ also
  // bundled @base-ui/react and the editor's renderer into that first load.
  if (/(?:^|\/)node_modules\/(?:react|react-dom|scheduler)\//.test(id)) {
    return "vendor-react";
  }

  if (id.includes("@tanstack/react-query") || id.includes("@tanstack/query-core")) {
    return "vendor-query";
  }

  if (id.includes("@dnd-kit")) {
    return "vendor-dnd";
  }

  if (id.includes("date-fns")) {
    return "vendor-date";
  }

  return undefined;
}
