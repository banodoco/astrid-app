import { useMemo, useState, useSyncExternalStore } from 'react';
import { useOptionalVideoEditorRuntime } from '../../contexts/VideoEditorRuntimeContext.tsx';
import { projectOutputTimelineConfig } from '../../data/timelineOutputProjection.ts';
import type { ResolvedTimelineConfig } from '../../types/index.ts';

export interface PreviewTimelineView {
  mode: 'everything' | 'output';
  soloTrackId: string | null;
}

function createViewStore() {
  let view: PreviewTimelineView = { mode: 'output', soloTrackId: null };
  const listeners = new Set<() => void>();
  return {
    getSnapshot: () => view,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    setView: (next: PreviewTimelineView) => {
      // Solo belongs to Everything. Output only always previews the whole export.
      const soloTrackId = next.mode === 'everything' ? next.soloTrackId : null;
      if (view.mode === next.mode && view.soloTrackId === soloTrackId) return;
      view = { mode: next.mode, soloTrackId };
      for (const listener of listeners) listener();
    },
  };
}

// Player and panel stills share this editor's temporary choice. Nothing is
// persisted or written to the timeline, and separate editor instances stay isolated.
const scopedStores = new WeakMap<object, Map<string, ReturnType<typeof createViewStore>>>();

export function usePreviewTimelineView() {
  const runtime = useOptionalVideoEditorRuntime();
  const [localStore] = useState(createViewStore);
  const owner = runtime?.shellRootRef ?? runtime?.provider ?? runtime;
  const scope = JSON.stringify([runtime?.instanceScope?.instanceId, runtime?.project?.projectId, runtime?.timelineId]);
  const store = useMemo(() => {
    if (!owner) return localStore;
    let scopes = scopedStores.get(owner);
    if (!scopes) {
      scopes = new Map();
      scopedStores.set(owner, scopes);
    }
    let selected = scopes.get(scope);
    if (!selected) {
      selected = createViewStore();
      scopes.set(scope, selected);
    }
    return selected;
  }, [localStore, owner, scope]);
  const view = useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
  return { view, setView: store.setView };
}

export function projectPreviewTimelineConfig(config: ResolvedTimelineConfig, view: PreviewTimelineView): ResolvedTimelineConfig {
  if (view.mode === 'output') return projectOutputTimelineConfig(config).config;
  if (!view.soloTrackId || !config.tracks.some(track => track.id === view.soloTrackId)) return config;
  return {
    ...config,
    tracks: config.tracks.filter(track => track.id === view.soloTrackId),
    clips: config.clips.filter(clip => clip.track === view.soloTrackId),
  };
}
