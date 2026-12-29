import type { ReactNode, RefCallback } from 'react';

interface EditorFrameProps {
  appView: boolean;
  playerRef?: RefCallback<HTMLElement>;
  preview?: ReactNode;
  children?: ReactNode;
}

/** The shell and the lazy editor must project the very same monitor, including
 * the phone crop, padding, perspective and the Agent background plane. */
export function PublicAstridEditorFrame({ appView, playerRef, preview, children }: EditorFrameProps) {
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
        </section>
        {children}
      </div>
    </div>
  );
}
