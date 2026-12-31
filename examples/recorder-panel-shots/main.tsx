/**
 * One page, one screenshot: the Recorder pack's own extension, activated against
 * an extension context and mounted through the App's real `ExtensionPanelHost`,
 * with the App's stylesheet and theme, and the pack's own in-memory documents
 * surface standing in for the Runtime.
 *
 * The query string chooses what is on screen: `?scenario=<name>&theme=light|dark`
 * and `&fullscreen=1` for the host's full-screen frame. The page publishes
 * `data-shots-ready` on `<html>` once the state has settled, or
 * `data-shots-failed` with the reason, which is what the screenshot script waits
 * for.
 */
import '@/index.css';
import { createElement, type ReactElement } from 'react';
import { createRoot } from 'react-dom/client';
import type { ExtensionContext, PanelRenderProps } from '@astrid/editor-sdk';
import { ExtensionPanelHost } from '@/tools/video-editor/runtime/ExtensionPanelHost';
import type { VideoEditorPanelDescriptor } from '@/tools/video-editor/runtime/extensionSurface';
import recorderExtension, {
  RECORDER_EXTENSION_ID,
  RECORDER_PANEL_ID,
  RECORDER_PANEL_RENDER_ID,
} from '@astrid/packs/recorder/ui/recorder/extension';
import { fakeDocuments, type FakeDocuments } from '@astrid-tests/packs/recorder/documentsFake';
import { click, find, settle, waitFor } from './dom';
import { SCENARIOS } from './scenarios';
import { publishDocuments } from './surface';

const PANEL_KEY = `${RECORDER_EXTENSION_ID}:${RECORDER_PANEL_ID}`;
const PANEL = '[data-testid="astrid-recorder-panel"]';
const FULLSCREEN_BUTTON = '[aria-label="Full screen Recorder"]';
const FULLSCREEN_FRAME = '[data-panel-fullscreen-frame]';

type Renderer = (props: PanelRenderProps) => unknown;

/**
 * The editor's pending-work service, as far as a recording needs it: work that is
 * begun is listed until it ends, and `window.__pendingWork` lets the proof press the
 * Stop the editor's bar would show.
 */
function editorPendingWork() {
  const open = new Set<{ status: string; stop: () => void | Promise<void> }>();
  Object.assign(window, {
    __pendingWork: {
      statuses: () => [...open].map((work) => work.status),
      stop: (status: string) => [...open].reverse().find((work) => work.status === status)?.stop(),
    },
  });
  return {
    report: () => undefined,
    begin(work: { status: string; stop: () => void | Promise<void> }) {
      open.add(work);
      return () => {
        open.delete(work);
      };
    },
  };
}

interface Hosted {
  /** Enter the host's own full-screen frame, from the panel's control. */
  fullscreen(): Promise<void>;
}

/**
 * Activate the pack and mount the renderer it declares, exactly as the editor
 * does: the manifest names the render id, activation binds it, and the host
 * renders whatever was bound.
 */
function host(
  container: HTMLElement,
  scenarioSeed: ((documents: FakeDocuments) => void) | undefined,
  live: boolean,
): Hosted {
  const documents = fakeDocuments({ projectId: 'project-1' });
  scenarioSeed?.(documents);
  publishDocuments(documents);

  const renderers = new Map<string, Renderer>();
  const context = {
    ui: {
      registerRenderer: (renderId: string, renderer: Renderer) => {
        renderers.set(renderId, renderer);
        return {
          dispose: () => {
            renderers.delete(renderId);
          },
        };
      },
    },
    creative: {
      documents,
      reader: { snapshot: () => ({ projectId: 'project-1' }) },
      // A live scenario records for real, so the editor's Stop bar has to be there to register with.
      ...(live ? { pendingWork: editorPendingWork() } : {}),
    },
  } as unknown as ExtensionContext;
  recorderExtension.activate?.(context);

  const panel: VideoEditorPanelDescriptor = {
    id: RECORDER_PANEL_ID,
    extensionId: RECORDER_EXTENSION_ID,
    renderId: RECORDER_PANEL_RENDER_ID,
    label: 'Recorder',
    placement: 'asset-panel',
    render: (props) => {
      const renderer = renderers.get(RECORDER_PANEL_RENDER_ID);
      if (renderer === undefined) throw new Error('the recorder pack registered no panel renderer');
      return renderer(props) as ReactElement;
    },
  };

  const root = createRoot(container);
  const draw = (fullscreenPanelKey: string | null): void => {
    root.render(
      createElement(ExtensionPanelHost, {
        panels: [panel],
        visiblePanelKeys: new Set([PANEL_KEY]),
        // The editor says who is signed in and which project is open; a live scenario needs it to keep takes.
        ...(live ? { scope: { person: 'person-1', workspace: 'workspace-1', project: 'project-1' } } : {}),
        fullscreenPanelKey,
        onFullscreenPanelKeyChange: (key) => draw(key),
      }),
    );
  };
  draw(null);

  return {
    async fullscreen() {
      click(FULLSCREEN_BUTTON);
      await waitFor(FULLSCREEN_FRAME);
    },
  };
}

async function run(): Promise<void> {
  const query = new URLSearchParams(window.location.search);
  const name = query.get('scenario') ?? 'empty';
  const scenario = SCENARIOS[name];
  if (scenario === undefined) {
    throw new Error(`no scenario called “${name}”; the page has ${Object.keys(SCENARIOS).join(', ')}`);
  }
  document.documentElement.classList.toggle('dark', query.get('theme') === 'dark');

  const sidebar = document.getElementById('sidebar');
  if (sidebar === null) throw new Error('the shots page has no #sidebar to mount the panel in');

  const mounted = host(sidebar, scenario.seed, scenario.live === true);
  await waitFor(PANEL);
  await scenario.drive();
  if (query.get('fullscreen') === '1') await mounted.fullscreen();
  await settle(120);

  // The panel is on screen and the state has settled: the screenshot script may take the shot.
  document.documentElement.dataset.shotsReady = 'ready';
  find(PANEL);
}

void run().catch((error: unknown) => {
  document.documentElement.dataset.shotsFailed = error instanceof Error ? error.message : String(error);
  console.error('[recorder-panel-shots]', error);
});
