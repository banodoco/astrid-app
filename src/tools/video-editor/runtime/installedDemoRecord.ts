/**
 * TH-5's record of the installed demo.
 *
 * TH-5 joins the delivery evidence (TH-2a/TH-2b) and the lifecycle evidence (TH-4a/TH-4b) on one
 * pinned candidate. The candidate is identified by the build IDs its installation carries — the
 * release and the app/agent/runtime/source builds and runtime schema digest of
 * `public/install-manifest.json`, beside the measured identity of the staged pack tree — never by a
 * branch name, and never by the vendored pin, which says only what was staged.
 *
 * The two proofs are kept apart on purpose. The installation manifest is the installed claim: the
 * joined binaries a host runs. `vendor/astrid-browser/provenance.json` is the staging claim: the
 * Agent commit and tree the transaction staged, and every staged file digest. This record measures
 * both and names which one each statement rests on; neither is presented as the other.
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
 * Every creator step and every delivered artifact carries its own status: `verified` only where this
 * record read the file or ran the path, `unverified` with the reason it was not run otherwise, and
 * every value read here rather than restated. The demo was run in-process by the focused proof, never
 * on a running installation, so the installed claims stay unverified; `TH5_JOINED_SUPPORT` records
 * which EA-2g/h half is missing and `TH5_AUTO` why the automatic path is not joined.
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
const { existsSync, lstatSync, readFileSync, readdirSync } = nodeBuiltin<typeof import('node:fs')>('node:fs');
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
/** Measured: whether the pin's own bytes are the staged ones, and every staged file the pin lacks. */
const pinMatchesStaged = [...pin].every(([name, digest]) => staged.get(name) === digest);
const stagedNotPinned = [...staged.keys()].filter((name) => !pin.has(name)).sort(byPath);

// The generated catalog is the whole of the host edit a pack-owned extension gets: one generated
// entry, imported from the pack's own declared path, with no handwritten import beside it.
const catalogRow = catalogSource.split('\n').find((row) => row.includes(`packId: '${WORLD_PACK_ID}'`)) ?? '';
const catalogBinding = catalogRow.match(/extension: (\w+)/)?.[1] ?? '';
const catalogEntryPath = catalogRow.match(/entryPath: '([^']+)'/)?.[1] ?? '';
const catalogImport = catalogSource.split('\n')
  .find((row) => row.startsWith('import') && row.includes(` ${catalogBinding} from `)) ?? '';

/**
 * The installed host: the joined binaries this installation carries, read from its own manifest, and
 * the pack tree it runs, measured from disk here. This is the installed identity — never a branch
 * name, and never the vendored pin, which says only what was staged.
 */
export const TH5_INSTALLED_HOST = {
  distribution: 'astrid-browser',
  root: DISTRIBUTION_ROOT,
  packsRoot: DISTRIBUTION_PACKS_ROOT,
  /** `public/install-manifest.json`, read here: the release and the builds this installation carries. */
  manifest: {
    path: INSTALL_MANIFEST,
    release: manifest.release,
    app: manifest.app.sha,
    agent: manifest.agent.sha,
    runtime: manifest.runtime.sha,
    runtimeSchema: manifest.runtime.schema_digest,
    source: manifest.source.sha,
  },
  /** Measured from the staged tree below the manifest's distribution root: `pack-tree-v1` and its digest map. */
  stagedPackTree: {
    rule: 'pack-tree-v1',
    files: staged.size,
    digest: packTreeDigest(staged),
    identity: createHash('sha256')
      .update(JSON.stringify(Object.fromEntries([...staged].sort(([a], [b]) => byPath(a, b)))))
      .digest('hex'),
  },
  bundledPacks: packIds,
} as const;

/**
 * What was staged for that host: the vendored pin's own Agent commit and tree, the declared file set
 * that selected it, and the staged tree measured against the pin's digests. This is package
 * provenance — it says what the transaction staged, never that a host installed it. The installed
 * claim above needs the manifest's own build IDs, and the two are stated apart on purpose.
 */
export const TH5_STAGED_SOURCE = {
  provenance: VENDOR_PROVENANCE,
  declaredFiles: DECLARED_FILES,
  commit: provenance.astrid_commit,
  tree: provenance.astrid_tree,
  refreshCommand: provenance.refresh_command,
  packsRoot: DISTRIBUTION_PACKS_ROOT,
  /** Measured: the files the pin records, the files on disk, and whether the pin's bytes are the staged ones. */
  measured: {
    pinnedFiles: pin.size,
    stagedFiles: staged.size,
    matchesStagedBytes: pinMatchesStaged,
    notPinned: stagedNotPinned,
  },
} as const;

/**
 * The one candidate TH-5 records the demo on: the installation it ran, the staging it ran from, and
 * the vendored pack the generated catalog binds. Both halves of its identity are named and measured
 * separately — the installed claim is the manifest, the staging claim is the pin.
 */
export const TH5_CANDIDATE = {
  repository: 'banodoco/astrid-app',
  installed: TH5_INSTALLED_HOST,
  staged: TH5_STAGED_SOURCE,
  pack: {
    packId: WORLD_PACK_ID,
    packRoot: 'astrid/packs/threejs_worlds/ui',
    editorExtensionId: 'haus.astrid.threejs-live-editor',
    catalogEntryPath: 'ui/threejs-live-editor/extension.tsx',
  },
} as const;

/** The App's own admission binding for that extension: the pack the generated catalog hands it to. */
const worldBundlePack = devLocalAddonPacks.get(TH5_CANDIDATE.pack.editorExtensionId) ?? null;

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
  handwrittenHostEdits: stagedNotPinned,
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
      (directory) => directory.optional === true && TH5_CANDIDATE.pack.packRoot.startsWith(directory.path),
    ),
    extensionId: TH5_CANDIDATE.pack.editorExtensionId,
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

// ---------------------------------------------------------------------------
// The delivered artifacts: measured here, or marked with why they are not
// ---------------------------------------------------------------------------

/** The portable Lantern Valley release this candidate ships, and the manifest that records its digests. */
const ONBOARDING_RELEASE = 'public/astrid/onboarding/lantern-valley-14s-v1';
const ONBOARDING_MANIFEST = `${ONBOARDING_RELEASE}/manifest.json`;
/**
 * The pack guide's staged home after TH-3 moved the worlds pack — the same file the App's own
 * live-scene context names (`astrid/packs/threejs_worlds/docs/references/worlds-authoring.md` on
 * astrid-agent). `config/astrid-vendor-files.json` stages `.ts`/`.tsx`/`.yaml` below the pack's `ui`
 * directory only, so nothing stages the guide here: this record checks for it instead of assuming it.
 */
const PACK_GUIDE = `${DISTRIBUTION_ROOT}/astrid/packs/threejs_worlds/docs/references/worlds-authoring.md`;

interface OnboardingManifest {
  assets?: Record<string, { filename?: string; sha256?: string }>;
}

const onboarding = existsSync(path.join(REPO_ROOT, ONBOARDING_MANIFEST))
  ? readRepoJson<OnboardingManifest>(ONBOARDING_MANIFEST)
  : null;
/** Read from the release manifest, so the world package's path is the release's own, not authored. */
const onboardingWorld = onboarding?.assets?.world?.filename
  ? `${ONBOARDING_RELEASE}/${onboarding.assets.world.filename}`
  : null;
const onboardingWorldDigest = onboarding?.assets?.world?.sha256 ?? null;

/**
 * One artifact the demo delivered, as this record measured it. `verified` means the file is here and
 * its own bytes carry the digest another file on this candidate records for it; everything else is
 * `unverified` with the reason and what would close the gap — never a plausible-looking constant.
 */
export interface TH5Artifact {
  /** The path on this candidate, or null when this candidate carries no such artifact. */
  readonly path: string | null;
  readonly exists: boolean;
  /** The file's sha256 as read here, or null when there is no file on this candidate. */
  readonly digest: string | null;
  /** The file on this candidate that records this artifact's digest, and the value it carries. */
  readonly recorded: { readonly path: string; readonly digest: string } | null;
  readonly status: 'verified' | 'unverified';
  /** The raw observation behind the status, or the reason the artifact could not be measured. */
  readonly observation: string;
  /** What is missing and what would close it; null when the artifact is verified. */
  readonly gap: string | null;
}

function measureArtifact(spec: {
  readonly path: string | null;
  readonly recorded: { readonly path: string; readonly digest: string } | null;
  readonly gap: string;
}): TH5Artifact {
  const exists = spec.path !== null && existsSync(path.join(REPO_ROOT, spec.path));
  const digest = exists && spec.path !== null
    ? createHash('sha256').update(readFileSync(path.join(REPO_ROOT, spec.path))).digest('hex')
    : null;
  const verified = digest !== null && spec.recorded !== null && digest === spec.recorded.digest;
  return {
    path: spec.path,
    exists,
    digest,
    recorded: spec.recorded,
    status: verified ? 'verified' : 'unverified',
    observation: digest === null
      ? `no file on this candidate at ${spec.path ?? 'any path this record names'}`
      : `sha256 ${digest} read from ${spec.path}`
        + (spec.recorded === null
          ? '; no file on this candidate records a digest for it'
          : `; ${spec.recorded.path} records ${spec.recorded.digest}`),
    gap: verified ? null : spec.gap,
  };
}

/**
 * The demo the record was taken from: the creator's steps and the artifacts delivered with it. No
 * step below ran on a running installation — this record is the in-process focused proof — so every
 * step is unverified with the reason it was not run, and no artifact is claimed beyond what was read.
 */
export const TH5_DEMO = {
  steps: [
    {
      step: 'restore Three.js Worlds in Settings',
      status: 'unverified',
      observation: 'Not run: no installed app, Settings surface or Runtime daemon was started for this record. The App-side inventory path is exercised in-process by previewRevision.test.ts.',
    },
    {
      step: 'open Lantern Valley',
      status: 'unverified',
      observation: 'Not run: no project was opened in an app. The Lantern Valley example this candidate ships is measured as artifacts.project.',
    },
    {
      step: 'move the camera and trim the shot',
      status: 'unverified',
      observation: 'Not run: no world was opened or edited by hand. The proof replays the trimmed world window from TH-1\'s delivery reference fixture, not from a session.',
    },
    {
      step: 'add a text title',
      status: 'unverified',
      observation: 'Not run: no timeline was edited by hand. The title the export composes is the delivery reference fixture\'s own.',
    },
    {
      step: 'render the Python overlay clip as a manual preview',
      status: 'unverified',
      observation: 'Not run on an installed candidate. previewRevision.test.ts presses Render clip for the saved hello-square and drives one copy job to a decoded preview, in-process on this checkout.',
    },
    {
      step: 'export the mixed film',
      status: 'unverified',
      observation: 'Not run on an installed candidate. exportGuard.test.ts runs the App\'s own Render journey over the pinned reference values, in-process on this checkout.',
    },
  ],
  artifacts: {
    /** The Lantern Valley example project this candidate ships: the world package the release manifest names. */
    project: measureArtifact({
      path: onboardingWorld,
      recorded: onboardingWorld === null || onboardingWorldDigest === null
        ? null
        : { path: ONBOARDING_MANIFEST, digest: onboardingWorldDigest },
      gap: 'This candidate ships no Lantern Valley world package: the portable onboarding release or its manifest is missing, so the demo\'s project cannot be resolved here.',
    }),
    /** The demo's own recording. It was never captured, and this candidate holds no wrap of it. */
    recording: measureArtifact({
      path: null,
      recorded: null,
      gap: 'No recording of the TH-5 run was captured, so none is committed here. The videos this candidate does ship are the example project\'s own media (the 14-second motion guide under public/astrid/onboarding/lantern-valley-14s-v1/), which is not a recording of the demo.',
    }),
    /** The guide that identifies what the pack contributes, at the home TH-3 moved it to. */
    guide: measureArtifact({
      path: PACK_GUIDE,
      recorded: null,
      gap: 'The pack guide is not staged on this candidate: config/astrid-vendor-files.json stages .ts/.tsx/.yaml below the pack\'s ui directory only. Its home is astrid-agent astrid/packs/threejs_worlds/docs/references/worlds-authoring.md, which TH-3 moved it to and R1.5 kept usable. Declaring the pack\'s docs and re-vendoring would make this path resolve.',
    }),
  },
} as const;

/**
 * The receipt: the focused proof, the installed identity it was recorded against, the artifacts as
 * this record measured them, the fixtures the proof replays the demo through, and the limits. The
 * artifacts are the measured objects rather than restated strings, so a reader compares the files
 * themselves.
 */
export const TH5_RECEIPT = {
  proof: [
    'src/tools/video-editor/runtime/exportGuard.test.ts',
    'src/tools/video-editor/components/PreviewPanel/previewRevision.test.ts',
  ],
  installed: TH5_CANDIDATE.installed,
  staged: TH5_CANDIDATE.staged,
  artifacts: TH5_DEMO.artifacts,
  fixtures: [
    'src/tools/video-editor/compositions/fixtures/deliveryReference.ts',
    'src/tools/video-editor/compositions/fixtures/clipCopy.ts',
  ],
  limits: [
    'No installed app, Settings surface, Runtime daemon or browser ran for this record: every demo step is unverified. The pack-only addition, the four inventory states, the manual preview and the export were repeated in-process by the two proof files above.',
    'The demo was never captured: artifacts.recording is unverified, and the videos this candidate ships are the example project\'s own media.',
    'The pack guide is not part of the declared vendored file set, so artifacts.guide is unverified on this candidate.',
    'The Runtime half of EA-2g is not the runtime this installation pins, so the automatic preview path is unverified (TH5_AUTO, TH5_JOINED_SUPPORT).',
    'The staged pack-tree digest is this checkout\'s own measurement of the staging; it is not the installed identity, which is the manifest\'s build IDs.',
  ],
} as const;

/** The automatic preview path (EA-2g/h) is unverified on this candidate, and this is the half it lacks. */
export const TH5_AUTO = {
  status: 'unverified',
  /** The missing half — not the halves that landed, which are ancestors of their own branches. */
  missing: 'runtime',
  reason: 'The Runtime half of EA-2g (astrid-runtime ee3a40ae: the scheduler that enqueues automatic previews) is not the runtime this installation pins, so no runtime here schedules an automatic preview and the path was not exercised.',
} as const;

/**
 * What the installed claims would need, half by half, as this session observed them. A landed half is
 * a half, not the joined proof: the Agent entry (EA-2g) and the App side (EA-2h) are ancestors of
 * their branches — and not of the builds `public/install-manifest.json` pins — while the Runtime
 * scheduling they join with is not the runtime this installation carries at all. The automatic path
 * therefore stays unverified until one manifest carries all three and the demo is re-recorded on it.
 */
export const TH5_JOINED_SUPPORT = {
  agent: {
    task: 'EA-2g',
    repository: 'banodoco/astrid-agent',
    commit: '2327d82a087588e8b166fb390b70a1834d043fd2',
    subject: '125 EA-2g: expose the preview clip host entry beside the browser clip entry',
    state: 'half',
    observation: 'git merge-base --is-ancestor 2327d82a08 release/19/plan-125 → exit 0, so the half is on the branch; the same test against the agent build this installation pins (cc577808, the manifest value above) exits 1, so it is not in the installed build.',
  },
  app: {
    task: 'EA-2h',
    repository: 'banodoco/astrid-app',
    commit: 'ab1b0f8910f8a85a3dcc95a8cdadc49fb65566c9',
    subject: "feat(video-editor): show a clip's preview copy while it re-renders (125 EA-2h)",
    state: 'half',
    observation: 'git merge-base --is-ancestor ab1b0f891 <candidate head> → exit 0, so the half is on the branch; the same test against the app build this installation pins (b46360c7, the manifest value above) exits 1.',
  },
  runtime: {
    task: 'EA-2g',
    repository: 'banodoco/astrid-runtime',
    commit: 'ee3a40ae',
    state: 'missing',
    installed: manifest.runtime.sha,
    observation: `The installation pins runtime ${manifest.runtime.sha}; the automatic-preview scheduler is pinned at astrid-runtime ee3a40ae (Plan 125's release-branch head), which is not that commit. No Runtime checkout is present where this record was taken, so its ancestry cannot be tested at all here — only that the pin is not the installed runtime.`,
    needed: 'One manifest whose runtime build carries EA-2g\'s scheduling, with the Agent and App halves in the same build, re-vendored and the demo re-recorded on it; the automatic path can then be recorded instead of marked unverified.',
  },
  joined: {
    status: 'unverified',
    missingHalf: 'runtime',
    reason: 'No single build here carries all three halves: the scheduling EA-2g needs is not in the runtime this installation pins, so the automatic preview path is not joined and was not exercised.',
  },
} as const;
