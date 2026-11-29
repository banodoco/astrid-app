# Full App browser demo

Import `mountAstridDemo` from `@/app/demo/index.tsx` in a dedicated browser document built with Astrid App's Vite configuration. Supply a fixture workspace and trusted local extension objects. AppFrame, AppMainContent, ProjectHeaderControls, TimelineEditorShellCore, TimelineEditorCoreBody, the native player and TourSpotlight render the demo. The mount follows BrowserTourEditor and the homepage's in-memory provider pattern.

The controller selects native panels, layouts and transient lane data, seeks and selects through the timeline store, and moves the existing spotlight. Use one whole-App demo per document because the theme, panes and portals are document-wide. Dispose and remount to reset the workspace and trusted extensions. Project documents, object bytes and timeline preferences are isolated within the fixture host.

Use `chat: false` to omit the chat pane for a capture. For an interactive preview, enable `chatToggle: true` to show a header button. Together, these options start the preview with chat hidden and let the viewer restore it.

Set `dark: false` to start a demo in light mode. Enable `themeToggle: true` to add a header theme control for an interactive preview. The demo uses the native App palette and a fixed sky without saving a theme setting.

The extension showcase qualified this mount locally in Chromium across eleven destinations and a full 728-frame render. [Showcase launcher and verification](https://github.com/banodoco/astrid-marketing/tree/main/projects/astrid-extension-showcase/importable)

`contract` exposes version `1` and the supported controller method names. `applyPatch(id, patch)` validates and applies a public `TimelinePatch`; repeating the same id and content is a no-op, while a different patch with that id throws. Failed patches do not consume their id. `play()` and `pause()` control the native player; `seek()` pauses before moving the playhead.

`readTimelineArchive(blob)` reads an `.astrid` archive in the browser without Runtime. It returns the manifest, timeline, transcript records, media metadata and ZIP entries (including media blobs), after checking metadata, ZIP CRCs and each media SHA-256.

For a stepped recorder only, pass `captureObservation: true`. This opt-in adds `observePreview()` and `flushPreview()` to that demo controller; they are absent by default. `observePreview()` reads the native player's current frame, latest `frameupdate`, the current and delivered preview generations, and the delivered timeline clips. A recorder must independently check visible media readiness and compare the delivered state to its intended state. `flushPreview()` requests immediate delivery of the latest paused edit and returns false while the player is playing or the preview is unavailable. It does not seek or move the clock. Normal App previews and demos that omit the opt-in retain their existing delivery behavior.
