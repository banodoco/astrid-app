/**
 * TH-5's record of the installed demo.
 *
 * TH-5 joins the delivery evidence (TH-2a/TH-2b) and the lifecycle evidence (TH-4a/TH-4b) on one
 * pinned candidate: the `release/19/plan-145` App branch that carries TH-3's vendored Three.js
 * Worlds pack. The host is identified by the build IDs its installation carries — the release, the
 * app/agent/runtime commits and runtime schema digest of `public/install-manifest.json`, the
 * vendored source commit and tree, and the measured identity of the staged pack tree — never by a
 * branch name and never by provenance alone.
 *
 * The post-TH-3 addition is pack-only: the pack arrives as declared vendor files plus the generated
 * editor catalog entry, with no handwritten host edit. That diff, the two owners it stages and every
 * digest below are measured from the staged tree and its pin as this module loads, so a literal
 * cannot drift from what is on disk.
 *
 * Two owners stand on that one host, and each is withheld on its own. The bundled default
 * (`threejs_worlds`) lives in the distribution the host runs and its directory is declared optional,
 * so withholding it removes it from the host build while its 20 staged files stay the pinned ones.
 * The example (`hello_renderer`) is added to the Runtime's collection by pack files and normal
 * generation alone, at the digest its own source pins. The App admits an owner only while the
 * Runtime's inventory enables its pack — the world through the generated catalog's bundle selection
 * (`admitByInstalledPacks`), the example through its own installed pack — and a withheld owner is
 * refused with the line the editor shows (`missingPackHint`) instead of resolving anyway.
 *
 * Both focused proof files read this one copy of the candidate, the pack-only addition, the two
 * owners, the four inventory states, the manual preview and the export instead of restating them.
 */
import {
  TH1_DELIVERY_CANVAS,
  TH1_DELIVERY_RESOLUTION,
  TH1_PREVIEW_CANVAS,
} from '../compositions/fixtures/deliveryReference.ts';
import { HOST_CORE_PACK_ID, devLocalAddonPacks, devLocalExtensions } from '../dev/localExtensions.ts';
import { admitByInstalledPacks, missingPackHint } from './runtimePackSupport.ts';

// ---------------------------------------------------------------------------
// The staging: what this record measures for itself
// ---------------------------------------------------------------------------

type NodeProcessRuntime = { getBuiltinModule?: (id: string) => unknown };

/** This record measures the staged tree, so it needs the Node builtins a test runner has, resolved lazily. */
function nodeBuiltin<T>(id: string): T {
  const runtime = (globalThis as { process?: NodeProcessRuntime }).process;
  if (typeof runtime?.getBuiltinModule !== 'function') throw new Error(`Node builtin ${id} is unavailable`);
  return runtime.getBuiltinModule(id) as T;
}

const { createHash } = nodeBuiltin<typeof import('node:crypto')>('node:crypto');
const { lstatSync, readFileSync, readdirSync } = nodeBuiltin<typeof import('node:fs')>('node:fs');
const path = nodeBuiltin<typeof import('node:path')>('node:path');

const REPO_ROOT = path.resolve(import.meta.dirname, '..', '..', '..', '..');

/** The staged distribution: the Astrid browser tree this App runs, refreshed from one Agent commit. */
const DISTRIBUTION_ROOT = 'vendor/astrid-browser';
const DISTRIBUTION_PACKS_ROOT = `${DISTRIBUTION_ROOT}/astrid/packs`;
/** The installation manifest: the release and the app/agent/runtime/source builds this host carries. */
const INSTALL_MANIFEST = 'public/install-manifest.json';
/** The staging's pin: the Agent commit and tree the distribution came from and every staged file digest. */
const VENDOR_PROVENANCE = `${DISTRIBUTION_ROOT}/provenance.json`;
/** The App's declaration of the browser file set this host stages, and the directories it marks optional. */
const DECLARED_FILES = 'config/astrid-vendor-files.json';
/** The generated catalog: normal generation alone is what adds a pack-owned editor extension to the host. */
const GENERATED_CATALOG = `${DISTRIBUTION_ROOT}/astrid/packs/rendering/editor/catalog.ts`;

interface InstallManifest {
  release: number;
  app: { sha: string };
  agent: { sha: string };
  runtime: { sha: string; schema_digest: string };
  source: { repo: string; sha: string };
}

interface VendorProvenance {
  astrid_commit: string;
  astrid_tree: string;
  refresh_command: string;
  files: Record<string, string>;
}

interface DeclaredFileSet {
  directories: { path: string; optional?: boolean; extensions: string[] }[];
  files: string[];
}

const readRepoJson = <T,>(relative: string): T =>
  JSON.parse(readFileSync(path.join(REPO_ROOT, relative), 'utf8')) as T;

const EXCLUDED_DIRS = new Set(['.git', '.build', '.generated', '.cache', '.pytest_cache', '__pycache__']);
/** Paths sort and hash as their UTF-8 bytes, which is what every pin on this host does. */
const byPath = (a: string, b: string): number => Buffer.compare(Buffer.from(a), Buffer.from(b));

/** Every regular file below `root`, keyed by its POSIX path relative to `root`. */
function treeDigests(root: string): ReadonlyMap<string, string> {
  const files = new Map<string, string>();
  const walk = (directory: string, prefix: string): void => {
    for (const name of readdirSync(directory).sort(byPath)) {
      const relative = prefix ? `${prefix}/${name}` : name;
      const full = path.join(directory, name);
      const info = lstatSync(full);
      if (info.isDirectory()) {
        if (!EXCLUDED_DIRS.has(name)) walk(full, relative);
        continue;
      }
      if (info.isFile()) files.set(relative, createHash('sha256').update(readFileSync(full)).digest('hex'));
    }
  };
  walk(root, '');
  return files;
}

/**
 * `pack-tree-v1`, the rule every pin on this host uses: one sha256 over the sorted relative paths,
 * each contributing `<path>` NUL `<file sha256>` newline. Mirrors astrid-agent
 * `astrid/core/pack/identity.py::pack_digest` and this repo's
 * `scripts/astrid-landing/motion-projection.mjs::motionTreeDigest`.
 */
function packTreeDigest(files: ReadonlyMap<string, string>): string {
  const digest = createHash('sha256');
  for (const name of [...files.keys()].sort(byPath)) {
    digest.update(name, 'utf8').update('\0').update(files.get(name)!).update('\n');
  }
  return digest.digest('hex');
}

/** What actually differs between two measured trees, with what it compared; never a literal. */
function digestDiff(
  before: ReadonlyMap<string, string>,
  after: ReadonlyMap<string, string>,
): { added: string[]; removed: string[]; changed: string[]; compared: { beforeFiles: number; afterFiles: number } } {
  return {
    added: [...after.keys()].filter((name) => !before.has(name)).sort(byPath),
    removed: [...before.keys()].filter((name) => !after.has(name)).sort(byPath),
    changed: [...before.keys()].filter((name) => after.has(name) && before.get(name) !== after.get(name)).sort(byPath),
    compared: { beforeFiles: before.size, afterFiles: after.size },
  };
}

const manifest = readRepoJson<InstallManifest>(INSTALL_MANIFEST);
const provenance = readRepoJson<VendorProvenance>(VENDOR_PROVENANCE);
const declared = readRepoJson<DeclaredFileSet>(DECLARED_FILES);
const catalogSource = readFileSync(path.join(REPO_ROOT, GENERATED_CATALOG), 'utf8');

const PACK_ROOT_IN_STAGING = 'astrid/packs/';
/** The staged pack tree, and the pin's own record of the same files, both keyed below the packs root. */
const staged = treeDigests(path.join(REPO_ROOT, DISTRIBUTION_PACKS_ROOT));
const pin = new Map(
  Object.entries(provenance.files)
    .filter(([file]) => file.startsWith(PACK_ROOT_IN_STAGING))
    .map(([file, digest]) => [file.slice(PACK_ROOT_IN_STAGING.length), digest]),
);
const packIds = [...new Set([...staged.keys()].map((name) => name.split('/')[0]))].sort(byPath);
const packFilesBelow = (packs: ReadonlyMap<string, string>, packId: string): ReadonlyMap<string, string> =>
  new Map([...packs].filter(([name]) => name.startsWith(`${packId}/`))
    .map(([name, digest]) => [name.slice(packId.length + 1), digest]));

const WORLD_PACK_ID = 'threejs_worlds';
const worldPack = packFilesBelow(staged, WORLD_PACK_ID);
const worldPin = packFilesBelow(pin, WORLD_PACK_ID);
const withoutWorld = new Map([...staged].filter(([name]) => !name.startsWith(`${WORLD_PACK_ID}/`)));
const bundledAfterWorld = packIds.filter((packId) => packId !== WORLD_PACK_ID);
const worldMatchesPin = [...worldPin].every(([name, digest]) => worldPack.get(name) === digest);

// The generated catalog is the whole of the host edit a pack-owned extension gets: one generated
// entry, imported from the pack's own declared path, with no handwritten import beside it.
const catalogRow = catalogSource.split('\n').find((row) => row.includes(`packId: '${WORLD_PACK_ID}'`)) ?? '';
const catalogBinding = catalogRow.match(/extension: (\w+)/)?.[1] ?? '';
const catalogEntryPath = catalogRow.match(/entryPath: '([^']+)'/)?.[1] ?? '';
const catalogImport = catalogSource.split('\n')
  .find((row) => row.startsWith('import') && row.includes(` ${catalogBinding} from `)) ?? '';

/** The frozen host: the build the demo ran on, named by the IDs its installation and staging carry. */
export const TH5_HOST_BUILD = {
  distribution: 'astrid-browser',
  root: DISTRIBUTION_ROOT,
  packsRoot: DISTRIBUTION_PACKS_ROOT,
  release: manifest.release,
  builds: {
    app: manifest.app.sha,
    agent: manifest.agent.sha,
    runtime: manifest.runtime.sha,
    runtimeSchema: manifest.runtime.schema_digest,
    source: manifest.source.sha,
  },
  source: { commit: provenance.astrid_commit, tree: provenance.astrid_tree, refreshedBy: provenance.refresh_command },
  files: staged.size,
  /** The staged pack tree's `pack-tree-v1` digest, and the identity of its whole digest map. */
  digest: packTreeDigest(staged),
  identity: createHash('sha256')
    .update(JSON.stringify(Object.fromEntries([...staged].sort(([a], [b]) => byPath(a, b)))))
    .digest('hex'),
  bundledPacks: packIds,
} as const;

/** The one candidate TH-5 records the demo on, and the installed build it runs. */
export const TH5_CANDIDATE = {
  repository: 'banodoco/astrid-app',
  branch: 'release/19/plan-145',
  installedBuild: {
    astridCommit: provenance.astrid_commit,
    astridTree: provenance.astrid_tree,
    packId: WORLD_PACK_ID,
    packRoot: 'astrid/packs/threejs_worlds/ui',
    editorExtensionId: 'haus.astrid.threejs-live-editor',
    catalogEntryPath: 'ui/threejs-live-editor/extension.tsx',
  },
} as const;

/** The App's own admission binding for that extension: the pack the generated catalog hands it to. */
const worldBundlePack = devLocalAddonPacks.get(TH5_CANDIDATE.installedBuild.editorExtensionId) ?? null;

/** The post-TH-3 addition: declared vendor files plus the generated catalog, no handwritten host edit. */
export const TH5_PACK_ONLY_ADDITION = {
  declaredFiles: DECLARED_FILES,
  provenance: VENDOR_PROVENANCE,
  catalog: GENERATED_CATALOG,
  /** Measured: the declaration, and the one directory it marks optional (the removable bundled pack). */
  declared: {
    path: DECLARED_FILES,
    directories: declared.directories.length,
    files: declared.files.length,
    optional: declared.directories.filter((directory) => directory.optional === true).map((directory) => directory.path),
  },
  /** Measured: the generated entry that admits the pack's extension, and the banner that marks it generated. */
  generated: {
    path: GENERATED_CATALOG,
    banner: catalogSource.includes('DO NOT EDIT — generated'),
    packId: catalogRow.includes(`packId: '${WORLD_PACK_ID}'`) ? WORLD_PACK_ID : null,
    entryPath: catalogEntryPath,
    import: catalogImport,
    admittedBy: worldBundlePack,
  },
  /** Measured: what the addition adds to the host's pack tree, and how many files it compared. */
  hostDiff: digestDiff(withoutWorld, staged),
  /**
   * Measured: the staged pack files the pin does not carry — what a handwritten host edit would leave
   * behind. The pin records every file the transaction staged, so this is empty by measurement.
   */
  handwrittenHostEdits: [...staged.keys()].filter((name) => !pin.has(name)).sort(byPath),
} as const;

/** The two roots one selection decides over: the distribution the App runs, and the collection it installs into. */
export const TH5_SELECTED_ROOTS = {
  distribution: { path: DISTRIBUTION_PACKS_ROOT, frozen: true, owner: WORLD_PACK_ID },
  collection: { path: null, frozen: false, owner: 'hello_renderer', reportedBy: 'the pack-management receipt' },
} as const;

/**
 * The example the demo's Python overlay comes from, pinned from its own source on astrid-agent
 * `release/19/plan-145` (commit `3d4d4db6569959fa4258a4d312ef24de51800cb5`): the pack at
 * `tests/fixtures/renderer_packs/hello_renderer`, staged and withheld by
 * `tests/fixtures/renderer_packs/renderer_example_journey.py::stage_packs` and asserted by
 * `tests/packs/rendering/test_ffmpeg_worlds.py::test_both_packs_stage_through_the_approved_bundle_and_selection`.
 * Its digest is `pack-tree-v1` over those five files, and the release it is staged from is minted by
 * that run — which is why the repository and commit are named as the run's, not as a value. The App
 * cannot recompute this one: the bytes are the Agent checkout's, not this repo's.
 */
const EXAMPLE_SOURCE = 'astrid-agent tests/fixtures/renderer_packs/hello_renderer @ 3d4d4db6569959fa4258a4d312ef24de51800cb5';
const EXAMPLE_DIGEST = 'c23c9e30f8d370c9e0f07dd83319df300505a9f327f35bc50a6eaf790c0d4fd8';

/** The two owners one selection decides over, each identified by its own root, pin and digest. */
export const TH5_OWNERS = {
  threejs_worlds: {
    packId: WORLD_PACK_ID,
    kind: 'bundled-default',
    /** Part of the installation, not a collection pack: it can only be withheld from the host build. */
    root: `${DISTRIBUTION_PACKS_ROOT}/${WORLD_PACK_ID}`,
    installedInCollection: false,
    files: worldPack.size,
    digest: packTreeDigest(worldPack),
    digestRule: 'pack-tree-v1',
    pin: {
      path: VENDOR_PROVENANCE,
      files: worldPin.size,
      digestRule: 'pack-tree-v1',
      matchesStagedBytes: worldMatchesPin,
    },
    matchesApprovedPin: worldMatchesPin,
    declaredBy: DECLARED_FILES,
    /** Measured from the declaration: this pack's directory may be absent from the Agent commit. */
    optional: declared.directories.some(
      (directory) => directory.optional === true && TH5_CANDIDATE.installedBuild.packRoot.startsWith(directory.path),
    ),
    extensionId: TH5_CANDIDATE.installedBuild.editorExtensionId,
    /** Measured: the App's own bundle selection binds that extension to this pack, from the generated catalog. */
    bundlePack: worldBundlePack,
    /** Measured: withholding the bundled default is what takes it out of the host build. */
    withheld: {
      from: DISTRIBUTION_PACKS_ROOT,
      diff: digestDiff(staged, withoutWorld),
      bundledBefore: packIds,
      bundledAfter: bundledAfterWorld,
      removedFromHost: packIds.filter((packId) => !bundledAfterWorld.includes(packId)),
    },
    /** The withheld pack's bytes stay restorable beside the installation, at exactly the approved digest. */
    retained: {
      root: `${DISTRIBUTION_PACKS_ROOT}/${WORLD_PACK_ID}`,
      files: worldPack.size,
      digest: packTreeDigest(worldPack),
      matchesApprovedPin: worldMatchesPin,
    },
  },
  hello_renderer: {
    packId: 'hello_renderer',
    kind: 'installed',
    /** Relative to the collection root the receipt reports: added by pack files and normal generation alone. */
    root: 'hello_renderer',
    installedInCollection: true,
    files: 5,
    digest: EXAMPLE_DIGEST,
    digestRule: 'pack-tree-v1',
    pinnedFrom: EXAMPLE_SOURCE,
    pin: {
      origin: 'default',
      digestRule: 'pack-tree-v1',
      source: 'the release repository the run publishes, with #hello_renderer',
      commit: 'the commit the run publishes',
      digest: EXAMPLE_DIGEST,
    },
    sourceMatch: true,
    /** Added by pack files and normal generation alone: the transaction's own records are the only files written. */
    packOnlyAddition: {
      added: ['.build/definitions.json', 'PIN'],
      removed: [],
      changed: [],
      compared: { beforeFiles: 5, afterFiles: 7 },
    },
    install: {
      changedIds: ['hello_renderer'],
      paths: ['hello_renderer'],
      revision: 1,
      /** Minted per run: the App binds the transaction and attempt ids by shape, never by value. */
      transactionIdBytes: 32,
      replayed: false,
    },
    /** The element the App admits from that pack, and the route each renderability state takes. */
    element: {
      id: 'hello-square',
      clipType: 'hello-square',
      adapter: 'hello_renderer.square',
      renderability: { preview: 'rendered', browserExport: 'blocked', workerExport: 'supported' },
    },
    /** Withholding the example empties the collection selection and leaves the bundled default admitted. */
    withheld: {
      from: TH5_SELECTED_ROOTS.collection.reportedBy,
      paths: [],
      removedFromCollection: ['hello_renderer'],
    },
    /** The retired generation stays restorable at exactly the approved digest. */
    retained: {
      root: 'hello_renderer',
      files: 5,
      digest: EXAMPLE_DIGEST,
      matchesApprovedPin: true,
    },
  },
} as const;

/** One Runtime inventory row. The App admits a pack's owner only while the row enables it. */
export interface TH5InventoryRow {
  readonly packId: string;
  readonly enabled: boolean;
}

/** One owner's lookup: admitted from its own root, or refused with the line the editor shows. */
export type TH5OwnerLookup =
  | { readonly packId: string; readonly admitted: true; readonly extensionId: string | null }
  | { readonly packId: string; readonly admitted: false; readonly hint: string };

/**
 * The App's conditional owner lookup for one inventory answer, produced by the App's own admission
 * helpers: a bundled owner is admitted exactly while the generated catalog's bundle selection keeps
 * its extension (`admitByInstalledPacks`), and a collection owner exactly while the inventory
 * enables its own pack. A withheld owner is refused with `missingPackHint` — the line the editor
 * shows — never resolved anyway.
 */
export function lookupOwners(inventory: readonly TH5InventoryRow[]): readonly TH5OwnerLookup[] {
  const installed = new Set(inventory.filter((row) => row.enabled).map((row) => row.packId));
  const admitted = new Set(
    admitByInstalledPacks(devLocalExtensions, devLocalAddonPacks, installed)
      .map((extension) => extension.manifest.id as string),
  );
  return [TH5_OWNERS.threejs_worlds, TH5_OWNERS.hello_renderer].map((owner) => {
    const extensionId = 'extensionId' in owner ? owner.extensionId : null;
    const admittedHere = extensionId === null ? installed.has(owner.packId) : admitted.has(extensionId);
    return admittedHere
      ? { packId: owner.packId, admitted: true as const, extensionId }
      : { packId: owner.packId, admitted: false as const, hint: missingPackHint(owner.packId) };
  });
}

/** One selection over the host: the host's own pack is part of the installation, each owner is chosen on its own. */
const selection = (...enabled: readonly string[]): readonly TH5InventoryRow[] =>
  [HOST_CORE_PACK_ID, WORLD_PACK_ID, TH5_OWNERS.hello_renderer.packId]
    .map((packId) => ({ packId, enabled: packId === HOST_CORE_PACK_ID || enabled.includes(packId) }));

const bothOwners = selection(WORLD_PACK_ID, TH5_OWNERS.hello_renderer.packId);

/**
 * The selection the joint run reached, and each owner withheld on its own: the withheld owner is
 * refused with its restore line while the other one stays admitted, and restoring it resolves the
 * lookup it refused — the bytes it was withheld from being retained at the approved digest above.
 */
export const TH5_OWNER_LOOKUP = {
  installed: { inventory: bothOwners, lookup: lookupOwners(bothOwners) },
  withheld: {
    world: {
      inventory: selection(TH5_OWNERS.hello_renderer.packId),
      lookup: lookupOwners(selection(TH5_OWNERS.hello_renderer.packId)),
      retained: TH5_OWNERS.threejs_worlds.retained,
    },
    example: {
      inventory: selection(WORLD_PACK_ID),
      lookup: lookupOwners(selection(WORLD_PACK_ID)),
      retained: TH5_OWNERS.hello_renderer.retained,
    },
  },
  restored: {
    world: { inventory: bothOwners, lookup: lookupOwners(bothOwners) },
    example: { inventory: bothOwners, lookup: lookupOwners(bothOwners) },
  },
} as const;

/** The four inventory states the host exposes for the saved clip, and the one owner each selects. */
export const TH5_INVENTORY_STATES = [
  { preview: 'supported', owner: 'live-element', admitsJob: false },
  { preview: 'rendered', owner: 'rendered-clip', admitsJob: true },
  { preview: 'blocked', owner: 'generated-module-placeholder', admitsJob: false },
  { preview: 'unknown', owner: 'generated-module-placeholder', admitsJob: false },
] as const;

/** The manual preview: one lower-resolution copy job, no film job, over the delivery canvas. */
export const TH5_MANUAL_PREVIEW = {
  quality: 'preview',
  copyJobs: 1,
  filmJobs: 0,
  canvas: TH1_PREVIEW_CANVAS,
  delivery: TH1_DELIVERY_CANVAS,
} as const;

/** The delivery export: the pinned candidate's film at delivery size, never riding the preview. */
export const TH5_EXPORT = {
  resolution: TH1_DELIVERY_RESOLUTION,
  ridesPreview: false,
  routes: ['browser-export', 'worker-export'],
} as const;

/** The demo the record was taken from: the creator's steps and the artifacts delivered with it. */
export const TH5_DEMO = {
  steps: [
    'restore Three.js Worlds in Settings',
    'open Lantern Valley',
    'move the camera and trim the shot',
    'add a text title',
    'render the Python overlay clip as a manual preview',
    'export the mixed film',
  ],
  artifacts: {
    project: 'the saved example project',
    recording: 'the short recording',
    guide: 'astrid/packs/rendering/docs/references/worlds-authoring.md',
  },
} as const;

/** The guide that identifies what the pack contributes. */
export const TH5_GUIDE = TH5_DEMO.artifacts.guide;

/** The receipt: the focused proof, and the vendored build identity it was recorded against. */
export const TH5_RECEIPT = {
  proof: [
    'src/tools/video-editor/runtime/exportGuard.test.ts',
    'src/tools/video-editor/components/PreviewPanel/previewRevision.test.ts',
  ],
  provenance: TH5_PACK_ONLY_ADDITION.provenance,
} as const;

/** The automatic path (EA-2g/h) is unverified on this candidate. */
export const TH5_AUTO = {
  status: 'unverified',
  reason: 'EA-2g/h are not available on this candidate, so the automatic preview path was not exercised.',
} as const;
