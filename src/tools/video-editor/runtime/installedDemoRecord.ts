/**
 * TH-5's record of the installed demo.
 *
 * TH-5 joins the delivery evidence (TH-2a/TH-2b) and the lifecycle evidence (TH-4a/TH-4b) on one
 * pinned candidate: the `release/19/plan-145` App branch that carries TH-3's vendored Three.js
 * Worlds pack. The candidate's installed build identity is the vendored Astrid commit/tree and the
 * declared pack root — the same identity `vendor/astrid-browser/provenance.json` and
 * `config/astrid-vendor-files.json` record.
 *
 * The post-TH-3 addition is pack-only: the pack arrives as declared vendor files plus the generated
 * editor catalog entry, with no handwritten host edit. Both focused proof files read this one copy
 * of the candidate, the pack-only addition, the four inventory states, the manual preview and the
 * export instead of restating them.
 */
import {
  TH1_DELIVERY_CANVAS,
  TH1_DELIVERY_RESOLUTION,
  TH1_PREVIEW_CANVAS,
} from '../compositions/fixtures/deliveryReference.ts';

/** The one candidate TH-5 records the demo on, and the installed build it runs. */
export const TH5_CANDIDATE = {
  repository: 'banodoco/astrid-app',
  branch: 'release/19/plan-145',
  installedBuild: {
    astridCommit: '76983373b326ffb92d68819064c598b7dd8dd5fc',
    astridTree: 'afa5b96627a929bb59820e7960fe6c6913ed0159',
    packId: 'threejs_worlds',
    packRoot: 'astrid/packs/threejs_worlds/ui',
    editorExtensionId: 'haus.astrid.threejs-live-editor',
    catalogEntryPath: 'ui/threejs-live-editor/extension.tsx',
  },
} as const;

/** The post-TH-3 addition: declared vendor files plus the generated catalog, no handwritten host edit. */
export const TH5_PACK_ONLY_ADDITION = {
  declaredFiles: 'config/astrid-vendor-files.json',
  provenance: 'vendor/astrid-browser/provenance.json',
  catalog: 'vendor/astrid-browser/astrid/packs/rendering/editor/catalog.ts',
  handwrittenHostEdits: [] as readonly string[],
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
