import { useEffect, useRef, useState } from 'react';
import first from '../light-study-assets/first-light-thumb.webp?url';
import middle from '../light-study-assets/passing-shapes-thumb.webp?url';
import last from '../light-study-assets/quiet-finish-thumb.webp?url';

import { waveformPath } from './journeyTiming';
import type { StructureScene } from './StructureViewScene';
import { loadStructure } from './structureLoader';
import { createStructureWorker } from './structureWorker';

const clips = [first, middle, last];

export function StructureView({ active }: { active: boolean }) {
  const host = useRef<HTMLDivElement>(null);
  const [requested, request] = useState(false);
  const [bars] = useState(() => waveformPath({ count: 110, x: -125, y: 28, spacing: 2.3, amplitude: 9 }));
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
    canvas.style.cssText =
      'position:absolute;inset:0;width:100%;height:100%;opacity:0;transition:opacity 360ms';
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
      if (offload && !painted) setLocal(true);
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
      <svg
        style={{ transition: active ? 'opacity 360ms' : undefined }}
        viewBox="0 0 300 220"
        width="100%"
        height="100%"
      >
        <g stroke="#916947" opacity=".22" strokeWidth=".7">
          {Array.from({ length: 14 }, (_, i) => (
            <path key={i} d={`M0 ${84 + i * 9}l300 70M${i * 34 - 140} 220l200 -120`} />
          ))}
        </g>
        <g transform="translate(150 110) skewY(13)">
          <path d="M-132 0H132" stroke="#f87422" />
          <path d="M-132 50H132" stroke="#dfbd93" opacity=".55" />
          <path d={bars} stroke="#b48b6a" />
          {clips.map((url, i) => (
            <g key={url} transform={`translate(${(i - 1) * 89} 0)`}>
              <path d="M0 -7V50" stroke="#bfa284" strokeDasharray="2 2" />
              <circle r="3.5" fill="#ff782b" />
              <circle cy="50" r="1.7" fill="#fff0d7" />
              <g transform="translate(0 -32) skewY(-24)">
                <image
                  href={url}
                  x="-33"
                  y="-23"
                  width="66"
                  height="46"
                  preserveAspectRatio="xMidYMid slice"
                />
                <rect x="-33" y="-23" width="66" height="46" fill="none" stroke="#ffce97" />
              </g>
            </g>
          ))}
        </g>
      </svg>
      <span
        style={{ position: 'absolute', right: '6%', bottom: '5%', font: '10px monospace', color: '#cfbfae' }}
      >
        time →
      </span>
    </div>
  );
}
