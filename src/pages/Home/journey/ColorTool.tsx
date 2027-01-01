import { useLayoutEffect, useRef, type CSSProperties } from 'react';
import { shotPalettes } from './shotPalettes';
import './ColorTool.css';

const [first, second] = shotPalettes;
const chips = first.samples.map(({ x, y, color }, i) => {
  const next = second.samples[i];
  return {
    '--i': i,
    '--x': x * 100 + '%',
    '--y': y * 100 + '%',
    '--color': color,
    '--next-x': next.x * 100 + '%',
    '--next-y': next.y * 100 + '%',
    '--next-color': next.color,
  } as CSSProperties;
});

export function ColorTool({ motion, active }: { motion: boolean; active: boolean }) {
  // A tab opened while paused shows the completed fan. Pausing mid-sample
  // holds both the photograph and the swatches at their current positions.
  const started = useRef(false);
  useLayoutEffect(() => {
    if (active) started.current = true;
  }, [active]);
  return (
    <div className="j-color-tool" data-motion={motion && (active || started.current)} data-running={active}>
      <div className="j-color-print">
        <img src={first.src} alt="" />
        <img src={second.src} alt="" />
        {chips.map((style, i) => (
          <span key={i} style={style} className="j-color-sample" />
        ))}
      </div>
      {chips.map((style, i) => (
        <span key={i} style={style} className="j-color-swatch" />
      ))}
      <span className="j-color-rivet" />
    </div>
  );
}
