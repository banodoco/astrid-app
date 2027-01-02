import { memo, useId } from 'react';
import type { StructureScene } from './StructureViewScene';
import { JOURNEY_DOWNBEATS } from './journeyTiming';
import {
  buoyAt,
  center,
  frames,
  height,
  lakeModel,
  voyage,
  width,
  type Face,
  type Point,
} from './StructureViewWorld';

// Project the opening pose without loading WebGL. Orthographic projection
// keeps the images affine, so the two views agree even at the edges.
const { yaw, pitch, canoe, cursor } = voyage(0);
const cos = Math.cos(yaw);
const sin = Math.sin(yaw);
const rise = Math.cos(pitch);
function project([x, y, z]: Point) {
  return [x * cos - z * sin, -y * rise + (x * sin + z * cos) * Math.sin(pitch)];
}
function point(p: Point) {
  return project(p)
    .map((n) => n.toFixed(2))
    .join(' ');
}

function move(p: Point) {
  return 'translate(' + point(p) + ')';
}

// A browser without WebGL can still follow the crossing. Only the six
// moving groups change. The mountains and glass stay in their opening pose.
export function animateStructureStill(svg: SVGSVGElement): StructureScene {
  const boat = svg.querySelector('[data-canoe]')!;
  const blade = svg.querySelector('[data-paddle]')!;
  const playhead = svg.querySelector('[data-cursor]')!;
  const markers = svg.querySelectorAll('[data-beat]');
  let frame = 0;
  let elapsed = 0;
  let last = 0;
  function tick(now: number) {
    frame = requestAnimationFrame(tick);
    if (!last) last = now;
    if (now - last < 1000 / 24 - 2) return;
    elapsed += now - last;
    last = now;
    const pose = voyage(elapsed);
    boat.setAttribute('transform', move(pose.canoe));
    boat.setAttribute('opacity', String(pose.opacity));
    blade.setAttribute('transform', move([8, 14, 2]) + ' rotate(' + (-pose.paddle * 180) / Math.PI + ')');
    playhead.setAttribute('transform', move(pose.cursor));
    markers.forEach((g, i) =>
      g.setAttribute('transform', move(buoyAt(JOURNEY_DOWNBEATS[i])) + ' scale(' + pose.scales[i] + ')'),
    );
  }
  function stop() {
    cancelAnimationFrame(frame);
    last = 0;
  }
  return {
    play(running) {
      stop();
      if (running) frame = requestAnimationFrame(tick);
    },
    resize() {
      // The SVG viewBox fits the panel directly.
    },
    dispose: stop,
  };
}

export const StructureViewStill = memo(function StructureViewStill({ clips }: { clips: string[] }) {
  const id = useId();
  const model = lakeModel();
  const gradients: React.ReactNode[] = [];
  function faces(batch: Face[]) {
    const paths: { fill: string; d: string }[] = [];
    for (const { fill: color, bottom, points } of batch) {
      let fill = color;
      if (bottom) {
        const name = id + gradients.length;
        const [x1, y1] = project(points[0]);
        const [x2, y2] = project(points[3]);
        const [u, v] = project(points[1]);
        gradients.push(
          <linearGradient
            key={name}
            id={name}
            gradientUnits="userSpaceOnUse"
            x1="0"
            x2="0"
            y1="0"
            y2="1"
            gradientTransform={`matrix(${u - x1} ${v - y1} ${x2 - x1} ${y2 - y1} ${x1} ${y1})`}
          >
            <stop stopColor={fill} />
            <stop offset={1} stopColor={bottom} />
          </linearGradient>,
        );
        fill = `url(#${name})`;
      }
      const d = 'M' + points.map(point).join('L') + 'Z';
      const previous = paths.at(-1);
      // The forest and the waveform each need only a single SVG path.
      if (fill.length === 7 && previous?.fill === fill) previous.d += d;
      else paths.push({ fill, d });
    }
    return paths.map((props, i) => <path key={i} {...props} />);
  }
  return (
    <svg
      viewBox={[-width / 2, -height / 2 - center * rise, width, height].join(' ')}
      width="100%"
      height="100%"
      preserveAspectRatio="none"
    >
      <g>{faces(model.landscape)}</g>
      <g data-canoe="" transform={move(canoe)}>
        {faces(model.canoe)}
        <g data-paddle="" transform={move([8, 14, 2])}>
          {faces(model.paddle)}
        </g>
      </g>
      {JOURNEY_DOWNBEATS.map((beat) => (
        <g data-beat={beat} key={beat} transform={move(buoyAt(beat))}>
          {faces(model.buoy)}
        </g>
      ))}
      <g>{faces(model.glass)}</g>
      {frames.map(({ x, y, z, width, height }, i) => (
        <image
          key={clips[i]}
          href={clips[i]}
          width={width}
          height={height}
          transform={`matrix(${cos} ${sin * Math.sin(pitch)} 0 ${rise} ${point([x, y, z])})`}
          preserveAspectRatio="xMidYMid slice"
        />
      ))}
      <g data-cursor="" transform={move(cursor)}>
        {faces(model.cursor)}
      </g>
      <defs>{gradients}</defs>
    </svg>
  );
});
