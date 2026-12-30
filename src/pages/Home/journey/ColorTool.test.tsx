// @vitest-environment jsdom
import { cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { ColorTool } from './ColorTool';
import { shotPalettes } from './shotPalettes';

afterEach(cleanup);

describe('the color picker', () => {
  it('pairs each sample ring with the same paint chip on both shots', () => {
    const { container } = render(<ColorTool active motion />);
    expect([...container.querySelectorAll('img')].map((e) => e.getAttribute('src'))).toEqual(
      shotPalettes.map(({ src }) => src),
    );
    const rings = container.querySelectorAll<HTMLElement>('.j-color-sample');
    const swatches = container.querySelectorAll<HTMLElement>('.j-color-swatch');
    expect(rings).toHaveLength(5);
    expect(swatches).toHaveLength(5);
    shotPalettes.forEach(({ samples }, shot) => {
      const prefix = shot ? '--next-' : '--';
      samples.forEach(({ x, y, color }, i) => {
        const ring = rings[i].style;
        expect(ring.getPropertyValue(prefix + 'x')).toBe(x * 100 + '%');
        expect(ring.getPropertyValue(prefix + 'y')).toBe(y * 100 + '%');
        expect(ring.getPropertyValue(prefix + 'color')).toBe(color);
        expect(swatches[i].style.getPropertyValue(prefix + 'color')).toBe(color);
      });
    });
  });
  it('shows a finished fan if opened paused and preserves the animation if paused later', () => {
    const view = render(<ColorTool active={false} motion />);
    const tool = view.container.querySelector('.j-color-tool');
    expect(tool).toHaveAttribute('data-motion', 'false');
    view.rerender(<ColorTool active motion />);
    expect(tool).toHaveAttribute('data-running', 'true');
    view.rerender(<ColorTool active={false} motion />);
    expect(tool).toHaveAttribute('data-running', 'false');
    expect(tool).toHaveAttribute('data-motion', 'true');
    view.rerender(<ColorTool active={false} motion={false} />);
    expect(tool).toHaveAttribute('data-motion', 'false');
  });
});
