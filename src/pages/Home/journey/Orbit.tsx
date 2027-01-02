import { useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';
import { JOURNEY_DOWNBEATS, SCORE_SECONDS } from './journeyTiming';
import { startAfterLead } from './journeyMotion';
import { LakeClip } from './RuntimeDemo';

// Project the trefoil once. The construction view uses the points in path
// order, then Preview paints the same points from the back to the front.
const beads = Array.from({ length: 92 }, (_, i) => {
  const t = (2 * Math.PI * i) / 92;
  const r = 2 + Math.cos(3 * t);
  return { x: r * Math.cos(2 * t), y: r * Math.sin(2 * t), z: Math.sin(3 * t), t };
});

function project(angle: number) {
  const c = Math.cos(angle), s = Math.sin(angle);
  return beads.map(({ x, y, z, t }) => {
    const u = x * c - y * s;
    const v = y * c + x * s;
    const depth = 0.76 * v + 0.65 * z;
    const k = 10 / (10 - depth);
    return { x: u * k * 1.44, y: (0.65 * v - z * 0.76) * k, depth, radius: 0.248 * k, t };
  });
}

// Draw the tube as two rails and a ring perpendicular to each local
// tangent. End-on rings are circles, side-on rings approach a line.
function wireframe(ctx: CanvasRenderingContext2D, points: ReturnType<typeof project>, pulse: number, density: number) {
  const { width, height } = ctx.canvas;
  const unit = Math.min(width / 12, height / 6.5);
  ctx.clearRect(0, 0, width, height);
  if (!unit) return;
  ctx.save();
  ctx.translate(width / 2, height * 0.44);
  ctx.scale(unit, unit);
  ctx.lineWidth = Math.max(0.034, 1.05 * density / unit);
  ctx.lineJoin = 'round';
  const rings = points.map((point, i) => {
    const before = points[(i + points.length - 1) % points.length];
    const after = points[(i + 1) % points.length];
    const dx = after.x - before.x, dy = after.y - before.y;
    const dz = after.depth - before.depth;
    const angle = Math.atan2(dy, dx) - Math.PI / 2;
    const facing = Math.abs(dz) / Math.hypot(dx, dy, dz);
    const radius = point.radius * (1 + pulse * 0.54);
    return { point, angle, radius, facing, x: Math.cos(angle) * radius, y: Math.sin(angle) * radius };
  });
  for (const front of [false, true]) {
    ctx.strokeStyle = front ? (pulse > 0.45 ? '#fff1bf' : '#ffc074') : '#bb7848';
    ctx.beginPath();
    for (const [i, { point, angle, radius, facing, x, y }] of rings.entries()) {
      if ((point.depth > 0) !== front) continue;
      const next = rings[(i + 1) % rings.length];
      ctx.moveTo(point.x - x, point.y - y);
      ctx.lineTo(next.point.x - next.x, next.point.y - next.y);
      ctx.moveTo(next.point.x + next.x, next.point.y + next.y);
      ctx.lineTo(point.x + x, point.y + y);
      if (i % 2 === 0) {
        ctx.ellipse(point.x, point.y, radius, radius * facing, angle, 0, Math.PI * 2);
      }
    }
    ctx.stroke();
  }
  ctx.restore();
}

// Bake the pearl's highlight, darker underside and amber rim once. The
// distant, near and illuminated versions share the same light direction.
function pearl(stops: string[]) {
  const sprite = document.createElement('canvas');
  sprite.width = sprite.height = 96;
  const ctx = sprite.getContext('2d');
  if (!ctx) return sprite;
  const halo = ctx.createRadialGradient(48, 48, 21, 48, 48, 48);
  halo.addColorStop(0, '#ff82165e');
  halo.addColorStop(1, '#ff751500');
  ctx.fillStyle = halo;
  ctx.fillRect(0, 0, 96, 96);
  const gold = ctx.createRadialGradient(40, 37, 1, 48, 48, 24);
  stops.forEach((color, i) => gold.addColorStop([0, 0.22, 0.55, 0.86, 1][i], color));
  ctx.fillStyle = gold;
  ctx.beginPath();
  ctx.arc(48, 48, 24, 0, Math.PI * 2);
  ctx.fill();
  return sprite;
}

function lighting() {
  return {
    bronze: pearl(['#ffedbc', '#fcac4c', '#c14a09', '#641d11', '#ff9129']),
    gold: pearl(['#ffffff', '#fff2b0', '#ffaa22', '#b33d05', '#ffe585']),
    lit: pearl(['#ffffff', '#ffffed', '#fffaa7', '#ffaf35', '#fffaaf']),
  };
}

export function Orbit({
  active,
  preview,
  motion,
  src,
}: {
  active: boolean;
  preview?: Element | null;
  motion: boolean;
  src?: string;
}) {
  const view = useRef<HTMLCanvasElement>(null);
  const projection = useRef<HTMLCanvasElement>(null);
  const elapsed = useRef(0);
  const lights = useRef<ReturnType<typeof lighting>>();
  useLayoutEffect(() => {
    const canvas = view.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    const display = projection.current;
    const film = display?.getContext('2d');
    const cursor = canvas.parentElement?.querySelector<HTMLElement>('.j-orbit-cursor');
    const markers = cursor?.parentElement?.querySelectorAll('i');
    let raf = 0, last = 0, ratio = 1, density = 1;
    function draw(time: number) {
      if (!ctx) return;
      if (active) raf = requestAnimationFrame(draw);
      if (last && time - last < 32) return;
      if (last) elapsed.current += Math.min(time - last, 80);
      last = time;
      // The playhead, light wave and three marker flashes share one clock.
      const progress = (elapsed.current % 3000) / 3000;
      const seconds = progress * SCORE_SECONDS;
      let pulse = 0;
      for (const [i, beat] of JOURNEY_DOWNBEATS.entries()) {
        const age = seconds - beat;
        const hit = age < 0 ? 0 : Math.max(0, 1 - age / 3.8) ** 2;
        const marker = markers?.[i];
        if (marker) marker.style.backgroundColor = hit > 0.18 ? '#fff5cb' : '';
        pulse = Math.max(pulse, hit);
      }
      if (cursor) cursor.style.translate = progress * 100 + '%';
      const points = project(0.25 + elapsed.current * 0.00072);
      wireframe(ctx, points, pulse, density);
      if (!film) return;
      // Counter the slope of the player so the material stays round.
      const { width, height } = film.canvas;
      const unit = Math.min(width / 12, height / (6.5 * ratio));
      film.clearRect(0, 0, width, height);
      if (!unit) return;
      const { bronze, gold, lit } = lights.current ??= lighting();
      for (const { x, y, depth, radius, t } of points.sort((a, b) => a.depth - b.depth)) {
        const glint = (0.5 + 0.5 * Math.cos(3 * t - elapsed.current * 0.0034)) ** 9;
        const r = 2 * unit * radius * (1 + pulse * 0.54 + glint * 0.24);
        const sphere = glint + pulse > 0.82 ? lit : depth < 0 ? bronze : gold;
        film.drawImage(sphere, width / 2 + x * unit - r, height * 0.44 + (y * unit - r) * ratio, r * 2, r * 2 * ratio);
      }
    }
    // The automatic desktop sheet and the phone slide both hide the
    // entire example during their delay. Keep the clock but start the
    // renderer one frame before the artwork can be seen.
    const cover = canvas.closest('.j-layer-media')?.querySelector('.j-layer-loading') ?? canvas.parentElement;
    const reveal = active && !display ? cover?.getAnimations?.().find((move) =>
      'animationName' in move && (move.animationName === 'j-print-result' || move.animationName === 'j-load-example')
    ) : undefined;
    const wait = (reveal?.effect?.getTiming().delay ?? 0) - Number(reveal?.currentTime ?? 0) - 32;
    let waiting = wait > 0;
    const started = performance.now();
    const visible = () => (canvas.width && canvas.height) || (display?.width && display.height);
    const uncover = () => {
      if (!waiting) return;
      waiting = false;
      const now = performance.now();
      elapsed.current += now - started;
      if (visible()) draw(now);
    };
    const cancelLead = waiting ? startAfterLead(wait, uncover) : undefined;
    if (waiting) cover?.addEventListener('animationcancel', uncover);
    let fitted = false;
    const size = () => {
      density = Math.min(window.devicePixelRatio || 1, 2);
      const width = Math.round(canvas.clientWidth * density);
      const height = Math.round(canvas.clientHeight * density);
      const filmWidth = display ? Math.round(display.clientWidth * density) : 0;
      const filmHeight = display ? Math.round(display.clientHeight * density) : 0;
      const oldRatio = ratio;
      if (display && preview) {
        const [sy, sx] = getComputedStyle(preview)
          .getPropertyValue('--j-preview-fit')
          .trim().split(/\s+/).map(Number);
        ratio = sy && sx ? sx / sy : 1;
      }
      // Assigning even the same dimensions clears a canvas. In particular,
      // the observer's initial notification follows our synchronous fit.
      if (fitted && oldRatio === ratio && width === canvas.width && height === canvas.height &&
        (!display || (filmWidth === display.width && filmHeight === display.height))) return;
      fitted = true;
      if (canvas.width !== width) canvas.width = width;
      if (canvas.height !== height) canvas.height = height;
      if (display && display.width !== filmWidth) display.width = filmWidth;
      if (display && display.height !== filmHeight) display.height = filmHeight;
      cancelAnimationFrame(raf);
      last = 0;
      if (!waiting && visible()) draw(performance.now());
    };
    const observer = new ResizeObserver(size);
    observer.observe(canvas);
    if (display) observer.observe(display);
    size();
    return () => {
      if (waiting) elapsed.current += performance.now() - started;
      cancelLead?.();
      cover?.removeEventListener('animationcancel', uncover);
      observer.disconnect();
      cancelAnimationFrame(raf);
    };
  }, [active, preview]);
  return (
    <>
      <canvas className="j-orbit" ref={view} />
      {preview &&
        createPortal(
          <span className="j-orbit-film" aria-hidden="true">
            {motion && <LakeClip paused={!active} src={src} />}
            <canvas ref={projection} />
          </span>,
          preview,
        )}
    </>
  );
}
