import type { ReactNode, RefCallback } from 'react';
import './PublicAstridPaneSkeleton.css';

/** The surface supplies the position, perspective and clipping during
 * both the module download and the editor's own first layout. */
export function PaneSkeleton() {
  return <span className="astrid-pane-skeleton" aria-hidden="true"><i /><i /><i /><i /></span>;
}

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
    <div className="astrid-editor-tilt" aria-hidden={(opening && !filmLoader) || undefined}>
      <div className="astrid-editor-surfaces" data-astrid-editor-root={!opening || undefined}>
        <section
          className="astrid-surface astrid-player-surface"
          ref={playerRef}
          aria-label="Composition preview"
          aria-hidden={(opening && !filmLoader) || !appView}
          data-astrid-player-state={appView ? 'active' : 'background'}
        >
          {preview ?? <div />}
          <PaneSkeleton />
          {filmLoader}
        </section>
        {opening ? (
          <>
            <div className="astrid-surface astrid-inspector-surface"><PaneSkeleton /></div>
            <div className="astrid-surface astrid-timeline-surface" data-reserved><PaneSkeleton /></div>
            {!appView && <div className="astrid-surface astrid-chat-surface"><PaneSkeleton /></div>}
          </>
        ) : children}
      </div>
    </div>
  );
}
