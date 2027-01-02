import { useCallback, useLayoutEffect, useRef } from 'react';
import type { PreviewVideoRequest } from '@/tools/video-editor/compositions/PreviewMediaFailureContext.tsx';
import { VISION_PATH } from './publicAstridLinks';
import { conservePublicData } from './publicAstridNetwork';

// Native video and the WebCodecs reader can both issue Range requests. An
// ordinary fetch preload can't guarantee either will reuse its response.
// The shell owns one small film for the lifetime of this editor attempt.
function requestFilm(source: string) {
  const controller = new AbortController();
  let url: string | undefined;
  // The decoder waits for the entire small opening. A connection can hang
  // after headers as well as before them. Release the player's buffer hold
  // and expose its usual retry even if a fetch wrapper ignores cancellation.
  const timeout = window.setTimeout(() => controller.abort(), 20_000);
  const cancelled = new Promise<null>(resolve => {
    controller.signal.addEventListener('abort', () => resolve(null), { once: true });
  });
  const transfer = fetch(source, { signal: controller.signal }).then(async response => {
    if (controller.signal.aborted || response.status !== 200) return null;
    const film = await response.blob();
    if (controller.signal.aborted || !film.size || film.type.split(';')[0] !== 'video/mp4') return null;
    url = URL.createObjectURL(film);
    return url;
  }).catch(() => null);
  const ready = Promise.race([transfer, cancelled]).finally(() => window.clearTimeout(timeout));
  return {
    source,
    ready,
    dispose() {
      controller.abort();
      if (url) URL.revokeObjectURL(url);
    },
  };
}

export function useOpeningFilm(eligible: boolean, attempt: number) {
  const visible = useRef(false);
  const editorHasSource = useRef(false);
  const request = useRef<ReturnType<typeof requestFilm>>();
  useLayoutEffect(() => {
    visible.current = eligible;
    return () => { visible.current = false; };
  }, [eligible]);
  // Keep the mounted player and its source together on an App/Agent switch,
  // or while reading Vision. A replacement editor gets a new request.
  useLayoutEffect(() => () => {
    request.current?.dispose();
    request.current = undefined;
    editorHasSource.current = false;
  }, [attempt]);
  return useCallback((source: string, owner?: 'editor'): PreviewVideoRequest | undefined => {
    if (request.current) return request.current.source === source ? request.current : undefined;
    // If the editor resolved on Agent or on a hidden page, it already
    // chose its ordinary URL. Don't fetch a second blob when Home returns.
    if (editorHasSource.current) return;
    if (owner === 'editor') editorHasSource.current = true;
    // The address changes before a slow Vision chunk replaces Home.
    if (!visible.current || document.hidden || location.pathname === VISION_PATH || location.hash
      || !navigator.onLine || conservePublicData()
      || typeof URL.createObjectURL !== 'function') return;
    return request.current = requestFilm(source);
  }, []);
}
