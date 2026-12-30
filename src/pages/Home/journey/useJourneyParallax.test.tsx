// @vitest-environment jsdom
import { act, cleanup, render } from '@testing-library/react';
import { useRef } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { EDIT, EXTEND, GENERATE, type Section } from './JourneyContext';
import { LayerSignal } from './LayerSignal';
import { useJourneyParallax } from './useJourneyParallax';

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
        <div className="astrid-timeline-surface" style={{ transform: 'scale(0.8)' }} />
        <div className="astrid-player-surface" />
        <div ref={stage}>
          <div className="j-lakes" />
          <div className="j-rhythm" />
          <div className="j-runtime" />
          <button id="example-4" />
          <div className="j-work" />
          {section === EXTEND && (
            <LayerSignal key={layer} index={layer} settled live={false} direct={false} leaving={false} />
          )}
        </div>
      </div>
      <aside className="j-messenger" />
      <div className="j-star"><span className="j-star-light" /></div>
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
  expect(gallery.transform).toContain('rotateY(3.5deg)');
  expect(vi.getTimerCount()).toBe(0);
  page.rerender(<Scene section={EDIT} />);
  expect(gallery.transform).toBe('');
  point(0, 0);
  settle();
  expect(node('.astrid-showcase').style.transform).toContain('-7px');
  expect(node('.j-rhythm').style.transform).toContain('rotateX(3deg)');
  expect(film.transform).toBe('scale(0.8)');
  node('main').dispatchEvent(new Event('pointerleave'));
  settle();
  expect(node('.astrid-showcase').style.transform).toBe('');
  expect(vi.getTimerCount()).toBe(0);
});

it('keeps the active socket registered even when switching layers mid-hover without measuring per frame', () => {
  vi.stubGlobal('DOMMatrixReadOnly', class { m11 = 1; m12 = 0; });
  const measure = vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    if (this.matches('.j-work')) return new DOMRect(800, 70, 260, 260);
    if (this.matches('.j-cable')) return new DOMRect(0, 0, 900, 600);
    const [x = 0, y = 0] = (this as HTMLElement).style.translate?.split(' ').filter(Boolean).map(parseFloat) ?? [];
    return new DOMRect(150 + x, 500 + y, 400, 80);
  });
  const page = render(<Scene section={EXTEND} />);
  const port = () => node('.j-outgoing circle:last-child');
  measure.mockClear();
  point(1400, 800);
  settle();
  expect(measure).not.toHaveBeenCalled();
  expect(port()).toHaveAttribute('cx', '353');
  expect(node('#example-4').style.transform).toBe('translate(12px,7px)');
  expect(node('.astrid-player-surface').style.translate).toBe('12px 7px');
  page.rerender(<Scene section={EXTEND} layer={4} />);
  expect(port()).toHaveAttribute('cx', '362');
  point(0, 0);
  settle();
  expect(port()).toHaveAttribute('cx', '338');
  expect(port()).toHaveAttribute('cy', '533');
  expect(node('.j-outgoing path').getAttribute('d')).toMatch(/H338$/);
  page.rerender(<Scene section={EXTEND} layer={4} reduced />);
  expect(port()).toHaveAttribute('cx', '350');
  expect(node('.astrid-player-surface').style.translate).toBe('');
});

it('leaves the star’s transition anchor alone and cancels work on pause', () => {
  const page = render(<Scene section={5} settled={false} />);
  point(1400, 0);
  settle();
  expect(node('.j-star-light').style.transform).toContain('rotate(9deg)');
  expect(node('.j-star').style.transform).toBe('');
  point(0, 0);
  page.rerender(<Scene section={5} paused />);
  expect(vi.getTimerCount()).toBe(0);
  expect(node('.j-star-light').style.transform).toBe('');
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
