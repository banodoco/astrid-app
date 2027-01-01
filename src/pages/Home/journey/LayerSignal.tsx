import { useLayoutEffect, useRef, useState } from 'react';
import { isStackedLayout } from '../publicAstridLayout';
import { layerShift, layerTargets, measureJourneyLayout } from './useJourneyParallax';
import './LayerSignal.css';

// Route the result out of the work card and into the active editor plate.
function cable(x: number, y: number, lane: number, endX: number, endY: number) {
  const r = Math.min(15, Math.abs(lane - x), Math.abs(endX - lane), Math.abs(endY - y) / 2);
  const start = Math.sign(lane - x) * r;
  const end = Math.sign(endX - lane) * r;
  const dy = Math.sign(endY - y) * r;
  return `M${x},${y} H${lane - start} q${start},0 ${start},${dy} V${endY - dy} q0,${dy} ${end},${dy} H${endX}`;
}

// Several layout and motion cues can settle on the same socket position.
// Reapplying even an identical SVG transform invalidates the painted wire.
function place(element: SVGElement, attribute: string, value: string) {
  if (element.getAttribute(attribute) !== value) element.setAttribute(attribute, value);
}

interface SignalProps {
  index: number;
  settled: boolean;
  live: boolean;
  direct: boolean;
  leaving: boolean;
  onConnectionChange?: (connected: boolean) => void;
}

export function LayerSignal({ index, settled, live, direct, leaving, onConnectionChange }: SignalProps) {
  // A tab selection gets one short handoff. Pausing mid-flight or
  // resuming a selection made while paused mustn't start a second one.
  const [{ quick, entering }] = useState({ quick: direct, entering: !settled && !leaving });
  const [delivered, deliver] = useState(false);
  const routing = leaving || (!delivered && (live || quick));
  // The actual painted path owns delivery. Motion preferences and a
  // choice made while paused can bypass that animation altogether.
  useLayoutEffect(() => onConnectionChange?.(!routing), [onConnectionChange, routing]);
  const root = useRef<SVGSVGElement>(null);
  useLayoutEffect(() => {
    // The sheet survives a quick turn back from Edit. Rewind its hinge
    // with the new cable, without remounting the visualiser or its media.
    if (!entering) return;
    const sheet = root.current?.parentElement?.querySelector('.j-layer-card');
    for (const move of sheet?.getAnimations?.() ?? []) {
      if ('animationName' in move && move.animationName === 'j-unfold-example') move.currentTime = 0;
    }
  }, [entering]);
  useLayoutEffect(() => {
    const svg = root.current;
    const site = svg?.closest('.astrid-public-site');
    const card = svg?.parentElement?.querySelector<HTMLElement>('.j-work');
    const plate = site?.querySelector<HTMLElement>(layerTargets[index]);
    const chat = site?.querySelector<HTMLElement>('.j-messenger');
    if (!svg || !plate || !card || !chat || !site) return;

    const offset = layerShift(plate);
    const inbox = chat.querySelector('.j-chat-frame') || chat;
    const launcher = chat.querySelector('.j-chat-heading') || inbox;
    const label = svg.parentElement?.querySelector<HTMLElement>('#example-' + index);
    const anchors = [plate, card, inbox, launcher, svg];
    if (label) anchors.push(label);
    const draw = () => measureJourneyLayout(plate, () => {
      const origin = svg.getBoundingClientRect();
      const p = plate.getBoundingClientRect();
      const out = card.getBoundingClientRect();
      const open = chat.dataset.open === 'true';
      if (!origin.width || !p.width || !out.width) return;

      const above = out.bottom <= origin.top;
      // The desktop header follows the visible top of the conversation
      // throughout both folds. The full frame stays in place behind it.
      const stacked = isStackedLayout();
      const frame = (open && stacked ? inbox : launcher).getBoundingClientRect();
      const ratio = window.devicePixelRatio || 1;
      const align = (value: number) => above ? Math.round(value * ratio) / ratio : value;
      // In the stacked layout the request goes up the right margin.
      // Return down the opposite margin to the socket beside the name,
      // so neither line ever needs to cross a control or the other wire.
      const port = above && label ? label.getBoundingClientRect() : null;
      let x: number, y: number;
      if (port) {
        x = align(port.left + 3) - origin.left;
        y = align(port.top + port.height / 2) - origin.top;
      } else {
        const m = new DOMMatrixReadOnly(getComputedStyle(plate).transform);
        x = p.left - origin.left + (p.width + plate.offsetWidth * m.m11) / 2;
        y = p.top - origin.top + (p.height + plate.offsetWidth * m.m12) / 2;
      }
      const workX = align(out.left) - origin.left;
      const workY = align(out.top + (above ? out.height - 22 : out.height * 0.53)) - origin.top;
      const margin = Math.min(7, origin.left - 6, window.innerWidth - origin.right - 6);
      const lane = above ? align(origin.left - margin) - origin.left : (workX + x) / 2;
      const requestLane = above ? align(origin.right + margin) - origin.left : lane;
      const sourceY = align(frame.top + (above ? frame.height / 2 : 0)) - origin.top;
      const sourceX = align(frame.left + frame.width * (above ? 1 : 0.5)) - origin.left;
      const inputY = above ? workY : out.bottom - origin.top;
      const inputX = above
        ? align(out.right) - origin.left
        : open && stacked
          ? workX + out.width / 2
          : Math.max(workX + 22, Math.min(workX + out.width - 22, sourceX));
      const clear = sourceY > inputY && (!above || !open) && !chat.querySelector('[data-reading-history]');
      svg.toggleAttribute('data-loop', above);
      svg.toggleAttribute('data-incoming', clear);
      svg.toggleAttribute('data-positioned', above ? !!port && lane < x : workX > x);
      // Only the inner sheet unfolds. Its layout frame remains the
      // untransformed reference for both ports throughout the turn.
      card.style.transformOrigin = `${inputX + origin.left - out.left}px ${inputY + origin.top - out.top}px`;
      const incoming = above
        ? cable(sourceX, sourceY, requestLane, inputX, inputY)
        : `M${sourceX},${sourceY} L${inputX},${inputY}`;

      for (const path of svg.querySelectorAll<SVGPathElement>('.j-incoming path')) place(path, 'd', incoming);
      // Leave both directions legible after the animation, including
      // a paused example or a visitor who prefers reduced motion.
      const [up, across] = svg.querySelectorAll('polyline');
      place(up, 'transform', `translate(${above ? requestLane : inputX} ${(sourceY + inputY) / 2})`);
      up.style.visibility = sourceY - inputY < 20 ? 'hidden' : '';
      // A new layer can connect while the mouse is still. Subtract the
      // displacement already present in the measured box exactly once.
      const restX = x - offset.x;
      const restY = y - offset.y;
      const paths = svg.querySelectorAll<SVGPathElement>('.j-outgoing path');
      const socket = svg.querySelector<SVGCircleElement>('.j-outgoing circle:last-child')!;
      offset.route = () => {
        const x = restX + offset.x;
        const y = restY + offset.y;
        const { x: endX, y: endY } = offset.project?.(x, y) ?? { x, y };
        const gutter = above ? lane : (workX + endX) / 2;
        const outgoing = cable(workX, workY, gutter, endX, endY);
        for (const path of paths) place(path, 'd', outgoing);
        const vertical = Math.abs(endY - workY) > 12;
        const direction = vertical ? (endY > workY ? 180 : 0) : -90;
        place(across, 'transform', `translate(${gutter} ${(endY + workY) / 2}) rotate(${direction})`);
        place(socket, 'cx', String(endX));
        place(socket, 'cy', String(endY));
      };
      offset.route();
      const places = [
        [sourceX, sourceY],
        [inputX, inputY],
        [workX, workY],
      ];
      svg.querySelectorAll<SVGCircleElement>('.j-incoming circle, .j-outgoing circle:first-of-type').forEach((port, i) => {
        place(port, 'cx', String(places[i][0]));
        place(port, 'cy', String(places[i][1]));
      });
    });
    let frame = 0;
    const request = () => {
      if (!frame)
        frame = requestAnimationFrame(() => {
          frame = 0;
          // Translation never fires ResizeObserver. Follow the two sockets
          // only while the desktop work card is travelling with chat.
          if (card.getAnimations?.().some(move =>
            'transitionProperty' in move && move.transitionProperty === 'translate' && move.playState === 'running'
          )) request();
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
      offset.route = undefined;
      cancelAnimationFrame(frame);
      observer.disconnect();
      changes.disconnect();
      site.removeEventListener('transitionend', onMotionEnd);
      site.removeEventListener('animationend', onMotionEnd);
    };
  }, [index, settled]);
  return (
    <svg
      className="j-cable"
      data-direct={quick && !leaving}
      data-arriving={(quick && entering) || undefined}
      data-routing={routing || undefined}
      aria-hidden="true"
      ref={root}
    >
      <g className="j-incoming">
        <path pathLength="1" />
        <path className="j-cable-pulse" pathLength="1" />
        <polyline points="-4,2 0,-2 4,2" />
        <circle r="4" />
        <circle r="4" />
      </g>
      <g className="j-outgoing">
        <path pathLength="1" onAnimationEnd={() => deliver(true)} />
        <path className="j-cable-pulse" pathLength="1" />
        <polyline points="-4,2 0,-2 4,2" />
        <circle r="4" />
        <circle r="5" />
      </g>
    </svg>
  );
}
