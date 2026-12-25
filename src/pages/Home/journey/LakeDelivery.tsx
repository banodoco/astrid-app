import { useLayoutEffect, useRef } from 'react';
import { ACTION_ID_ATTR } from '@/tools/video-editor/lib/timeline-dom.ts';

type Props = { landed: number; reduced: boolean };

// Keep the five cards in place. A single dashed line follows the path to
// the newly adopted source, then a short pulse confirms the actual slot.
export function LakeDelivery({ landed, reduced }: Props) {
  const carrier = useRef<HTMLDivElement>(null);
  const prior = useRef(landed);
  useLayoutEffect(() => {
    const next = prior.current + 1;
    prior.current = landed;
    const host = carrier.current;
    if (!host || reduced || !landed || landed !== next) return;
    const timeline = host.closest('.astrid-public-site')?.querySelector('.astrid-timeline-surface');
    const shot = host.parentElement?.querySelector(`[data-shot="${landed}"]`);
    if (!timeline || !shot) return;
    const observer = new MutationObserver(deliver);
    function deliver() {
      const slot = timeline?.querySelector(`[${ACTION_ID_ATTR}="lake-0${landed}"]`);
      if (!slot || !host || !shot) return;
      observer.disconnect();
      const bounds = host.getBoundingClientRect();
      const start = shot.getBoundingClientRect();
      const end = slot.getBoundingClientRect();
      if (!end.width || !start.width || !start.height) return;
      const x = start.left + start.width / 2;
      const y = start.bottom + 2;
      const dx = end.left + end.width / 2 - x;
      const dy = end.top - y;
      const values = {
        x: x - bounds.left,
        y: y - bounds.top,
        length: Math.hypot(dx, dy),
        left: end.left - bounds.left,
        top: end.top - bounds.top,
        width: end.width,
        height: end.height,
      };
      for (const [name, value] of Object.entries(values)) {
        host.style.setProperty('--drop-' + name, value + 'px');
      }
      host.style.setProperty('--drop-angle', Math.atan2(-dx, dy) + 'rad');
      host.dataset.ready = 'true';
    }
    observer.observe(timeline, { subtree: true, childList: true });
    deliver();
    return () => observer.disconnect();
  }, [landed, reduced]);

  return (
    <div key={landed} ref={carrier} className="j-delivery">
      <i />
      <span />
    </div>
  );
}
