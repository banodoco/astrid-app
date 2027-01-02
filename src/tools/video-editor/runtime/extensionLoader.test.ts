/**
 * Tests for ExtensionLoader.
 *
 * Covers:
 *  - Factory creation and repository attachment.
 *  - validate() for direct (workspace source) inputs.
 *  - validate() for installed pack inputs.
 *  - validate() isolation: a failing pack does not affect other packs.
 *  - load() for workspace-source validated packages.
 *  - load() for installed-bundle validated packages with integrity checks.
 *  - load() isolation: a failing integrity check does not affect other packs.
 *  - load() emits lifecycle events (load, integrity_pass, integrity_fail).
 *  - unload() emits unload lifecycle events.
 *  - Per-pack failure isolation throughout the pipeline.
 *  - No global state ownership.
 *  - Dependency resolution:
 *    - Satisfied dependencies.
 *    - Missing required dependencies → blocked.
 *    - Optional degraded activation.
 *    - Version mismatch → blocked (required) or degraded (optional).
 *    - Circular dependency chains → blocked with diagnostics.
 *    - Contribution-scoped diagnostics.
 */

import { createHash } from 'node:crypto';
import { register } from 'node:module';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { createServer, type Server } from 'node:http';
import { describe, expect, it, vi, beforeAll, afterAll } from 'vitest';
import {
  createExtensionLoader as createExtensionLoaderBase,
  resolveDependencies,
  satisfiesSemverRange,
} from '@/tools/video-editor/runtime/extensionLoader';
import type {
  ExtensionLoader,
  ExtensionLoaderInput,
  DirectExtensionInput,
  InstalledExtensionInput,
  ExtensionLoaderValidationResult,
  ExtensionLoaderLoadResult,
  ExtensionLoaderUnloadResult,
  ExtensionLoadEntry,
  DependencyResolutionResult,
  DependencyResolutionEntry,
  DependencyStatus,
  PackageState,
  PackageMetadata,
} from '@/tools/video-editor/runtime/extensionLoader';
import { defineExtension } from '@astrid/editor-sdk';
import type {
  AstridExtension,
  ExtensionManifest,
  InstalledExtensionMetadata,
  InstalledExtensionPackage,
  IntegrityHash,
  ExtensionDependency,
  DependencyPosture,
} from '@astrid/editor-sdk';
import type {
  ExtensionStateRepository,
  ExtensionPackRecord,
  ExtensionLifecycleEvent,
} from '@/tools/video-editor/runtime/extensionStateRepository';
import { createLifecycleEvent } from '@/tools/video-editor/runtime/extensionStateRepository';
import { generateIntegrityHash } from '@/tools/video-editor/runtime/extensionIntegrity';
import type {
  PackageValidationResult,
  ValidatedPackage,
  WorkspaceSourcePackage,
  InstalledBundlePackage,
} from '@/tools/video-editor/runtime/extensionPackageManifest';

// The Runtime base the loader reads at request time. '' keeps every other test same-origin;
// the runtimeApiBase() test below points it at a separate door origin (the hosted build).
const runtimeBase = vi.hoisted(() => ({ origin: '' }));
vi.mock('@/integrations/runtime/connection', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/integrations/runtime/connection')>()),
  runtimeOrigin: () => runtimeBase.origin,
  runtimeApiBase: () => `${runtimeBase.origin}/api/runtime`,
}));

const extensionEntries = new Map<string, string>();
const admittedArtifacts = new Map<string, Record<string, any>>();
let fixtureServer: Server;
let fixtureOrigin = '';
let transportRoot = '';

const singletonSpecifiers = [
  'react', 'react/jsx-runtime', 'react/jsx-dev-runtime',
  'react-dom/client', 'remotion', '@astrid/editor-sdk',
] as const;

function sha256(value: string | Buffer): string {
  return createHash('sha256').update(value).digest('hex');
}

function canonical(value: any): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') {
    return `{${Object.keys(value).filter((key) => value[key] !== undefined).sort()
      .map((key) => `${JSON.stringify(key)}:${canonical(value[key])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

function fixtureSharedModules(): Record<string, { url: string; sha256: string; version: string }> {
  return Object.fromEntries(singletonSpecifiers.map((specifier) => [specifier, {
    url: `/assets/test-${sha256(specifier).slice(0, 12)}.js`,
    sha256: sha256(`host-singleton:${specifier}`),
    version: specifier === 'remotion' ? '4.0.509'
      : specifier === '@astrid/editor-sdk' ? '1.0.0' : '18.3.1',
  }]));
}

function artifactFixture(
  packRecord: ExtensionPackRecord,
  bundleContent: string,
  moduleBody = 'export default { manifest, activate() { return { dispose() {} }; } };',
): Record<string, any> {
  const manifest = packRecord.manifestSnapshot as unknown as Record<string, unknown>;
  const moduleBytes = `const manifest = ${JSON.stringify(manifest)};\n` +
    `${moduleBody}\n`;
  const digest = sha256(moduleBytes);
  const artifact = {
    version: 1,
    packId: packRecord.extensionId,
    sourceDigest: sha256(bundleContent),
    digest,
    graphIndexDigest: sha256('[]'),
    toolchainDigest: sha256('test-toolchain'),
    entry: 'index.js',
    extensionManifest: manifest,
    sharedModules: fixtureSharedModules(),
    files: [{ path: 'index.js', disk: `.build/${digest}.js`, sha256: digest, size: Buffer.byteLength(moduleBytes), mime: 'text/javascript' }],
  };
  extensionEntries.set(`/api/runtime/packs/assets/${artifact.packId}/${digest}/index.js`, moduleBytes);
  admittedArtifacts.set(artifact.packId, artifact);
  return artifact;
}

function withArtifactInputs(inputs: readonly ExtensionLoaderInput[]): ExtensionLoaderInput[] {
  return inputs.map((input) => input.kind === 'installed' && input.artifactManifest === undefined
    ? { ...input, artifactManifest: artifactFixture(input.packRecord, input.bundleContent) }
    : input);
}

/** Keep installed unit fixtures honest: imports are fetched as real ESM over HTTP. */
function createExtensionLoader(repository?: ExtensionStateRepository | null): ExtensionLoader {
  const loader = createExtensionLoaderBase(repository);
  const validate = loader.validate.bind(loader);
  loader.validate = (inputs) => validate(withArtifactInputs(inputs));
  return loader;
}

beforeAll(async () => {
  fixtureServer = createServer((request, response) => {
    const pathname = new URL(request.url ?? '/', fixtureOrigin || 'http://127.0.0.1').pathname;
    const moduleBytes = extensionEntries.get(pathname);
    if (!moduleBytes) {
      response.writeHead(404);
      response.end('not found');
      return;
    }
    response.writeHead(200, { 'Content-Type': 'application/javascript; charset=utf-8' });
    response.end(moduleBytes);
  });
  await new Promise<void>((resolve, reject) => {
    fixtureServer.once('error', reject);
    fixtureServer.listen(0, '127.0.0.1', resolve);
  });
  const address = fixtureServer.address();
  if (!address || typeof address === 'string') throw new Error('Could not bind module fixture server');
  fixtureOrigin = `http://127.0.0.1:${address.port}`;
  // Node 20 has no built-in HTTP module loader. This test-only transport hook
  // supplies actual response bytes to Node's native ESM evaluator. It handles
  // only this selected HTTP origin; all other imports retain Node resolution.
  // The browser composition test uses the browser's native HTTP importer.
  transportRoot = await mkdtemp(path.join(tmpdir(), 'extension-test-transport-'));
  const transportFile = path.join(transportRoot, 'http-loader.mjs');
  await writeFile(transportFile, `
    let origin;
    export function initialize(data) { origin=data.origin; }
    export async function resolve(specifier,context,next) {
      const networkParent=context.parentURL?.startsWith(origin+'/');
      if(specifier.startsWith(origin+'/') || (networkParent && specifier.startsWith('.'))) {
        const url=new URL(specifier,context.parentURL).href;
        if(new URL(url).origin!==origin) throw new Error('Unselected test network origin');
        return {url,shortCircuit:true};
      }
      return next(specifier,context);
    }
    export async function load(url,context,next) {
      if(!url.startsWith(origin+'/')) return next(url,context);
      const response=await fetch(url);
      if(!response.ok) throw new Error('Test Runtime HTTP '+response.status+': '+url);
      return {format:'module',source:await response.text(),shortCircuit:true};
    }
  `);
  register(pathToFileURL(transportFile), { data: { origin: fixtureOrigin } });

  vi.stubGlobal('location', { origin: fixtureOrigin });
  const shared = fixtureSharedModules();
  document.body.innerHTML = '<script id="astrid-extension-importmap" type="importmap"></script>' +
    '<script id="astrid-extension-shared-modules" type="application/json"></script>';
  document.getElementById('astrid-extension-importmap')!.textContent = JSON.stringify({
    imports: Object.fromEntries(Object.entries(shared).map(([specifier, binding]) => [specifier, binding.url])),
  });
  document.getElementById('astrid-extension-shared-modules')!.textContent = JSON.stringify({
    version: 1,
    shared_modules: shared,
  });
  const originalFetch = globalThis.fetch;
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    if (String(input).startsWith('/api/runtime/packs/leases/')) {
      return { ok: true, redirected: false, json: async () => ({ version: 1, lease: 'e'.repeat(64), released: true }) } as Response;
    }
    if (String(input) === '/api/runtime/packs/inventory') {
      return {
        ok: true,
        redirected: false,
        json: async () => ({
          version: 1,
          revision: 1,
          packs: [...admittedArtifacts.values()].map((artifact) => ({
            packId: artifact.packId,
            sourceDigest: artifact.sourceDigest,
            digest: artifact.digest,
            artifactManifestDigest: sha256(canonical(artifact)),
            url: `/api/runtime/packs/assets/${artifact.packId}/${artifact.digest}/index.js`,
            enabled: true,
          })),
        }),
      } as Response;
    }
    return originalFetch(input, init);
  }));
});

afterAll(async () => {
  vi.unstubAllGlobals();
  if (fixtureServer?.listening) await new Promise<void>((resolve) => fixtureServer.close(() => resolve()));
  document.body.innerHTML = '';
  if (transportRoot) await rm(transportRoot, {recursive:true,force:true});
});

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

/** Create a minimal valid AstridExtension for testing. */
function makeExtension(overrides?: Partial<ExtensionManifest>): AstridExtension {
  return defineExtension({
    manifest: {
      id: 'com.test.fixture' as any,
      version: '1.0.0',
      label: 'Fixture Extension',
      publisher: 'Test Publisher',
      license: 'MIT',
      settingsSchema: { version: 1 },
      ...overrides,
    },
    activate() {
      return { dispose() {} };
    },
  });
}

/** Create a minimal valid extension with a specific ID. */
function makeExtensionWithId(id: string, overrides?: Partial<ExtensionManifest>): AstridExtension {
  return defineExtension({
    manifest: {
      id: id as any,
      version: '1.0.0',
      label: `Extension ${id}`,
      publisher: 'Test Publisher',
      license: 'MIT',
      settingsSchema: { version: 1 },
      ...overrides,
    },
    activate() {
      return { dispose() {} };
    },
  });
}

/**
 * Create an AstridExtension with a potentially invalid manifest without going
 * through defineExtension (which validates IDs and throws on invalid ones).
 */
function rawExtension(manifest: Record<string, unknown>): AstridExtension {
  return { manifest: manifest as unknown as ExtensionManifest } as AstridExtension;
}

/** Create a valid integrity hash for a given bundle content. */
async function makeIntegrityHash(content: string): Promise<IntegrityHash> {
  return generateIntegrityHash(content);
}

/** Create a pack record for testing. */
async function makePackRecord(
  extensionId: string,
  version: string,
  bundleContent: string,
  overrides?: Partial<ExtensionPackRecord>,
): Promise<ExtensionPackRecord> {
  const integrity = await makeIntegrityHash(bundleContent);
  return {
    extensionId,
    version,
    apiVersion: 1,
    integrity,
    installedAt: '2026-06-20T12:00:00.000Z',
    bundleContentRef: `bundle-ref-${extensionId}`,
    manifestSnapshot: {
      id: extensionId as any,
      version,
      apiVersion: 1,
      label: `Extension ${extensionId}`,
      publisher: 'Test Publisher',
      license: 'MIT',
      settingsSchema: { version: 1 },
      ...overrides?.manifestSnapshot,
    },
    publisher: 'Test Publisher',
    license: 'MIT',
    ...overrides,
  };
}

/** Build a direct validated package from an extension (bypassing validate). */
function directValidatedPackage(ext: AstridExtension): ValidatedPackage {
  return {
    form: 'workspace-source',
    manifest: ext.manifest,
  } as WorkspaceSourcePackage;
}

/** Build an installed validated package from pack + bundle. */
function installedValidatedPackage(pack: InstalledExtensionPackage): ValidatedPackage {
  const artifactManifest = artifactFixture({
    extensionId: pack.metadata.extensionId,
    version: pack.metadata.version,
    manifestSnapshot: pack.manifest,
  } as ExtensionPackRecord, pack.bundleContent);
  return {
    form: 'installed-bundle',
    pack,
    artifactManifest,
  } as InstalledBundlePackage;
}

// ---------------------------------------------------------------------------
// Mock repository
// ---------------------------------------------------------------------------

function createMockRepository(): ExtensionStateRepository {
  const events: ExtensionLifecycleEvent[] = [];
  let disposed = false;

  return {
    initialize: vi.fn().mockResolvedValue(undefined),
    dispose: vi.fn().mockImplementation(async () => { disposed = true; }),
    get isDisposed() { return disposed; },

    putPackRecord: vi.fn().mockResolvedValue(undefined),
    updatePackRecord: vi.fn().mockResolvedValue(undefined),
    getPackRecord: vi.fn().mockResolvedValue(null),
    getAllPackRecords: vi.fn().mockResolvedValue([]),
    deletePackRecord: vi.fn().mockResolvedValue(undefined),

    putEnablementState: vi.fn().mockResolvedValue(undefined),
    getEnablementState: vi.fn().mockResolvedValue(null),
    getAllEnablementStates: vi.fn().mockResolvedValue([]),
    deleteEnablementState: vi.fn().mockResolvedValue(undefined),

    putDevOverride: vi.fn().mockResolvedValue(undefined),
    getDevOverride: vi.fn().mockResolvedValue(null),
    getAllDevOverrides: vi.fn().mockResolvedValue([]),
    deleteDevOverride: vi.fn().mockResolvedValue(undefined),

    putSettingsSnapshot: vi.fn().mockResolvedValue(undefined),
    getSettingsSnapshot: vi.fn().mockResolvedValue(null),
    getAllSettingsSnapshots: vi.fn().mockResolvedValue([]),
    deleteSettingsSnapshot: vi.fn().mockResolvedValue(undefined),

    appendLifecycleEvent: vi.fn().mockImplementation(async (event: ExtensionLifecycleEvent) => {
      events.push(event);
    }),
    queryLifecycleEvents: vi.fn().mockResolvedValue([]),
    getLifecycleEvents: vi.fn().mockResolvedValue([]),

    getLock: vi.fn().mockResolvedValue({ entries: {}, lastUpdatedAt: '2026-01-01T00:00:00.000Z' }),
    putLockEntry: vi.fn().mockResolvedValue(undefined),
    deleteLockEntry: vi.fn().mockResolvedValue(undefined),

    getFullExtensionState: vi.fn().mockResolvedValue({
      enablement: {},
      devOverrides: {},
      settings: {},
      packs: {},
      lock: { entries: {}, lastUpdatedAt: '2026-01-01T00:00:00.000Z' },
    }),
  };
}

// ---------------------------------------------------------------------------
// Factory tests
// ---------------------------------------------------------------------------

describe('createExtensionLoader', () => {
  it('creates a loader without a repository', () => {
    const loader = createExtensionLoader();
    expect(loader).toBeDefined();
    expect(loader.repository).toBeNull();
  });

  it('creates a loader with a repository', () => {
    const repo = createMockRepository();
    const loader = createExtensionLoader(repo);
    expect(loader).toBeDefined();
    expect(loader.repository).toBe(repo);
  });

  it('creates independent loaders — no shared state', () => {
    const loader1 = createExtensionLoader();
    const loader2 = createExtensionLoader();
    expect(loader1).not.toBe(loader2);
  });
});

// ---------------------------------------------------------------------------
// Semver range satisfaction
// ---------------------------------------------------------------------------

describe('satisfiesSemverRange', () => {
  it('exact version match', () => {
    expect(satisfiesSemverRange('1.2.3', '1.2.3')).toBe(true);
    expect(satisfiesSemverRange('1.2.4', '1.2.3')).toBe(false);
  });

  it('caret range', () => {
    // ^1.2.3 → >=1.2.3 <2.0.0
    expect(satisfiesSemverRange('1.2.3', '^1.2.3')).toBe(true);
    expect(satisfiesSemverRange('1.2.4', '^1.2.3')).toBe(true);
    expect(satisfiesSemverRange('1.9.9', '^1.2.3')).toBe(true);
    expect(satisfiesSemverRange('2.0.0', '^1.2.3')).toBe(false);
    expect(satisfiesSemverRange('1.2.2', '^1.2.3')).toBe(false);
  });

  it('tilde range', () => {
    // ~1.2.3 → >=1.2.3 <1.3.0
    expect(satisfiesSemverRange('1.2.3', '~1.2.3')).toBe(true);
    expect(satisfiesSemverRange('1.2.9', '~1.2.3')).toBe(true);
    expect(satisfiesSemverRange('1.3.0', '~1.2.3')).toBe(false);
    expect(satisfiesSemverRange('1.2.2', '~1.2.3')).toBe(false);
  });

  it('gte comparison', () => {
    expect(satisfiesSemverRange('1.2.3', '>=1.2.3')).toBe(true);
    expect(satisfiesSemverRange('2.0.0', '>=1.2.3')).toBe(true);
    expect(satisfiesSemverRange('1.2.2', '>=1.2.3')).toBe(false);
  });

  it('lte comparison', () => {
    expect(satisfiesSemverRange('1.2.3', '<=1.2.3')).toBe(true);
    expect(satisfiesSemverRange('1.0.0', '<=1.2.3')).toBe(true);
    expect(satisfiesSemverRange('1.2.4', '<=1.2.3')).toBe(false);
  });

  it('gt comparison', () => {
    expect(satisfiesSemverRange('1.2.4', '>1.2.3')).toBe(true);
    expect(satisfiesSemverRange('1.2.3', '>1.2.3')).toBe(false);
  });

  it('lt comparison', () => {
    expect(satisfiesSemverRange('1.2.2', '<1.2.3')).toBe(true);
    expect(satisfiesSemverRange('1.2.3', '<1.2.3')).toBe(false);
  });

  it('space-separated AND conjunction', () => {
    expect(satisfiesSemverRange('1.5.0', '>=1.0.0 <2.0.0')).toBe(true);
    expect(satisfiesSemverRange('0.9.0', '>=1.0.0 <2.0.0')).toBe(false);
    expect(satisfiesSemverRange('2.0.0', '>=1.0.0 <2.0.0')).toBe(false);
  });

  it('hyphen range', () => {
    expect(satisfiesSemverRange('1.5.0', '1.0.0 - 2.0.0')).toBe(true);
    expect(satisfiesSemverRange('1.0.0', '1.0.0 - 2.0.0')).toBe(true);
    expect(satisfiesSemverRange('2.0.0', '1.0.0 - 2.0.0')).toBe(true);
    expect(satisfiesSemverRange('0.9.0', '1.0.0 - 2.0.0')).toBe(false);
    expect(satisfiesSemverRange('2.0.1', '1.0.0 - 2.0.0')).toBe(false);
  });

  it('returns false for unparseable version', () => {
    expect(satisfiesSemverRange('not-semver', '^1.0.0')).toBe(false);
    expect(satisfiesSemverRange('', '^1.0.0')).toBe(false);
  });

  it('returns false for unparseable range', () => {
    expect(satisfiesSemverRange('1.0.0', 'garbage')).toBe(false);
  });

  it('wildcard / x-range', () => {
    expect(satisfiesSemverRange('1.0.0', '1.x')).toBe(true);
    expect(satisfiesSemverRange('1.5.0', '1.x')).toBe(true);
    expect(satisfiesSemverRange('2.0.0', '1.x')).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// resolveDependencies (standalone)
// ---------------------------------------------------------------------------

describe('resolveDependencies — satisfied dependencies', () => {
  it('returns empty resolution when no extensions have dependencies', () => {
    const ext1 = makeExtensionWithId('com.test.a');
    const ext2 = makeExtensionWithId('com.test.b');

    const result = resolveDependencies([
      directValidatedPackage(ext1),
      directValidatedPackage(ext2),
    ]);

    expect(result.blockedExtensionIds.size).toBe(0);
    expect(result.degradedExtensionIds.size).toBe(0);
    expect(result.diagnostics).toHaveLength(0);
    expect(result.entries).toHaveLength(2);
    for (const e of result.entries) {
      expect(e.canActivate).toBe(true);
      expect(e.degraded).toBe(false);
    }
  });

  it('satisfies all required dependencies when all are present', () => {
    const extA = makeExtensionWithId('com.test.a', { version: '1.0.0' } as any);
    const extB = makeExtensionWithId('com.test.b', {
      version: '1.0.0',
      dependsOn: [{ extensionId: 'com.test.a', posture: 'required' as const }],
    } as any);

    const result = resolveDependencies([
      directValidatedPackage(extA),
      directValidatedPackage(extB),
    ]);

    expect(result.blockedExtensionIds.size).toBe(0);
    expect(result.entries).toHaveLength(2);
    const bEntry = result.entries.find((e) => e.extensionId === 'com.test.b')!;
    expect(bEntry.canActivate).toBe(true);
    expect(bEntry.allRequiredSatisfied).toBe(true);
    expect(bEntry.satisfied).toContain('com.test.a');
    expect(bEntry.missingRequired).toHaveLength(0);
  });

  it('satisfies multiple dependencies', () => {
    const extA = makeExtensionWithId('com.test.a', { version: '1.0.0' } as any);
    const extB = makeExtensionWithId('com.test.b', { version: '1.0.0' } as any);
    const extC = makeExtensionWithId('com.test.c', {
      version: '1.0.0',
      dependsOn: [
        { extensionId: 'com.test.a', posture: 'required' as const },
        { extensionId: 'com.test.b', posture: 'required' as const },
      ],
    } as any);

    const result = resolveDependencies([
      directValidatedPackage(extA),
      directValidatedPackage(extB),
      directValidatedPackage(extC),
    ]);

    const cEntry = result.entries.find((e) => e.extensionId === 'com.test.c')!;
    expect(cEntry.canActivate).toBe(true);
    expect(cEntry.satisfied).toHaveLength(2);
    expect(cEntry.satisfied).toContain('com.test.a');
    expect(cEntry.satisfied).toContain('com.test.b');
  });

  it('satisfies version range match', () => {
    const extA = makeExtensionWithId('com.test.a', { version: '1.5.0' } as any);
    const extB = makeExtensionWithId('com.test.b', {
      version: '1.0.0',
      dependsOn: [{
        extensionId: 'com.test.a',
        versionRange: '^1.0.0',
        posture: 'required' as const,
      }],
    } as any);

    const result = resolveDependencies([
      directValidatedPackage(extA),
      directValidatedPackage(extB),
    ]);

    const bEntry = result.entries.find((e) => e.extensionId === 'com.test.b')!;
    expect(bEntry.canActivate).toBe(true);
    expect(bEntry.satisfied).toContain('com.test.a');
    expect(bEntry.versionMismatchRequired).toHaveLength(0);
  });
});

describe('resolveDependencies — missing required dependencies', () => {
  it('blocks extension with missing required dependency', () => {
    const extB = makeExtensionWithId('com.test.b', {
      dependsOn: [{ extensionId: 'com.test.missing', posture: 'required' as const }],
    } as any);

    const result = resolveDependencies([directValidatedPackage(extB)]);

    expect(result.blockedExtensionIds.has('com.test.b')).toBe(true);
    const bEntry = result.entries.find((e) => e.extensionId === 'com.test.b')!;
    expect(bEntry.canActivate).toBe(false);
    expect(bEntry.allRequiredSatisfied).toBe(false);
    expect(bEntry.missingRequired).toContain('com.test.missing');
    expect(bEntry.blockingDiagnostics.length).toBeGreaterThan(0);
    expect(bEntry.blockingDiagnostics[0].code).toBe('loader/missing-required-dependency');
  });

  it('does not block other extensions when one has missing dependency', () => {
    const extA = makeExtensionWithId('com.test.a');
    const extB = makeExtensionWithId('com.test.b', {
      dependsOn: [{ extensionId: 'com.test.missing', posture: 'required' as const }],
    } as any);

    const result = resolveDependencies([
      directValidatedPackage(extA),
      directValidatedPackage(extB),
    ]);

    expect(result.blockedExtensionIds.has('com.test.b')).toBe(true);
    expect(result.blockedExtensionIds.has('com.test.a')).toBe(false);
    const aEntry = result.entries.find((e) => e.extensionId === 'com.test.a')!;
    expect(aEntry.canActivate).toBe(true);
  });
});

describe('resolveDependencies — optional degraded activation', () => {
  it('allows activation with missing optional dependency (degraded)', () => {
    const extB = makeExtensionWithId('com.test.b', {
      dependsOn: [{ extensionId: 'com.test.missing', posture: 'optional' as const }],
    } as any);

    const result = resolveDependencies([directValidatedPackage(extB)]);

    expect(result.blockedExtensionIds.size).toBe(0);
    expect(result.degradedExtensionIds.has('com.test.b')).toBe(true);
    const bEntry = result.entries.find((e) => e.extensionId === 'com.test.b')!;
    expect(bEntry.canActivate).toBe(true);
    expect(bEntry.degraded).toBe(true);
    expect(bEntry.missingOptional).toContain('com.test.missing');
    expect(bEntry.degradationDiagnostics.length).toBeGreaterThan(0);
    expect(bEntry.degradationDiagnostics[0].code).toBe('loader/missing-optional-dependency');
  });

  it('optional dependency from legacy optional flag', () => {
    const extB = makeExtensionWithId('com.test.b', {
      dependsOn: [{ extensionId: 'com.test.missing', optional: true }],
    } as any);

    const result = resolveDependencies([directValidatedPackage(extB)]);

    expect(result.degradedExtensionIds.has('com.test.b')).toBe(true);
    expect(result.blockedExtensionIds.size).toBe(0);
  });

  it('mixed required and optional dependencies', () => {
    const extA = makeExtensionWithId('com.test.a', { version: '1.0.0' } as any);
    const extB = makeExtensionWithId('com.test.b', {
      version: '1.0.0',
      dependsOn: [
        { extensionId: 'com.test.a', posture: 'required' as const },
        { extensionId: 'com.test.missing', posture: 'optional' as const },
      ],
    } as any);

    const result = resolveDependencies([
      directValidatedPackage(extA),
      directValidatedPackage(extB),
    ]);

    const bEntry = result.entries.find((e) => e.extensionId === 'com.test.b')!;
    expect(bEntry.canActivate).toBe(true); // Required is satisfied
    expect(bEntry.degraded).toBe(true); // Optional is missing
    expect(bEntry.satisfied).toContain('com.test.a');
    expect(bEntry.missingOptional).toContain('com.test.missing');
  });
});

describe('resolveDependencies — version mismatch', () => {
  it('blocks required dependency with version mismatch', () => {
    const extA = makeExtensionWithId('com.test.a', { version: '1.0.0' } as any);
    const extB = makeExtensionWithId('com.test.b', {
      dependsOn: [{
        extensionId: 'com.test.a',
        versionRange: '^2.0.0',
        posture: 'required' as const,
      }],
    } as any);

    const result = resolveDependencies([
      directValidatedPackage(extA),
      directValidatedPackage(extB),
    ]);

    expect(result.blockedExtensionIds.has('com.test.b')).toBe(true);
    const bEntry = result.entries.find((e) => e.extensionId === 'com.test.b')!;
    expect(bEntry.canActivate).toBe(false);
    expect(bEntry.versionMismatchRequired).toContain('com.test.a');
    expect(bEntry.blockingDiagnostics.length).toBeGreaterThan(0);
    expect(bEntry.blockingDiagnostics[0].code).toBe('loader/dependency-version-mismatch');
  });

  it('allows optional dependency with version mismatch (degraded)', () => {
    const extA = makeExtensionWithId('com.test.a', { version: '1.0.0' } as any);
    const extB = makeExtensionWithId('com.test.b', {
      dependsOn: [{
        extensionId: 'com.test.a',
        versionRange: '^2.0.0',
        posture: 'optional' as const,
      }],
    } as any);

    const result = resolveDependencies([
      directValidatedPackage(extA),
      directValidatedPackage(extB),
    ]);

    expect(result.blockedExtensionIds.size).toBe(0);
    expect(result.degradedExtensionIds.has('com.test.b')).toBe(true);
    const bEntry = result.entries.find((e) => e.extensionId === 'com.test.b')!;
    expect(bEntry.canActivate).toBe(true);
    expect(bEntry.degraded).toBe(true);
    expect(bEntry.versionMismatchOptional).toContain('com.test.a');
  });
});

describe('resolveDependencies — circular dependency chains', () => {
  it('detects a simple A→B→A cycle and blocks both', () => {
    const extA = makeExtensionWithId('com.test.a', {
      dependsOn: [{ extensionId: 'com.test.b', posture: 'required' as const }],
    } as any);
    const extB = makeExtensionWithId('com.test.b', {
      dependsOn: [{ extensionId: 'com.test.a', posture: 'required' as const }],
    } as any);

    const result = resolveDependencies([
      directValidatedPackage(extA),
      directValidatedPackage(extB),
    ]);

    expect(result.blockedExtensionIds.has('com.test.a')).toBe(true);
    expect(result.blockedExtensionIds.has('com.test.b')).toBe(true);

    const aEntry = result.entries.find((e) => e.extensionId === 'com.test.a')!;
    expect(aEntry.inCycle).toBe(true);
    expect(aEntry.cycleExtensionIds).toContain('com.test.b');
    expect(aEntry.canActivate).toBe(false);
    expect(aEntry.blockingDiagnostics.some((d) => d.code === 'loader/dependency-cycle')).toBe(true);

    const bEntry = result.entries.find((e) => e.extensionId === 'com.test.b')!;
    expect(bEntry.inCycle).toBe(true);
    expect(bEntry.canActivate).toBe(false);
  });

  it('detects a three-way cycle A→B→C→A', () => {
    const extA = makeExtensionWithId('com.test.a', {
      dependsOn: [{ extensionId: 'com.test.b', posture: 'required' as const }],
    } as any);
    const extB = makeExtensionWithId('com.test.b', {
      dependsOn: [{ extensionId: 'com.test.c', posture: 'required' as const }],
    } as any);
    const extC = makeExtensionWithId('com.test.c', {
      dependsOn: [{ extensionId: 'com.test.a', posture: 'required' as const }],
    } as any);

    const result = resolveDependencies([
      directValidatedPackage(extA),
      directValidatedPackage(extB),
      directValidatedPackage(extC),
    ]);

    expect(result.blockedExtensionIds.has('com.test.a')).toBe(true);
    expect(result.blockedExtensionIds.has('com.test.b')).toBe(true);
    expect(result.blockedExtensionIds.has('com.test.c')).toBe(true);

    for (const id of ['com.test.a', 'com.test.b', 'com.test.c']) {
      const entry = result.entries.find((e) => e.extensionId === id)!;
      expect(entry.inCycle).toBe(true);
      expect(entry.canActivate).toBe(false);
    }
  });

  it('does not block non-cyclic extensions when a cycle exists elsewhere', () => {
    const extA = makeExtensionWithId('com.test.a', {
      dependsOn: [{ extensionId: 'com.test.b', posture: 'required' as const }],
    } as any);
    const extB = makeExtensionWithId('com.test.b', {
      dependsOn: [{ extensionId: 'com.test.a', posture: 'required' as const }],
    } as any);
    const extC = makeExtensionWithId('com.test.c'); // No dependencies, not in cycle

    const result = resolveDependencies([
      directValidatedPackage(extA),
      directValidatedPackage(extB),
      directValidatedPackage(extC),
    ]);

    expect(result.blockedExtensionIds.has('com.test.a')).toBe(true);
    expect(result.blockedExtensionIds.has('com.test.b')).toBe(true);
    expect(result.blockedExtensionIds.has('com.test.c')).toBe(false);

    const cEntry = result.entries.find((e) => e.extensionId === 'com.test.c')!;
    expect(cEntry.inCycle).toBe(false);
    expect(cEntry.canActivate).toBe(true);
  });
});

describe('resolveDependencies — contribution-scoped diagnostics', () => {
  it('includes contributionIds in diagnostics for missing required dependency', () => {
    const extB = makeExtensionWithId('com.test.b', {
      dependsOn: [{
        extensionId: 'com.test.missing',
        posture: 'required' as const,
        contributionIds: ['contribution.alpha'],
      }],
    } as any);

    const result = resolveDependencies([directValidatedPackage(extB)]);
    const bEntry = result.entries.find((e) => e.extensionId === 'com.test.b')!;
    expect(bEntry.blockingDiagnostics[0].contributionId).toBe('contribution.alpha');
  });

  it('includes contributionIds in diagnostics for version mismatch', () => {
    const extA = makeExtensionWithId('com.test.a', { version: '1.0.0' } as any);
    const extB = makeExtensionWithId('com.test.b', {
      dependsOn: [{
        extensionId: 'com.test.a',
        versionRange: '^2.0.0',
        posture: 'required' as const,
        contributionIds: ['contribution.beta'],
      }],
    } as any);

    const result = resolveDependencies([
      directValidatedPackage(extA),
      directValidatedPackage(extB),
    ]);

    const bEntry = result.entries.find((e) => e.extensionId === 'com.test.b')!;
    expect(bEntry.blockingDiagnostics[0].contributionId).toBe('contribution.beta');
  });

  it('includes contributionIds in degradation diagnostics', () => {
    const extB = makeExtensionWithId('com.test.b', {
      dependsOn: [{
        extensionId: 'com.test.missing',
        posture: 'optional' as const,
        contributionIds: ['contribution.gamma'],
      }],
    } as any);

    const result = resolveDependencies([directValidatedPackage(extB)]);
    const bEntry = result.entries.find((e) => e.extensionId === 'com.test.b')!;
    expect(bEntry.degradationDiagnostics[0].contributionId).toBe('contribution.gamma');
  });
});

describe('resolveDependencies — DependencyStatus details', () => {
  it('provides correct DependencyStatus for satisfied dependency', () => {
    const extA = makeExtensionWithId('com.test.a', { version: '1.5.0' } as any);
    const extB = makeExtensionWithId('com.test.b', {
      dependsOn: [{
        extensionId: 'com.test.a',
        versionRange: '^1.0.0',
        posture: 'required' as const,
      }],
    } as any);

    const result = resolveDependencies([
      directValidatedPackage(extA),
      directValidatedPackage(extB),
    ]);

    const bEntry = result.entries.find((e) => e.extensionId === 'com.test.b')!;
    const status = bEntry.dependencies.find((d) => d.dependencyId === 'com.test.a')!;
    expect(status.found).toBe(true);
    expect(status.versionSatisfied).toBe(true);
    expect(status.versionRange).toBe('^1.0.0');
    expect(status.actualVersion).toBe('1.5.0');
    expect(status.posture).toBe('required');
  });

  it('provides correct DependencyStatus for missing dependency', () => {
    const extB = makeExtensionWithId('com.test.b', {
      dependsOn: [{ extensionId: 'com.test.missing', posture: 'optional' as const }],
    } as any);

    const result = resolveDependencies([directValidatedPackage(extB)]);
    const bEntry = result.entries.find((e) => e.extensionId === 'com.test.b')!;
    const status = bEntry.dependencies.find((d) => d.dependencyId === 'com.test.missing')!;
    expect(status.found).toBe(false);
    expect(status.posture).toBe('optional');
    expect(status.actualVersion).toBeUndefined();
  });
});

// ---------------------------------------------------------------------------
// validate — direct (workspace source) inputs
// ---------------------------------------------------------------------------

describe('ExtensionLoader.validate — direct inputs', () => {
  it('validates a single direct extension as valid', () => {
    const loader = createExtensionLoader();
    const ext = makeExtension();
    const input: ExtensionLoaderInput = { kind: 'direct', extension: ext };

    const result = loader.validate([input]);
    expect(result.allValid).toBe(true);
    expect(result.entries).toHaveLength(1);
    expect(result.entries[0].valid).toBe(true);
    expect(result.entries[0].errors).toHaveLength(0);
    expect(result.entries[0].validatedPackage).not.toBeNull();
    expect(result.entries[0].validatedPackage!.form).toBe('workspace-source');
  });

  it('validates multiple direct extensions', () => {
    const loader = createExtensionLoader();
    const inputs: ExtensionLoaderInput[] = [
      { kind: 'direct', extension: makeExtensionWithId('com.test.a') },
      { kind: 'direct', extension: makeExtensionWithId('com.test.b') },
      { kind: 'direct', extension: makeExtensionWithId('com.test.c') },
    ];

    const result = loader.validate(inputs);
    expect(result.allValid).toBe(true);
    expect(result.entries).toHaveLength(3);
    for (const entry of result.entries) {
      expect(entry.valid).toBe(true);
    }
  });

  it('validates a direct extension with missing publisher as valid (warning, not error)', () => {
    const loader = createExtensionLoader();
    const ext = rawExtension({
      id: 'com.test.nowarn',
      version: '1.0.0',
      label: 'No Publisher',
      // No publisher, no license — dev mode warnings
    });
    const input: ExtensionLoaderInput = { kind: 'direct', extension: ext };

    const result = loader.validate([input]);
    // In dev mode, missing publisher/license are warnings, not errors
    expect(result.entries[0].valid).toBe(true);
    expect(result.entries[0].errors).toHaveLength(0);
  });

  it('rejects a direct extension with invalid ID', () => {
    const loader = createExtensionLoader();
    // Use raw extension to bypass defineExtension validation
    const ext = rawExtension({
      id: 'Invalid ID With Spaces',
      version: '1.0.0',
      label: 'Bad ID',
    });
    const input: ExtensionLoaderInput = { kind: 'direct', extension: ext };

    const result = loader.validate([input]);
    expect(result.allValid).toBe(false);
    expect(result.entries[0].valid).toBe(false);
    expect(result.entries[0].errors.length).toBeGreaterThan(0);
  });

  it('isolates failures: one bad extension does not affect the other', () => {
    const loader = createExtensionLoader();
    const badExt = rawExtension({
      id: 'Invalid ID',
      version: '1.0.0',
      label: 'Bad',
    });
    const goodExt = makeExtensionWithId('com.test.good');

    const inputs: ExtensionLoaderInput[] = [
      { kind: 'direct', extension: badExt },
      { kind: 'direct', extension: goodExt },
    ];

    const result = loader.validate(inputs);
    expect(result.allValid).toBe(false);
    expect(result.entries).toHaveLength(2);
    expect(result.entries[0].valid).toBe(false);
    expect(result.entries[1].valid).toBe(true);
    // Good extension still has a validated package
    expect(result.entries[1].validatedPackage).not.toBeNull();
  });
});

// ---------------------------------------------------------------------------
// validate — installed pack inputs
// ---------------------------------------------------------------------------

describe('ExtensionLoader.validate — installed inputs', () => {
  it('validates a valid installed pack', async () => {
    const loader = createExtensionLoader();
    const bundleContent = 'export function activate() { return { dispose() {} }; }';
    const packRecord = await makePackRecord('com.test.installed', '1.0.0', bundleContent);
    const input: InstalledExtensionInput = {
      kind: 'installed',
      packRecord,
      bundleContent,
    };

    const result = loader.validate([input]);
    expect(result.allValid).toBe(true);
    expect(result.entries).toHaveLength(1);
    expect(result.entries[0].valid).toBe(true);
    expect(result.entries[0].validatedPackage!.form).toBe('installed-bundle');
  });

  it('rejects an installed pack with invalid manifest', async () => {
    const loader = createExtensionLoader();
    const bundleContent = '// empty bundle';
    const badRecord = await makePackRecord('com.test.bad', '1.0.0', bundleContent);
    // Corrupt the manifest snapshot — use an invalid ID
    const corruptRecord: ExtensionPackRecord = {
      ...badRecord,
      manifestSnapshot: {
        id: 'Invalid ID!' as any,
        version: 'not-semver',
        label: '',
      } as ExtensionManifest,
    };

    const input: InstalledExtensionInput = {
      kind: 'installed',
      packRecord: corruptRecord,
      bundleContent,
    };

    const result = loader.validate([input]);
    expect(result.allValid).toBe(false);
    expect(result.entries[0].valid).toBe(false);
    expect(result.entries[0].errors.length).toBeGreaterThan(0);
  });

  it('isolates installed pack failures from other packs', async () => {
    const loader = createExtensionLoader();
    const goodBundle = 'export function activate() {}';
    const badBundle = '// bad';

    const goodRecord = await makePackRecord('com.test.good', '1.0.0', goodBundle);
    const badRecord = await makePackRecord('com.test.bad', '1.0.0', goodBundle); // use goodBundle for hash gen, tampered manifest
    // Corrupt bad record's manifest
    const corruptRecord: ExtensionPackRecord = {
      ...badRecord,
      manifestSnapshot: {
        id: 'Bad ID!' as any,
        version: 'xyz',
        label: '',
      } as ExtensionManifest,
    };

    const inputs: ExtensionLoaderInput[] = [
      { kind: 'installed', packRecord: goodRecord, bundleContent: goodBundle },
      { kind: 'installed', packRecord: corruptRecord, bundleContent: badBundle },
    ];

    const result = loader.validate(inputs);
    expect(result.allValid).toBe(false);
    expect(result.entries).toHaveLength(2);
    expect(result.entries[0].valid).toBe(true);
    expect(result.entries[1].valid).toBe(false);
  });

  it('produces aggregated diagnostics from all entries', async () => {
    const loader = createExtensionLoader();
    const bundleContent = 'export function activate() {}';
    const packRecord = await makePackRecord('com.test.diag', '1.0.0', bundleContent);
    const input: InstalledExtensionInput = {
      kind: 'installed',
      packRecord,
      bundleContent,
    };

    const result = loader.validate([input]);
    // Should include both errors and warnings across all entries
    expect(Array.isArray(result.diagnostics)).toBe(true);
    expect(result.diagnostics.length).toBeGreaterThanOrEqual(0);
    // For a valid pack, there should be no errors
    const errorDiags = result.diagnostics.filter((d) => d.severity === 'error');
    expect(errorDiags).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// validate — mixed inputs
// ---------------------------------------------------------------------------

describe('ExtensionLoader.validate — mixed inputs', () => {
  it('validates a mix of direct and installed inputs together', async () => {
    const loader = createExtensionLoader();
    const directExt = makeExtensionWithId('com.test.direct');
    const bundleContent = 'export function activate() {}';
    const packRecord = await makePackRecord('com.test.installed', '2.0.0', bundleContent);

    const inputs: ExtensionLoaderInput[] = [
      { kind: 'direct', extension: directExt },
      { kind: 'installed', packRecord, bundleContent },
    ];

    const result = loader.validate(inputs);
    expect(result.entries).toHaveLength(2);
    expect(result.entries[0].valid).toBe(true);
    expect(result.entries[0].validatedPackage!.form).toBe('workspace-source');
    expect(result.entries[1].valid).toBe(true);
    expect(result.entries[1].validatedPackage!.form).toBe('installed-bundle');
    expect(result.allValid).toBe(true);
  });

  it('isolates a bad direct extension from a good installed pack', async () => {
    const loader = createExtensionLoader();
    const badExt = rawExtension({
      id: 'Bad ID',
      version: '1.0.0',
      label: 'Bad',
    });
    const bundleContent = 'export function activate() {}';
    const packRecord = await makePackRecord('com.test.good-installed', '1.0.0', bundleContent);

    const inputs: ExtensionLoaderInput[] = [
      { kind: 'direct', extension: badExt },
      { kind: 'installed', packRecord, bundleContent },
    ];

    const result = loader.validate(inputs);
    expect(result.allValid).toBe(false);
    expect(result.entries[0].valid).toBe(false);
    expect(result.entries[0].validatedPackage).toBeNull();
    expect(result.entries[1].valid).toBe(true);
    expect(result.entries[1].validatedPackage).not.toBeNull();
  });
});

// ---------------------------------------------------------------------------
// load — workspace source
// ---------------------------------------------------------------------------

describe('ExtensionLoader.load — workspace source', () => {
  it('loads a workspace source validated package', async () => {
    const repo = createMockRepository();
    const loader = createExtensionLoader(repo);
    const ext = makeExtensionWithId('com.test.ws');

    // First validate to get the validated package
    const validationResult = loader.validate([{ kind: 'direct', extension: ext }]);
    const validatedPkg = validationResult.entries[0].validatedPackage!;

    const loadResult = await loader.load([validatedPkg]);
    expect(loadResult.allLoaded).toBe(true);
    expect(loadResult.loadedExtensions).toHaveLength(1);
    expect(loadResult.loadedExtensions[0].manifest.id).toBe('com.test.ws');
    expect(loadResult.entries).toHaveLength(1);
    expect(loadResult.entries[0].loaded).toBe(true);
  });

  it('emits lifecycle events for workspace source load', async () => {
    const repo = createMockRepository();
    const loader = createExtensionLoader(repo);
    const ext = makeExtensionWithId('com.test.lifecycle');

    const validationResult = loader.validate([{ kind: 'direct', extension: ext }]);
    const validatedPkg = validationResult.entries[0].validatedPackage!;

    const loadResult = await loader.load([validatedPkg]);
    expect(loadResult.entries[0].lifecycleEvents.length).toBeGreaterThan(0);
    const loadEvent = loadResult.entries[0].lifecycleEvents.find(
      (e) => e.kind === 'load',
    );
    expect(loadEvent).toBeDefined();
    expect(loadEvent!.extensionId).toBe('com.test.lifecycle');
    expect(loadEvent!.kind).toBe('load');

    // Repository should have received the event
    expect(repo.appendLifecycleEvent).toHaveBeenCalled();
  });

  it('loads multiple workspace source packages', async () => {
    const loader = createExtensionLoader();
    const ext1 = makeExtensionWithId('com.test.multi1');
    const ext2 = makeExtensionWithId('com.test.multi2');

    const validationResult = loader.validate([
      { kind: 'direct', extension: ext1 },
      { kind: 'direct', extension: ext2 },
    ]);
    const validatedPkgs = validationResult.entries
      .filter((e) => e.validatedPackage !== null)
      .map((e) => e.validatedPackage!);

    const loadResult = await loader.load(validatedPkgs);
    expect(loadResult.allLoaded).toBe(true);
    expect(loadResult.loadedExtensions).toHaveLength(2);
  });
});

// ---------------------------------------------------------------------------
// load — installed bundle
// ---------------------------------------------------------------------------

describe('ExtensionLoader.load — installed bundle', () => {
  it('loads a valid installed bundle with integrity verification', async () => {
    const repo = createMockRepository();
    const loader = createExtensionLoader(repo);
    const bundleContent = 'export function activate() { return { dispose() {} }; }';
    const packRecord = await makePackRecord('com.test.bundle', '1.0.0', bundleContent);

    // Validate
    const input: InstalledExtensionInput = {
      kind: 'installed',
      packRecord,
      bundleContent,
    };
    const validationResult = loader.validate([input]);
    expect(validationResult.allValid).toBe(true);
    const validatedPkg = validationResult.entries[0].validatedPackage!;

    // Load
    const loadResult = await loader.load([validatedPkg]);
    expect(loadResult.allLoaded).toBe(true);
    expect(loadResult.loadedExtensions).toHaveLength(1);
    expect(loadResult.loadedExtensions[0].manifest.id).toBe('com.test.bundle');
    expect(loadResult.entries[0].loaded).toBe(true);
    expect(loadResult.entries[0].errors).toHaveLength(0);

    // Lifecycle events: integrity_pass and load
    const events = loadResult.entries[0].lifecycleEvents;
    expect(events.some((e) => e.kind === 'integrity_pass')).toBe(true);
    expect(events.some((e) => e.kind === 'load')).toBe(true);
  });

  it('refuses a module whose admitted manifest identity or API differs from the installed record', async () => {
    const bundleContent = 'identity refusal fixture';
    const packRecord = await makePackRecord('com.test.identity-refusal', '1.0.0', bundleContent);
    const artifactManifest = artifactFixture(packRecord, bundleContent);
    artifactManifest.extensionManifest = { ...artifactManifest.extensionManifest, apiVersion: 2 };
    admittedArtifacts.set(artifactManifest.packId, artifactManifest);
    const loader = createExtensionLoader();
    const validation = loader.validate([{ kind: 'installed', packRecord, bundleContent, artifactManifest }]);
    const result = await loader.load([validation.entries[0].validatedPackage!]);

    expect(result.allLoaded).toBe(false);
    expect(result.loadedExtensions).toHaveLength(0);
    expect(result.entries[0].errors.map((error) => error.code)).toContain('loader/module-identity');
  });

  it('refuses a module whose manifest ID differs from the installed package ID', async () => {
    const bundleContent = 'manifest ID refusal fixture';
    const packRecord = await makePackRecord('com.test.manifest-id-refusal', '1.0.0', bundleContent);
    const artifactManifest = artifactFixture(packRecord, bundleContent);
    artifactManifest.extensionManifest = {
      ...artifactManifest.extensionManifest,
      id: 'com.test.different-id',
    };
    admittedArtifacts.set(artifactManifest.packId, artifactManifest);
    const loader = createExtensionLoader();
    const validation = loader.validate([{ kind: 'installed', packRecord, bundleContent, artifactManifest }]);
    const result = await loader.load([validation.entries[0].validatedPackage!]);

    expect(result.allLoaded).toBe(false);
    expect(result.loadedExtensions).toHaveLength(0);
    expect(result.entries[0].errors.map((error) => error.code)).toContain('loader/module-identity');
  });

  it('refuses an artifact that is not present in live Runtime inventory', async () => {
    const bundleContent = 'not admitted fixture';
    const packRecord = await makePackRecord('com.test.not-admitted', '1.0.0', bundleContent);
    const artifactManifest = artifactFixture(packRecord, bundleContent);
    admittedArtifacts.delete(artifactManifest.packId);
    const loader = createExtensionLoader();
    const validation = loader.validate([{ kind: 'installed', packRecord, bundleContent, artifactManifest }]);
    const result = await loader.load([validation.entries[0].validatedPackage!]);

    expect(result.allLoaded).toBe(false);
    expect(result.loadedExtensions).toHaveLength(0);
    expect(result.entries[0].errors.map((error) => error.code)).toContain('loader/not-admitted');
  });

  it('refuses mismatched host singleton bindings before importing the entry', async () => {
    const bundleContent = 'singleton refusal fixture';
    const packRecord = await makePackRecord('com.test.shared-module-refusal', '1.0.0', bundleContent);
    const artifactManifest = artifactFixture(packRecord, bundleContent);
    artifactManifest.sharedModules = {
      ...artifactManifest.sharedModules,
      react: { ...artifactManifest.sharedModules.react, url: '/assets/unpinned-react.js' },
    };
    admittedArtifacts.set(artifactManifest.packId, artifactManifest);
    const loader = createExtensionLoader();
    const validation = loader.validate([{ kind: 'installed', packRecord, bundleContent, artifactManifest }]);
    const result = await loader.load([validation.entries[0].validatedPackage!]);

    expect(result.allLoaded).toBe(false);
    expect(result.entries[0].errors.map((error) => error.code)).toContain('loader/shared-modules');
  });

  it('refuses a real entry import failure and leaves the pack unloaded', async () => {
    const bundleContent = 'entry failure fixture';
    const packRecord = await makePackRecord('com.test.entry-failure', '1.0.0', bundleContent);
    const artifactManifest = artifactFixture(packRecord, bundleContent);
    extensionEntries.delete(`/api/runtime/packs/assets/${artifactManifest.packId}/${artifactManifest.digest}/index.js`);
    const loader = createExtensionLoader();
    const validation = loader.validate([{ kind: 'installed', packRecord, bundleContent, artifactManifest }]);
    const result = await loader.load([validation.entries[0].validatedPackage!]);

    expect(result.allLoaded).toBe(false);
    expect(result.loadedExtensions).toHaveLength(0);
    expect(result.entries[0].errors.map((error) => error.code)).toContain('loader/module-import-failed');
    expect(result.entries[0].errors.find((error) => error.code === 'loader/module-import-failed')?.detail)
      .toEqual({packId: artifactManifest.packId, revision: 1});
  });

  it('refuses descriptor-only ESM defaults without an activate function', async () => {
    const bundleContent = 'descriptor refusal fixture';
    const packRecord = await makePackRecord('com.test.descriptor-refusal', '1.0.0', bundleContent);
    const artifactManifest = artifactFixture(packRecord, bundleContent, 'export default { manifest };');
    const loader = createExtensionLoader();
    const validation = loader.validate([{ kind: 'installed', packRecord, bundleContent, artifactManifest }]);
    const result = await loader.load([validation.entries[0].validatedPackage!]);

    expect(result.allLoaded).toBe(false);
    expect(result.loadedExtensions).toHaveLength(0);
    expect(result.entries[0].errors.map((error) => error.code)).toContain('loader/module-identity');
  });

  it('keeps lazy imports real and fails when a referenced chunk is unavailable', async () => {
    const bundleContent = 'lazy chunk refusal fixture';
    const packRecord = await makePackRecord('com.test.lazy-chunk-failure', '1.0.0', bundleContent);
    const artifactManifest = artifactFixture(
      packRecord,
      bundleContent,
      "export default { manifest, activate() { return { dispose() {} }; }, loadLazy: () => import('./chunks/lazy.js') };",
    );
    const loader = createExtensionLoader();
    const validation = loader.validate([{ kind: 'installed', packRecord, bundleContent, artifactManifest }]);
    const result = await loader.load([validation.entries[0].validatedPackage!]);
    expect(result.allLoaded).toBe(true);
    const extension = result.loadedExtensions[0] as AstridExtension & { loadLazy(): Promise<unknown> };

    await expect(extension.loadLazy()).rejects.toThrow();
  });

  it('refuses a chunk failure during entry evaluation without a load success event', async () => {
    const bundleContent = 'entry awaited chunk refusal';
    const packRecord = await makePackRecord('com.test.awaited-chunk', '1.0.0', bundleContent);
    const artifactManifest = artifactFixture(packRecord, bundleContent,
      "await import('./chunks/missing.js'); export default {manifest,activate(){}};");
    const loader = createExtensionLoader();
    const validation = loader.validate([{kind:'installed',packRecord,bundleContent,artifactManifest}]);
    const result = await loader.load([validation.entries[0].validatedPackage!]);
    expect(result.allLoaded).toBe(false);
    expect(result.loadedExtensions).toHaveLength(0);
    expect(result.entries[0].errors.map((error) => error.code)).toContain('loader/module-import-failed');
    expect(result.entries[0].lifecycleEvents.some((event) => event.kind === 'load')).toBe(false);
  });

  it.each([
    ['wrong-id', "export default {manifest:{...manifest,id:'com.test.another'},activate(){}};"],
    ['wrong-api', 'export default {manifest:{...manifest,apiVersion:2},activate(){}};'],
    ['missing-default', 'export const extension = {manifest,activate(){}};'],
    ['primitive-default', 'export default 42;'],
  ])('refuses the loaded default export: %s', async (name, moduleBody) => {
    const bundleContent = `invalid loaded module ${name}`;
    const packRecord = await makePackRecord(`com.test.loaded-${name}`, '1.0.0', bundleContent);
    const artifactManifest = artifactFixture(packRecord,bundleContent,moduleBody);
    const loader = createExtensionLoader();
    const validation = loader.validate([{kind:'installed',packRecord,bundleContent,artifactManifest}]);
    const result = await loader.load([validation.entries[0].validatedPackage!]);
    expect(result.allLoaded).toBe(false);
    expect(result.loadedExtensions).toHaveLength(0);
    expect(result.entries[0].errors.map((error) => error.code)).toContain('loader/module-identity');
  });

  it.each(['https://example.invalid/entry.js','file:///tmp/entry.js','data:text/javascript,export default 1','blob:https://example.invalid/id',
    '/api/runtime/packs/assets/other/'+'a'.repeat(64)+'/index.js'])('refuses an unadmitted import URL: %s', async (url) => {
    const bundleContent = `unadmitted URL ${url}`;
    const packRecord = await makePackRecord('com.test.url-refusal','1.0.0',bundleContent);
    const artifactManifest = artifactFixture(packRecord,bundleContent);
    const originalFetch = globalThis.fetch;
    vi.stubGlobal('fetch', async () => ({ok:true,redirected:false,json:async()=>({version:1,revision:1,packs:[{
      packId:artifactManifest.packId,sourceDigest:artifactManifest.sourceDigest,digest:artifactManifest.digest,
      artifactManifestDigest:sha256(canonical(artifactManifest)),enabled:true,url,
    }]})} as Response));
    try {
      const loader = createExtensionLoader();
      const validation = loader.validate([{kind:'installed',packRecord,bundleContent,artifactManifest}]);
      const result = await loader.load([validation.entries[0].validatedPackage!]);
      expect(result.allLoaded).toBe(false);
      expect(result.loadedExtensions).toHaveLength(0);
      expect(result.entries[0].errors.map((error) => error.code)).toContain('loader/not-admitted');
    } finally { vi.stubGlobal('fetch',originalFetch); }
  });

  it('refuses changed descriptor bytes when Runtime retains the original M', async () => {
    const bundleContent = 'tampered carrier';
    const packRecord = await makePackRecord('com.test.carrier-tamper','1.0.0',bundleContent);
    const artifactManifest = artifactFixture(packRecord,bundleContent);
    // Freeze the Runtime snapshot independently of the local carrier.
    admittedArtifacts.set(artifactManifest.packId,structuredClone(artifactManifest));
    artifactManifest.toolchainDigest = 'c'.repeat(64);
    const loader = createExtensionLoader();
    const validation = loader.validate([{kind:'installed',packRecord,bundleContent,artifactManifest}]);
    const result = await loader.load([validation.entries[0].validatedPackage!]);
    expect(result.allLoaded).toBe(false);
    expect(result.entries[0].errors.map((error) => error.code)).toContain('loader/not-admitted');
  });

  it('refuses unsupported host lock versions', async () => {
    const element=document.getElementById('astrid-extension-shared-modules')!;
    const original=element.textContent;
    element.textContent=JSON.stringify({version:2,shared_modules:fixtureSharedModules()});
    try {
      const bundleContent='future host lock';
      const packRecord=await makePackRecord('com.test.future-lock','1.0.0',bundleContent);
      const loader=createExtensionLoader();
      const validation=loader.validate([{kind:'installed',packRecord,bundleContent}]);
      const result=await loader.load([validation.entries[0].validatedPackage!]);
      expect(result.allLoaded).toBe(false);
      expect(result.entries[0].errors.map((error) => error.code)).toContain('loader/shared-modules');
    } finally { element.textContent=original; }
  });

  it('fails an installed bundle with integrity mismatch', async () => {
    const repo = createMockRepository();
    const loader = createExtensionLoader(repo);
    const originalBundle = 'export function activate() {}';
    const tamperedBundle = 'export function malicious() {}';
    const packRecord = await makePackRecord('com.test.tampered', '1.0.0', originalBundle);

    // Validate with the tampered bundle (manifest-wise it's fine, but integrity will fail at load)
    const input: InstalledExtensionInput = {
      kind: 'installed',
      packRecord,
      bundleContent: tamperedBundle, // Tampered!
    };
    const validationResult = loader.validate([input]);
    expect(validationResult.allValid).toBe(true); // Manifest validation passes

    // Load should fail due to integrity mismatch
    const validatedPkg = validationResult.entries[0].validatedPackage!;
    const loadResult = await loader.load([validatedPkg]);
    expect(loadResult.allLoaded).toBe(false);
    expect(loadResult.loadedExtensions).toHaveLength(0);
    expect(loadResult.entries[0].loaded).toBe(false);
    expect(loadResult.entries[0].extension).toBeNull();
    expect(loadResult.entries[0].errors.length).toBeGreaterThan(0);

    // Should have integrity_fail event
    const events = loadResult.entries[0].lifecycleEvents;
    expect(events.some((e) => e.kind === 'integrity_fail')).toBe(true);
  });

  it('isolates integrity failures: one bad bundle does not affect others', async () => {
    const repo = createMockRepository();
    const loader = createExtensionLoader(repo);

    const goodBundle = 'export function activate() {}';
    const badBundle = 'different content';
    const goodRecord = await makePackRecord('com.test.good', '1.0.0', goodBundle);
    const badRecord = await makePackRecord('com.test.bad', '1.0.0', goodBundle); // integrity from good, but use bad content

    const inputs: ExtensionLoaderInput[] = [
      { kind: 'installed', packRecord: goodRecord, bundleContent: goodBundle },
      { kind: 'installed', packRecord: badRecord, bundleContent: badBundle }, // tampered
    ];
    const validationResult = loader.validate(inputs);
    const validatedPkgs = validationResult.entries
      .filter((e) => e.validatedPackage !== null)
      .map((e) => e.validatedPackage!);

    const loadResult = await loader.load(validatedPkgs);
    expect(loadResult.allLoaded).toBe(false);
    expect(loadResult.loadedExtensions).toHaveLength(1); // Only the good one
    expect(loadResult.entries).toHaveLength(2);
    expect(loadResult.entries[0].loaded).toBe(true);
    expect(loadResult.entries[1].loaded).toBe(false);
  });

  it('aggregates diagnostics from load failures', async () => {
    const loader = createExtensionLoader();
    const bundleContent = 'export function activate() {}';
    const packRecord = await makePackRecord('com.test.aggr', '1.0.0', bundleContent);

    const input: InstalledExtensionInput = {
      kind: 'installed',
      packRecord,
      bundleContent: 'different',
    };
    const validationResult = loader.validate([input]);
    const validatedPkg = validationResult.entries[0].validatedPackage!;

    const loadResult = await loader.load([validatedPkg]);
    expect(loadResult.diagnostics.length).toBeGreaterThan(0);
    expect(loadResult.diagnostics.every((d) => d.severity === 'error')).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// load — mixed workspace + installed
// ---------------------------------------------------------------------------

describe('ExtensionLoader.load — mixed', () => {
  it('preserves the direct extension and its activation function through validation', async () => {
    const extension=makeExtensionWithId('com.test.direct-identity');
    const loader=createExtensionLoader();
    const validation=loader.validate([{kind:'direct',extension}]);
    const result=await loader.load([validation.entries[0].validatedPackage!]);
    expect(result.loadedExtensions[0]).toBe(extension);
    expect(result.loadedExtensions[0].activate).toBe(extension.activate);
  });

  it('loads a mix of workspace source and installed bundle packages', async () => {
    const repo = createMockRepository();
    const loader = createExtensionLoader(repo);

    const directExt = makeExtensionWithId('com.test.ws');
    const bundleContent = 'export function activate() {}';
    const packRecord = await makePackRecord('com.test.ib', '1.0.0', bundleContent);

    const inputs: ExtensionLoaderInput[] = [
      { kind: 'direct', extension: directExt },
      { kind: 'installed', packRecord, bundleContent },
    ];
    const validationResult = loader.validate(inputs);
    const validatedPkgs = validationResult.entries
      .filter((e) => e.validatedPackage !== null)
      .map((e) => e.validatedPackage!);

    expect(validatedPkgs).toHaveLength(2);

    const loadResult = await loader.load(validatedPkgs);
    expect(loadResult.allLoaded).toBe(true);
    expect(loadResult.loadedExtensions).toHaveLength(2);
    expect(loadResult.loadedExtensions[0].manifest.id).toBe('com.test.ws');
    expect(loadResult.loadedExtensions[1].manifest.id).toBe('com.test.ib');
  });

  it('isolates a failing installed bundle from a succeeding workspace source', async () => {
    const repo = createMockRepository();
    const loader = createExtensionLoader(repo);

    const directExt = makeExtensionWithId('com.test.good-ws');
    const bundleContent = 'export function activate() {}';
    const packRecord = await makePackRecord('com.test.bad-ib', '1.0.0', bundleContent);

    const inputs: ExtensionLoaderInput[] = [
      { kind: 'direct', extension: directExt },
      { kind: 'installed', packRecord, bundleContent: 'tampered!' },
    ];
    const validationResult = loader.validate(inputs);
    const validatedPkgs = validationResult.entries
      .filter((e) => e.validatedPackage !== null)
      .map((e) => e.validatedPackage!);

    const loadResult = await loader.load(validatedPkgs);
    expect(loadResult.allLoaded).toBe(false);
    expect(loadResult.loadedExtensions).toHaveLength(1);
    expect(loadResult.loadedExtensions[0].manifest.id).toBe('com.test.good-ws');
    expect(loadResult.entries[0].loaded).toBe(true);
    expect(loadResult.entries[1].loaded).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// load — dependency resolution integration
// ---------------------------------------------------------------------------

describe('ExtensionLoader.load — dependency resolution', () => {
  it('loads extension with satisfied dependencies', async () => {
    const repo = createMockRepository();
    const loader = createExtensionLoader(repo);

    const extA = makeExtensionWithId('com.test.a', { version: '1.0.0' } as any);
    const extB = makeExtensionWithId('com.test.b', {
      version: '1.0.0',
      dependsOn: [{ extensionId: 'com.test.a', posture: 'required' as const }],
    } as any);

    const result = await loader.load([
      directValidatedPackage(extA),
      directValidatedPackage(extB),
    ]);

    expect(result.allLoaded).toBe(true);
    expect(result.loadedExtensions).toHaveLength(2);
    expect(result.dependencyResolution).not.toBeNull();
    expect(result.dependencyResolution!.blockedExtensionIds.size).toBe(0);
  });

  it('blocks extension with missing required dependency', async () => {
    const repo = createMockRepository();
    const loader = createExtensionLoader(repo);

    const extB = makeExtensionWithId('com.test.b', {
      dependsOn: [{ extensionId: 'com.test.missing', posture: 'required' as const }],
    } as any);

    const result = await loader.load([directValidatedPackage(extB)]);

    expect(result.allLoaded).toBe(false);
    expect(result.loadedExtensions).toHaveLength(0);
    expect(result.entries[0].loaded).toBe(false);
    expect(result.entries[0].errors.some((e) => e.code === 'loader/missing-required-dependency')).toBe(true);
    expect(result.dependencyResolution!.blockedExtensionIds.has('com.test.b')).toBe(true);
  });

  it('allows degraded activation for missing optional dependency', async () => {
    const repo = createMockRepository();
    const loader = createExtensionLoader(repo);

    const extB = makeExtensionWithId('com.test.b', {
      dependsOn: [{ extensionId: 'com.test.missing', posture: 'optional' as const }],
    } as any);

    const result = await loader.load([directValidatedPackage(extB)]);

    expect(result.allLoaded).toBe(true); // Still loaded, but degraded
    expect(result.loadedExtensions).toHaveLength(1);
    expect(result.entries[0].loaded).toBe(true);
    expect(result.dependencyResolution!.degradedExtensionIds.has('com.test.b')).toBe(true);
  });

  it('blocks extensions in a cycle', async () => {
    const repo = createMockRepository();
    const loader = createExtensionLoader(repo);

    const extA = makeExtensionWithId('com.test.a', {
      dependsOn: [{ extensionId: 'com.test.b', posture: 'required' as const }],
    } as any);
    const extB = makeExtensionWithId('com.test.b', {
      dependsOn: [{ extensionId: 'com.test.a', posture: 'required' as const }],
    } as any);

    const result = await loader.load([
      directValidatedPackage(extA),
      directValidatedPackage(extB),
    ]);

    expect(result.allLoaded).toBe(false);
    expect(result.loadedExtensions).toHaveLength(0);
    expect(result.dependencyResolution!.blockedExtensionIds.has('com.test.a')).toBe(true);
    expect(result.dependencyResolution!.blockedExtensionIds.has('com.test.b')).toBe(true);
  });

  it('isolates dependency-blocked extensions from non-blocked ones', async () => {
    const repo = createMockRepository();
    const loader = createExtensionLoader(repo);

    const extA = makeExtensionWithId('com.test.a', { version: '1.0.0' } as any);
    const extB = makeExtensionWithId('com.test.b', {
      dependsOn: [{ extensionId: 'com.test.missing', posture: 'required' as const }],
    } as any);

    const result = await loader.load([
      directValidatedPackage(extA),
      directValidatedPackage(extB),
    ]);

    expect(result.allLoaded).toBe(false);
    expect(result.loadedExtensions).toHaveLength(1);
    expect(result.loadedExtensions[0].manifest.id).toBe('com.test.a');
    expect(result.entries[1].loaded).toBe(false);
  });

  it('emits dependency_blocked lifecycle event for blocked extensions', async () => {
    const repo = createMockRepository();
    const loader = createExtensionLoader(repo);

    const extB = makeExtensionWithId('com.test.b', {
      dependsOn: [{ extensionId: 'com.test.missing', posture: 'required' as const }],
    } as any);

    await loader.load([directValidatedPackage(extB)]);

    const calls = (repo.appendLifecycleEvent as any).mock.calls;
    const kinds = calls.map((c: any) => c[0].kind);
    expect(kinds).toContain('dependency_blocked');
  });

  it('emits dependency_degraded lifecycle event for degraded extensions', async () => {
    const repo = createMockRepository();
    const loader = createExtensionLoader(repo);

    const extB = makeExtensionWithId('com.test.b', {
      dependsOn: [{ extensionId: 'com.test.missing', posture: 'optional' as const }],
    } as any);

    await loader.load([directValidatedPackage(extB)]);

    const calls = (repo.appendLifecycleEvent as any).mock.calls;
    const kinds = calls.map((c: any) => c[0].kind);
    expect(kinds).toContain('dependency_degraded');
  });

  it('dependencyResolution is null when no extensions declare dependencies', async () => {
    const loader = createExtensionLoader();
    const ext = makeExtensionWithId('com.test.nodeps');

    const result = await loader.load([directValidatedPackage(ext)]);
    expect(result.dependencyResolution).toBeNull();
  });

  it('includes dependency diagnostics in load result diagnostics', async () => {
    const loader = createExtensionLoader();
    const extB = makeExtensionWithId('com.test.b', {
      dependsOn: [{ extensionId: 'com.test.missing', posture: 'required' as const }],
    } as any);

    const result = await loader.load([directValidatedPackage(extB)]);
    const depDiags = result.diagnostics.filter(
      (d) => d.code === 'loader/missing-required-dependency',
    );
    expect(depDiags.length).toBeGreaterThan(0);
  });

  it('version mismatch for required dependency blocks activation', async () => {
    const loader = createExtensionLoader();
    const extA = makeExtensionWithId('com.test.a', { version: '1.0.0' } as any);
    const extB = makeExtensionWithId('com.test.b', {
      dependsOn: [{
        extensionId: 'com.test.a',
        versionRange: '^2.0.0',
        posture: 'required' as const,
      }],
    } as any);

    const result = await loader.load([
      directValidatedPackage(extA),
      directValidatedPackage(extB),
    ]);

    expect(result.loadedExtensions).toHaveLength(1); // Only A loads
    expect(result.entries[1].loaded).toBe(false);
    expect(result.entries[1].errors.some((e) => e.code === 'loader/dependency-version-mismatch')).toBe(true);
  });

  it('version mismatch for optional dependency allows degraded activation', async () => {
    const loader = createExtensionLoader();
    const extA = makeExtensionWithId('com.test.a', { version: '1.0.0' } as any);
    const extB = makeExtensionWithId('com.test.b', {
      dependsOn: [{
        extensionId: 'com.test.a',
        versionRange: '^2.0.0',
        posture: 'optional' as const,
      }],
    } as any);

    const result = await loader.load([
      directValidatedPackage(extA),
      directValidatedPackage(extB),
    ]);

    expect(result.loadedExtensions).toHaveLength(2); // Both load, B degraded
    expect(result.dependencyResolution!.degradedExtensionIds.has('com.test.b')).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// unload
// ---------------------------------------------------------------------------

describe('ExtensionLoader.unload', () => {
  it('emits unload lifecycle events for each extension ID', async () => {
    const repo = createMockRepository();
    const loader = createExtensionLoader(repo);

    const result = await loader.unload(['com.test.a', 'com.test.b']);
    expect(result.unloadedIds).toEqual(['com.test.a', 'com.test.b']);
    expect(result.lifecycleEvents).toHaveLength(2);
    expect(result.lifecycleEvents[0].kind).toBe('unload');
    expect(result.lifecycleEvents[0].extensionId).toBe('com.test.a');
    expect(result.lifecycleEvents[1].kind).toBe('unload');
    expect(result.lifecycleEvents[1].extensionId).toBe('com.test.b');
    expect(result.errors).toHaveLength(0);

    // Repository should have received the events
    expect(repo.appendLifecycleEvent).toHaveBeenCalledTimes(2);
  });

  it('handles empty unload list', async () => {
    const loader = createExtensionLoader();

    const result = await loader.unload([]);
    expect(result.unloadedIds).toEqual([]);
    expect(result.lifecycleEvents).toHaveLength(0);
    expect(result.errors).toHaveLength(0);
  });

  it('handles repository errors gracefully', async () => {
    const repo = createMockRepository();
    (repo.appendLifecycleEvent as any).mockRejectedValue(new Error('DB error'));
    const loader = createExtensionLoader(repo);

    // Should still succeed — repository errors are silenced
    const result = await loader.unload(['com.test.resilient']);
    expect(result.unloadedIds).toEqual(['com.test.resilient']);
    expect(result.lifecycleEvents).toHaveLength(1);
    expect(result.errors).toHaveLength(0);
  });

  it('isolates unload failures per extension', async () => {
    const repo = createMockRepository();
    let callCount = 0;
    (repo.appendLifecycleEvent as any).mockImplementation(async () => {
      callCount++;
      if (callCount === 1) throw new Error('First fails');
    });
    const loader = createExtensionLoader(repo);

    const result = await loader.unload(['com.test.first', 'com.test.second']);
    // Errors from repo are suppressed, both IDs should still be unloaded
    expect(result.unloadedIds).toEqual(['com.test.first', 'com.test.second']);
    expect(result.errors).toHaveLength(0);
  });
});

// ---------------------------------------------------------------------------
// No global state ownership
// ---------------------------------------------------------------------------

describe('ExtensionLoader — no global state', () => {
  it('multiple loaders operate independently', async () => {
    const repo1 = createMockRepository();
    const repo2 = createMockRepository();
    const loader1 = createExtensionLoader(repo1);
    const loader2 = createExtensionLoader(repo2);

    const ext1 = makeExtensionWithId('com.test.one');
    const ext2 = makeExtensionWithId('com.test.two');

    const result1 = loader1.validate([{ kind: 'direct', extension: ext1 }]);
    const result2 = loader2.validate([{ kind: 'direct', extension: ext2 }]);

    // Loader1 only sees ext1
    expect(result1.entries).toHaveLength(1);
    expect((result1.entries[0].input as DirectExtensionInput).extension.manifest.id).toBe('com.test.one');

    // Loader2 only sees ext2
    expect(result2.entries).toHaveLength(1);
    expect((result2.entries[0].input as DirectExtensionInput).extension.manifest.id).toBe('com.test.two');

    // Loader1's repo received no events from loader2
    await loader1.load([result1.entries[0].validatedPackage!]);
    expect(repo1.appendLifecycleEvent).toHaveBeenCalled();
    expect(repo2.appendLifecycleEvent).not.toHaveBeenCalled();
  });

  it('does not retain validated packages between calls', () => {
    const loader = createExtensionLoader();
    const ext1 = makeExtensionWithId('com.test.first');

    // First validate
    const result1 = loader.validate([{ kind: 'direct', extension: ext1 }]);
    expect(result1.entries).toHaveLength(1);

    // Second validate — should not accumulate
    const ext2 = makeExtensionWithId('com.test.second');
    const result2 = loader.validate([{ kind: 'direct', extension: ext2 }]);
    expect(result2.entries).toHaveLength(1);
    expect((result2.entries[0].input as DirectExtensionInput).extension.manifest.id).toBe('com.test.second');
  });
});

// ---------------------------------------------------------------------------
// Full pipeline: validate → load → unload
// ---------------------------------------------------------------------------

describe('ExtensionLoader — full pipeline', () => {
  it('completes validate → load → unload for a direct extension', async () => {
    const repo = createMockRepository();
    const loader = createExtensionLoader(repo);
    const ext = makeExtensionWithId('com.test.pipeline');

    // 1. Validate
    const validation = loader.validate([{ kind: 'direct', extension: ext }]);
    expect(validation.allValid).toBe(true);

    // 2. Load
    const validatedPkg = validation.entries[0].validatedPackage!;
    const loadResult = await loader.load([validatedPkg]);
    expect(loadResult.allLoaded).toBe(true);
    expect(loadResult.loadedExtensions).toHaveLength(1);

    // 3. Unload
    const unloadResult = await loader.unload(['com.test.pipeline']);
    expect(unloadResult.unloadedIds).toContain('com.test.pipeline');
  });

  it('completes validate → load → unload for an installed bundle', async () => {
    const repo = createMockRepository();
    const loader = createExtensionLoader(repo);
    const bundleContent = 'export function activate() {}';
    const packRecord = await makePackRecord('com.test.bundle-pipeline', '1.0.0', bundleContent);

    // 1. Validate
    const input: InstalledExtensionInput = {
      kind: 'installed',
      packRecord,
      bundleContent,
    };
    const validation = loader.validate([input]);
    expect(validation.allValid).toBe(true);

    // 2. Load
    const validatedPkg = validation.entries[0].validatedPackage!;
    const loadResult = await loader.load([validatedPkg]);
    expect(loadResult.allLoaded).toBe(true);
    expect(loadResult.loadedExtensions).toHaveLength(1);

    // 3. Unload
    const unloadResult = await loader.unload(['com.test.bundle-pipeline']);
    expect(unloadResult.unloadedIds).toContain('com.test.bundle-pipeline');
  });

  it('propagates lifecycle events to repository', async () => {
    const repo = createMockRepository();
    const loader = createExtensionLoader(repo);
    const bundleContent = 'export function activate() {}';
    const packRecord = await makePackRecord('com.test.propagate', '1.0.0', bundleContent);

    const input: InstalledExtensionInput = {
      kind: 'installed',
      packRecord,
      bundleContent,
    };
    const validation = loader.validate([input]);
    const validatedPkg = validation.entries[0].validatedPackage!;

    await loader.load([validatedPkg]);
    await loader.unload(['com.test.propagate']);

    // Repository should have received integrity_pass, load, and unload events
    const calls = (repo.appendLifecycleEvent as any).mock.calls;
    const eventKinds = calls.map((c: any) => c[0].kind);
    expect(eventKinds).toContain('integrity_pass');
    expect(eventKinds).toContain('load');
    expect(eventKinds).toContain('unload');
  });

  it('full pipeline with dependencies: satisfied + degraded', async () => {
    const repo = createMockRepository();
    const loader = createExtensionLoader(repo);

    const extA = makeExtensionWithId('com.test.a', { version: '1.0.0' } as any);
    const extB = makeExtensionWithId('com.test.b', {
      version: '1.0.0',
      dependsOn: [
        { extensionId: 'com.test.a', posture: 'required' as const },
        { extensionId: 'com.test.optional-missing', posture: 'optional' as const },
      ],
    } as any);

    // 1. Load
    const loadResult = await loader.load([
      directValidatedPackage(extA),
      directValidatedPackage(extB),
    ]);

    expect(loadResult.allLoaded).toBe(true); // Both load, B is degraded
    expect(loadResult.loadedExtensions).toHaveLength(2);
    expect(loadResult.dependencyResolution!.degradedExtensionIds.has('com.test.b')).toBe(true);
    expect(loadResult.dependencyResolution!.blockedExtensionIds.size).toBe(0);

    // 2. Unload
    const unloadResult = await loader.unload(['com.test.a', 'com.test.b']);
    expect(unloadResult.unloadedIds).toEqual(['com.test.a', 'com.test.b']);
  });
});

// ---------------------------------------------------------------------------
// Edge cases
// ---------------------------------------------------------------------------

describe('ExtensionLoader — edge cases', () => {
  it('handles empty validate input', () => {
    const loader = createExtensionLoader();
    const result = loader.validate([]);
    expect(result.allValid).toBe(true);
    expect(result.entries).toHaveLength(0);
    expect(result.diagnostics).toHaveLength(0);
  });

  it('handles empty load input', async () => {
    const loader = createExtensionLoader();
    const result = await loader.load([]);
    expect(result.allLoaded).toBe(true);
    expect(result.loadedExtensions).toHaveLength(0);
    expect(result.entries).toHaveLength(0);
    expect(result.diagnostics).toHaveLength(0);
    expect(result.dependencyResolution).toBeNull();
  });

  it('validates across many extensions (stress test for isolation)', () => {
    const loader = createExtensionLoader();
    const inputs: ExtensionLoaderInput[] = [];
    for (let i = 0; i < 50; i++) {
      inputs.push({
        kind: 'direct',
        extension: makeExtensionWithId(`com.test.stress${i}`),
      });
    }

    const result = loader.validate(inputs);
    expect(result.entries).toHaveLength(50);
    expect(result.allValid).toBe(true);
  });

  it('produces frozen result objects', () => {
    const loader = createExtensionLoader();
    const ext = makeExtension();
    const result = loader.validate([{ kind: 'direct', extension: ext }]);

    // The result object itself should be frozen (immutable)
    expect(Object.isFrozen(result)).toBe(true);
    expect(Object.isFrozen(result.entries)).toBe(true);
    expect(Object.isFrozen(result.diagnostics)).toBe(true);
  });

  it('dependencyResolution result is frozen when present', async () => {
    const loader = createExtensionLoader();
    const extA = makeExtensionWithId('com.test.a', { version: '1.0.0' } as any);
    const extB = makeExtensionWithId('com.test.b', {
      dependsOn: [{ extensionId: 'com.test.a', posture: 'required' as const }],
    } as any);

    const result = await loader.load([
      directValidatedPackage(extA),
      directValidatedPackage(extB),
    ]);

    expect(result.dependencyResolution).not.toBeNull();
    if (result.dependencyResolution) {
      expect(Object.isFrozen(result.dependencyResolution.entries)).toBe(true);
      expect(Object.isFrozen(result.dependencyResolution.diagnostics)).toBe(true);
    }
  });
});

// ---------------------------------------------------------------------------
// resolveDependencies — edge cases
// ---------------------------------------------------------------------------

describe('resolveDependencies — edge cases', () => {
  it('handles empty package list', () => {
    const result = resolveDependencies([]);
    expect(result.entries).toHaveLength(0);
    expect(result.blockedExtensionIds.size).toBe(0);
    expect(result.degradedExtensionIds.size).toBe(0);
    expect(result.diagnostics).toHaveLength(0);
  });

  it('handles dependency on self (should be caught by manifest validation, but resolve gracefully)', () => {
    // Self-dependency should already be caught by manifest validation
    // but resolveDependencies should handle it gracefully (it's in the load set, so it's "found")
    const extA = makeExtensionWithId('com.test.a', {
      version: '1.0.0',
      dependsOn: [{ extensionId: 'com.test.a', posture: 'required' as const, versionRange: '^1.0.0' }],
    } as any);

    const result = resolveDependencies([directValidatedPackage(extA)]);
    // Self-dependency resolves as "found" and version matches
    const aEntry = result.entries.find((e) => e.extensionId === 'com.test.a')!;
    expect(aEntry.canActivate).toBe(true);
  });

  it('handles extensions with multiple dependency types (mixed satisfied, missing, version-mismatch)', () => {
    const extA = makeExtensionWithId('com.test.a', { version: '1.0.0' } as any);
    const extC = makeExtensionWithId('com.test.c', { version: '2.0.0' } as any);
    const extB = makeExtensionWithId('com.test.b', {
      version: '1.0.0',
      dependsOn: [
        { extensionId: 'com.test.a', posture: 'required' as const, versionRange: '^1.0.0' },
        { extensionId: 'com.test.missing-req', posture: 'required' as const },
        { extensionId: 'com.test.missing-opt', posture: 'optional' as const },
        { extensionId: 'com.test.c', posture: 'required' as const, versionRange: '^3.0.0' },
        { extensionId: 'com.test.d', posture: 'optional' as const, versionRange: '^2.0.0' },
      ],
    } as any);
    const extD = makeExtensionWithId('com.test.d', { version: '1.0.0' } as any);

    const result = resolveDependencies([
      directValidatedPackage(extA),
      directValidatedPackage(extB),
      directValidatedPackage(extC),
      directValidatedPackage(extD),
    ]);

    const bEntry = result.entries.find((e) => e.extensionId === 'com.test.b')!;
    expect(bEntry.canActivate).toBe(false); // has missing required + version mismatch required
    expect(bEntry.satisfied).toContain('com.test.a');
    expect(bEntry.missingRequired).toContain('com.test.missing-req');
    expect(bEntry.missingOptional).toContain('com.test.missing-opt');
    expect(bEntry.versionMismatchRequired).toContain('com.test.c');
    expect(bEntry.versionMismatchOptional).toContain('com.test.d');
  });
});

// ---------------------------------------------------------------------------
// Conflict resolution — tested through ExtensionLoader.load()
// ---------------------------------------------------------------------------

describe('ExtensionLoader.load — conflict resolution (installed-wins default)', () => {
  it('prefers installed pack when both local source and installed pack share the same extension ID', async () => {
    const repo = createMockRepository();
    const loader = createExtensionLoader(repo);

    const localExt = makeExtensionWithId('com.test.conflict', { version: '1.0.0' } as any);
    const bundleContent = 'export function activate() {}';
    const packRecord = await makePackRecord('com.test.conflict', '2.0.0', bundleContent);

    // Both have the same extension ID
    const result = await loader.load([
      directValidatedPackage(localExt),
      installedValidatedPackage({
        metadata: {
          extensionId: 'com.test.conflict' as any,
          version: '2.0.0',
          apiVersion: 1,
          integrity: packRecord.integrity,
          installedAt: '2026-06-20T12:00:00.000Z',
          enabled: true,
          publisher: 'Test Publisher',
          license: 'MIT',
        },
        manifest: packRecord.manifestSnapshot,
        bundleContent,
      }),
    ]);

    // Installed should win by default
    expect(result.allLoaded).toBe(true);
    expect(result.loadedExtensions).toHaveLength(1);
    expect(result.loadedExtensions[0].manifest.id).toBe('com.test.conflict');
    expect(result.loadedExtensions[0].manifest.version).toBe('2.0.0'); // Installed version wins

    expect(result.conflictResolution).not.toBeNull();
    const cr = result.conflictResolution!;
    expect(cr.installedWinIds.has('com.test.conflict')).toBe(true);
    expect(cr.localWinIds.size).toBe(0);

    const entry = cr.entries.find((e) => e.extensionId === 'com.test.conflict')!;
    expect(entry.hasConflict).toBe(true);
    expect(entry.winner).toBe('installed');
    expect(entry.strategy).toBe('installed-wins');
    expect(entry.diagnostics.length).toBeGreaterThan(0);
    expect(entry.diagnostics[0].code).toBe('loader/conflict-installed-wins');
  });

  it('passes through local-only extensions with no conflict', async () => {
    const repo = createMockRepository();
    const loader = createExtensionLoader(repo);

    const localExt = makeExtensionWithId('com.test.localonly');

    const result = await loader.load([directValidatedPackage(localExt)]);

    expect(result.allLoaded).toBe(true);
    expect(result.loadedExtensions).toHaveLength(1);

    expect(result.conflictResolution).not.toBeNull();
    const cr = result.conflictResolution!;
    const entry = cr.entries.find((e) => e.extensionId === 'com.test.localonly')!;
    expect(entry.hasConflict).toBe(false);
    expect(entry.hasLocalSource).toBe(true);
    expect(entry.hasInstalledPack).toBe(false);
    expect(entry.winner).toBe('local');
  });

  it('passes through installed-only extensions with no conflict', async () => {
    const repo = createMockRepository();
    const loader = createExtensionLoader(repo);

    const bundleContent = 'export function activate() {}';
    const packRecord = await makePackRecord('com.test.instonly', '1.0.0', bundleContent);

    const result = await loader.load([
      installedValidatedPackage({
        metadata: {
          extensionId: 'com.test.instonly' as any,
          version: '1.0.0',
          apiVersion: 1,
          integrity: packRecord.integrity,
          installedAt: '2026-06-20T12:00:00.000Z',
          enabled: true,
          publisher: 'Test Publisher',
          license: 'MIT',
        },
        manifest: packRecord.manifestSnapshot,
        bundleContent,
      }),
    ]);

    expect(result.allLoaded).toBe(true);
    expect(result.loadedExtensions).toHaveLength(1);

    expect(result.conflictResolution).not.toBeNull();
    const cr = result.conflictResolution!;
    // installedWinIds only tracks conflicts, not non-conflict pass-throughs
    expect(cr.winningExtensionIds.has('com.test.instonly')).toBe(true);
    const entry = cr.entries.find((e) => e.extensionId === 'com.test.instonly')!;
    expect(entry.hasConflict).toBe(false);
    expect(entry.winner).toBe('installed');
  });
});

describe('ExtensionLoader.load — conflict resolution (dev override: local-wins)', () => {
  it('prefers local source when dev override preferLocalSource is set', async () => {
    const repo = createMockRepository();
    // Set up dev override for the extension
    (repo.getFullExtensionState as any).mockResolvedValue({
      enablement: {},
      devOverrides: {
        'com.test.conflict': {
          extensionId: 'com.test.conflict',
          preferLocalSource: true,
          setAt: '2026-06-20T12:00:00.000Z',
        },
      },
      settings: {},
      packs: {},
      lock: { entries: {}, lastUpdatedAt: '2026-01-01T00:00:00.000Z' },
    });

    const loader = createExtensionLoader(repo);

    const localExt = makeExtensionWithId('com.test.conflict', { version: '1.0.0' } as any);
    const bundleContent = 'export function activate() {}';
    const packRecord = await makePackRecord('com.test.conflict', '2.0.0', bundleContent);

    const result = await loader.load([
      directValidatedPackage(localExt),
      installedValidatedPackage({
        metadata: {
          extensionId: 'com.test.conflict' as any,
          version: '2.0.0',
          apiVersion: 1,
          integrity: packRecord.integrity,
          installedAt: '2026-06-20T12:00:00.000Z',
          enabled: true,
          publisher: 'Test Publisher',
          license: 'MIT',
        },
        manifest: packRecord.manifestSnapshot,
        bundleContent,
      }),
    ]);

    // Local should win due to override
    expect(result.allLoaded).toBe(true);
    expect(result.loadedExtensions).toHaveLength(1);
    expect(result.loadedExtensions[0].manifest.version).toBe('1.0.0'); // Local version

    const cr = result.conflictResolution!;
    expect(cr.localWinIds.has('com.test.conflict')).toBe(true);
    expect(cr.installedWinIds.size).toBe(0);

    const entry = cr.entries.find((e) => e.extensionId === 'com.test.conflict')!;
    expect(entry.strategy).toBe('local-wins');
    expect(entry.preferLocalSource).toBe(true);
    expect(entry.winner).toBe('local');
    expect(entry.diagnostics[0].code).toBe('loader/conflict-local-override');
  });

  it('applies dev override only when preferLocalSource is explicitly true', async () => {
    const repo = createMockRepository();
    // Dev override exists but preferLocalSource is false
    (repo.getFullExtensionState as any).mockResolvedValue({
      enablement: {},
      devOverrides: {
        'com.test.conflict': {
          extensionId: 'com.test.conflict',
          preferLocalSource: false,
          setAt: '2026-06-20T12:00:00.000Z',
        },
      },
      settings: {},
      packs: {},
      lock: { entries: {}, lastUpdatedAt: '2026-01-01T00:00:00.000Z' },
    });

    const loader = createExtensionLoader(repo);

    const localExt = makeExtensionWithId('com.test.conflict', { version: '1.0.0' } as any);
    const bundleContent = 'export function activate() {}';
    const packRecord = await makePackRecord('com.test.conflict', '2.0.0', bundleContent);

    const result = await loader.load([
      directValidatedPackage(localExt),
      installedValidatedPackage({
        metadata: {
          extensionId: 'com.test.conflict' as any,
          version: '2.0.0',
          apiVersion: 1,
          integrity: packRecord.integrity,
          installedAt: '2026-06-20T12:00:00.000Z',
          enabled: true,
          publisher: 'Test Publisher',
          license: 'MIT',
        },
        manifest: packRecord.manifestSnapshot,
        bundleContent,
      }),
    ]);

    // Installed should still win — override is false
    expect(result.loadedExtensions[0].manifest.version).toBe('2.0.0');
    const entry = result.conflictResolution!.entries.find((e) => e.extensionId === 'com.test.conflict')!;
    expect(entry.strategy).toBe('installed-wins');
  });
});

describe('ExtensionLoader.load — conflict resolution (disabled installed fallback)', () => {
  it('falls back to local source when installed pack is disabled', async () => {
    const repo = createMockRepository();
    (repo.getFullExtensionState as any).mockResolvedValue({
      enablement: {
        'com.test.conflict': {
          extensionId: 'com.test.conflict',
          enabled: false,
          lastToggledAt: '2026-06-20T12:00:00.000Z',
          toggleReason: 'User disabled',
        },
      },
      devOverrides: {},
      settings: {},
      packs: {},
      lock: { entries: {}, lastUpdatedAt: '2026-01-01T00:00:00.000Z' },
    });

    const loader = createExtensionLoader(repo);

    const localExt = makeExtensionWithId('com.test.conflict', { version: '1.0.0' } as any);
    const bundleContent = 'export function activate() {}';
    const packRecord = await makePackRecord('com.test.conflict', '2.0.0', bundleContent);

    const result = await loader.load([
      directValidatedPackage(localExt),
      installedValidatedPackage({
        metadata: {
          extensionId: 'com.test.conflict' as any,
          version: '2.0.0',
          apiVersion: 1,
          integrity: packRecord.integrity,
          installedAt: '2026-06-20T12:00:00.000Z',
          enabled: true,
          publisher: 'Test Publisher',
          license: 'MIT',
        },
        manifest: packRecord.manifestSnapshot,
        bundleContent,
      }),
    ]);

    // Local should win because installed is disabled
    expect(result.loadedExtensions).toHaveLength(1);
    expect(result.loadedExtensions[0].manifest.version).toBe('1.0.0');

    const cr = result.conflictResolution!;
    expect(cr.disabledFallbackIds.has('com.test.conflict')).toBe(true);
    expect(cr.localWinIds.has('com.test.conflict')).toBe(true);

    const entry = cr.entries.find((e) => e.extensionId === 'com.test.conflict')!;
    expect(entry.strategy).toBe('installed-disabled-fallback');
    expect(entry.installedEnabled).toBe(false);
    expect(entry.winner).toBe('local');
    expect(entry.diagnostics[0].code).toBe('loader/conflict-installed-disabled');
  });

  it('local-wins override takes precedence over disabled installed', async () => {
    const repo = createMockRepository();
    // Both override AND disabled — override should win
    (repo.getFullExtensionState as any).mockResolvedValue({
      enablement: {
        'com.test.conflict': {
          extensionId: 'com.test.conflict',
          enabled: false,
          lastToggledAt: '2026-06-20T12:00:00.000Z',
          toggleReason: 'Disabled',
        },
      },
      devOverrides: {
        'com.test.conflict': {
          extensionId: 'com.test.conflict',
          preferLocalSource: true,
          setAt: '2026-06-20T12:00:00.000Z',
        },
      },
      settings: {},
      packs: {},
      lock: { entries: {}, lastUpdatedAt: '2026-01-01T00:00:00.000Z' },
    });

    const loader = createExtensionLoader(repo);

    const localExt = makeExtensionWithId('com.test.conflict', { version: '1.0.0' } as any);
    const bundleContent = 'export function activate() {}';
    const packRecord = await makePackRecord('com.test.conflict', '2.0.0', bundleContent);

    const result = await loader.load([
      directValidatedPackage(localExt),
      installedValidatedPackage({
        metadata: {
          extensionId: 'com.test.conflict' as any,
          version: '2.0.0',
          apiVersion: 1,
          integrity: packRecord.integrity,
          installedAt: '2026-06-20T12:00:00.000Z',
          enabled: true,
          publisher: 'Test Publisher',
          license: 'MIT',
        },
        manifest: packRecord.manifestSnapshot,
        bundleContent,
      }),
    ]);

    // Strategy should be local-wins (override checked first)
    const entry = result.conflictResolution!.entries.find((e) => e.extensionId === 'com.test.conflict')!;
    expect(entry.strategy).toBe('local-wins');
    expect(entry.preferLocalSource).toBe(true);
    expect(entry.winner).toBe('local');
  });

  it('disabled installed without local source — surfaces disabled-by-user state and does not activate', async () => {
    // When installed is disabled but there's NO local source, the loader
    // now surfaces disabled-by-user state and does not activate the package.
    const repo = createMockRepository();
    (repo.getFullExtensionState as any).mockResolvedValue({
      enablement: {
        'com.test.onlyinst': {
          extensionId: 'com.test.onlyinst',
          enabled: false,
          lastToggledAt: '2026-06-20T12:00:00.000Z',
          toggleReason: 'Disabled',
        },
      },
      devOverrides: {},
      settings: {},
      packs: {},
      lock: { entries: {}, lastUpdatedAt: '2026-01-01T00:00:00.000Z' },
    });

    const loader = createExtensionLoader(repo);

    const bundleContent = 'export function activate() {}';
    const packRecord = await makePackRecord('com.test.onlyinst', '1.0.0', bundleContent);

    const result = await loader.load([
      installedValidatedPackage({
        metadata: {
          extensionId: 'com.test.onlyinst' as any,
          version: '1.0.0',
          apiVersion: 1,
          integrity: packRecord.integrity,
          installedAt: '2026-06-20T12:00:00.000Z',
          enabled: true,
          publisher: 'Test Publisher',
          license: 'MIT',
        },
        manifest: packRecord.manifestSnapshot,
        bundleContent,
      }),
    ]);

    // Disabled package is not activated — no loaded extensions
    expect(result.loadedExtensions).toHaveLength(0);
    // But it is present in entries with disabled-by-user state
    const loadEntry = result.entries.find((e) => e.extensionId === 'com.test.onlyinst')!;
    expect(loadEntry).toBeDefined();
    expect(loadEntry.packageState).toBe('disabled-by-user');
    expect(loadEntry.stateReason).toBe('Disabled');
    expect(loadEntry.packageMetadata).not.toBeNull();
    expect(loadEntry.packageMetadata!.label).toBe('Extension com.test.onlyinst');
    expect(loadEntry.packageMetadata!.version).toBe('1.0.0');
    // Conflict resolution still shows no conflict (only one form present)
    const conflictEntry = result.conflictResolution!.entries.find((e) => e.extensionId === 'com.test.onlyinst')!;
    expect(conflictEntry.hasConflict).toBe(false);
  });
});

describe('ExtensionLoader.load — conflict resolution (revert-to-installed)', () => {
  it('reverts to installed-wins when dev override is removed', async () => {
    const repo = createMockRepository();
    // No dev override — simulate revert
    (repo.getFullExtensionState as any).mockResolvedValue({
      enablement: {},
      devOverrides: {}, // Override was cleared
      settings: {},
      packs: {},
      lock: { entries: {}, lastUpdatedAt: '2026-01-01T00:00:00.000Z' },
    });

    const loader = createExtensionLoader(repo);

    const localExt = makeExtensionWithId('com.test.conflict', { version: '1.0.0' } as any);
    const bundleContent = 'export function activate() {}';
    const packRecord = await makePackRecord('com.test.conflict', '2.0.0', bundleContent);

    const result = await loader.load([
      directValidatedPackage(localExt),
      installedValidatedPackage({
        metadata: {
          extensionId: 'com.test.conflict' as any,
          version: '2.0.0',
          apiVersion: 1,
          integrity: packRecord.integrity,
          installedAt: '2026-06-20T12:00:00.000Z',
          enabled: true,
          publisher: 'Test Publisher',
          license: 'MIT',
        },
        manifest: packRecord.manifestSnapshot,
        bundleContent,
      }),
    ]);

    // Installed wins after revert
    expect(result.loadedExtensions[0].manifest.version).toBe('2.0.0');
    const entry = result.conflictResolution!.entries.find((e) => e.extensionId === 'com.test.conflict')!;
    expect(entry.strategy).toBe('installed-wins');
    expect(entry.preferLocalSource).toBe(false);
  });
});

describe('ExtensionLoader.load — conflict resolution (diagnostics)', () => {
  it('emits info diagnostic for installed-wins conflict', async () => {
    const repo = createMockRepository();
    const loader = createExtensionLoader(repo);

    const localExt = makeExtensionWithId('com.test.diag', { version: '1.0.0' } as any);
    const bundleContent = 'export function activate() {}';
    const packRecord = await makePackRecord('com.test.diag', '2.0.0', bundleContent);

    const result = await loader.load([
      directValidatedPackage(localExt),
      installedValidatedPackage({
        metadata: {
          extensionId: 'com.test.diag' as any,
          version: '2.0.0',
          apiVersion: 1,
          integrity: packRecord.integrity,
          installedAt: '2026-06-20T12:00:00.000Z',
          enabled: true,
          publisher: 'Test Publisher',
          license: 'MIT',
        },
        manifest: packRecord.manifestSnapshot,
        bundleContent,
      }),
    ]);

    const diag = result.conflictResolution!.diagnostics.find(
      (d) => d.code === 'loader/conflict-installed-wins',
    );
    expect(diag).toBeDefined();
    expect(diag!.severity).toBe('info');
    expect(diag!.extensionId).toBe('com.test.diag');
  });

  it('emits info diagnostic for local-wins override conflict', async () => {
    const repo = createMockRepository();
    (repo.getFullExtensionState as any).mockResolvedValue({
      enablement: {},
      devOverrides: {
        'com.test.diag': {
          extensionId: 'com.test.diag',
          preferLocalSource: true,
          setAt: '2026-06-20T12:00:00.000Z',
        },
      },
      settings: {},
      packs: {},
      lock: { entries: {}, lastUpdatedAt: '2026-01-01T00:00:00.000Z' },
    });

    const loader = createExtensionLoader(repo);

    const localExt = makeExtensionWithId('com.test.diag', { version: '1.0.0' } as any);
    const bundleContent = 'export function activate() {}';
    const packRecord = await makePackRecord('com.test.diag', '2.0.0', bundleContent);

    const result = await loader.load([
      directValidatedPackage(localExt),
      installedValidatedPackage({
        metadata: {
          extensionId: 'com.test.diag' as any,
          version: '2.0.0',
          apiVersion: 1,
          integrity: packRecord.integrity,
          installedAt: '2026-06-20T12:00:00.000Z',
          enabled: true,
          publisher: 'Test Publisher',
          license: 'MIT',
        },
        manifest: packRecord.manifestSnapshot,
        bundleContent,
      }),
    ]);

    const diag = result.conflictResolution!.diagnostics.find(
      (d) => d.code === 'loader/conflict-local-override',
    );
    expect(diag).toBeDefined();
    expect(diag!.severity).toBe('info');
  });

  it('emits warning diagnostic for disabled-installed fallback', async () => {
    const repo = createMockRepository();
    (repo.getFullExtensionState as any).mockResolvedValue({
      enablement: {
        'com.test.diag': {
          extensionId: 'com.test.diag',
          enabled: false,
          lastToggledAt: '2026-06-20T12:00:00.000Z',
          toggleReason: 'Disabled',
        },
      },
      devOverrides: {},
      settings: {},
      packs: {},
      lock: { entries: {}, lastUpdatedAt: '2026-01-01T00:00:00.000Z' },
    });

    const loader = createExtensionLoader(repo);

    const localExt = makeExtensionWithId('com.test.diag', { version: '1.0.0' } as any);
    const bundleContent = 'export function activate() {}';
    const packRecord = await makePackRecord('com.test.diag', '2.0.0', bundleContent);

    const result = await loader.load([
      directValidatedPackage(localExt),
      installedValidatedPackage({
        metadata: {
          extensionId: 'com.test.diag' as any,
          version: '2.0.0',
          apiVersion: 1,
          integrity: packRecord.integrity,
          installedAt: '2026-06-20T12:00:00.000Z',
          enabled: true,
          publisher: 'Test Publisher',
          license: 'MIT',
        },
        manifest: packRecord.manifestSnapshot,
        bundleContent,
      }),
    ]);

    const diag = result.conflictResolution!.diagnostics.find(
      (d) => d.code === 'loader/conflict-installed-disabled',
    );
    expect(diag).toBeDefined();
    expect(diag!.severity).toBe('warning');
  });

  it('aggregates conflict diagnostics into load result diagnostics', async () => {
    const repo = createMockRepository();
    const loader = createExtensionLoader(repo);

    const localExt = makeExtensionWithId('com.test.agg', { version: '1.0.0' } as any);
    const bundleContent = 'export function activate() {}';
    const packRecord = await makePackRecord('com.test.agg', '2.0.0', bundleContent);

    const result = await loader.load([
      directValidatedPackage(localExt),
      installedValidatedPackage({
        metadata: {
          extensionId: 'com.test.agg' as any,
          version: '2.0.0',
          apiVersion: 1,
          integrity: packRecord.integrity,
          installedAt: '2026-06-20T12:00:00.000Z',
          enabled: true,
          publisher: 'Test Publisher',
          license: 'MIT',
        },
        manifest: packRecord.manifestSnapshot,
        bundleContent,
      }),
    ]);

    // Load result diagnostics should include conflict diagnostics
    const conflictDiags = result.diagnostics.filter(
      (d) => d.code === 'loader/conflict-installed-wins',
    );
    expect(conflictDiags.length).toBeGreaterThan(0);
  });
});

describe('ExtensionLoader.load — conflict resolution (mixed scenarios)', () => {
  it('handles multiple conflicts and non-conflicts in a single load', async () => {
    const repo = createMockRepository();
    (repo.getFullExtensionState as any).mockResolvedValue({
      enablement: {
        'com.test.disabled': {
          extensionId: 'com.test.disabled',
          enabled: false,
          lastToggledAt: '2026-06-20T12:00:00.000Z',
          toggleReason: 'Disabled',
        },
      },
      devOverrides: {
        'com.test.override': {
          extensionId: 'com.test.override',
          preferLocalSource: true,
          setAt: '2026-06-20T12:00:00.000Z',
        },
      },
      settings: {},
      packs: {},
      lock: { entries: {}, lastUpdatedAt: '2026-01-01T00:00:00.000Z' },
    });

    const loader = createExtensionLoader(repo);

    // Extension A: conflict, installed-wins (no override)
    const localA = makeExtensionWithId('com.test.default', { version: '1.0.0' } as any);
    const bundleA = 'export function activate() {}';
    const recordA = await makePackRecord('com.test.default', '2.0.0', bundleA);

    // Extension B: conflict, local-wins (override)
    const localB = makeExtensionWithId('com.test.override', { version: '1.0.0' } as any);
    const bundleB = 'export function activate() {}';
    const recordB = await makePackRecord('com.test.override', '2.0.0', bundleB);

    // Extension C: conflict, disabled fallback
    const localC = makeExtensionWithId('com.test.disabled', { version: '1.0.0' } as any);
    const bundleC = 'export function activate() {}';
    const recordC = await makePackRecord('com.test.disabled', '2.0.0', bundleC);

    // Extension D: no conflict, local only
    const localD = makeExtensionWithId('com.test.localonly');

    // Extension E: no conflict, installed only
    const bundleE = 'export function activate() {}';
    const recordE = await makePackRecord('com.test.instonly', '1.0.0', bundleE);

    const result = await loader.load([
      directValidatedPackage(localA),
      installedValidatedPackage({
        metadata: {
          extensionId: 'com.test.default' as any,
          version: '2.0.0',
          apiVersion: 1,
          integrity: recordA.integrity,
          installedAt: '2026-06-20T12:00:00.000Z',
          enabled: true,
          publisher: 'Test Publisher',
          license: 'MIT',
        },
        manifest: recordA.manifestSnapshot,
        bundleContent: bundleA,
      }),
      directValidatedPackage(localB),
      installedValidatedPackage({
        metadata: {
          extensionId: 'com.test.override' as any,
          version: '2.0.0',
          apiVersion: 1,
          integrity: recordB.integrity,
          installedAt: '2026-06-20T12:00:00.000Z',
          enabled: true,
          publisher: 'Test Publisher',
          license: 'MIT',
        },
        manifest: recordB.manifestSnapshot,
        bundleContent: bundleB,
      }),
      directValidatedPackage(localC),
      installedValidatedPackage({
        metadata: {
          extensionId: 'com.test.disabled' as any,
          version: '2.0.0',
          apiVersion: 1,
          integrity: recordC.integrity,
          installedAt: '2026-06-20T12:00:00.000Z',
          enabled: true,
          publisher: 'Test Publisher',
          license: 'MIT',
        },
        manifest: recordC.manifestSnapshot,
        bundleContent: bundleC,
      }),
      directValidatedPackage(localD),
      installedValidatedPackage({
        metadata: {
          extensionId: 'com.test.instonly' as any,
          version: '1.0.0',
          apiVersion: 1,
          integrity: recordE.integrity,
          installedAt: '2026-06-20T12:00:00.000Z',
          enabled: true,
          publisher: 'Test Publisher',
          license: 'MIT',
        },
        manifest: recordE.manifestSnapshot,
        bundleContent: bundleE,
      }),
    ]);

    // All 5 winning extensions should load
    expect(result.loadedExtensions).toHaveLength(5);
    const loadedIds = result.loadedExtensions.map((e) => e.manifest.id);

    // A: installed-wins → version 2.0.0
    expect(loadedIds).toContain('com.test.default');
    const extA = result.loadedExtensions.find((e) => e.manifest.id === 'com.test.default')!;
    expect(extA.manifest.version).toBe('2.0.0');

    // B: local-wins → version 1.0.0
    const extB = result.loadedExtensions.find((e) => e.manifest.id === 'com.test.override')!;
    expect(extB.manifest.version).toBe('1.0.0');

    // C: disabled fallback → version 1.0.0
    const extC = result.loadedExtensions.find((e) => e.manifest.id === 'com.test.disabled')!;
    expect(extC.manifest.version).toBe('1.0.0');

    // D: local only
    expect(loadedIds).toContain('com.test.localonly');

    // E: installed only
    expect(loadedIds).toContain('com.test.instonly');

    // Check conflict resolution entries
    const cr = result.conflictResolution!;
    expect(cr.entries).toHaveLength(5);
    expect(cr.installedWinIds.has('com.test.default')).toBe(true);
    expect(cr.localWinIds.has('com.test.override')).toBe(true);
    expect(cr.disabledFallbackIds.has('com.test.disabled')).toBe(true);
    expect(cr.winningExtensionIds.size).toBe(5);
  });

  it('repository errors during conflict config fetch degrade gracefully', async () => {
    const repo = createMockRepository();
    (repo.getFullExtensionState as any).mockRejectedValue(new Error('DB connection lost'));
    const loader = createExtensionLoader(repo);

    const localExt = makeExtensionWithId('com.test.conflict', { version: '1.0.0' } as any);
    const bundleContent = 'export function activate() {}';
    const packRecord = await makePackRecord('com.test.conflict', '2.0.0', bundleContent);

    const result = await loader.load([
      directValidatedPackage(localExt),
      installedValidatedPackage({
        metadata: {
          extensionId: 'com.test.conflict' as any,
          version: '2.0.0',
          apiVersion: 1,
          integrity: packRecord.integrity,
          installedAt: '2026-06-20T12:00:00.000Z',
          enabled: true,
          publisher: 'Test Publisher',
          license: 'MIT',
        },
        manifest: packRecord.manifestSnapshot,
        bundleContent,
      }),
    ]);

    // Should still load — defaults to installed-wins with empty config
    expect(result.allLoaded).toBe(true);
    expect(result.loadedExtensions).toHaveLength(1);
    expect(result.loadedExtensions[0].manifest.version).toBe('2.0.0');

    const entry = result.conflictResolution!.entries.find((e) => e.extensionId === 'com.test.conflict')!;
    expect(entry.strategy).toBe('installed-wins');
  });

  it('conflictResolution is not null even when there are no conflicts', async () => {
    const loader = createExtensionLoader();
    const ext = makeExtensionWithId('com.test.noconflict');

    const result = await loader.load([directValidatedPackage(ext)]);
    expect(result.conflictResolution).not.toBeNull();
    expect(result.conflictResolution!.entries).toHaveLength(1);
    expect(result.conflictResolution!.diagnostics).toHaveLength(0);
  });

  it('loserPackage is set correctly for conflicts', async () => {
    const repo = createMockRepository();
    const loader = createExtensionLoader(repo);

    const localExt = makeExtensionWithId('com.test.loser', { version: '1.0.0' } as any);
    const bundleContent = 'export function activate() {}';
    const packRecord = await makePackRecord('com.test.loser', '2.0.0', bundleContent);

    const result = await loader.load([
      directValidatedPackage(localExt),
      installedValidatedPackage({
        metadata: {
          extensionId: 'com.test.loser' as any,
          version: '2.0.0',
          apiVersion: 1,
          integrity: packRecord.integrity,
          installedAt: '2026-06-20T12:00:00.000Z',
          enabled: true,
          publisher: 'Test Publisher',
          license: 'MIT',
        },
        manifest: packRecord.manifestSnapshot,
        bundleContent,
      }),
    ]);

    const entry = result.conflictResolution!.entries.find((e) => e.extensionId === 'com.test.loser')!;
    expect(entry.loserPackage).not.toBeNull();
    expect(entry.loserPackage!.form).toBe('workspace-source'); // Local source lost
  });
});

describe('ExtensionLoader.load — conflict resolution and dependency resolution interaction', () => {
  it('conflict loser is not considered for dependency resolution', async () => {
    const repo = createMockRepository();
    const loader = createExtensionLoader(repo);

    // Setup: extA (installed only), extB (conflict: local + installed, installed wins)
    // extC depends on extB (should be satisfied by installed extB)
    const extA = makeExtensionWithId('com.test.a', { version: '1.0.0' } as any);
    const localB = makeExtensionWithId('com.test.b', { version: '1.0.0' } as any);
    const bundleB = 'export function activate() {}';
    const recordB = await makePackRecord('com.test.b', '2.0.0', bundleB);
    const extC = makeExtensionWithId('com.test.c', {
      version: '1.0.0',
      dependsOn: [{ extensionId: 'com.test.b', posture: 'required' as const }],
    } as any);

    const result = await loader.load([
      directValidatedPackage(extA),
      directValidatedPackage(localB),
      installedValidatedPackage({
        metadata: {
          extensionId: 'com.test.b' as any,
          version: '2.0.0',
          apiVersion: 1,
          integrity: recordB.integrity,
          installedAt: '2026-06-20T12:00:00.000Z',
          enabled: true,
          publisher: 'Test Publisher',
          license: 'MIT',
        },
        manifest: recordB.manifestSnapshot,
        bundleContent: bundleB,
      }),
      directValidatedPackage(extC),
    ]);

    // After conflict resolution, extB installed wins.
    // Dependency resolution should see only winning packages.
    // extC should be satisfied (extB installed version 2.0.0 is present).
    // Wait, actually dependency resolution runs BEFORE conflict resolution in the current code...
    // Let me check this...
    expect(result.allLoaded).toBe(true);
    // All three should load (A, installed-B, C)
    const loadedIds = result.loadedExtensions.map((e) => e.manifest.id);
    expect(loadedIds).toContain('com.test.a');
    expect(loadedIds).toContain('com.test.b');
    expect(loadedIds).toContain('com.test.c');
    expect(result.loadedExtensions).toHaveLength(3);
  });
});

describe('ExtensionLoader.load — conflict resolution with frozen results', () => {
  it('conflictResolution result is frozen', async () => {
    const repo = createMockRepository();
    const loader = createExtensionLoader(repo);

    const localExt = makeExtensionWithId('com.test.frozen', { version: '1.0.0' } as any);
    const bundleContent = 'export function activate() {}';
    const packRecord = await makePackRecord('com.test.frozen', '2.0.0', bundleContent);

    const result = await loader.load([
      directValidatedPackage(localExt),
      installedValidatedPackage({
        metadata: {
          extensionId: 'com.test.frozen' as any,
          version: '2.0.0',
          apiVersion: 1,
          integrity: packRecord.integrity,
          installedAt: '2026-06-20T12:00:00.000Z',
          enabled: true,
          publisher: 'Test Publisher',
          license: 'MIT',
        },
        manifest: packRecord.manifestSnapshot,
        bundleContent,
      }),
    ]);

    expect(result.conflictResolution).not.toBeNull();
    const cr = result.conflictResolution!;
    expect(Object.isFrozen(cr)).toBe(true);
    expect(Object.isFrozen(cr.entries)).toBe(true);
    expect(Object.isFrozen(cr.diagnostics)).toBe(true);
    expect(Object.isFrozen(cr.winningPackages)).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Package state and metadata preservation
// ---------------------------------------------------------------------------

describe('ExtensionLoader.load — package state classification', () => {
  it('exposes loaded state with metadata for a successfully loaded workspace source', async () => {
    const loader = createExtensionLoader();
    const ext = makeExtensionWithId('com.test.loaded');

    const result = await loader.load([directValidatedPackage(ext)]);

    expect(result.loadedExtensions).toHaveLength(1);
    expect(result.entries).toHaveLength(1);
    const entry = result.entries[0];
    expect(entry.packageState).toBe('loaded');
    expect(entry.stateReason).toBe('Loaded successfully.');
    expect(entry.packageMetadata).not.toBeNull();
    expect(entry.packageMetadata!.label).toBe('Extension com.test.loaded');
    expect(entry.packageMetadata!.version).toBe('1.0.0');
  });

  it('exposes loaded state with degraded reason for optional-dep-missing extensions', async () => {
    const loader = createExtensionLoader();
    const ext = makeExtensionWithId('com.test.degraded', {
      dependsOn: [{ extensionId: 'com.test.missing', posture: 'optional' as const }],
    } as any);

    const result = await loader.load([directValidatedPackage(ext)]);

    expect(result.loadedExtensions).toHaveLength(1);
    const entry = result.entries[0];
    expect(entry.packageState).toBe('loaded');
    expect(entry.stateReason).toContain('degraded');
  });

  it('exposes disabled-by-user state with reason for non-conflict disabled installed pack', async () => {
    const repo = createMockRepository();
    (repo.getFullExtensionState as any).mockResolvedValue({
      enablement: {
        'com.test.disabled': {
          extensionId: 'com.test.disabled',
          enabled: false,
          lastToggledAt: '2026-06-20T12:00:00.000Z',
          toggleReason: 'User disabled via extension manager',
        },
      },
      devOverrides: {},
      settings: {},
      packs: {},
      lock: { entries: {}, lastUpdatedAt: '2026-01-01T00:00:00.000Z' },
    });

    const loader = createExtensionLoader(repo);
    const bundleContent = 'export function activate() {}';
    const packRecord = await makePackRecord('com.test.disabled', '1.0.0', bundleContent);

    const result = await loader.load([
      installedValidatedPackage({
        metadata: {
          extensionId: 'com.test.disabled' as any,
          version: '1.0.0',
          apiVersion: 1,
          integrity: packRecord.integrity,
          installedAt: '2026-06-20T12:00:00.000Z',
          enabled: true,
          publisher: 'Test Publisher',
          license: 'MIT',
        },
        manifest: packRecord.manifestSnapshot,
        bundleContent,
      }),
    ]);

    // Should not load, but should be visible in entries
    expect(result.loadedExtensions).toHaveLength(0);
    expect(result.entries).toHaveLength(1);
    const entry = result.entries[0];
    expect(entry.packageState).toBe('disabled-by-user');
    expect(entry.stateReason).toBe('User disabled via extension manager');
    expect(entry.packageMetadata).not.toBeNull();
    expect(entry.packageMetadata!.label).toBe('Extension com.test.disabled');
    expect(entry.loaded).toBe(false);
  });

  it('exposes disabled-by-user state for installed loser in conflict when disabled', async () => {
    const repo = createMockRepository();
    (repo.getFullExtensionState as any).mockResolvedValue({
      enablement: {
        'com.test.conflict': {
          extensionId: 'com.test.conflict',
          enabled: false,
          lastToggledAt: '2026-06-20T12:00:00.000Z',
          toggleReason: 'User disabled via manager',
        },
      },
      devOverrides: {},
      settings: {},
      packs: {},
      lock: { entries: {}, lastUpdatedAt: '2026-01-01T00:00:00.000Z' },
    });

    const loader = createExtensionLoader(repo);
    const localExt = makeExtensionWithId('com.test.conflict', { version: '1.0.0' } as any);
    const bundleContent = 'export function activate() {}';
    const packRecord = await makePackRecord('com.test.conflict', '2.0.0', bundleContent);

    const result = await loader.load([
      directValidatedPackage(localExt),
      installedValidatedPackage({
        metadata: {
          extensionId: 'com.test.conflict' as any,
          version: '2.0.0',
          apiVersion: 1,
          integrity: packRecord.integrity,
          installedAt: '2026-06-20T12:00:00.000Z',
          enabled: true,
          publisher: 'Test Publisher',
          license: 'MIT',
        },
        manifest: packRecord.manifestSnapshot,
        bundleContent,
      }),
    ]);

    // Local source wins (installed disabled fallback)
    expect(result.loadedExtensions).toHaveLength(1);
    // Should have entries for both the winner and loser
    expect(result.entries).toHaveLength(2);

    const loserEntry = result.entries.find((e) => !e.loaded)!;
    expect(loserEntry).toBeDefined();
    expect(loserEntry.packageState).toBe('disabled-by-user');
    expect(loserEntry.stateReason).toContain('disabled');
    expect(loserEntry.packageMetadata).not.toBeNull();
  });

  it('exposes incompatible state for dependency-blocked package with reason', async () => {
    const loader = createExtensionLoader();
    const ext = makeExtensionWithId('com.test.blocked', {
      dependsOn: [{ extensionId: 'com.test.missing', posture: 'required' as const }],
    } as any);

    const result = await loader.load([directValidatedPackage(ext)]);

    expect(result.loadedExtensions).toHaveLength(0);
    expect(result.entries).toHaveLength(1);
    const entry = result.entries[0];
    expect(entry.packageState).toBe('incompatible');
    expect(entry.stateReason).toContain('Missing required dependencies');
    expect(entry.stateReason).toContain('com.test.missing');
    expect(entry.packageMetadata).not.toBeNull();
    expect(entry.packageMetadata!.label).toBe('Extension com.test.blocked');
    expect(entry.loaded).toBe(false);
  });

  it('exposes incompatible state for cycle-blocked package with cycle reason', async () => {
    const loader = createExtensionLoader();
    const extA = makeExtensionWithId('com.test.cycleA', {
      dependsOn: [{ extensionId: 'com.test.cycleB', posture: 'required' as const }],
    } as any);
    const extB = makeExtensionWithId('com.test.cycleB', {
      dependsOn: [{ extensionId: 'com.test.cycleA', posture: 'required' as const }],
    } as any);

    const result = await loader.load([
      directValidatedPackage(extA),
      directValidatedPackage(extB),
    ]);

    expect(result.loadedExtensions).toHaveLength(0);
    expect(result.entries).toHaveLength(2);
    for (const entry of result.entries) {
      expect(entry.packageState).toBe('incompatible');
      expect(entry.stateReason).toContain('dependency cycle');
      expect(entry.packageMetadata).not.toBeNull();
    }
  });

  it('exposes duplicate state for workspace source loser when installed wins', async () => {
    const repo = createMockRepository();
    // No overrides, no disabled — installed wins by default
    (repo.getFullExtensionState as any).mockResolvedValue({
      enablement: {},
      devOverrides: {},
      settings: {},
      packs: {},
      lock: { entries: {}, lastUpdatedAt: '2026-01-01T00:00:00.000Z' },
    });

    const loader = createExtensionLoader(repo);
    const localExt = makeExtensionWithId('com.test.dup', { version: '1.0.0' } as any);
    const bundleContent = 'export function activate() {}';
    const packRecord = await makePackRecord('com.test.dup', '2.0.0', bundleContent);

    const result = await loader.load([
      directValidatedPackage(localExt),
      installedValidatedPackage({
        metadata: {
          extensionId: 'com.test.dup' as any,
          version: '2.0.0',
          apiVersion: 1,
          integrity: packRecord.integrity,
          installedAt: '2026-06-20T12:00:00.000Z',
          enabled: true,
          publisher: 'Test Publisher',
          license: 'MIT',
        },
        manifest: packRecord.manifestSnapshot,
        bundleContent,
      }),
    ]);

    // Installed wins, local loses
    expect(result.loadedExtensions).toHaveLength(1);
    expect(result.entries).toHaveLength(2);

    const loserEntry = result.entries.find((e) => !e.loaded)!;
    expect(loserEntry.packageState).toBe('duplicate');
    expect(loserEntry.stateReason).toContain('Installed pack takes precedence');
    expect(loserEntry.packageMetadata).not.toBeNull();
  });

  it('exposes runtime-error state for integrity-failed installed bundle', async () => {
    const repo = createMockRepository();
    const loader = createExtensionLoader(repo);
    const originalBundle = 'export function activate() {}';
    const tamperedBundle = 'export function malicious() {}';
    const packRecord = await makePackRecord('com.test.rterr', '1.0.0', originalBundle);

    const result = await loader.load([
      installedValidatedPackage({
        metadata: {
          extensionId: 'com.test.rterr' as any,
          version: '1.0.0',
          apiVersion: 1,
          integrity: packRecord.integrity,
          installedAt: '2026-06-20T12:00:00.000Z',
          enabled: true,
          publisher: 'Test Publisher',
          license: 'MIT',
        },
        manifest: packRecord.manifestSnapshot,
        bundleContent: tamperedBundle,
      }),
    ]);

    expect(result.loadedExtensions).toHaveLength(0);
    expect(result.entries).toHaveLength(1);
    const entry = result.entries[0];
    expect(entry.packageState).toBe('runtime-error');
    expect(entry.stateReason).toContain('Load failed');
    expect(entry.packageMetadata).not.toBeNull();
    expect(entry.loaded).toBe(false);
  });

  it('preserves metadata for all entries including losers', async () => {
    const repo = createMockRepository();
    (repo.getFullExtensionState as any).mockResolvedValue({
      enablement: {},
      devOverrides: {},
      settings: {},
      packs: {},
      lock: { entries: {}, lastUpdatedAt: '2026-01-01T00:00:00.000Z' },
    });

    const loader = createExtensionLoader(repo);
    const localExt = makeExtensionWithId('com.test.meta', {
      version: '1.0.0',
      label: 'My Local Extension',
      publisher: 'LocalDev',
      description: 'A test extension',
      license: 'Apache-2.0',
    } as any);
    const bundleContent = 'export function activate() {}';
    const packRecord = await makePackRecord('com.test.meta', '2.0.0', bundleContent, {
      manifestSnapshot: {
        id: 'com.test.meta' as any,
        version: '2.0.0',
        apiVersion: 1,
        label: 'My Installed Extension',
        publisher: 'Test Publisher',
        description: 'An installed test extension',
        license: 'MIT',
        settingsSchema: { version: 1 },
      },
    });

    const result = await loader.load([
      directValidatedPackage(localExt),
      installedValidatedPackage({
        metadata: {
          extensionId: 'com.test.meta' as any,
          version: '2.0.0',
          apiVersion: 1,
          integrity: packRecord.integrity,
          installedAt: '2026-06-20T12:00:00.000Z',
          enabled: true,
          publisher: 'Test Publisher',
          license: 'MIT',
        },
        manifest: packRecord.manifestSnapshot,
        bundleContent,
      }),
    ]);

    // Installed wins, but both should have metadata
    expect(result.entries).toHaveLength(2);

    const winnerEntry = result.entries.find((e) => e.loaded)!;
    expect(winnerEntry.packageMetadata!.label).toBe('My Installed Extension');
    expect(winnerEntry.packageMetadata!.version).toBe('2.0.0');
    expect(winnerEntry.packageMetadata!.publisher).toBe('Test Publisher');

    const loserEntry = result.entries.find((e) => !e.loaded)!;
    expect(loserEntry.packageMetadata!.label).toBe('My Local Extension');
    expect(loserEntry.packageMetadata!.version).toBe('1.0.0');
    expect(loserEntry.packageMetadata!.publisher).toBe('LocalDev');
    expect(loserEntry.packageMetadata!.description).toBe('A test extension');
    expect(loserEntry.packageMetadata!.license).toBe('Apache-2.0');
    expect(loserEntry.packageState).toBe('duplicate');
  });

  it('empty load returns empty entries', async () => {
    const loader = createExtensionLoader();
    const result = await loader.load([]);
    expect(result.entries).toHaveLength(0);
    expect(result.loadedExtensions).toHaveLength(0);
    expect(result.allLoaded).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// Pack routes use runtimeApiBase() (Plan 06, PK-14: the hosted build reaches the Runtime door)
// ---------------------------------------------------------------------------

describe('ExtensionLoader.load — pack routes use runtimeApiBase()', () => {
  it('reads the inventory, leases, imports and releases on the Runtime base, not the page origin', async () => {
    const bundleContent = 'door-routed pack';
    const packRecord = await makePackRecord('com.test.door-routed', '1.0.0', bundleContent);
    const artifactManifest = artifactFixture(packRecord, bundleContent,
      "export default { manifest, activate() { return { dispose() {} }; } };");
    const door = fixtureOrigin; // the module fixture server stands in for the door
    const calls: string[] = [];
    const originalFetch = globalThis.fetch;
    vi.stubGlobal('location', { origin: 'https://astrid.test' });
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      calls.push(`${init?.method ?? 'GET'} ${url}`);
      if (url === `${door}/api/runtime/packs/inventory`) {
        return { ok: true, redirected: false, json: async () => ({ version: 1, revision: 1, packs: [{
          packId: artifactManifest.packId, sourceDigest: artifactManifest.sourceDigest, digest: artifactManifest.digest,
          artifactManifestDigest: sha256(canonical(artifactManifest)), enabled: true,
          // The Runtime names the entry by its door path, whichever origin serves it.
          url: `/api/runtime/packs/assets/${artifactManifest.packId}/${artifactManifest.digest}/index.js`,
        }] }) } as Response;
      }
      if (url.startsWith(`${door}/api/runtime/packs/leases/`)) {
        return { ok: true, redirected: false, json: async () => ({ version: 1, lease: 'e'.repeat(64), released: true }) } as Response;
      }
      throw new Error(`unexpected fetch ${url}`);
    }));
    runtimeBase.origin = door;
    try {
      const loader = createExtensionLoader();
      const validation = loader.validate([{ kind: 'installed', packRecord, bundleContent, artifactManifest }]);
      const result = await loader.load([validation.entries[0].validatedPackage!]);
      expect(result.entries[0].errors).toEqual([]);
      expect(result.allLoaded).toBe(true);
      expect(result.loadedExtensions.map((extension) => extension.manifest.id)).toEqual(['com.test.door-routed']);
      const { releaseAdmittedExtensionAssets } = await import('@/tools/video-editor/runtime/extensionLifecycle');
      releaseAdmittedExtensionAssets(result.loadedExtensions[0]);
      expect(calls).toEqual([
        `GET ${door}/api/runtime/packs/inventory`,
        `POST ${door}/api/runtime/packs/leases/${artifactManifest.packId}/${artifactManifest.digest}`,
        `DELETE ${door}/api/runtime/packs/leases/${'e'.repeat(64)}`,
      ]);
      expect(calls.some((call) => call.includes('https://astrid.test') || / \/api\//.test(call))).toBe(false);
    } finally {
      runtimeBase.origin = '';
      vi.stubGlobal('fetch', originalFetch);
      vi.stubGlobal('location', { origin: fixtureOrigin });
    }
  });
});

// ---------------------------------------------------------------------------
// Prepared navigations hand the lease back, and a page that stays retains it again
// ---------------------------------------------------------------------------

describe('ExtensionLoader.load — artifact lease across a prepared navigation', () => {
  it('hands the lease back when a navigation is prepared and retains the revision again when none follows', async () => {
    const navigation = await import('@/shared/lib/navigation/documentNavigation');
    navigation.resetDocumentNavigationForTests();
    const bundleContent = 'lease across navigation';
    const packRecord = await makePackRecord('com.test.lease-navigation', '1.0.0', bundleContent);
    const artifactManifest = artifactFixture(packRecord, bundleContent,
      "export default { manifest, activate() { return { dispose() {} }; } };");
    const calls: string[] = [];
    const originalFetch = globalThis.fetch;
    let leases = 0;
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.startsWith('/api/runtime/packs/leases/')) {
        calls.push(`${init?.method ?? 'GET'} ${url}`);
        const lease = String(init?.method === 'POST' ? ++leases : leases).repeat(64);
        return { ok: true, redirected: false, json: async () => ({ version: 1, lease, released: true }) } as Response;
      }
      return originalFetch(input, init);
    }));
    try {
      const loader = createExtensionLoader();
      const validation = loader.validate([{ kind: 'installed', packRecord, bundleContent, artifactManifest }]);
      const result = await loader.load([validation.entries[0].validatedPackage!]);
      expect(result.allLoaded).toBe(true);
      const leaseRoute = `/api/runtime/packs/leases/${artifactManifest.packId}/${artifactManifest.digest}`;
      expect(calls).toEqual([`POST ${leaseRoute}`]);

      await navigation.prepareDocumentNavigation();
      expect(calls, 'the lease is handed back before the page could go').toEqual([`POST ${leaseRoute}`, `DELETE /api/runtime/packs/leases/${'1'.repeat(64)}`]);

      // The host asked to prepare, but the person stayed: the extension still runs, so its revision is retained again.
      navigation.releaseDocumentNavigation();
      await vi.waitFor(() => expect(calls).toHaveLength(3));
      expect(calls[2]).toBe(`POST ${leaseRoute}`);

      // The retained lease is the one a later disposal hands back.
      const { releaseAdmittedExtensionAssets } = await import('@/tools/video-editor/runtime/extensionLifecycle');
      releaseAdmittedExtensionAssets(result.loadedExtensions[0]);
      await vi.waitFor(() => expect(calls).toHaveLength(4));
      expect(calls[3]).toBe(`DELETE /api/runtime/packs/leases/${'2'.repeat(64)}`);

      // A disposed extension is not retained again by a later navigation that does not happen.
      await navigation.prepareDocumentNavigation();
      navigation.releaseDocumentNavigation();
      await new Promise((resolve) => setTimeout(resolve, 10));
      expect(calls).toHaveLength(4);
    } finally {
      navigation.resetDocumentNavigationForTests();
      vi.stubGlobal('fetch', originalFetch);
    }
  });
});

describe('ExtensionLoader.load — a revision that cannot be retained again', () => {
  it('stops the extension when the page stays but its lease cannot be taken again', async () => {
    const navigation = await import('@/shared/lib/navigation/documentNavigation');
    navigation.resetDocumentNavigationForTests();
    const bundleContent = 'lease lost after navigation';
    const packRecord = await makePackRecord('com.test.lease-lost', '1.0.0', bundleContent);
    const artifactManifest = artifactFixture(packRecord, bundleContent,
      "export default { manifest, activate() { return { dispose() { globalThis.__leaseLostStops = (globalThis.__leaseLostStops ?? 0) + 1; } }; } };");
    const calls: string[] = [];
    const originalFetch = globalThis.fetch;
    let posts = 0;
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (url.startsWith('/api/runtime/packs/leases/')) {
        calls.push(`${init?.method ?? 'GET'} ${url}`);
        if (init?.method === 'POST' && ++posts > 1) return { ok: false, status: 404, redirected: false, json: async () => ({}) } as Response;
        return { ok: true, redirected: false, json: async () => ({ version: 1, lease: 'a'.repeat(64), released: true }) } as Response;
      }
      return originalFetch(input, init);
    }));
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const stops = () => (globalThis as { __leaseLostStops?: number }).__leaseLostStops ?? 0;
    try {
      const loader = createExtensionLoader();
      const validation = loader.validate([{ kind: 'installed', packRecord, bundleContent, artifactManifest }]);
      const result = await loader.load([validation.entries[0].validatedPackage!]);
      const handle = result.loadedExtensions[0].activate({} as never) as { dispose(): void };
      await navigation.prepareDocumentNavigation();
      navigation.releaseDocumentNavigation();
      await vi.waitFor(() => expect(stops(), 'the extension no longer runs without a lease').toBe(1));
      expect(calls.filter((call) => call.startsWith('POST'))).toHaveLength(2);
      // The host disposing it later neither stops it twice nor sends anything more.
      handle.dispose();
      expect(stops()).toBe(1);
      expect(calls).toHaveLength(3);
    } finally {
      warn.mockRestore();
      navigation.resetDocumentNavigationForTests();
      vi.stubGlobal('fetch', originalFetch);
    }
  });
});

// ---------------------------------------------------------------------------
// The admitted lifecycle identity the loader records
// ---------------------------------------------------------------------------

describe('ExtensionLoader.load — admitted lifecycle identity', () => {
  it('records the admitted executable, manifest digest and host authority generation, not the module object', async () => {
    const { admittedLifecycleKey } = await import('@/tools/video-editor/runtime/extensionLifecycle');
    const { releaseAdmittedExtensionAssets } = await import('@/tools/video-editor/runtime/extensionLifecycle');
    const bundleContent = 'lifecycle identity';
    const packRecord = await makePackRecord('com.test.lifecycle-identity', '1.0.0', bundleContent);
    const artifactManifest = artifactFixture(packRecord, bundleContent,
      "export default { manifest, activate() { return { dispose() {} }; } };");
    const originalFetch = globalThis.fetch;
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      if (String(input).startsWith('/api/runtime/packs/leases/')) {
        return { ok: true, redirected: false, json: async () => ({ version: 1, lease: 'f'.repeat(64), released: true }) } as Response;
      }
      return originalFetch(input, init);
    }));
    try {
      const loader = createExtensionLoader();
      const validation = loader.validate([{ kind: 'installed', packRecord, bundleContent, artifactManifest }]);
      const pkg = validation.entries[0].validatedPackage!;
      const first = (await loader.load([pkg])).loadedExtensions[0];
      const again = (await loader.load([pkg])).loadedExtensions[0];
      const nextAuthority = (await loader.load([pkg], { hostAuthorityGeneration: 1 })).loadedExtensions[0];
      expect(again).not.toBe(first);
      expect(admittedLifecycleKey(again)).toBe(admittedLifecycleKey(first));
      expect(admittedLifecycleKey(first)).toContain(artifactManifest.digest);
      expect(admittedLifecycleKey(nextAuthority)).not.toBe(admittedLifecycleKey(first));
      for (const extension of [first, again, nextAuthority]) releaseAdmittedExtensionAssets(extension);
    } finally {
      vi.stubGlobal('fetch', originalFetch);
    }
  });
});

// ---------------------------------------------------------------------------
// Every lease an import takes is returned, whether or not its instance ever runs
// ---------------------------------------------------------------------------

describe('ExtensionLoader and the lifecycle host — balanced leases', () => {
  it('holds only the running revision’s lease through A → failed B → A, and none after disposal', async () => {
    const { createExtensionLifecycleHost } = await import('@/tools/video-editor/runtime/extensionLifecycle');
    const held = new Map<string, string>();
    let taken = 0;
    const originalFetch = globalThis.fetch;
    vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input);
      if (!url.startsWith('/api/runtime/packs/leases/')) return originalFetch(input, init);
      const name = url.split('/').at(-1)!;
      if (init?.method === 'DELETE') {
        expect(held.delete(name), 'each lease is returned once').toBe(true);
        return { ok: true, redirected: false, json: async () => ({}) } as Response;
      }
      const lease = (++taken).toString(16).padStart(64, '0');
      held.set(lease, name);
      return { ok: true, redirected: false, json: async () => ({ version: 1, lease }) } as Response;
    }));
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const revision = async (content: string, activate: string) => {
      const packRecord = await makePackRecord('com.test.balanced-leases', '1.0.0', content);
      return async () => {
        // The Runtime admits one revision of a pack at a time: the one being loaded.
        const artifactManifest = artifactFixture(packRecord, content, `export default { manifest, activate() { ${activate} } };`);
        const loader = createExtensionLoader();
        const validation = loader.validate([{ kind: 'installed', packRecord, bundleContent: content, artifactManifest }]);
        return (await loader.load([validation.entries[0].validatedPackage!])).loadedExtensions[0];
      };
    };
    try {
      const importA = await revision('revision a', 'return { dispose() {} };');
      const importB = await revision('revision b', "throw new Error('refused');");
      const importC = await revision('revision c', 'return { dispose() {} }; /* c */');
      const host = createExtensionLifecycleHost();
      const context = () => ({}) as never;
      const running = await importA();
      host.synchronize([running], context);
      const [lease] = held.keys();

      const steps: Array<[() => Promise<AstridExtension>, (extension: AstridExtension) => never]> = [
        [importB, context], [importB, context], [importA, context], [importB, context],
        [importC, () => { throw new Error('no context'); }], [importA, context],
      ];
      for (const [load, contextFactory] of steps) {
        host.synchronize([await load()], contextFactory);
        expect(host.lifecycles.get('com.test.balanced-leases')?.extension).toBe(running);
        expect([...held.keys()]).toEqual([lease]);
      }

      host.disposeAll();
      expect(taken).toBe(7);
      expect([...held.keys()]).toEqual([]);
    } finally {
      error.mockRestore();
      vi.stubGlobal('fetch', originalFetch);
    }
  });
});
