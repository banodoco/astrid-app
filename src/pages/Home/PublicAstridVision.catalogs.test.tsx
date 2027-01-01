// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import ReactMarkdown from 'react-markdown';
import { roadmapVisionFixture, visionFixture } from '../../../tests/fixtures/public-vision';
import { PublicAstridVision } from './PublicAstridVision';
import { usePublicVisionContent } from './publicVisionContent';
import { VisionRoadmap } from './VisionRoadmap';
import { VisionRoadmapSigil } from './VisionRoadmapSigil';
import { VisionMarkdown } from './VisionMarkdown';
import { VisionPrincipleSigil } from './VisionPrincipleSigil';

vi.mock('./PublicAstridSky.tsx', async original => ({
  ...await original<typeof import('./PublicAstridSky')>(),
  PublicAstridSky: () => null,
}));
vi.mock('./publicVisionContent', async original => ({
  ...await original<typeof import('./publicVisionContent')>(),
  usePublicVisionContent: vi.fn(),
}));
vi.mock('react-markdown', async original => ({
  default: vi.fn((await original<typeof import('react-markdown')>()).default),
}));
vi.mock('./VisionRoadmapSigil', async original => ({
  VisionRoadmapSigil: vi.fn((await original<typeof import('./VisionRoadmapSigil')>()).VisionRoadmapSigil),
}));
vi.mock('./VisionPrincipleSigil', async original => ({
  VisionPrincipleSigil: vi.fn((await original<typeof import('./VisionPrincipleSigil')>()).VisionPrincipleSigil),
}));

const originalObserver = window.ResizeObserver;
const observers: TestObserver[] = [];
class TestObserver implements ResizeObserver {
  targets = new Set<Element>();
  constructor(private callback: ResizeObserverCallback) { observers.push(this); }
  observe(target: Element) { this.targets.add(target); }
  unobserve(target: Element) { this.targets.delete(target); }
  disconnect() { this.targets.clear(); }
  resize(heights: number[]) {
    const entries = [...this.targets].map((target, i) => ({
      target, contentRect: new DOMRect(0, 0, 200, heights[i]),
    } as ResizeObserverEntry));
    act(() => this.callback(entries, this));
  }
}

beforeEach(() => {
  vi.useFakeTimers();
  window.ResizeObserver = TestObserver;
  vi.spyOn(window, 'scrollTo').mockImplementation(() => {});
  HTMLDialogElement.prototype.showModal = function () { this.open = true; };
  HTMLDialogElement.prototype.close = function () { this.open = false; };
});

afterEach(() => {
  cleanup();
  window.ResizeObserver = originalObserver;
  observers.length = 0;
  delete (HTMLDialogElement.prototype as Partial<HTMLDialogElement>).showModal;
  delete (HTMLDialogElement.prototype as Partial<HTMLDialogElement>).close;
  vi.restoreAllMocks();
  vi.useRealTimers();
});

function openCatalog(kind: 'projects' | 'gaps') {
  const content = visionFixture();
  content.gaps[0].desiredMarkdown = 'A **complete** work.';
  content.projects[2].status = 'done';
  vi.mocked(usePublicVisionContent).mockReturnValue({ content, error: false, retry: vi.fn() });
  const environment = { visible: true, reducedMotion: true, phone: false };
  const view = render(<PublicAstridVision environment={environment} planetHostRef={vi.fn()} />);
  fireEvent.click(screen.getByText('See all ' + kind));
  act(() => vi.advanceTimersByTime(20));
  expect(document.querySelector('dialog')).toHaveAttribute('open');
  return view;
}

it('reveals each catalog once without rewriting an inherited style on every frame', () => {
  for (const kind of ['projects', 'gaps'] as const) {
    const view = openCatalog(kind);
    const dialog = view.container.querySelector('dialog')!;
    expect(dialog.style.getPropertyValue('--vision-open-progress')).toBe('0');
    const set = vi.spyOn(dialog.style, 'setProperty');
    act(() => vi.advanceTimersByTime(450));
    expect(dialog.dataset.ready).toBe('true');
    expect(set.mock.calls.filter(([name]) => name === '--vision-open-progress')).toEqual([['--vision-open-progress', '1']]);
    view.unmount();
  }
});

it('skips parsing ordinary project punctuation while preserving formatted Markdown', async () => {
  const plain = 'Keep revisions (including draft/final): "A" — $2.50; check after editing.';
  vi.mocked(ReactMarkdown).mockClear();
  const view = render(<VisionMarkdown>{plain}</VisionMarkdown>);
  await act(async () => vi.dynamicImportSettled());
  expect(view.container.querySelector('p')).toHaveTextContent(plain);
  expect(ReactMarkdown).not.toHaveBeenCalled();
  view.rerender(<VisionMarkdown>{'Use **emphasis**, `code`, &amp; [a link](/).\n\n- Item'}</VisionMarkdown>);
  await act(async () => vi.dynamicImportSettled());
  expect(view.container.querySelector('code')).toHaveTextContent('code');
  expect(view.container.querySelector('strong')).toHaveTextContent('emphasis');
  expect(view.container.querySelector('a')).toHaveAttribute('href', '/');
  expect(view.container.querySelector('li')).toHaveTextContent('Item');
  expect(view.container.querySelector('p')).toHaveTextContent('Use emphasis, code, & a link.');
});

it('holds the header while the dialog locks the body and skips offscreen phone card measurements', () => {
  const content = visionFixture();
  vi.mocked(usePublicVisionContent).mockReturnValue({ content, error: false, retry: vi.fn() });
  const environment = { visible: true, reducedMotion: false, phone: true };
  const { container } = render(<PublicAstridVision environment={environment} planetHostRef={vi.fn()} />);
  const list = container.querySelector<HTMLElement>('.astrid-vision-principles')!;
  const header = container.querySelector<HTMLElement>('.astrid-vision-bar')!;
  const bounds = vi.spyOn(list, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, -900, 390, 750));
  const measure = vi.spyOn(list.firstElementChild! as HTMLElement, 'offsetTop', 'get');
  const scroll = (y: number) => {
    vi.stubGlobal('scrollY', y);
    fireEvent.scroll(window);
    act(() => vi.advanceTimersByTime(35));
  };
  try {
    vi.mocked(VisionPrincipleSigil).mockClear();
    scroll(900);
    expect(header).toHaveAttribute('data-condensed');
    expect(VisionPrincipleSigil).not.toHaveBeenCalled();
    expect(bounds).toHaveBeenCalled();
    expect(measure).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('See all gaps'));
    scroll(0);
    expect(header).toHaveAttribute('data-condensed');
    fireEvent.click(screen.getByLabelText('Close details'));
    bounds.mockReturnValue(new DOMRect(0, 100, 390, 750));
    scroll(10);
    expect(header).not.toHaveAttribute('data-condensed');
    expect(measure).toHaveBeenCalled();
  } finally {
    vi.unstubAllGlobals();
  }
});

it('keeps tap and scroll playback independent without rendering other cards', () => {
  const content = visionFixture();
  vi.mocked(usePublicVisionContent).mockReturnValue({ content, error: false, retry: vi.fn() });
  const environment = { visible: true, reducedMotion: false, phone: true };
  const host = vi.fn();
  const { container, rerender } = render(<PublicAstridVision environment={environment} planetHostRef={host} />);
  const list = container.querySelector<HTMLElement>('.astrid-vision-principles')!;
  const cards = [...list.children] as HTMLElement[];
  for (const [i, card] of cards.entries()) {
    vi.spyOn(card, 'offsetTop', 'get').mockReturnValue(Math.floor(i / 2) * 400);
    vi.spyOn(card, 'offsetHeight', 'get').mockReturnValue(390);
  }
  vi.spyOn(list, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 100, 390, 790));
  vi.mocked(VisionPrincipleSigil).mockClear();
  fireEvent.scroll(window);
  act(() => vi.advanceTimersByTime(35));
  expect(cards[0]).toHaveAttribute('data-play', 'true');
  fireEvent.click(cards[1]);
  expect(cards[1]).toHaveAttribute('data-play', 'true');
  act(() => vi.advanceTimersByTime(3000));
  expect(cards[0]).toHaveAttribute('data-play', 'true');
  expect(cards[1]).not.toHaveAttribute('data-play');
  fireEvent.click(cards[0]);
  act(() => vi.advanceTimersByTime(3000));
  expect(cards[0]).toHaveAttribute('data-play', 'true');
  expect(VisionPrincipleSigil).not.toHaveBeenCalled();
  rerender(<PublicAstridVision environment={{ ...environment, reducedMotion: true }} planetHostRef={host} />);
  expect(list.querySelector('[data-play]')).toBeNull();
});

it('moves the phone sigil without repainting every card and ignores late observations after hiding', () => {
  const content = visionFixture();
  vi.mocked(usePublicVisionContent).mockReturnValue({ content, error: false, retry: vi.fn() });
  const callbacks = new Map<Element, () => void>();
  const Observer = window.IntersectionObserver;
  window.IntersectionObserver = class extends Observer {
    constructor(private callback: IntersectionObserverCallback) { super(callback); }
    observe(target: Element) { callbacks.set(target, () => this.callback([], this)); }
  };
  try {
    const environment = { visible: true, reducedMotion: false, phone: true };
    const host = vi.fn();
    const { container, rerender } = render(<PublicAstridVision environment={environment} planetHostRef={host} />);
    const cards = [...container.querySelectorAll('[data-principle]')];
    const notify = callbacks.get(cards[0])!;
    let active = 0;
    cards.forEach((card, i) => vi.spyOn(card, 'getBoundingClientRect').mockImplementation(() =>
      new DOMRect(0, i === active ? window.innerHeight / 2 - 50 : 0, 100, 100)));
    vi.mocked(VisionPrincipleSigil).mockClear();
    act(notify);
    expect(cards[0]).toHaveAttribute('data-sigil-active', 'true');
    active = 1;
    act(notify);
    expect(cards[0]).not.toHaveAttribute('data-sigil-active');
    expect(cards[1]).toHaveAttribute('data-sigil-active', 'true');
    expect(VisionPrincipleSigil).not.toHaveBeenCalled();
    rerender(<PublicAstridVision environment={{ ...environment, visible: false }} planetHostRef={host} />);
    active = 2;
    act(notify);
    expect(container.querySelector('[data-sigil-active]')).toBeNull();
  } finally {
    window.IntersectionObserver = Observer;
  }
});

it('keeps the disclosure targets and mounts only the expanded gap’s Markdown and current projects', async () => {
  const { container } = openCatalog('gaps');
  const button = screen.getByRole('button', { name: /Finish ambitious work/ });
  const body = document.getElementById(button.getAttribute('aria-controls')!)!;
  expect(body).toHaveAttribute('hidden');
  expect(container.querySelectorAll('.astrid-vision-part-body > *')).toHaveLength(0);
  await act(async () => { fireEvent.click(button); await vi.dynamicImportSettled(); });
  expect(button).toHaveAttribute('aria-expanded', 'true');
  expect(body.querySelector('strong')).toHaveTextContent('complete');
  expect(body.querySelectorAll('.astrid-vision-gap-plans a')).toHaveLength(2);
  expect(container.querySelectorAll('.astrid-vision-part-body .astrid-vision-markdown')).toHaveLength(3);
  fireEvent.click(button);
  expect(body).toBeEmptyDOMElement();
  fireEvent.click(button);
  expect(document.getElementById(button.getAttribute('aria-controls')!)).toBe(body);
  expect(body.querySelector('.astrid-vision-source-link')).toHaveAttribute('href', visionFixture().gaps[0].githubUrl);
});

it('sizes all goals in one batch, reuses unchanged Markdown and disconnects on filtering and close', () => {
  const { container, rerender } = openCatalog('projects');
  const goals = [...container.querySelectorAll<HTMLElement>('.astrid-vision-project-goal')];
  const bodies = goals.map(goal => goal.firstElementChild!);
  const observer = observers.find(item => item.targets.has(bodies[0]))!;
  expect([...observer.targets]).toEqual(bodies);
  vi.mocked(ReactMarkdown).mockClear();
  for (const goal of goals) goal.style.cssText = 'line-height:20px; --goal-lines:5';
  const styles = vi.spyOn(window, 'getComputedStyle');
  observer.resize([100, 120, 40]);
  expect(styles).toHaveBeenCalledTimes(1);
  expect(goals.map(goal => goal.hasAttribute('data-clamped'))).toEqual([false, true, false]);
  for (const goal of goals) goal.style.setProperty('--goal-lines', '1');
  rerender(<PublicAstridVision environment={{ visible: true, reducedMotion: true, phone: true }} planetHostRef={vi.fn()} />);
  expect(observer.targets.size).toBe(0);
  const phone = observers.find(item => item.targets.has(bodies[0]))!;
  expect([...phone.targets]).toEqual(bodies);
  phone.resize([100, 120, 40]);
  expect(goals.map(goal => goal.hasAttribute('data-clamped'))).toEqual([true, true, true]);
  phone.resize([100, 20, 40]);
  expect(goals.map(goal => goal.hasAttribute('data-clamped'))).toEqual([true, false, true]);
  fireEvent.change(screen.getByLabelText('Filter projects by status'), { target: { value: 'current' } });
  expect(phone.targets.size).toBe(0);
  const current = observers.find(item => item.targets.has(bodies[0]))!;
  expect([...current.targets]).toEqual(bodies.slice(0, 2));
  expect(ReactMarkdown).not.toHaveBeenCalled();
  fireEvent.click(screen.getByLabelText('Close details'));
  expect(current.targets.size).toBe(0);
});

it('measures after the native dialog opens when ResizeObserver is unavailable', () => {
  window.ResizeObserver = undefined as unknown as typeof ResizeObserver;
  const { container } = openCatalog('projects');
  const goal = container.querySelector<HTMLElement>('.astrid-vision-project-goal')!;
  goal.style.cssText = 'line-height:20px; --goal-lines:1';
  const bounds = vi.spyOn(goal.firstElementChild!, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 200, 40));
  act(() => vi.advanceTimersByTime(20));
  expect(goal).toHaveAttribute('data-clamped');
  bounds.mockReturnValue(new DOMRect(0, 0, 200, 20));
  fireEvent.resize(window);
  expect(goal).not.toHaveAttribute('data-clamped');
});

it('only tracks pointer motion on the page while a roadmap card is open', () => {
  const { roadmap, projects } = roadmapVisionFixture();
  const add = vi.spyOn(window, 'addEventListener');
  const remove = vi.spyOn(window, 'removeEventListener');
  const { container } = render(<VisionRoadmap milestones={roadmap!} projects={projects} />);
  const moves = () => add.mock.calls.filter(([name]) => name === 'pointermove');
  expect(moves()).toHaveLength(0);
  fireEvent.click(container.querySelector('.astrid-roadmap-milestone')!);
  expect(moves()).toHaveLength(1);
  expect(screen.getByLabelText('Roadmap details')).toBeInTheDocument();
  fireEvent.scroll(window);
  expect(screen.queryByLabelText('Roadmap details')).not.toBeInTheDocument();
  expect(remove).toHaveBeenCalledWith('pointermove', moves()[0][1]);
});

it('syncs the roadmap slider in both directions without rendering the milestones on each scroll', () => {
  const { roadmap, projects } = roadmapVisionFixture();
  const { container, rerender } = render(<VisionRoadmap milestones={roadmap!} projects={projects} />);
  const track = container.querySelector<HTMLElement>('.astrid-roadmap-scroll')!;
  Object.defineProperties(track, { clientWidth: { value: 800 }, scrollWidth: { value: 1000 } });
  fireEvent.resize(window);
  const slider = screen.getByRole('slider', { name: 'Scroll roadmap horizontally' });
  expect(slider).toHaveAttribute('max', '200');
  expect(slider.style.getPropertyValue('--scroll-thumb')).toBe('80%');
  vi.mocked(VisionRoadmapSigil).mockClear();
  track.scrollLeft = 64;
  fireEvent.scroll(track);
  expect(slider).toHaveValue('64');
  fireEvent.change(slider, { target: { value: '170' } });
  expect(track.scrollLeft).toBe(170);
  fireEvent.scroll(track);
  expect(VisionRoadmapSigil).not.toHaveBeenCalled();
  rerender(<VisionRoadmap milestones={roadmap!} projects={projects} visible={false} />);
  track.scrollLeft = 0;
  fireEvent.scroll(track);
  expect(slider).toHaveValue('170');
  rerender(<VisionRoadmap milestones={roadmap!} projects={projects} />);
  expect(slider).toHaveValue('0');
});
