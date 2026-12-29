import { useEffect, useRef, useState } from 'react';
import first from '../light-study-assets/first-light-thumb.webp?url';
import middle from './passing-shapes-2s.webp?url';
import last from '../light-study-assets/quiet-finish-thumb.webp?url';

import { JOURNEY_DOWNBEATS, SCORE_SECONDS, levelAt } from './journeyTiming';
import type { StructureScene } from './StructureViewScene';
import { loadStructure } from './structureLoader';
import { createStructureWorker } from './structureWorker';

const clips = [first, middle, last];

// Project the three clip centres and local image axes from the first camera
// pose into the 300 × 220 SVG. No Three import on the hero or still path.
const firstPose = [
  'matrix(1.059 -.167 .053 .965 73.63 68.06)',
  'matrix(1.061 -.199 -.003 1.041 154.13 82.23)',
  'matrix(1.044 -.240 -.084 1.13 250.52 99.20)',
];

// The same world-space waveform as the renderer, projected onto the
// camera's opening plane. Perspective makes the peaks closer at the left.
function project(x: number, y: number) {
  const scale = 517.51 / (10.5106 - 0.462242 * x - 0.360043 * y);
  const u = 150 + scale * (0.868625 * x + 0.082085);
  const v = 110 - scale * (-0.178391 * x + 0.932936 * y - 0.016858);
  return u.toFixed(2) + ',' + v.toFixed(2);
}
function stillWave() {
  return Array.from({ length: 240 }, (_, i) => {
    const x = -2.7 + (i * 5.4) / 239;
    const h = 0.02 + levelAt(i, 240) * 0.21;
    const y = -0.57 + (i % 2 ? h : -h);
    return project(x, y);
  }).join(' ');
}

export function StructureView({ active }: { active: boolean }) {
  const host = useRef<HTMLDivElement>(null);
  const [requested, request] = useState(false);
  const [bars] = useState(stillWave);
  const [local, setLocal] = useState(false);
  const scene = useRef<StructureScene>();
  const running = useRef(false);
  // Keep the SVG (or the last rendered frame) while the reader scrolls.
  // Don't compete with panel motion for the GPU or re-render React on scroll.
  useEffect(() => {
    if (!active) return;
    let timer: number;
    function hold() {
      if (!running.current) return;
      running.current = false;
      scene.current?.play(false);
    }
    function defer() {
      hold();
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        running.current = true;
        if (scene.current) scene.current.play(true);
        else request(true);
      }, 240);
    }
    defer();
    window.addEventListener('scroll', defer, { passive: true });
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener('scroll', defer);
      hold();
    };
  }, [active]);
  useEffect(() => {
    const root = host.current;
    if (!requested || !root) return;
    const canvas = document.createElement('canvas');
    canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;opacity:0';
    root.appendChild(canvas);
    const still = root.querySelector('svg');
    const offload = !local && typeof Worker !== 'undefined' && !!canvas.transferControlToOffscreen;
    let stopped = false;
    let painted = false;
    let size = '';
    function measure() {
      const { clientWidth: width, clientHeight: height } = canvas;
      const ratio = Math.min(window.devicePixelRatio, 2);
      const next = [width, height, ratio].join('/');
      if (stopped || !width || !height || next === size) return;
      size = next;
      scene.current?.resize({ width, height, ratio });
    }
    const observer = new ResizeObserver(measure);
    function attach(view: StructureScene) {
      scene.current = view;
      observer.observe(canvas);
      measure();
      view.play(running.current);
    }
    function firstFrame() {
      if (stopped) return;
      painted = true;
      canvas.style.opacity = '1';
      if (still) still.style.opacity = '0';
    }
    function cleanup() {
      if (stopped) return;
      stopped = true;
      observer.disconnect();
      canvas.removeEventListener('webglcontextlost', cleanup);
      if (still) still.style.opacity = '1';
      canvas.remove();
      scene.current?.dispose();
      scene.current = undefined;
    }
    function fail() {
      if (stopped) return;
      cleanup();
      // A transferred canvas cannot be reused. Mount a fresh one if the
      // browser supports workers but cannot create WebGL in one.
      if (offload && !painted) {
        // The worker can time out after the next example opens. Wait for
        // the next quiet, visible frame before requesting a local context.
        if (!running.current) request(false);
        setLocal(true);
      }
    }
    if (offload) {
      try {
        attach(createStructureWorker(canvas, clips, firstFrame, fail));
      } catch {
        fail();
      }
    } else {
      canvas.addEventListener('webglcontextlost', cleanup);
      loadStructure(canvas)
        .then((render) => {
          if (stopped) return;
          if (!render) return cleanup();
          attach(render(canvas, clips, firstFrame, fail));
        })
        .catch(cleanup);
    }
    return cleanup;
  }, [requested, local]);

  return (
    <div
      ref={host}
      aria-hidden="true"
      style={{
        position: 'absolute',
        inset: 0,
        overflow: 'hidden',
        pointerEvents: 'none',
        background: 'radial-gradient(ellipse at 42% 34%, #2a211b, #110f0d 80%)',
      }}
    >
      <svg viewBox="0 24 300 172" width="100%" height="100%">
        <g stroke="#916947" opacity=".22" strokeWidth=".7">
          {Array.from({ length: 14 }, (_, i) => (
            <path key={i} d={`M0 ${84 + i * 9}l300 70M${i * 34 - 140} 220l200 -120`} />
          ))}
        </g>
        <path d="M46.98 88.84L291.18 138.99" stroke="#ff782b" opacity=".8" />
        <path d="M50.03 129.16L285.87 188.32" stroke="#ffddb5" opacity=".42" />
        <polyline points={bars} fill="none" stroke="#e9b58e" opacity=".75" />
        {firstPose.map((image, i) => (
          <g key={clips[i]} transform={image}>
            <image href={clips[i]} x="-33" y="-23" width="66" height="46" preserveAspectRatio="none" />
            <rect x="-33" y="-23" width="66" height="46" fill="none" stroke="#ffce97" />
          </g>
        ))}
        {JOURNEY_DOWNBEATS.map((beat) => {
          const x = -2.7 + (5.4 * beat) / SCORE_SECONDS;
          return (
            <path
              key={beat}
              fill="#ff782b"
              stroke="#ff782b"
              strokeWidth="1.6"
              d={`M${project(x, -1)}L${project(x, 0)}l-5,-3h10l-5,8z`}
            />
          );
        })}
      </svg>
      <span
        style={{ position: 'absolute', left: '6%', bottom: '5%', font: '10px monospace', color: '#cfbfae' }}
      >
        time →
      </span>
    </div>
  );
}
