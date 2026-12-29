import { useLayoutEffect, useRef, useState } from 'react';
import './LayerSignal.css';

const targets = [
  '.j-runtime',
  '.j-agent',
  '.astrid-timeline-surface',
  '.astrid-inspector-surface',
  '.astrid-player-surface',
];

// Route the result out of the work card and into the active editor plate.
function cable(x: number, y: number, lane: number, endX: number, endY: number) {
  const r = Math.min(15, Math.abs(lane - x), Math.abs(endX - lane), Math.abs(endY - y) / 2);
  const start = Math.sign(lane - x) * r;
  const end = Math.sign(endX - lane) * r;
  const dy = Math.sign(endY - y) * r;
  return `M${x},${y} H${lane - start} q${start},0 ${start},${dy} V${endY - dy} q0,${dy} ${end},${dy} H${endX}`;
}

interface SignalProps {
  index: number;
  settled: boolean;
  desktop: boolean;
  direct: boolean;
}

export function LayerSignal({ index, settled, desktop, direct }: SignalProps) {
  // A tab selection gets one short handoff. Pausing mid-flight or
  // resuming a selection made while paused mustn't start a second one.
  const [quick] = useState(direct);
  const root = useRef<SVGSVGElement>(null);
  useLayoutEffect(() => {
    const svg = root.current;
    const site = svg?.closest('.astrid-public-site');
    const card = svg?.parentElement?.querySelector('.j-work');
    const plate = site?.querySelector<HTMLElement>(targets[index]);
    const chat = site?.querySelector<HTMLElement>('.j-messenger');
    if (!svg || !plate || !card || !chat || !site) return;

    const inbox = chat.querySelector('.j-chat-frame') || chat;
    const anchors = [plate, card, inbox, svg];
    const draw = () => {
      const origin = svg.getBoundingClientRect();
      const p = plate.getBoundingClientRect();
      const out = card.getBoundingClientRect();
      const frame = inbox.getBoundingClientRect();
      if (!origin.width || !p.width || !out.width) return;

      const above = out.bottom <= origin.top;
      // Project the right edge through the plate's tilt. The closed
      // messenger covers Runtime's corner, so land on its top lip.
      const m = new DOMMatrixReadOnly(getComputedStyle(plate).transform);
      const topLip = above && index === 0;
      const x = topLip
        ? p.right - origin.left - 14
        : p.left - origin.left + (p.width + plate.offsetWidth * m.m11) / 2;
      const y = topLip ? p.top - origin.top : p.top - origin.top + (p.height + plate.offsetWidth * m.m12) / 2;
      // The request leaves the top of chat, straight into the underside
      // of the work card. Moving replies cannot pull the line into the log.
      const sourceY = frame.top - origin.top;
      const inputY = out.bottom - origin.top;
      const inputX = out.left - origin.left + out.width / 2;
      // On phones, take the right gutter around the intervening plates.
      // Landscape layouts have the same leftward route as desktop.
      const workX = (above ? out.right : out.left) - origin.left;
      const workY = above ? inputY - 20 : out.top - origin.top + out.height * 0.53;
      const lane = above ? origin.width - 1 : (workX + x) / 2;
      const open = chat.dataset.open === 'true' && !chat.querySelector('[data-reading-history]');
      svg.toggleAttribute('data-incoming', desktop && open && sourceY > inputY);
      svg.toggleAttribute('data-positioned', above ? settled && lane > x : workX > x);
      const incoming = `M${inputX},${sourceY} V${inputY}`;
      const outgoing = cable(workX, workY, lane, x, y);
      for (const path of svg.querySelectorAll('path')) {
        path.setAttribute('d', path.closest('.j-incoming') ? incoming : outgoing);
      }
      // Leave both directions legible after the animation, including
      // a paused example or a visitor who prefers reduced motion.
      const [up, across] = svg.querySelectorAll('polyline');
      up.setAttribute('transform', `translate(${inputX} ${(sourceY + inputY) / 2})`);
      up.style.visibility = sourceY - inputY < 20 ? 'hidden' : '';
      const vertical = Math.abs(y - workY) > 12;
      const direction = vertical ? (y > workY ? 180 : 0) : -90;
      across.setAttribute('transform', `translate(${lane} ${(y + workY) / 2}) rotate(${direction})`);
      const places = [
        [inputX, sourceY - 1],
        [inputX, inputY],
        [workX, workY],
        [x, y],
      ];
      svg.querySelectorAll('circle').forEach((port, i) => {
        port.setAttribute('cx', String(places[i][0]));
        port.setAttribute('cy', String(places[i][1]));
      });
    };
    let frame = 0;
    const request = () => {
      if (!frame)
        frame = requestAnimationFrame(() => {
          frame = 0;
          draw();
        });
    };
    draw();
    const observer = new ResizeObserver(request);
    for (const element of anchors) observer.observe(element);
    const changes = new MutationObserver(request);
    changes.observe(chat, {
      subtree: true,
      attributeFilter: ['data-open', 'data-reading-history'],
    });
    // Transforms move an endpoint without resizing it. Only a moving
    // anchor or its ancestor can do this. Each word, dot and badge in
    // the conversation can finish an animation without moving the frame.
    const onMotionEnd = ({ target }: Event) => {
      if (target instanceof Element && anchors.some((anchor) => target.contains(anchor))) request();
    };
    site.addEventListener('transitionend', onMotionEnd);
    site.addEventListener('animationend', onMotionEnd);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      changes.disconnect();
      site.removeEventListener('transitionend', onMotionEnd);
      site.removeEventListener('animationend', onMotionEnd);
    };
  }, [index, settled, desktop]);
  return (
    <svg className="j-cable" data-direct={quick} aria-hidden="true" ref={root}>
      <g className="j-incoming">
        <path pathLength="1" />
        <polyline points="-4,2 0,-2 4,2" />
        <circle r="4" />
        <circle r="4" />
      </g>
      <g className="j-outgoing">
        <path pathLength="1" />
        <path className="j-cable-pulse" pathLength="1" />
        <polyline points="-4,2 0,-2 4,2" />
        <circle r="4" />
        <circle r="5" />
      </g>
    </svg>
  );
}
