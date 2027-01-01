import fs from "fs";
import type { IncomingMessage } from "node:http";
import { isIP } from "node:net";
import { gzipSync } from "node:zlib";
import { defineConfig, createLogger, type Plugin, type ProxyOptions, type ResolvedConfig } from "vite";
import react from "@vitejs/plugin-react-swc";
import path from "path";
import {
  manualVendorChunk,
  PREVIEW_ALLOWED_HOSTS,
  resolveVitePort,
} from "./policy";
import {
  createAstridAcpBridgeProxyOptions,
  createAstridBridgeAuthPlugin,
  createAstridBridgeProxyOptions,
  resolveAstridAcpBridgePort,
  resolveAstridBridgePort,
  resolveAstridBridgeProxyPolicy,
} from "./astridBridgeProxy";
import { createRuntimeOperationAdmissionPlugin, createRuntimeOperationProxyOptions, createWorkspaceRuntimeProxyOptions, RUNTIME_TOKEN_FILE_ENV } from "./runtimeProxy";
import { resolveAstridSource, validateAstridToolCatalog } from "./astridSource";
import {
  createAstridGenerationComposer,
  resolveAstridGenerationComposer,
} from "./astridGenerationCompose";
import { createBundleBudgetPlugin } from "./bundleBudget";
import { createPublicEditorPlugin } from "./publicEditor";
import { createPublicCompressionPlugin } from "./publicCompression";
import { createPublicHintsPlugin } from "./publicHints";
import { createPairedRelayPlugin, resolvePairedRelayConfig } from "./pairedRelay";
import { createShareMetaPlugin } from "./shareMeta";
import { createInstallerAssetsPlugin } from "./installerAssets";
import { createPreviewCacheHeadersPlugin } from "./previewCacheHeaders";
import { createAppBuildPlugin } from "./appBuild";
import { createLocalUpdateStatusPlugin } from "./localUpdateStatus";
import { createLocalUpdatePagePlugin } from "./localUpdatePage";
import { createExtensionImportMapPlugin } from "./extensionImportMap";
import { LOCAL_WORKSPACE_ORIGIN_HEADER } from "../../src/integrations/runtime/workspaceRuntimeConfig";
import { injectLocalWorkspaceEntryWitness } from "../../src/app/localWorkspaceWitness";

const logger = createLogger();
const originalWarn = logger.warn.bind(logger);
logger.warn = (msg, options) => {
  if (msg.includes('postcss.parse') && msg.includes('from')) return;
  originalWarn(msg, options);
};

function readRuntimeProxyToken(tokenFile: string | null): string | null {
  if (!tokenFile || !fs.existsSync(tokenFile)) return null;
  const raw = fs.readFileSync(tokenFile, 'utf8').trim();
  if (!raw.startsWith('{')) return raw || null;
  try {
    const credential = JSON.parse(raw) as { token?: unknown };
    return typeof credential.token === 'string' && credential.token.trim()
      ? credential.token.trim()
      : null;
  } catch (error) {
    throw new Error(`WORKSPACE_RUNTIME_TOKEN_FILE is not valid token text or credential JSON: ${error instanceof Error ? error.message : String(error)}`);
  }
}

/**
 * The single launcher/relay discriminator the workspace-entry witness depends on: only the local
 * launcher (never a paired relay) sets ASTRID_RUNTIME_OPERATION_ORIGIN to its own loopback origin.
 */
export function resolveLocalWorkspaceProxy(
  environment: Readonly<Record<string, string | undefined>>,
  localWorkspaceOrigin: string,
  pairedRelay: boolean,
): boolean {
  return !pairedRelay && environment.ASTRID_RUNTIME_OPERATION_ORIGIN === localWorkspaceOrigin;
}

/**
 * Vite's preview host check (its DNS-rebinding guard) runs after the witness middleware, so the same rule applies here.
 * A host this refuses falls through to Vite, which answers it.
 */
function isPreviewHostAllowed(host: string | undefined, allowedHosts: ResolvedConfig["preview"]["allowedHosts"]): boolean {
  if (allowedHosts === true) return true;
  if (!host) return false;
  // Vite's own order: a `file:` or `*-extension:` host passes, then the trimmed host.
  if (/^(?:file|.+-extension):/i.test(host)) return true;
  const trimmed = host.trim();
  if (trimmed[0] === "[") {
    const end = trimmed.indexOf("]");
    // A bracket never closed is no IPv6 host, whatever its tail looks like.
    return end >= 0 && isIP(trimmed.slice(1, end)) === 6;
  }
  const hostname = trimmed.split(":")[0];
  return isIP(hostname) === 4 || hostname === "localhost" || hostname.endsWith(".localhost")
    || (allowedHosts ?? []).some((allowed) => allowed === hostname
      || (allowed.startsWith(".") && (hostname === allowed.slice(1) || hostname.endsWith(allowed))));
}

/** The documents the App itself builds: its entry, and the copy of it that carries the vision page's link card. */
const APP_HTML_DOCUMENTS = ["index.html", "vision.html"] as const;

/**
 * Vite preview's static and SPA-fallback resolution, narrowed to the App: the HTML document in outDir that answers this
 * path when it is one the App owns (its entries, or the SPA fallback to them). A standalone page copied from `public/`
 * (a static site beside the App) is another site's document and never claims to be the person's workspace.
 */
function previewHtmlDocument(outDir: string, pathname: string): string | null {
  const document = previewResolvedHtml(outDir, pathname);
  return document && APP_HTML_DOCUMENTS.some((name) => document === path.join(outDir, name)) ? document : null;
}

/** Vite preview's static and SPA-fallback resolution: the HTML document in outDir that answers this path, if any. */
function previewResolvedHtml(outDir: string, pathname: string): string | null {
  const isFile = (file: string) => fs.existsSync(file) && fs.statSync(file).isFile();
  const requested = path.join(outDir, pathname);
  if (!requested.startsWith(outDir + path.sep)) return null;
  if (pathname.endsWith(".html")) {
    if (isFile(requested)) return requested;
  } else {
    if (isFile(requested)) return null; // A static file is served by Vite, untouched.
    const page = pathname.endsWith("/") ? path.join(requested, "index.html") : `${requested}.html`;
    if (isFile(page)) return page;
    if (pathname.startsWith("/assets/")) return null;
  }
  const index = path.join(outDir, "index.html");
  return isFile(index) ? index : null;
}

/** The HTML document this preview request asks for, or null when Vite (static files, proxies, APIs) should answer it. */
function previewDocumentFor(request: IncomingMessage, config: ResolvedConfig, outDir: string): string | null {
  if (request.method !== "GET" && request.method !== "HEAD") return null;
  const accept = request.headers.accept;
  if (accept && !accept.includes("text/html") && !accept.includes("*/*")) return null;
  const url = request.url ?? "/";
  // Vite's own proxy matching rule.
  const proxied = Object.keys(config.preview.proxy ?? {}).some((context) =>
    context.startsWith("^") ? new RegExp(context).test(url) : url.startsWith(context));
  if (proxied) return null;
  if (!config.preview.https && !isPreviewHostAllowed(request.headers.host, config.preview.allowedHosts)) return null;
  let pathname: string;
  try {
    pathname = decodeURIComponent(url.replace(/[?#].*$/s, ""));
  } catch {
    return null;
  }
  if (pathname.startsWith("/api/") || pathname === "/favicon.ico") return null;
  return previewHtmlDocument(outDir, pathname);
}

function acceptsGzip(header: string | string[] | undefined): boolean {
  return String(header ?? "").split(",").some((coding) => /^\s*gzip\s*(;(?!\s*q=0(\.0*)?\s*$)|$)/i.test(coding));
}

/**
 * The one serve-time workspace-entry witness. It injects a single
 * `<meta name="astrid-local-workspace-entry" content="1">` into the served HTML in dev
 * (transformIndexHtml, only when a server is present) and preview (configurePreviewServer),
 * and never at build time — so the same dist/ bundle can be served by a paired relay or a
 * static host without claiming to be the person's local workspace.
 */
export function createLocalWorkspaceEntryWitnessPlugin(localWorkspaceProxy: boolean): Plugin {
  return {
    name: "astrid-local-workspace-entry-witness",
    transformIndexHtml(html, ctx) {
      if (!localWorkspaceProxy || !ctx?.server) return html;
      return injectLocalWorkspaceEntryWitness(html);
    },
    configurePreviewServer: {
      // After every other plugin's preview middleware, and ahead of Vite's own proxy, compression and static chain:
      // the document is read, witnessed and encoded here, so no header or validator ever describes other bytes.
      order: "post",
      handler(server) {
        if (!localWorkspaceProxy) return;
        const { config } = server;
        const outDir = path.resolve(config.root, config.build.outDir);
        server.middlewares.use((request, response, next) => {
          const document = previewDocumentFor(request, config, outDir);
          if (!document) return next();
          const html = Buffer.from(injectLocalWorkspaceEntryWitness(fs.readFileSync(document, "utf8")), "utf8");
          const gzip = acceptsGzip(request.headers["accept-encoding"]);
          const body = gzip ? gzipSync(html) : html;
          // `no-store` and no validator: the same dist/ served without the launcher assertion is another document.
          response.writeHead(200, {
            ...config.preview.headers,
            "Content-Type": "text/html; charset=utf-8",
            "Cache-Control": "no-store",
            "Content-Length": body.byteLength,
            Vary: "Accept-Encoding",
            ...(gzip ? { "Content-Encoding": "gzip" } : {}),
          });
          response.end(request.method === "HEAD" ? undefined : body);
        });
      },
    },
  };
}

export default defineConfig(() => {
  const port = resolveVitePort(process.env.PORT);
  const astridBridgePort = resolveAstridBridgePort(process.env.VITE_ASTRID_BRIDGE_PORT);
  const astridAcpBridgePort = resolveAstridAcpBridgePort(process.env.VITE_ASTRID_ACP_BRIDGE_PORT);
  const astridBridgeProxyPolicy = resolveAstridBridgeProxyPolicy(process.env);
  const pairedRelay = createPairedRelayPlugin(resolvePairedRelayConfig(process.env));
  const localWorkspaceOrigin = `http://127.0.0.1:${port}`;
  const localWorkspaceProxy = resolveLocalWorkspaceProxy(process.env, localWorkspaceOrigin, Boolean(pairedRelay));
  const astridSource = resolveAstridSource();
  if (!astridSource) {
    throw new Error('The Video Editor Tool build requires ASTRID_CHECKOUT or a bundled Astrid browser source.');
  }
  validateAstridToolCatalog(astridSource.sourceRoot);
  const astridPublicSource = resolveAstridSource(
    process.env.ASTRID_PUBLIC_CHECKOUT ?? '',
    'ASTRID_PUBLIC_CHECKOUT',
  );
  const generationComposerConfig = resolveAstridGenerationComposer(process.env, astridSource?.sourceRoot);
  const generationComposer = generationComposerConfig
    ? createAstridGenerationComposer(generationComposerConfig)
    : null;
  const astridBridgeAuthPlugin = createAstridBridgeAuthPlugin(astridBridgeProxyPolicy, generationComposer);
  const astridBridgeProxy = {
    "/api/astrid": createAstridBridgeProxyOptions(
      astridBridgeProxyPolicy,
      astridBridgePort,
    ),
  };
  const astridAcpBridgeProxy = {
    "/api/astrid/acp": createAstridAcpBridgeProxyOptions(
      astridBridgeProxyPolicy,
      astridAcpBridgePort,
      process.env.ASTRID_ACP_VIA_DISCOVERY_PROXY === '1',
    ),
  };
  const runtimeTarget = process.env.VITE_WORKSPACE_RUNTIME_URL?.trim() || null;
  const runtimeTokenFile = process.env[RUNTIME_TOKEN_FILE_ENV]?.trim() || null;
  const runtimeToken = readRuntimeProxyToken(runtimeTokenFile);
  const runtimeProxy: Record<string, string | ProxyOptions> = runtimeTarget
    ? {
      "/runtime-config/v1/operation": createRuntimeOperationProxyOptions(runtimeTarget),
      "/api/runtime": createWorkspaceRuntimeProxyOptions(runtimeTarget, runtimeToken),
      "/runtime-config/v1/workspace.json": {
        target: runtimeTarget,
        changeOrigin: true,
        configure(proxy) {
          // The same compiled bundle can be served by the relay. Only the local launcher enables this read.
          proxy.on('proxyRes', (response) => {
            delete response.headers[LOCAL_WORKSPACE_ORIGIN_HEADER];
            if (localWorkspaceProxy) response.headers[LOCAL_WORKSPACE_ORIGIN_HEADER] = localWorkspaceOrigin;
          });
        },
      },
    }
    : {};
  const timelineSchemaPath = path.resolve(
    __dirname,
    "../../vendor/timeline-schema/typescript/dist/src/index.js",
  );
  const timelineSchemaFallbackPath = path.resolve(
    __dirname,
    "../../src/tools/video-editor/lib/timeline-schema.fallback.ts",
  );

  return {
    customLogger: logger,
    // An isolated launcher (a git worktree that symlinks this checkout's `node_modules`) would otherwise share its
    // optimizer cache with the developer's own running editor; the worktree's different root hash would rewrite and
    // invalidate that cache under them, and the launcher would pay for a re-optimize. `ASTRID_VITE_CACHE_DIR` gives such
    // a launcher its own cache directory; every other launch keeps Vite's default (`node_modules/.vite`).
    cacheDir: process.env.ASTRID_VITE_CACHE_DIR?.trim() || undefined,
    // All workers use module scripts. Preserve dynamic imports so the 3D
    // worker can check its surface before downloading the scene renderer.
    worker: { format: "es" },
    server: {
      host: "::",
      port: port,
      proxy: { ...astridAcpBridgeProxy, ...astridBridgeProxy, ...runtimeProxy },
      // Sprint 5: allow Vite to read from the sibling banodoco-workspace
      // (timeline-theme-2rp file: link).
      fs: {
        allow: [
          path.resolve(__dirname, "../../../.."),
          ...(astridSource ? [astridSource.checkout] : []),
          ...(astridPublicSource ? [astridPublicSource.checkout] : []),
        ],
      },
    },
    preview: {
      host: "0.0.0.0",
      port: port,
      allowedHosts: [...PREVIEW_ALLOWED_HOSTS],
      proxy: { ...astridAcpBridgeProxy, ...astridBridgeProxy, ...runtimeProxy },
    },
    plugins: [
      createRuntimeOperationAdmissionPlugin(process.env.ASTRID_RUNTIME_OPERATION_ORIGIN),
      createLocalWorkspaceEntryWitnessPlugin(localWorkspaceProxy),
      pairedRelay,
      astridBridgeAuthPlugin,
      createShareMetaPlugin(process.env.ASTRID_SITE_ORIGIN?.trim() || undefined),
      createInstallerAssetsPlugin(),
      createAppBuildPlugin({ manifestPath: path.resolve(__dirname, "../../public/install-manifest.json"), selectedCheckout: astridSource.checkout, vendorRoot: path.resolve(__dirname, "../../vendor/astrid-browser") }),
      createLocalUpdateStatusPlugin({ manifestPath: path.resolve(__dirname, "../../public/install-manifest.json") }),
      createLocalUpdatePagePlugin(),
      createExtensionImportMapPlugin(),
      createPublicEditorPlugin(),
      createPublicHintsPlugin(),
      createPreviewCacheHeadersPlugin(),
      createPublicCompressionPlugin(),
      react(),
      createBundleBudgetPlugin(),
    ].filter(Boolean),
    resolve: {
      alias: {
        "@": path.resolve(__dirname, "../../src"),
        "@astrid/editor-sdk": path.resolve(__dirname, "../../src/sdk/index.ts"),
        ...(astridSource ? { "@astrid": astridSource.sourceRoot, "@astrid-rendering/shared": path.join(astridSource.sourceRoot, "packs/rendering/shared") } : {}),
        ...(astridPublicSource ? { "@astrid-public": astridPublicSource.sourceRoot } : {}),
        // Sprint 5: deduplicate React / Remotion / @banodoco/* across the
        // linked timeline-composition + timeline-theme-* packages so a
        // single React runtime drives the @remotion/player preview.
        "react": path.resolve(__dirname, "../../node_modules/react"),
        "react-dom": path.resolve(__dirname, "../../node_modules/react-dom"),
        "remotion": path.resolve(__dirname, "../../node_modules/remotion"),
        "@remotion/layout-utils": path.resolve(__dirname, "../../node_modules/@remotion/layout-utils"),
        "@remotion/media": path.resolve(__dirname, "../../node_modules/@remotion/media"),
        "@banodoco/timeline-schema": fs.existsSync(timelineSchemaPath)
          ? timelineSchemaPath
          : timelineSchemaFallbackPath,
        // Workspace-primitive aliases (mirrors banodoco shell webpack-alias.mjs).
        // Vendored into astrid-app/vendor/ so the Docker build context can resolve them
        // — the original ../../../../banodoco-workspace paths sit outside the build context.
        "@workspace-effects": path.resolve(__dirname, "../../vendor/banodoco-effects"),
        "@workspace-animations": path.resolve(__dirname, "../../vendor/banodoco-animations"),
        "@workspace-transitions": path.resolve(__dirname, "../../vendor/banodoco-transitions"),
      },
      dedupe: ['react', 'react-dom', 'react-reconciler', 'remotion', '@banodoco/timeline-composition', '@banodoco/timeline-theme-2rp'],
    },
    build: {
      outDir: "dist",
      sourcemap: true,
      modulePreload: {
        // The public payload already carries its own inspector and chat.
        // Vite still wires their CSS and the split entry can load them normally.
        resolveDependencies: (_file, dependencies, { hostId }) =>
          hostId.startsWith('assets/PublicAstridMountedEditor-') ? [] : dependencies,
      },
      rollupOptions: {
        output: {
          manualChunks: manualVendorChunk,
        }
      }
    },
    optimizeDeps: {
      // The default scan walks every .html under the repo (test fixtures, examples),
      // and one vendored pack path there aborts the whole scan.
      // A failed scan leaves dependencies to be discovered lazily while the page
      // loads, and each late discovery (react-joyride) forces a full page reload.
      entries: ["index.html"],
      exclude: ["@ffmpeg/ffmpeg", "@ffmpeg/util"],
    },
  };
});
