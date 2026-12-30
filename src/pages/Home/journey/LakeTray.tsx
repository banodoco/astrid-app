import { useEffect, useRef, useState, type CSSProperties, type SyntheticEvent } from 'react';
import { Check, Cloud, Monitor } from 'lucide-react';
import { LakeDelivery } from './LakeDelivery';
import type { Director } from './useJourneyDirector';

// On WebKit a new media element can download the whole movie on every
// rotation, even with immutable response headers. Fetch just the active
// shot, and keep up to five short clips (1.44 MB) while this tray rolls.
function lakePlaylist() {
  const controller = new AbortController();
  const pending = new Map<number, Promise<string>>();
  const urls: string[] = [];

  async function load(clip: number) {
    const { signal } = controller;
    const response = await fetch('/astrid/journey/lake-0' + (clip + 1) + '.mp4', { signal });
    if (!response.ok) throw new Error('Lake preview unavailable');
    const blob = await response.blob();
    if (signal.aborted) throw signal.reason;
    const url = URL.createObjectURL(blob);
    urls.push(url);
    return url;
  }

  return {
    get(clip: number) {
      const source = pending.get(clip) ?? load(clip);
      pending.set(clip, source);
      return source;
    },
    dispose() {
      controller.abort();
      for (const url of urls) URL.revokeObjectURL(url);
    },
  };
}

export function Stamp({ verb = 'built' }: { verb?: string }) {
  return (
    <span className="j-stamp">
      <Check size={14} />
      {verb} by your agent
    </span>
  );
}

export function Readouts({ step }: { step: number }) {
  return (
    <div className="j-readouts">
      <div>
        <strong>
          <Monitor size={16} />
          Your machine
          <span className="j-sample">Example</span>
        </strong>
        <Stamp verb="set up" />
        <code>
          ✓ Flux.1 dev via ComfyUI
          <span data-pending={step === 0}>
            <br />✓ 9:16 · Flux Fill
          </span>
        </code>
      </div>
      {/* On a phone the readouts sit in the document. Reserve their final
          wrapping so starting the cloud job cannot move the next chapter. */}
      <div key={String(step >= 2)} data-pending={step < 2}>
        <strong>
          <Cloud size={16} />
          Cloud
          <span className="j-sample">Example</span>
        </strong>
        {step < 2 && <span className="j-standby">Standing by</span>}
        <Stamp verb="set up" />
        <code>
          Wan 2.2 via Wan2GP
          <br />
          {step < 7 ? 'Animating · ' + Math.max(0, step - 2) + '/5 ready' : '✓ 5 clips · 5 s each'}
        </code>
      </div>
    </div>
  );
}

// Firefox can reuse a failed image while the timeline still references it.
// Keep the ten URLs per visit. Only a failed one gets a fresh cache key on
// the next take. The frame's small inline preview stays visible until then.
export function createLakeStills() {
  const retries = new Map<string, number>();
  return function still(path: string) {
    const attempt = retries.get(path) ?? 0;
    return {
      src: attempt ? path + '?retry=' + attempt : path,
      onError(event: SyntheticEvent<HTMLImageElement>) {
        event.currentTarget.hidden = true;
        retries.set(path, attempt + 1);
      },
    };
  };
}

export function LakeTray({ d, still }: { d: Director; still: ReturnType<typeof createLakeStills> }) {
  const [shots] = useState(() =>
    [1, 2, 3, 4, 5].map((n) => {
      const id = 'lake-0' + n;
      const path = '/astrid/journey/' + id;
      return { id, wide: still(path + '-wide.webp'), portrait: still(path + '.webp') };
    }),
  );
  const [ambientClip, setClip] = useState(4);
  const clip = d.step < 7 ? Math.max(0, d.step - 2) : ambientClip;
  const video = useRef<HTMLVideoElement>(null);
  const rolling = d.step >= 2 && !d.reduced && d.settled;
  const playlist = useRef<ReturnType<typeof lakePlaylist> | null>(null);
  const [failed, setFailed] = useState<number[]>([]);
  useEffect(() => {
    if (!rolling) return;
    const sources = lakePlaylist();
    playlist.current = sources;
    return () => {
      playlist.current = null;
      sources.dispose();
    };
  }, [rolling]);
  useEffect(() => {
    if (!rolling || d.paused || d.step < 7 || failed.length === 5) return;
    // WebKit can stop a nanosecond before the last frame without emitting
    // ended. Give the native event priority, then move on at media time.
    const player = video.current;
    const next = () => setClip((clip + 1) % 5);
    let timeout = window.setTimeout(next, failed.includes(clip) ? 1500 : 8000);
    function playing() {
      if (!player || !Number.isFinite(player.duration)) return;
      clearTimeout(timeout);
      timeout = window.setTimeout(next, (player.duration - player.currentTime) * 1000 + 150);
    }
    if (player && !player.paused) playing();
    player?.addEventListener('playing', playing);
    player?.addEventListener('ended', next);
    return () => {
      clearTimeout(timeout);
      player?.removeEventListener('playing', playing);
      player?.removeEventListener('ended', next);
    };
  }, [clip, failed, rolling, d.paused, d.step]);
  useEffect(() => {
    const player = video.current;
    const sources = playlist.current;
    if (!player || !sources || !rolling || d.paused) return;
    let active = true;
    void sources.get(clip).then(
      (url) => {
        if (!active) return;
        if (player.src !== url) player.src = url;
        void player.play().catch(() => {});
      },
      () => {
        if (active) setFailed((list) => [...new Set([...list, clip])]);
      },
    );
    return () => {
      active = false;
      player.pause();
    };
  }, [rolling, clip, d.paused]);
  return (
    <div className="j-tray" data-portrait={d.step > 0} data-framing={d.step === 1}>
      <Readouts step={d.readyStep} />
      <div className="j-lakes">
        <div className="j-route">
          <span>Lake at dawn</span>
          <i />
          <span>
            {d.readyStep < 2
              ? d.readyStep === 0
                ? 'Five wide stills'
                : 'Five portrait stills'
              : d.readyStep < 7
                ? 'Animating takes'
                : '5 takes in Source'}
          </span>
        </div>
        <div className="j-film">
          {shots.map(({ id, wide, portrait }, i) => (
            <div
              key={id}
              className="j-shot"
              data-shot={i + 1}
              data-landed={i + 3 <= d.readyStep}
              style={{ '--i': i } as CSSProperties}
            >
              <div className="j-frame">
                <div className="j-image">
                  <img {...wide} alt="" />
                  <img {...portrait} alt="" />
                  {rolling && clip === i && !failed.includes(i) && (
                    <video
                      ref={video}
                      muted
                      playsInline
                      poster={portrait.src}
                      onPlaying={(event) => {
                        event.currentTarget.dataset.rolling = '';
                      }}
                      onError={() => setFailed((list) => [...new Set([...list, i])])}
                    />
                  )}
                  {d.step > 0 && clip === i && (
                    <img className="j-shot-mink" src="/astrid-mink-provisional.webp" alt="" />
                  )}
                </div>
              </div>
              <span>{id}</span>
            </div>
          ))}
        </div>
        {d.step === 0 && <img className="j-lake-mink" src="/astrid-mink-provisional.webp" alt="" />}
      </div>
      <LakeDelivery
        landed={Math.max(0, d.step - 2)}
        reduced={d.reduced || !d.settled || d.readyStep === d.step}
      />
    </div>
  );
}
