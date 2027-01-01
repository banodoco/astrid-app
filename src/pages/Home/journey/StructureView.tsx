import { useEffect, useRef, useState } from 'react';
import { animateStructureStill, StructureViewStill } from './StructureViewStill';
import type { StructureScene } from './StructureViewScene';
import { runCountdown } from './journeyMotion';
import { loadStructure } from './structureLoader';
import { createStructureWorker } from './structureWorker';

const clips = [1, 2, 3, 4, 5].map((i) => `/astrid/journey/lake-0${i}-wide.webp`);

export function StructureView({ active }: { active: boolean }) {
  const host = useRef<HTMLDivElement>(null);
  const [requested, request] = useState(false);
  const [local, setLocal] = useState(false);
  const scene = useRef<StructureScene>();
  const running = useRef(false);
  // Keep the SVG (or the last rendered frame) while the reader scrolls.
  // Don't compete with panel motion for the GPU or re-render React on scroll.
  useEffect(() => {
    if (!active) return;
    let timer: number;
    let ready = false;
    let stopped = false;
    // The automatic desktop example prints behind a loading sheet. Warm
    // the renderer there, but wait for the real reveal (including pauses)
    // before setting the boat in motion. Taps and phones have no sheet.
    const sheet = host.current?.closest('.j-layer-media')?.querySelector('.j-layer-loading');
    const reveal = sheet
      ?.getAnimations?.()
      .find((animation) => 'animationName' in animation && animation.animationName === 'j-print-result');
    let covered = !!reveal && reveal.playState !== 'finished';
    function begin() {
      if (stopped || covered || !ready) return;
      running.current = true;
      if (scene.current) scene.current.play(true);
      else request(true);
    }
    function uncover() {
      covered = false;
      begin();
    }
    if (covered) void reveal?.finished.then(uncover, uncover);
    function hold() {
      if (!running.current) return;
      running.current = false;
      scene.current?.play(false);
    }
    function defer() {
      ready = false;
      hold();
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        ready = true;
        if (covered && !scene.current) request(true);
        begin();
      }, 240);
    }
    defer();
    window.addEventListener('scroll', defer, { passive: true });
    return () => {
      stopped = true;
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
    let fallback: StructureScene | undefined;
    let painted = false;
    let pauseWait: (() => void) | undefined;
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
      // Initialization doesn't guarantee a frame. A stalled texture can
      // leave either renderer spinning. Count only time spent playing,
      // including across repeat visits to this example.
      const wait = { current: null };
      scene.current = {
        ...view,
        play(active) {
          pauseWait?.();
          pauseWait = active && !painted ? runCountdown(wait, 'frame', 8000, fail) : undefined;
          view.play(active);
        },
      };
      observer.observe(canvas);
      measure();
      scene.current.play(running.current);
    }
    function firstFrame() {
      if (stopped) return;
      painted = true;
      pauseWait?.();
      pauseWait = undefined;
      canvas.style.opacity = '1';
      if (still) still.style.opacity = '0';
    }
    function cleanup() {
      if (stopped) return;
      stopped = true;
      pauseWait?.();
      observer.disconnect();
      canvas.removeEventListener('webglcontextlost', fail);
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
      } else if (still) {
        fallback = animateStructureStill(still);
        scene.current = fallback;
        fallback.play(running.current);
      }
    }
    if (offload) {
      try {
        attach(createStructureWorker(canvas, clips, firstFrame, fail));
      } catch {
        fail();
      }
    } else {
      canvas.addEventListener('webglcontextlost', fail);
      loadStructure(canvas)
        .then((render) => {
          if (stopped) return;
          if (!render) return fail();
          attach(render(canvas, clips, firstFrame, fail));
        })
        .catch(fail);
    }
    return () => {
      cleanup();
      fallback?.dispose();
      scene.current = undefined;
    };
  }, [requested, local]);

  return (
    <div
      aria-hidden="true"
      style={{
        position: 'absolute',
        inset: 0,
        containerType: 'size',
        overflow: 'hidden',
        pointerEvents: 'none',
        background: 'radial-gradient(ellipse at 50% 34%, #534052, #201e2b 59%, #100e19)',
      }}
    >
      <div
        ref={host}
        style={{
          position: 'absolute',
          inset: 0,
          margin: 'auto',
          width: 'min(100%, 202cqh)',
          height: 'min(100%, 76cqw)',
        }}
      >
        <StructureViewStill clips={clips} />
      </div>
    </div>
  );
}
