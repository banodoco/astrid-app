/** CR-6: production installed element host and managed copy client, no seed. */
import React, { useEffect, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import { Player, type PlayerRef } from '@remotion/player';
import { AstridRuntimeClient } from '@/integrations/runtime/client';
import { TimelineRenderer } from '../TimelineRenderer';
import { ClipCopyClientContext } from '../VisualClip';
import { createClipCopyClient } from '../../lib/clipCopyClient';
import { ClipTypeRegistryProvider } from '../../clip-types/ClipTypeRegistryContext';
import { VideoEditorRuntimeContext, type VideoEditorRuntimeContextValue } from '../../contexts/VideoEditorRuntimeContext';
import { INSTALLED_ASTRID_ELEMENT_HOST } from '../../runtime/astrid-element-components';
import type { ResolvedTimelineConfig } from '../../types';

const response = await fetch('/fixture.json');
if (!response.ok) throw new Error('The saved CR-6 timeline is unavailable');
const saved = await response.json() as { project: string; config: ResolvedTimelineConfig };
const client = createClipCopyClient(new AstridRuntimeClient({ baseUrl: '/api/runtime' }));
const runtime = {
  project: { projectId: saved.project }, timelineId: 'film', shots: {},
  provider: { persistenceEnabled: true }, astridElementHost: INSTALLED_ASTRID_ELEMENT_HOST,
} as VideoEditorRuntimeContextValue;

function Editor() {
  const player = useRef<PlayerRef>(null);
  useEffect(() => {
    (window as unknown as { cr6Player: PlayerRef | null }).cr6Player = player.current;
  }, []);
  return <VideoEditorRuntimeContext.Provider value={runtime}>
    <ClipCopyClientContext.Provider value={client}><ClipTypeRegistryProvider>
      <Player ref={player} component={TimelineRenderer}
        inputProps={{ config: saved.config, astridElementHost: INSTALLED_ASTRID_ELEMENT_HOST }}
        durationInFrames={24} compositionWidth={160} compositionHeight={90} fps={12}
        controls={false} style={{ width: 320, height: 180 }} />
    </ClipTypeRegistryProvider></ClipCopyClientContext.Provider>
  </VideoEditorRuntimeContext.Provider>;
}

createRoot(document.getElementById('root')!).render(<Editor />);
