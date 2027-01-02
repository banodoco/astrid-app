import {forwardRef, useCallback, useImperativeHandle, useLayoutEffect, useRef, useState, type ComponentProps, type FC, type MutableRefObject, type ReactNode} from 'react';
import {Internals, useBufferState, useRemotionEnvironment} from 'remotion';
import {type MediaErrorAction} from '@remotion/media';
import {ManagedOffthreadVideo, ManagedVideo as Video} from '@astrid/packs/rendering/shared/managed-media';
import {MediaErrorBoundary} from './MediaErrorBoundary.tsx';
import {PreviewDecoderLoadError, useOptionalPreviewMediaFailure, type PreviewVideoRequest} from './PreviewMediaFailureContext.tsx';

type VideoProps = ComponentProps<typeof Video> & {
  clipId: string;
  resetKey?: string;
  fallback?: ReactNode;
};

// Keep @remotion/media's decoder readiness and supported native fallback.
// Only preview substitutes a recoverable failure; renderer failures stay strict.
export const ReadinessVideo: FC<VideoProps> = ({clipId, resetKey, ...props}) => {
  const environment = useRemotionEnvironment();
  // Survive the inner decoder's retry key without retaining another shot's data.
  const retryOpening = useRef<PreviewVideoRequest>();
  if (environment.isRendering || environment.isClientSideRendering) return <Video {...props} />;
  return <PreviewVideo retryOpening={retryOpening} key={`${clipId}:${resetKey ?? ''}:${props.src}:${props.trimBefore}:${props.trimAfter}:${props.playbackRate}`} clipId={clipId} {...props} />;
};

// Buffer just this shot. The player, transport and editor stay mounted even
// if the request stalls. An early Play must not skip the opening frames.
function PendingVideo({ready, onReady, onError}: {
  ready: Promise<string | null>;
  onReady: (url: string) => void;
  onError: (error: Error) => void;
}) {
  const {delayPlayback} = useBufferState();
  const reportFailure = useRef(onError);
  reportFailure.current = onError;
  useLayoutEffect(() => {
    let active = true;
    const hold = delayPlayback();
    void ready.then(url => {
      if (!active) return;
      if (url) onReady(url);
      else reportFailure.current(new Error('Video failed to load'));
    });
    return () => {
      active = false;
      hold.unblock();
    };
  }, [delayPlayback, onReady, ready]);
  return null;
}

// Only this sibling needs the absolute player frame. Keep the decoder mounted
// and its frame subscription stable as the clock advances. Seek holds and
// first-frame covers observe these attributes directly.
const FrameMarker = forwardRef<() => void, {source: string}>(function FrameMarker({source}, ref) {
  const marker = useRef<HTMLSpanElement>(null);
  const frame = Internals.useTimelinePosition();
  useImperativeHandle(ref, () => () => {
    const node = marker.current;
    if (!node || node.dataset.previewPresentedFrame === String(frame)) return;
    node.dataset.previewPresentedFrame = String(frame);
    if (node.dataset.previewDecodedFrame !== 'true') node.dataset.previewDecodedFrame = 'true';
  }, [frame]);
  return <span ref={marker} hidden data-preview-decoded-frame="false" data-preview-media-src={source} />;
});

function hasPicture(frame: CanvasImageSource) {
  return !(frame instanceof HTMLVideoElement) || (!frame.seeking && frame.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA);
}

const PreviewVideo: FC<VideoProps & {retryOpening: MutableRefObject<PreviewVideoRequest | undefined>}> = ({retryOpening, clipId, fallback, onError: consumerOnError, onVideoFrame, fallbackOffthreadVideoProps, ...props}) => {
  const policy = useOptionalPreviewMediaFailure();
  const [preparedUrl, setPreparedUrl] = useState<string>();
  const [failed, setFailed] = useState(false);
  const present = useRef<() => void>(null);
  const consumer = useRef(onVideoFrame);
  useLayoutEffect(() => { consumer.current = onVideoFrame; }, [onVideoFrame]);
  const decoded = useCallback<NonNullable<VideoProps['onVideoFrame']>>((frame, ...timing) => {
    // Remotion also calls onVideoFrame on native subscription, before data.
    if (!present.current || !hasPicture(frame)) return;
    present.current();
    consumer.current?.(frame, ...timing);
  }, []);
  const [attempt, setAttempt] = useState(0);
  const waiting = useRef<{attempt: number; time: number} | null>(null);
  const [skipBufferAttempt, setSkipBufferAttempt] = useState<number>();
  const defaultFailure = <div role="alert" data-testid="preview-media-error" data-media-state="error" data-media-src={props.src} data-clip-id={clipId}
    style={{position: 'absolute', inset: 0, display: 'flex', flexDirection: 'column', alignItems: 'center',
      zIndex: 30, pointerEvents: 'auto',
      justifyContent: 'center', background: '#321719', color: '#ffe4e6', fontFamily: 'sans-serif', gap: 12}}>
    <span>Video failed to load</span>
    <button type="button" onClick={() => {setFailed(false); setAttempt(value => value + 1);}}>Retry video</button>
  </div>;
  const failure = fallback ?? defaultFailure;
  // Retry a failed transfer or decode from the canonical URL. If only the
  // decoder script failed, the host's verified blob is still untouched.
  const opening = policy?.enabled && policy.openingVideo?.source === props.src
    && (retryOpening.current === policy.openingVideo || (!attempt && policy.retryTokenFor(clipId, props.src) === 0))
    ? policy.openingVideo : undefined;
  // Returning undefined keeps Remotion's default error action, as before.
  const handleFailure = (error: unknown): MediaErrorAction | undefined => {
    retryOpening.current = error instanceof PreviewDecoderLoadError ? opening : undefined;
    setFailed(true);
    consumerOnError?.(error as never);
    return undefined;
  };
  if (failed) return failure;
  if (opening && !preparedUrl) {
    return <PendingVideo ready={opening.ready} onReady={setPreparedUrl} onError={handleFailure} />;
  }
  const src = opening && preparedUrl ? preparedUrl : props.src;
  // A paused native seek can finish while the video is hidden and the
  // browser has suspended requestVideoFrameCallback.
  const nativePicture = (target: HTMLElement) => {
    if (target instanceof HTMLVideoElement && hasPicture(target)) present.current?.();
  };
  const nativeError = (error: Error) => {
    handleFailure(error);
    fallbackOffthreadVideoProps?.onError?.(error);
  };
  return <MediaErrorBoundary key={attempt} clipId={clipId} resetKey={String(attempt)} fallback={failure} onError={handleFailure}>
    <FrameMarker ref={present} source={props.src} />
    {policy?.preferNativeVideo && !props.disallowFallbackToOffthreadVideo ? (
      <ManagedOffthreadVideo pauseWhenBuffering={skipBufferAttempt !== attempt} {...fallbackOffthreadVideoProps} src={src} style={props.style}
        trimBefore={props.trimBefore} trimAfter={props.trimAfter} playbackRate={props.playbackRate}
        volume={props.volume} muted={props.muted}
        onLoadedMetadata={event => {
          // A metadata-only browser can require Play before it will fetch
          // more frames. Waiting for canplay first would block that click.
          const video = event.currentTarget;
          if (video instanceof HTMLVideoElement && video.preload === 'metadata'
            && video.readyState < HTMLMediaElement.HAVE_FUTURE_DATA) {
            setSkipBufferAttempt(attempt);
          }
          props.onLoadedMetadata?.(event);
        }}
        onWaiting={event => {
          const video = event.currentTarget;
          if (video instanceof HTMLVideoElement) {
            waiting.current = {attempt, time: video.currentTime};
            if (!video.paused) setSkipBufferAttempt(undefined);
          }
          props.onWaiting?.(event);
        }}
        onCanPlay={event => {
          waiting.current = null;
          setSkipBufferAttempt(undefined);
          props.onCanPlay?.(event);
        }}
        onLoadedData={event => { nativePicture(event.currentTarget); props.onLoadedData?.(event); }}
        onSeeked={event => { nativePicture(event.currentTarget); props.onSeeked?.(event); }}
        onPause={event => { nativePicture(event.currentTarget); props.onPause?.(event); }}
        onTimeUpdate={event => {
          const video = event.currentTarget;
          nativePicture(video);
          // WebKit can play an entire shot at HAVE_CURRENT_DATA after
          // waiting. Only release the hold when playback actually advances.
          const wait = waiting.current;
          if (wait?.attempt === attempt && video instanceof HTMLVideoElement && !video.paused
            && !video.seeking && video.currentTime > wait.time && video.readyState === HTMLMediaElement.HAVE_CURRENT_DATA) {
            waiting.current = null;
            setSkipBufferAttempt(attempt);
          }
          props.onTimeUpdate?.(event);
        }}
        data-astrid-retry-token={props['data-astrid-retry-token']} onVideoFrame={decoded} onError={nativeError} />
    ) : (
      <Video {...props} src={src} onVideoFrame={decoded} onError={consumerOnError ? handleFailure : undefined}
        fallbackOffthreadVideoProps={{...fallbackOffthreadVideoProps, onError: nativeError}} />
    )}
  </MediaErrorBoundary>;
};
