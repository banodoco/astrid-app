# Full App browser demo

Import `mountAstridDemo` from `@/app/demo/index.tsx` in a dedicated browser document built with Astrid App's Vite configuration. Supply a fixture workspace and trusted local extension objects. AppFrame, AppMainContent, ProjectHeaderControls, TimelineEditorShellCore, TimelineEditorCoreBody, the native player and TourSpotlight render the demo. The mount follows BrowserTourEditor and the homepage's in-memory provider pattern.

The controller selects native panels, layouts and transient lane data, seeks and selects through the timeline store, and moves the existing spotlight. Use one whole-App demo per document because the theme, panes and portals are document-wide. Dispose and remount to reset the workspace and trusted extensions. Project documents, object bytes and timeline preferences are isolated within the fixture host.

The extension showcase qualified this mount locally in Chromium across eleven destinations and a full 728-frame render. [Showcase launcher and verification](https://github.com/banodoco/astrid-marketing/tree/main/projects/astrid-extension-showcase/importable)
