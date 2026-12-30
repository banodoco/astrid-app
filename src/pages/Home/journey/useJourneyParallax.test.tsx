// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { useRef } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { EDIT, EXTEND, GENERATE, type Section } from './JourneyContext';
import { LayerSignal } from './LayerSignal';
import { measureJourneyLayout, useJourneyParallax } from './useJourneyParallax';

function Scene({ section, reduced = false, paused = false, settled = true, active = true, layer = 0 }: {
  section: Section;
  reduced?: boolean;
  paused?: boolean;
  settled?: boolean;
  active?: boolean;
  layer?: number;
}) {
  const stage = useRef<HTMLDivElement>(null);
  useJourneyParallax(stage, { active, section, settled, reduced, paused, take: 0 });
  return (
    <main className="astrid-public-site">
      <div className="astrid-showcase">
        <div className="astrid-editor-stage">
          <div className="astrid-timeline-surface" style={{ transform: 'scale(0.8)' }} />
          <div className="astrid-player-surface" />
        </div>
        <div ref={stage} className="j-stage">
          <div className="j-lakes" />
          <div className="j-rhythm" />
          <div className="j-edit-actors" />
          <div className="j-stack-plates">
            <div className="j-runtime" />
            <button id="example-4" />
          </div>
          <div className="j-work" />
          {section === EXTEND && (
            <LayerSignal key={layer} index={layer} settled live={false} direct={false} leaving={false} />
          )}
        </div>
      </div>
      <aside className="j-messenger" />
    </main>
  );
}

const node = (selector: string) => document.querySelector<HTMLElement>(selector)!;
function point(x: number, y: number, pointerType = 'mouse') {
  const move = new MouseEvent('pointermove', { clientX: x, clientY: y, bubbles: true, cancelable: true });
  Object.defineProperty(move, 'pointerType', { value: pointerType });
  expect(node('main').dispatchEvent(move)).toBe(true);
}
const settle = () => act(() => vi.advanceTimersByTime(1800));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame'] });
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    if (this.matches('.j-stage, .j-stack-plates, .j-cable, .j-edit-actors')) return new DOMRect(400, 100, 900, 600);
    if (this.matches('.astrid-editor-stage')) return new DOMRect(420, 115, 860, 570);
    if (this.matches('.j-work')) return new DOMRect(1200, 170, 260, 260);
    const [x = 0, y = 0] = (this as HTMLElement).style.translate?.split(' ').filter(Boolean).map(parseFloat) ?? [];
    return new DOMRect(550 + x, 600 + y, 400, 80);
  });
  vi.stubGlobal('innerWidth', 1400);
  vi.stubGlobal('innerHeight', 800);
  vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() }));
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

it('eases once per paint, preserves the real film pose and sleeps on rest and exit', () => {
  const page = render(<Scene section={GENERATE} />);
  point(0, 0);
  point(1400, 800);
  expect(vi.getTimerCount()).toBe(1);
  const gallery = node('.j-lakes').style;
  const film = node('.astrid-timeline-surface').style;
  expect(gallery.transform).toBe('');
  act(() => vi.advanceTimersByTime(16));
  const first = gallery.transform;
  expect(first).toContain('rotateY(');
  settle();
  expect(gallery.transform).not.toBe(first);
  const camera = node('.astrid-editor-stage').style;
  const tilt = 'perspective(1400px) rotateX(-4deg) rotateY(5deg)';
  expect(camera.transform).toContain(tilt + ' translateZ(-48px)');
  expect(camera.transformOrigin).toBe('430px 285px');
  expect(gallery.transform).toContain(tilt + ' translateZ(48px)');
  expect(vi.getTimerCount()).toBe(0);
  page.rerender(<Scene section={EDIT} />);
  expect(gallery.transform).toBe('');
  point(0, 0);
  settle();
  const score = node('.j-rhythm').style;
  const actors = node('.j-edit-actors');
  expect(score.transform).toContain('rotateX(4deg) rotateY(-5deg) translateZ(48px)');
  expect(actors.style.transform).toBe(camera.transform);
  expect(actors.style.transformOrigin).toBe('450px 300px');
  measureJourneyLayout(actors, () => {
    expect(camera.transform).toBe('');
    expect(score.transform).toBe('');
    expect(actors.style.transform).toBe('');
  });
  expect(camera.transform).toContain('rotateX(4deg) rotateY(-5deg) translateZ(-48px)');
  expect(actors.style.transform).toBe(camera.transform);
  expect(film.transform).toBe('scale(0.8)');
  node('main').dispatchEvent(new Event('pointerleave'));
  settle();
  expect(camera.transform).toBe('');
  expect(camera.transformOrigin).toBe('');
  expect(score.transform).toBe('');
  expect(node('.astrid-showcase').style.perspective).toBe('');
  expect(vi.getTimerCount()).toBe(0);
});

it('keeps the active socket registered even when switching layers mid-hover without measuring per frame', () => {
  vi.stubGlobal('DOMMatrixReadOnly', class { m11 = 1; m12 = 0; });
  const measure = vi.mocked(Element.prototype.getBoundingClientRect);
  const page = render(<Scene section={EXTEND} />);
  const port = () => node('.j-outgoing circle:last-child');
  measure.mockClear();
  point(1400, 800);
  settle();
  expect(measure).not.toHaveBeenCalled();
  const camera = node('.astrid-editor-stage').style;
  expect(camera.transform).toBe('perspective(1400px) rotateX(-4deg) rotateY(5deg)');
  expect(node('.j-stack-plates').style.transform).toBe(camera.transform);
  expect(node('.j-work').style.transform).toBe('');
  const runtime = parseFloat(port().getAttribute('cx')!);
  expect(runtime).toBeCloseTo(338.73, 2);
  const player = node('.astrid-player-surface').style;
  const [dx, dy] = player.translate.split(' ').map(parseFloat);
  expect(dx).toBeCloseTo(12.2, 1);
  expect(dy).toBeCloseTo(9.73, 1);
  expect(node('#example-4').style.transform).toBe(`translate(${dx}px,${dy}px)`);
  page.rerender(<Scene section={EXTEND} layer={4} />);
  // The unrotated socket is at (350, 540). Its projected position
  // includes both the near plate's shift and the turn about (450, 300).
  expect(parseFloat(port().getAttribute('cx')!)).toBeCloseTo(363.14, 2);
  expect(parseFloat(port().getAttribute('cy')!)).toBeCloseTo(547.92, 2);
  expect(camera.transform).toContain('rotateY(5deg)');
  measure.mockClear();
  point(0, 0);
  settle();
  expect(measure).not.toHaveBeenCalled();
  expect(parseFloat(port().getAttribute('cx')!)).toBeCloseTo(337.72, 2);
  expect(parseFloat(port().getAttribute('cy')!)).toBeCloseTo(531.44, 2);
  expect(node('.j-outgoing path').getAttribute('d')?.endsWith('H' + port().getAttribute('cx'))).toBe(true);
  page.rerender(<Scene section={EXTEND} layer={4} reduced />);
  expect(parseFloat(port().getAttribute('cx')!)).toBeCloseTo(350, 10);
  expect(parseFloat(port().getAttribute('cy')!)).toBeCloseTo(540, 10);
  expect(node('.astrid-player-surface').style.translate).toBe('');
});

it('uses the stage centre, even when the editor sits off to the right of the page', () => {
  render(<Scene section={EDIT} />);
  point(625, 550);
  settle();
  const camera = node('.astrid-editor-stage').style;
  expect(camera.transform).toContain('rotateX(-2deg) rotateY(-2.5deg)');
  point(850, 400);
  settle();
  expect(camera.transform).toBe('');
  expect(vi.getTimerCount()).toBe(0);
});

it('releases the projection when the viewport switches to the stacked layout', () => {
  const media = { matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() };
  vi.stubGlobal('matchMedia', () => media);
  render(<Scene section={GENERATE} />);
  point(625, 550);
  settle();
  const camera = node('.astrid-editor-stage').style;
  expect(camera.transform).toContain('rotateY(');
  media.matches = false;
  window.dispatchEvent(new Event('resize'));
  expect(camera.transform).toBe('');
  expect(node('.j-lakes').style.transform).toBe('');
  point(500, 300);
  expect(vi.getTimerCount()).toBe(0);
});

it('clears the camera on pause and leaves the finale to the sky’s own parallax', () => {
  const page = render(<Scene section={GENERATE} />);
  point(1400, 0);
  settle();
  expect(node('.j-lakes').style.transform).toContain('rotateY(');
  point(0, 0);
  page.rerender(<Scene section={GENERATE} paused />);
  expect(vi.getTimerCount()).toBe(0);
  expect(node('.j-lakes').style.transform).toBe('');
  page.rerender(<Scene section={5} />);
  point(1400, 0);
  expect(vi.getTimerCount()).toBe(0);
});

it('ignores the hero, transitions, touch, stylus, reduced motion and inactive scenes', () => {
  const page = render(<Scene section={1} />);
  point(0, 0);
  page.rerender(<Scene section={EDIT} settled={false} />);
  point(0, 0);
  page.rerender(<Scene section={EDIT} reduced />);
  point(0, 0);
  page.rerender(<Scene section={EDIT} active={false} />);
  point(0, 0);
  page.rerender(<Scene section={EDIT} />);
  point(0, 0, 'touch');
  point(0, 0, 'pen');
  expect(vi.getTimerCount()).toBe(0);
});
