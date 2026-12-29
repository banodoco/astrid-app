import { useLayoutEffect, useRef } from 'react';
import { ACTION_ID_ATTR } from '@/tools/video-editor/lib/timeline-dom.ts';

type Props = { landed: number; reduced: boolean };

// The original stays in the tray. Move one print from that aperture to
// the measured Source cell, using its own landscape and inline fallback.
export function LakeDelivery({ landed, reduced }: Props) {
  const carrier = useRef<HTMLDivElement>(null);
  const prior = useRef(landed);
  useLayoutEffect(() => {
    const next = prior.current + 1;
    prior.current = landed;
    const host = carrier.current;
    if (!host || reduced || !landed || landed !== next) return;
    const timeline = host.closest('.astrid-public-site')?.querySelector('.astrid-timeline-surface');
    const shot = host.parentElement?.querySelector(`[data-shot="${landed}"] .j-image`);
    if (!timeline || !shot) return;
    let receiving: Element | undefined;
    const observer = new MutationObserver(deliver);
    function release() {
      observer.disconnect();
      shot?.removeAttribute('data-journey-sending');
      receiving?.removeAttribute('data-journey-incoming');
      host?.removeAttribute('data-ready');
      window.removeEventListener('resize', release);
    }
    function deliver() {
      const slot = timeline?.querySelector(`[${ACTION_ID_ATTR}="lake-0${landed}"]`);
      if (!slot || !host || !shot) return;
      observer.disconnect();
      const bounds = host.getBoundingClientRect();
      const start = shot.getBoundingClientRect();
      const end = slot.getBoundingClientRect();
      if (!end.width || !end.height || !start.width || !start.height) return;

      // Always project an undistorted 16:9 master. The two masks are
      // center crops, even when the editor has very short, wide rows.
      const width = Math.max(end.width, (end.height * 16) / 9);
      const height = (width * 9) / 16;
      const scale = start.height / height;
      const x = end.left + end.width / 2;
      const y = end.top + end.height / 2;
      // Let the copy emerge below the tray without crossing its progress bar.
      const lip = shot.closest('.j-lakes')?.getBoundingClientRect().bottom ?? start.bottom;
      const values = {
        lip: lip - bounds.top,
        x: start.left + start.width / 2 - x,
        y: start.top + start.height / 2 - y,
        left: x - bounds.left - width / 2,
        top: y - bounds.top - height / 2,
        width,
        height,
        crop: Math.max(0, (width - start.width / scale) / 2),
        edge: (width - end.width) / 2,
        trim: (height - end.height) / 2,
      };
      const poster = getComputedStyle(slot);
      for (const name of ['--j-shot', '--j-lake-preview']) {
        host.style.setProperty(name, poster.getPropertyValue(name));
      }
      for (const [name, value] of Object.entries(values)) {
        host.style.setProperty('--drop-' + name, value + 'px');
      }
      host.style.setProperty('--drop-scale', String(scale));
      host.style.setProperty('--drop-tilt', Math.sign(values.x) * -3 + 'deg');
      receiving = slot;
      // The next movie may already be playing. Release the measured
      // portrait only when its matching cell is ready for the print.
      shot.setAttribute('data-journey-sending', '');
      slot.setAttribute('data-journey-incoming', '');
      host.dataset.ready = 'true';
    }
    observer.observe(timeline, { subtree: true, childList: true });
    window.addEventListener('resize', release);
    deliver();
    return release;
  }, [landed, reduced]);

  return (
    <div key={landed} ref={carrier} className="j-delivery" data-print={landed}>
      <i />
    </div>
  );
}
