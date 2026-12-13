// Scratch-only harness (TS-19 phase 2, deleted after use, never committed):
// mounts Remotion's Player with the real TimelineRenderer composition (the
// exact composition RemotionPreview renders) over the generated Minkhole
// fixture. RemotionPreview itself needs a runtime AstridElementHost; the
// fixture has no element clips, so a stub host is passed directly, as in
// RemotionPreview.playback.test.tsx. includeNonOutput=false is the
// Output-only preview; true is Everything.
import React, { useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Player, type PlayerRef } from '@remotion/player';
import { TimelineRenderer } from '../../../src/tools/video-editor/compositions/TimelineRenderer.tsx';
import { FirstFrameCover } from '../../../src/tools/video-editor/components/PreviewPanel/RemotionPreview.tsx';
import type { ResolvedTimelineConfig } from '../../../src/tools/video-editor/types/index.ts';
import timelineJson from '../scaled/timeline-scaled.json';
import '../../../src/index.css';

const MEDIA = 'http://127.0.0.1:8791/media/';

const doc = timelineJson as {
  tracks: Array<{ id: string; kind: 'visual' | 'audio'; label: string }>;
  clips: Array<Record<string, unknown> & { asset: string }>;
};

const registry: Record<string, unknown> = {};
for (const clip of doc.clips) {
  registry[clip.asset] = { src: `${MEDIA}${clip.asset}.mp4`, type: 'video/mp4', resolution: '640x360' };
}

const config: ResolvedTimelineConfig = {
  output: { resolution: '640x360', fps: 24, file: 'export.mp4' },
  tracks: doc.tracks,
  clips: doc.clips.map((clip) => ({
    ...clip,
    clipType: 'media',
    assetEntry: { src: `${MEDIA}${clip.asset}.mp4`, type: 'video/mp4', resolution: '640x360' },
  })) as ResolvedTimelineConfig['clips'],
  registry: registry as ResolvedTimelineConfig['registry'],
};

const stubHost = {
  descriptors: [],
  sequenceRegistry: {},
  resolveComponent: () => undefined,
  resolveSequenceClipEntry: () => undefined,
  describeClipCapability: () => undefined,
};

declare global {
  interface Window {
    __ts19?: { seekFrame: (frame: number) => void; setEverything: (v: boolean) => void; getFrame: () => number; ready: boolean };
  }
}

function Harness() {
  const playerRef = useRef<PlayerRef>(null);
  const [everything, setEverything] = useState(false);
  useEffect(() => {
    window.__ts19 = {
      ready: true,
      seekFrame: (frame: number) => playerRef.current?.seekTo(frame),
      getFrame: () => playerRef.current?.getCurrentFrame() ?? -1,
      setEverything: (v: boolean) => setEverything(v),
    };
  }, []);
  const getCurrentFrame = () => playerRef.current?.getCurrentFrame();
  return (
    <div style={{ width: 640, height: 360 }}>
      <Player
        ref={playerRef}
        component={(props: { config: ResolvedTimelineConfig; includeNonOutput: boolean }) => (
          <FirstFrameCover settling={false} getCurrentFrame={getCurrentFrame}>
            <TimelineRenderer {...props} astridElementHost={stubHost as never} />
          </FirstFrameCover>
        )}
        inputProps={{ config, includeNonOutput: everything }}
        durationInFrames={everything ? 1365 : 1269}
        fps={24}
        compositionWidth={640}
        compositionHeight={360}
        controls={false}
        acknowledgeRemotionLicense
        style={{ width: '100%', height: '100%' }}
      />
    </div>
  );
}

createRoot(document.getElementById('root')!).render(<Harness />);
