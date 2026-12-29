import { useLayoutEffect, useRef } from 'react';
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
  const dx = Math.sign(endX - x) * r;
  const dy = Math.sign(endY - y) * r;
  return `M${x},${y} H${lane - dx} q${dx},0 ${dx},${dy} V${endY - dy} q0,${dy} ${dx},${dy} H${endX}`;
}

export function LayerSignal({ index, settled }: { index: number; settled: boolean }) {
  const root = useRef<SVGSVGElement>(null);
  useLayoutEffect(() => {
    const svg = root.current;
    const site = svg?.closest('.astrid-public-site');
    const card = svg?.parentElement?.querySelector('.j-work');
    const plate = site?.querySelector<HTMLElement>(targets[index]);
    const chat = site?.querySelector<HTMLElement>('.j-messenger');
    if (!svg || !plate || !card || !chat || !site) return;

    const draw = () => {
      const inbox = chat.querySelector('.j-chat-frame') || chat;
      const origin = svg.getBoundingClientRect();
      const p = plate.getBoundingClientRect();
      const out = card.getBoundingClientRect();
      const frame = inbox.getBoundingClientRect();
      if (!origin.width || !p.width || !out.width) return;

      // A bounding box corner moves away from a tilted plate. Project
      // the midpoint of the right edge through its actual CSS transform.
      const m = new DOMMatrixReadOnly(getComputedStyle(plate).transform);
      const x = p.left - origin.left + (p.width + plate.offsetWidth * m.m11) / 2;
      const y = p.top - origin.top + (p.height + plate.offsetWidth * m.m12) / 2;
      // The request leaves the top of chat, straight into the underside
      // of the work card. Moving replies cannot pull the line into the log.
      const sourceY = frame.top - origin.top;
      const inputY = out.bottom - origin.top;
      const inputX = out.left - origin.left + out.width / 2;
      const workX = out.left - origin.left;
      const workY = out.top - origin.top + out.height * 0.53;
      const lane = (workX + x) / 2;
      const open = chat.dataset.open === 'true' && !chat.querySelector('[data-reading-history]');
      svg.toggleAttribute('data-incoming', open && sourceY > inputY);
      svg.toggleAttribute('data-positioned', workX > x);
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
    for (const element of [plate, card, chat, svg]) observer.observe(element);
    const changes = new MutationObserver(request);
    changes.observe(chat, {
      subtree: true,
      attributeFilter: ['data-open', 'data-reading-history'],
    });
    site.addEventListener('transitionend', request);
    chat.addEventListener('animationend', request);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      changes.disconnect();
      site.removeEventListener('transitionend', request);
      chat.removeEventListener('animationend', request);
    };
  }, [index, settled]);
  return (
    <svg className="j-cable" aria-hidden="true" ref={root}>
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
