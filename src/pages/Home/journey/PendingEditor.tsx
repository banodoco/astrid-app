import { memo, useLayoutEffect, useRef } from 'react';
import { Music, Video } from 'lucide-react';
import { isStackedLayout } from '../publicAstridLayout';
import { GENERATE, EXTEND, type Section } from './JourneyContext';
import { ROUGH_SECONDS, SCORE_SECONDS, waveformPath } from './journeyTiming';
import { journeyScene } from './useJourneyPose';
import './PendingEditor.css';

// First paint for a chapter reached before the editor bundle. Use the
// existing inline posters and score. No extra movie, player or fetch.
export const PendingEditor = memo(function PendingEditor({ section }: { section: Exclude<Section, 1> }) {
  const ref = useRef<HTMLDivElement>(null);
  const stack = section >= EXTEND;
  const empty = section === GENERATE;
  useLayoutEffect(() => {
    const root = ref.current;
    const frame = root?.parentElement;
    if (!root || !frame) return;
    const fit = () => {
      const compact = isStackedLayout();
      const { stageHeight, height, width, poses } = journeyScene(frame, stack ? EXTEND : section, compact);
      for (const plate of root.querySelectorAll<HTMLElement>('[data-plate]')) {
        const [x, y, w, h, pitch] = poses[plate.dataset.plate!];
        Object.assign(plate.style, {
          left: width * x + 'px',
          top: stageHeight - height + height * y + 'px',
          width: width * w + 'px',
          height: height * h * Math.cos((pitch * Math.PI) / 180) + 'px',
          transform: pitch && !compact ? 'rotate(6deg) skewX(-15deg)' : 'none',
        });
      }
    };
    fit();
    const observer = new ResizeObserver(fit);
    observer.observe(frame);
    return () => observer.disconnect();
  }, [section, stack]);

  return (
    <div ref={ref} className="j-pending-editor" aria-hidden="true" data-empty={empty} data-stack={stack}>
      {stack && (
        <>
          <div data-plate="player" />
          <div data-plate="inspector">
            <span>Effects</span><span>Timing</span><span>Position</span><span>Audio</span>
          </div>
        </>
      )}
      <div className="j-pending-timeline" data-plate="timeline">
        {!stack && (
          <div className="j-pending-ticks">
            {[0, 5, 10, 15, 20, 25].map((s) => <span key={s}>0:{String(s).padStart(2, '0')}</span>)}
          </div>
        )}
        <div><Video /><span>Lake at dawn</span></div>
        <div className="j-pending-shots" style={{ width: (100 * ROUGH_SECONDS) / SCORE_SECONDS + '%' }}>
          {[1, 2, 3, 4, 5].map((n) => <i key={n} data-action-id={empty ? undefined : 'lake-0' + n} />)}
        </div>
        <div><Music /><span>Music</span></div>
        <svg viewBox="0 0 840 60" preserveAspectRatio="none">
          <path stroke="currentColor" strokeWidth="2" d={waveformPath({ count: 280, x: 1, y: 30, spacing: 3, amplitude: 27, snap: true })} />
        </svg>
      </div>
    </div>
  );
});
