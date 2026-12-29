import { useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { JOURNEY_DOWNBEATS, SCORE_SECONDS } from './journeyTiming';
import { LakeClip } from './RuntimeDemo';

// Both cameras use the same torus knot, clock and perspective projection.
// Preserve the path order for the wire, then sort by depth for the beads.
const beads = Array.from({ length: 108 }, (_, i) => {
  const t = (2 * Math.PI * i) / 108;
  const r = 2 + Math.cos(3 * t);
  return { x: r * Math.cos(2 * t), y: r * Math.sin(2 * t), z: Math.sin(3 * t) };
});

function project(angle: number) {
  const c = Math.cos(angle),
    s = Math.sin(angle);
  return beads.map(({ x, y, z }) => {
    const u = x * c - y * s;
    const v = y * c + x * s;
    const depth = 0.76 * v + 0.65 * z;
    const k = 10 / (10 - depth);
    return { x: u * k, y: (0.65 * v - z * 0.76) * k, depth, radius: 0.176 * k };
  });
}

function clear(ctx: CanvasRenderingContext2D, ratio = 1) {
  const { width, height } = ctx.canvas;
  const unit = Math.min(width / 7.7, height / ratio / 6.6);
  ctx.resetTransform();
  ctx.clearRect(0, 0, width, height);
  ctx.translate(width / 2, height / 2);
  ctx.scale(unit, unit * ratio);
  return unit;
}

export function Orbit({
  active,
  preview,
  timed,
  motion,
}: {
  active: boolean;
  preview?: Element | null;
  timed: number;
  motion: boolean;
}) {
  const view = useRef<HTMLCanvasElement>(null);
  const projection = useRef<HTMLCanvasElement>(null);
  const elapsed = useRef(0);
  useLayoutEffect(() => {
    const canvas = view.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    const display = projection.current;
    const film = display?.getContext('2d');
    const cursor = canvas.parentElement?.querySelector<HTMLElement>('.j-orbit-cursor');
    const markers = cursor?.parentElement?.querySelectorAll('i');
    const gold = film?.createRadialGradient(-0.4, -0.5, 0.02, -0.22, -0.26, 1.3);
    ['#fffbea', '#ffca68', '#fa7419', '#86310a', '#ffc04d'].forEach((color, i) =>
      gold?.addColorStop([0, 0.17, 0.48, 0.86, 1][i], color),
    );
    let raf = 0,
      last = 0,
      ratio = 1;
    function draw(time: number) {
      if (!ctx) return;
      if (active) raf = requestAnimationFrame(draw);
      if (last && time - last < 32) return;
      if (last) elapsed.current += Math.min(time - last, 80);
      last = time;
      // Audition the three markers as a compressed pass over the score.
      // One clock drives the cursor, wire and material, even across a pause.
      const progress = (elapsed.current % 3000) / 3000;
      const seconds = progress * SCORE_SECONDS;
      let pulse = 0;
      for (const [i, beat] of JOURNEY_DOWNBEATS.entries()) {
        const age =
          elapsed.current < 3000 ? seconds - beat : (seconds - beat + SCORE_SECONDS) % SCORE_SECONDS;
        const hit = age < 0 ? 0 : Math.max(0, 1 - age / 3) ** 2;
        // The flag catches light at the same instant as the beads, with
        // no independent animation to drift when the visitor pauses.
        const marker = markers?.[i];
        if (marker) marker.style.backgroundColor = hit > 0.18 ? '#fff5cb' : '';
        pulse = Math.max(pulse, hit);
      }
      if (cursor) cursor.style.translate = progress * 100 + '%';
      const points = project(0.25 + elapsed.current * 0.0007);
      const unit = clear(ctx);
      if (!unit) return;
      ctx.lineWidth = Math.max(0.018, 0.72 / unit);
      ctx.strokeStyle = '#ffae63';
      ctx.beginPath();
      for (const point of points) ctx.lineTo(point.x, point.y);
      ctx.closePath();
      ctx.stroke();
      if (film && gold) {
        clear(film, ratio);
        film.fillStyle = gold;
      }
      for (const point of points.sort((a, b) => a.depth - b.depth)) {
        const { x, y, depth } = point;
        const radius = point.radius * (1 + pulse * 0.65);
        ctx.strokeStyle = pulse > 0.45 ? '#fff5cb' : depth > 0 ? '#ffe2b3' : '#bc7848';
        ctx.beginPath();
        ctx.arc(x, y, radius, 0, Math.PI * 2);
        ctx.stroke();
        if (film) {
          film.save();
          film.translate(x, y);
          film.scale(radius, radius);
          film.beginPath();
          film.arc(0, 0, 1, 0, Math.PI * 2);
          film.fill();
          film.restore();
        }
      }
    }
    const size = () => {
      const scale = Math.min(window.devicePixelRatio || 1, 2);
      canvas.width = Math.round(canvas.clientWidth * scale);
      canvas.height = Math.round(canvas.clientHeight * scale);
      if (display && preview) {
        // Undo the real plate's vertical foreshortening. Preserve the
        // live player's native layout and never sample its video.
        const [sy, sx] = getComputedStyle(preview)
          .getPropertyValue('--j-preview-fit')
          .trim()
          .split(/\s+/)
          .map(Number);
        ratio = sy && sx ? sx / sy : 1;
        display.width = Math.round(display.clientWidth * scale);
        display.height = Math.round(display.clientHeight * scale);
      }
      cancelAnimationFrame(raf);
      last = 0;
      draw(performance.now());
    };
    const observer = new ResizeObserver(size);
    observer.observe(canvas);
    if (display) observer.observe(display);
    size();
    return () => {
      observer.disconnect();
      cancelAnimationFrame(raf);
    };
  }, [active, preview]);
  return (
    <>
      <canvas className="j-orbit" ref={view} />
      {preview &&
        createPortal(
          <span
            className="j-orbit-film"
            data-timed={timed > 0}
            style={{ animationDelay: timed + 'ms' }}
            aria-hidden="true"
          >
            {motion && <LakeClip paused={!active} />}
            <canvas ref={projection} />
          </span>,
          preview,
        )}
    </>
  );
}
