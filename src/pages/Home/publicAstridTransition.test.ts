// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import { prepareLiveWorld } from './publicAstridTransition';

afterEach(() => {
  document.body.replaceChildren();
  vi.restoreAllMocks();
});

it.each([true, false])('maps the visible planet and disc in live navigation, entering Vision %s', (entering) => {
  const disc = document.createElement('div');
  disc.className = 'astrid-sky-disc';
  const planet = document.createElement('div');
  planet.className = 'planet-stage';
  const [before, after] = entering ? [disc, planet] : [planet, disc];
  vi.spyOn(disc, 'getBoundingClientRect').mockReturnValue(new DOMRect(40, 280, 300, 300));
  vi.spyOn(planet, 'getBoundingClientRect').mockReturnValue(new DOMRect(10, 15, 900, 800));
  const animate = vi.fn();
  after.animate = animate;
  document.body.append(before);
  const arrive = prepareLiveWorld(entering);
  document.body.replaceChildren(after);
  arrive();
  const [frames, options] = animate.mock.calls[0];
  const shift = entering ? '-275.25px, -40.75px' : '275.25px, 40.75px';
  const scale = entering ? 300 / 557.5 : 557.5 / 300;
  expect(frames[0].transform).toBe(`translate(${shift}) scale(${scale})`);
  expect(frames[1].transform).toBe('none');
  expect(options.duration).toBeGreaterThan(0);
  expect(document.body.children).toHaveLength(1);
});
