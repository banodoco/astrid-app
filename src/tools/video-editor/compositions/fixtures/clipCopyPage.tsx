/** Browser proof: production TimelineRenderer and Player, fake CR-3d responses. */
import React, { useEffect, useMemo, useRef } from 'react';
import { createRoot } from 'react-dom/client';
import { Player, type PlayerRef } from '@remotion/player';
import { AbsoluteFill } from 'remotion';
import { TimelineRenderer } from '../TimelineRenderer.tsx';
import { ClipCopyClientContext } from '../VisualClip.tsx';
import { VideoEditorRuntimeContext, type VideoEditorRuntimeContextValue } from '../../contexts/VideoEditorRuntimeContext.tsx';
import { ClipTypeRegistryProvider, useClipTypeRegistryContext } from '../../clip-types/ClipTypeRegistryContext.tsx';
import type { AstridElementHost } from '../../runtime/astrid-element-host.ts';
import type { ResolvedTimelineConfig } from '../../types/index.ts';
import type { ClipCopyClient } from '../../lib/clipCopyClient.ts';
import { clipCopyFixtureResult, type ClipCopyFormat } from './clipCopy.ts';

/** `?copy=mov` points every tile at the HEVC-alpha candidate; the default is the VP9-alpha one.
 *  The MOV is a pinned fixture: no production copy declares it yet, so this page is the only
 *  way the editor Player is made to play it. */
const copyFormat: ClipCopyFormat = new URLSearchParams(location.search).get('copy') === 'mov' ? 'mov' : 'webm';

const modes = ['live', 'current', 'out-of-date', 'never-rendered', 'in-progress', 'failed', 'disabled', 'blocked', 'unknown'];
const ref = { id: 'python-card', kind: 'effect' as const, packId: 'fixture', revision: 'v1' };
const background = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="320" height="180"><rect width="320" height="180" fill="rgb(24,108,178)"/></svg>');
function makeHost(mode: string): AstridElementHost {
  const descriptor = { ...ref, componentPath: 'fixture.py', renderability: { preview: mode === 'live' ? 'supported' : mode === 'blocked' ? 'blocked' : 'rendered' } };
  return {
    descriptors: [descriptor],
    sequenceRegistry: {}, describeClipCapability: () => undefined, resolveSequenceClipEntry: () => undefined,
    resolveComponent: (id, kind) => mode === 'live' && id === ref.id && kind === ref.kind
      ? () => <AbsoluteFill data-testid="live-element" style={{ color: 'white', alignItems: 'center', justifyContent: 'center' }}>Live world preview</AbsoluteFill> : undefined,
  };
}
function makeConfig(mode: string): ResolvedTimelineConfig {
  return {
    output: { resolution: '320x180', fps: 12, file: 'film.mp4' }, registry: {},
    tracks: [{ id: 'V1', kind: 'visual', label: 'Copy' }, { id: 'V2', kind: 'visual', label: 'Colour' }],
    clips: [
      { id: mode, track: 'V1', at: 0, hold: 10, from: 3, speed: 2, clipType: mode === 'unknown' ? 'not-installed' : 'python-card',
        ...(mode === 'unknown' || mode === 'disabled' ? {} : { elementRef: ref }), params: {} },
      { id: 'colour', track: 'V2', clipType: 'media', at: 0, hold: 5,
        assetEntry: { src: background, type: 'image/svg+xml', resolution: '320x180' } },
    ],
    app: { canonicalComposition: { projectId: 'project', parentDocumentId: 'timeline', headRevisionId: 'revision-1' } },
  };
}
function RegistrySeed({ mode, children }: React.PropsWithChildren<{ mode: string }>) {
  const { registry } = useClipTypeRegistryContext();
  useEffect(() => {
    if (mode !== 'disabled') return;
    return registry.register({ clipTypeId: 'python-card', contributionId: 'disabled', renderer: {}, status: 'inactive',
      renderability: { defaultRoute: 'preview', determinism: 'deterministic', capabilities: [{ route: 'preview', status: 'rendered', determinism: 'deterministic' }] } }).dispose;
  }, [mode, registry]);
  return <>{children}</>;
}
function Tile({ mode }: { mode: string }) {
  const player = useRef<PlayerRef>(null);
  const elementHost = useMemo(() => makeHost(mode), [mode]);
  const config = useMemo(() => makeConfig(mode), [mode]);
  const client = useMemo<ClipCopyClient>(() => ({
    lookup: async () => clipCopyFixtureResult({ clip: mode, format: copyFormat, current: mode !== 'out-of-date',
      copy: ['current', 'out-of-date'].includes(mode), state: mode === 'failed' ? 'failed' : 'succeeded',
      error: mode === 'failed' ? 'Renderer could not start' : undefined }),
    render: async () => mode === 'in-progress'
      ? clipCopyFixtureResult({ clip: mode, phase: 'copy', state: 'running', copy: false }) : clipCopyFixtureResult({ clip: mode, format: copyFormat }),
    objectUrl: id => `/objects/${id}`,
  }), [mode]);
  const runtime = useMemo(() => ({ project: { projectId: 'project' }, shots: {}, provider: { persistenceEnabled: true },
    astridElementHost: elementHost, timelineId: 'timeline' }) as VideoEditorRuntimeContextValue, [elementHost]);
  useEffect(() => {
    (window as unknown as { proof: Record<string, PlayerRef | null> }).proof ??= {};
    (window as unknown as { proof: Record<string, PlayerRef | null> }).proof[mode] = player.current;
  }, [mode]);
  return <section data-mode={mode}><h2>{mode}</h2><VideoEditorRuntimeContext.Provider value={runtime}>
    <ClipCopyClientContext.Provider value={client}><ClipTypeRegistryProvider><RegistrySeed mode={mode}>
      <Player ref={player} component={TimelineRenderer} inputProps={{ config, astridElementHost: elementHost }}
        durationInFrames={60} compositionWidth={320} compositionHeight={180} fps={12} controls={false}
        style={{ width: 320, height: 180 }} />
    </RegistrySeed></ClipTypeRegistryProvider></ClipCopyClientContext.Provider>
  </VideoEditorRuntimeContext.Provider></section>;
}
const gallery = new URLSearchParams(location.search).has('gallery');
createRoot(document.getElementById('root')!).render(<main>{(gallery ? modes : ['current']).map(mode => <Tile key={mode} mode={mode} />)}</main>);
