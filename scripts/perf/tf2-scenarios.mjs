/*
 * Plan 86 / TF-2 — the scenario registry.
 *
 * One home for the question the card asks of every scenario: is this a real
 * measure or a named stand-in, and for what? Each `tf2-*.test.mjs` imports its
 * own entry and writes it into the run manifest, so a reader sees the kind and
 * its limits beside the numbers.
 *
 * `kind`:
 *   - `measure`   — a real measurement on the control, proved by this venue;
 *   - `stand-in`  — a named, honest substitute for something this venue cannot
 *                   measure (no audio sink, no codec, …), stated as such;
 *   - `conditional` — measured when the venue supports it and named as a
 *                   stand-in otherwise; the manifest records which actually ran.
 *
 * Measuring half: this file changes measuring tools only, never the product.
 */

/** @typedef {'measure' | 'stand-in' | 'conditional'} ScenarioKind */

/**
 * @type {Record<string, {
 *   id: string, title: string, kind: ScenarioKind,
 *   measures: string[], standInFor?: string[], handler?: string,
 * }>}
 */
export const SCENARIOS = {
  open: {
    id: 'open',
    title: 'Open — until it can be used, and until the editor is quiet',
    kind: 'measure',
    measures: [
      'time to usable: navigation → the Render control is usable',
      'time to quiet: usable → no DOM mutation and no in-flight request for the quiet window',
    ],
  },
  play: {
    id: 'play',
    title: 'Play — delay to start; holds over ten seconds; the sound/picture offset across a cut',
    kind: 'measure',
    measures: [
      'delay to start: pressing Play → the picture advances to the next frame',
      'holds over ten seconds: position advances monotonically for ≥10 s at ≈1×',
    ],
    standInFor: [
      'the sound/picture offset across a cut: the seeded control carries no audio clip, and this venue has no audio sink, so the offset is proved as a stand-in (see the manifest entry)',
    ],
    handler: 'src/tools/video-editor/components/PreviewPanel/PreviewTransport.tsx (Play button) → RemotionPreview player',
  },
  drag: {
    id: 'drag',
    title: 'Drag — redraws and their durations',
    kind: 'measure',
    measures: [
      'redraws: React commits during a clip drag (the shared redraw counter)',
      'duration: the gesture’s wall time and the time to settle after release',
    ],
    handler: 'scripts/save-loop/edits.mjs gesture (clip drag), rendered by src/tools/video-editor/components/TimelineEditor/ClipAction.tsx',
  },
  'zoom-scroll': {
    id: 'zoom-scroll',
    title: 'Zoom / scroll — redraws',
    kind: 'measure',
    measures: [
      'redraws: React commits across a zoom in/out and a timeline scroll',
      'duration: the gesture’s wall time and the time to settle after it',
    ],
    handler: 'src/tools/video-editor/components/TimelineEditorShellToolbar.tsx (Zoom in/out timeline) + the timeline scroll container',
  },
  'add-file': {
    id: 'add-file',
    title: 'Add file — until it appears; until its thumbnail and waveform show',
    kind: 'conditional',
    measures: [
      'until it appears: a real file drop → a new clip on the timeline',
      'until its thumbnail shows: the dropped image’s <img data-loaded> inside its clip',
      'until its waveform shows: the dropped audio’s [data-testid="timeline-audio-waveform"]',
    ],
    standInFor: [
      'the venue cannot measure a landed drop: the fake Runtime serves no media route, so its fallback answers `GET /v1/projects/demo-project-id/media-selection` with HTTP 404 `not_found` (`src/test/fakeRuntimeRouter.ts`: "It serves no timeline document"; its last line is `No fake route for ${url.pathname}`), the dropped file\'s bytes never arrive, and the App shows its own `uploading-*` placeholder with no thumbnail and no waveform — the run records that refusal, never a number',
    ],
    handler: 'scripts/save-loop/drops.mjs gesture (dispatchFileDrop) → the fake Runtime media-import route',
  },
  'undo-redo': {
    id: 'undo-redo',
    title: 'Undo / redo — until it takes effect',
    kind: 'conditional',
    measures: [
      'undo: an edit, then Ctrl+Z, until the edit is reverted on the timeline',
      'redo: then Ctrl+Shift+Z, until the edit is applied again',
    ],
    standInFor: [
      'the venue cannot measure a reversion: the fake Runtime\'s fixture serves no timeline write, so `POST /v1/projects/demo-project-id/timelines/demo-timeline/commit` is answered HTTP 500 `fake_internal` "unexpected POST /v1/projects/demo-project-id/timelines/demo-timeline/commit" — `src/test/fakeWorkspaceRuntime.ts` throws `unexpected ${method} ${path}` for it ("legacy timeline writes are retired; submit EditCommands through commitTimeline") and `tests/e2e/fake-runtime/server.ts` maps a fixture throw to a 500; the App\'s durable history never settles, its Undo control stays `disabled` (`TimelineEditorShellToolbar.tsx`: `disabled={!chrome.canUndo}`) and Ctrl+Z is a no-op — the run records that refusal, never a fast reversion',
    ],
    handler: 'src/tools/video-editor/components/TimelineEditorShellToolbar.tsx (Undo/Redo) — the history layer',
  },
  export: {
    id: 'export',
    title: 'Export — until the first frame; frames per second for the renderer/codec/machine tested',
    kind: 'conditional',
    measures: [
      'until the first frame: pressing Render → the renderer reports its first rendered frame',
      'frames per second: rendered frames ÷ render seconds, from useClientRender.ts’s progress updates',
    ],
    standInFor: [
      'when the bundled Chromium exposes no H.264 WebCodecs encoder, the App’s own renderer refuses the format; the run is recorded as a stand-in and the refusal message is quoted, not a silent pass',
    ],
    handler: 'src/tools/video-editor/hooks/useClientRender.ts (renderMediaOnWeb progress) → TimelineRenderControls.tsx',
  },
  memory: {
    id: 'memory',
    title: 'Ten minutes of editing — whether memory keeps growing',
    kind: 'measure',
    measures: [
      'heap growth across a sustained edit loop of the configured length (default ten minutes)',
      'growth pattern: the slope of the JS heap after warm-up, sampled with forced GC',
    ],
    handler: 'repeated timeline-space React commits over the edit loop, sampled with CDP Performance.getMetrics',
  },
};

export function scenarioEntry(id) {
  const entry = SCENARIOS[id];
  if (!entry) throw new Error(`unknown TF-2 scenario: ${id}`);
  return entry;
}
