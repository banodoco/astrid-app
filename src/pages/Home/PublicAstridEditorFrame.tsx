import type { ReactNode, RefCallback } from 'react';

interface EditorFrameProps {
  appView: boolean;
  playerRef?: RefCallback<HTMLElement>;
  preview?: ReactNode;
  filmLoader?: ReactNode;
  children?: ReactNode;
}

/** The shell and the lazy editor must project the very same monitor, including
 * the phone crop, padding, perspective and the Agent background plane. */
export function PublicAstridEditorFrame({ appView, playerRef, preview, filmLoader, children }: EditorFrameProps) {
  const opening = !preview;
  return (
    <div className="astrid-editor-tilt" aria-hidden={opening || undefined}>
      <div className="astrid-editor-surfaces" data-astrid-editor-root={!opening || undefined}>
        <section
          className="astrid-surface astrid-player-surface"
          ref={playerRef}
          aria-label="Composition preview"
          aria-hidden={opening || !appView}
          data-astrid-player-state={appView ? 'active' : 'background'}
        >
          {preview ?? <div />}
          {filmLoader}
        </section>
        {children}
      </div>
    </div>
  );
}
