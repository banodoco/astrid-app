/**
 * UI renderer contracts for the Astrid Editor SDK.
 *
 * Hosts the generic {@link ExtensionRenderer} type and the {@link ExtensionUiService}
 * exposed as `ctx.ui` during extension activation. Render-backed contributions
 * (e.g. `timelineOverlay`) declare a required `render` id in the manifest and
 * bind the matching renderer imperatively via `ui.registerRenderer()`.
 *
 * This module contains only data-only types and read-only surfaces; no
 * registry, provider, resolver, DOM, or React behaviour lives here.
 *
 * @publicContract
 */

import type { DisposeHandle } from './dispose';
import type { TimelineViewStore } from './video/timeline/viewState';
import type { TranscriptPanelAdapter } from './video/transcript';

/** A viewport rectangle, in CSS pixels, anchoring a host-owned frame tooltip. */
export interface PanelFrameAnchor {
  readonly left: number;
  readonly top: number;
  readonly width: number;
  readonly height: number;
}

export interface PanelPreviewService {
  /** Show the composed film at timeline seconds. Dispose on leave, scroll or hide. */
  showFrame(input: { readonly seconds: number; readonly anchor: PanelFrameAnchor }): DisposeHandle;
}

/**
 * A clip an extension panel offers to the timeline: the same facts "Add to video" places.
 * The clip type must be one the extension owns; the host rejects anything else.
 */
export interface PanelClipSpec {
  /** A clip type declared and registered by the dragging extension. */
  readonly clipType: string;
  /** Source range start, seconds (>= 0). */
  readonly from: number;
  /** Source range end, seconds (> from). */
  readonly to: number;
  /** Playback rate; defaults to 1. */
  readonly speed?: number;
  /** Clip label shown on the timeline. */
  readonly label?: string;
  /** The clip's `app` sidecar (JSON-serialisable, bounded by the host). */
  readonly app?: Readonly<Record<string, unknown>>;
}

/**
 * Props to spread on any element that should drag a clip onto the timeline. They are
 * structural (no React dependency): `draggable`, `onDragStart`, `onDragEnd`.
 */
export interface PanelClipDragProps {
  readonly draggable: true;
  readonly onDragStart: (event: { readonly dataTransfer: DataTransfer | null }) => void;
  readonly onDragEnd: () => void;
}

/**
 * One recorded video or voice-only WAV a panel hands to the project's gallery.
 * The playhead is not moved and no clip is created: the media is catalogued
 * for the project, exactly as a gallery import is.
 */
export interface PanelMediaImportRequest {
  /**
   * The panel's own operation id. Retrying with the same id and the same
   * request replays the import it already made; the same id for different
   * bytes or details is refused.
   */
  readonly id: string;
  /** Stored media name, e.g. `take-3.webm`. */
  readonly name: string;
  /** The recorded bytes: a video container, or a WAV for voice only. */
  readonly blob: Blob;
  /** Length measured from the recording itself, in seconds. */
  readonly durationSeconds: number;
  /** Pixel size of the recording; video only. */
  readonly width?: number;
  readonly height?: number;
  /** Called once while the bytes are being stored, and once when the media
   *  settled — the same two states a gallery import reports. */
  readonly onProgress?: (progress: PanelMediaImportProgress) => void;
}

/** How far one panel media import has got. */
export type PanelMediaImportProgress = 'pending' | 'done';

/** The stored media a panel import settled as. */
export interface PanelMediaImportResult {
  /** The stored media's digest, `sha256:...`, which clips and documents refer to. */
  readonly mediaId: string;
  readonly generationId: string;
  readonly variantId: string;
}

/**
 * A panel's request to put media the project already stores on the open timeline. The
 * media is named the way {@link PanelVideoAdapter.importMedia} named it; the ids are
 * opaque, so compare them and pass them back, never parse them.
 */
export interface PanelMediaPlacementRequest {
  /** The stored media, as this panel's own import returned it. */
  readonly media: PanelMediaImportResult;
  /**
   * The clip's `app` sidecar: exactly one entry — the writing panel's own namespace — holding
   * a plain JSON object, bounded by the host. The host refuses anything else, as
   * `app-invalid`, instead of writing it onto the timeline.
   */
  readonly app?: Readonly<Record<string, unknown>>;
}

/** Why stored media was not placed. Nothing on the timeline changed. */
export type PanelMediaPlacementRefusal =
  /** No timeline is open. */
  | 'no-timeline'
  /** The editor is on another project than the media the panel named. */
  | 'project-moved'
  /** This project does not store media with those ids. */
  | 'media-missing'
  /** The stored media is not a video or a voice-only WAV. */
  | 'media-unsupported'
  /** The media the project answered with is not the one the panel named. */
  | 'media-changed'
  /** This editor backend cannot read the project's stored media. */
  | 'media-unreadable'
  /** The timeline changed while the media was being resolved. */
  | 'timeline-changed'
  /** The `app` payload is not one plain-JSON namespace the host may write. */
  | 'app-invalid'
  /** The media does not fit on this timeline at the playhead. */
  | 'placement';

/** What a panel's placement of stored media became. */
export type PanelMediaPlacementResult =
  | {
      readonly placed: true;
      /** The new clip, placed at the playhead. */
      readonly clipId: string;
      /** The track it landed on: an existing compatible one, or one this same edit made. */
      readonly trackId: string;
    }
  | {
      readonly placed: false;
      readonly reason: PanelMediaPlacementRefusal;
      /** One plain sentence for the person, naming what stopped it. */
      readonly message: string;
    };

/** Optional video context; a generic panel needs neither playback nor a lane. */
export interface PanelVideoAdapter {
  readonly view: TimelineViewStore;
  readonly transcript?: TranscriptPanelAdapter;
  readonly preview?: PanelPreviewService;
  /** Seek through the host player. The adapter owns validation/projection. */
  seek(seconds: number): void;
  /** Select these clips in the timeline, replacing the current selection. Unknown ids
   *  are ignored; an empty list clears it. Optional: absent where the host has no timeline. */
  select?(clipIds: readonly string[]): void;
  /**
   * Make an element a drag source for `spec`: spread the result on it. Dropping on the
   * timeline inserts the clip at the drop time and track and selects it. Returns null when
   * the spec is invalid or its clip type is not owned by this extension (nothing can be
   * dragged), or where the host has no timeline. Optional.
   */
  dragSource?(spec: PanelClipSpec): PanelClipDragProps | null;
  /**
   * Store a recorded video or voice-only WAV in the project's gallery and
   * return its identity. Nothing is placed on the timeline, and nothing is
   * imported until this is called. Refuses when the editor has left the
   * project this panel was opened for. Optional: absent where the host has no
   * media catalog to import into.
   */
  importMedia?(request: PanelMediaImportRequest): Promise<PanelMediaImportResult>;
  /**
   * Put media the project already stores — the video or voice-only WAV an
   * {@link importMedia} named — on the open timeline at the playhead: the
   * whole media length, on a free compatible track or on a new one this same
   * edit makes, so one undo removes the clip and any track it added. Existing
   * clips do not move. Nothing is placed when the media is missing, belongs to
   * another project, is stale, is not a video or a WAV, no timeline is open,
   * or the project or timeline changed while the media was being resolved:
   * the result carries the reason and one sentence, and the timeline is
   * untouched; an edit the editor throws while applying is raised instead, with
   * the timeline left as it was. Optional: absent where the host has no
   * timeline to place on.
   */
  placeMedia?(request: PanelMediaPlacementRequest): Promise<PanelMediaPlacementResult>;
}

/**
 * Who and what a panel runs for, as ids the editor verified. They are opaque: compare them,
 * store them, and never parse them. Use all three to key anything kept on this device, so
 * one person's or project's data is never shown to another.
 */
export interface PanelScope {
  /** The signed-in person (the Runtime actor). */
  readonly person: string;
  /** The workspace the project belongs to (the Runtime realm). */
  readonly workspace: string;
  /** The open project. */
  readonly project: string;
}

/** Props supplied to a registered trusted React panel renderer. */
export interface PanelRenderProps {
  /**
   * Undefined until the editor has verified all three ids, and whenever it cannot (no project,
   * or no verified identity). Never guess a scope: without one, keep nothing on this device.
   */
  readonly scope?: PanelScope;
  /** Host-controlled extension settings surface, when supplied by the dock. */
  readonly settings?: { readonly open: boolean; readonly onOpenChange: (open: boolean) => void };
  /** Host-owned full-screen mode, present only where the host offers one. Lay out from your
   *  measured size, not from `active`; your DOM may move while mounted.
   *
   *  `enter()` is the ordinary full screen: a title bar, inside the editor. `enter({ bare: true })`
   *  asks for a bare one instead: no title bar, covering the whole window including the editor's
   *  own header and chat, and asking the browser for its native full screen so the browser's bars
   *  go too. Call it straight from the click that asks for it, before any await, or the browser
   *  refuses the native part (the window is still covered). `bare` says which of the two is up and
   *  is true only while `active` is. `exit()` leaves the mode you are in: from bare it returns
   *  to where bare was entered from (the sidebar or the ordinary full screen); the browser's own
   *  way out (Escape, its control) does the same. */
  readonly fullscreen?: {
    readonly active: boolean;
    /** Absent means false. */
    readonly bare?: boolean;
    readonly enter: (options?: { readonly bare?: boolean }) => void;
    readonly exit: () => void;
  };
  /** Stable for this contribution in this mounted host, distinct between hosts. */
  readonly instanceId: string;
  /** Hidden panels remain mounted; suspend observations while false. */
  readonly visible: boolean;
  readonly video?: PanelVideoAdapter;
}

/**
 * A renderer function registered by an extension and invoked by the host
 * with host-owned props.
 *
 * `Props` is the render-time props contract owned by the consuming family
 * (e.g. {@link TimelineOverlayRenderProps} for `timelineOverlay`). Renderers
 * are trusted local code; the return value is rendered by the host surface
 * (a React node for host React surfaces).
 */
export type ExtensionRenderer<Props> = (props: Props) => unknown;

/**
 * UI service available as `ctx.ui` during activate().
 *
 * Exposes only renderer registration. Extensions declare render-backed
 * contributions in their manifest (a required `render` id) and bind the
 * matching renderer imperatively via `registerRenderer()`. The returned
 * {@link DisposeHandle} unregisters the renderer on dispose.
 *
 * No other UI surface is exposed: chrome chrome/slot placement, dialogs,
 * and panels are governed by their own manifest contributions and services.
 */
export interface ExtensionUiService {
  /**
   * Register a renderer for a render-backed contribution.
   *
   * The `renderId` must match the `render` field of a contribution declared
   * by this extension in its manifest (e.g. a `timelineOverlay` contribution).
   *
   * Returns a DisposeHandle that unregisters the renderer when dispose() is
   * called (safe to call multiple times; idempotent).
   */
  registerRenderer<Props>(
    renderId: string,
    renderer: ExtensionRenderer<Props>,
  ): DisposeHandle;
}
