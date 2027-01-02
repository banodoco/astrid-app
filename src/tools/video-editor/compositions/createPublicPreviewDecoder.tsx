import { useLayoutEffect, useState, type ComponentType } from 'react';
import { useBufferState } from 'remotion';
import { PreviewDecoderLoadError } from './PreviewMediaFailureContext';

type Media = Pick<typeof import('@remotion/media'), 'Audio' | 'Video'>;
type Result = {media: Media} | {error: Error};

/**
 * Only the packed, read-only Home preview uses this adapter. Native shots
 * never mount either component. Share the import across premounted clips
 * and keep playback at the requested frame until the decoder can take over.
 */
export function createPublicPreviewDecoder(load: (attempt: number) => Promise<Media>): Media {
  let loaded: Media | undefined;
  let pending: Promise<Media> | undefined;
  let attempt = 0;

  let retryToken = 0;
  let restart: (() => void) | undefined;

  async function request() {
    // The host can offer another Retry before a stalled script times out.
    // Keep every waiting clip on one promise and ignore late script results.
    for (;;) {
      const replaced = new Promise<null>(resolve => { restart = () => resolve(null); });
      let timer: number | undefined;
      const timeout = new Promise<never>((_, reject) => {
        timer = window.setTimeout(() => reject(new Error('Video decoder failed to load')), 20_000);
      });
      try {
        const media = await Promise.race([load(attempt++), timeout, replaced]);
        if (media) {
          loaded = media;
          return media;
        }
      } finally {
        restart = undefined;
        window.clearTimeout(timer);
      }
    }
  }

  function loadFor(token: number) {
    if (!pending) {
      retryToken = token;
      pending = request().finally(() => { pending = undefined; });
    } else if (token > retryToken) {
      retryToken = token;
      restart?.();
    }
    return pending;
  }

  function defer<Props extends object>(select: (media: Media) => ComponentType<Props>) {
    return function DeferredMedia(props: Props) {
      const {delayPlayback} = useBufferState();
      const token = 'data-astrid-retry-token' in props ? Number(props['data-astrid-retry-token']) : 0;
      const [result, setResult] = useState<Result | undefined>(() => loaded && {media: loaded});
      useLayoutEffect(() => {
        if (result) return;
        // A concurrent mount can commit after another clip has finished loading.
        if (loaded) {
          setResult({media: loaded});
          return;
        }
        const hold = delayPlayback();
        let active = true;
        void loadFor(token).then(
          media => { if (active) setResult({media}); },
          error => {
            if (active) setResult({error: new PreviewDecoderLoadError(error)});
          },
        );
        return () => {
          active = false;
          hold.unblock();
        };
      }, [result, delayPlayback, token]);

      if (!result) return null;
      // The enclosing MediaErrorBoundary owns the failure and retry UI.
      if ('error' in result) throw result.error;
      const Component = select(result.media);
      return <Component {...props} />;
    };
  }

  return {Video: defer(media => media.Video), Audio: defer(media => media.Audio)};
}
