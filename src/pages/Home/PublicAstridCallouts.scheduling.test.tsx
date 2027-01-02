// @vitest-environment jsdom
import { useRef } from 'react';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PublicAstridCallouts } from './PublicAstridCallouts';
import { JourneyContext } from './journey/JourneyContext';
import { followPhoneLabel } from './publicAstridPhoneConnector';
import {
  CALLOUT_VACUUM_EXTEND_MS,
  CALLOUT_VACUUM_CANONICALIZE_MS,
  CALLOUT_VACUUM_PHONE_RETRACT_MS,
  CALLOUT_VACUUM_PHONE_EXTEND_MS,
  CALLOUT_VACUUM_POST_CONNECT_SETTLE_MS,
  CALLOUT_VACUUM_RECONNECT_STAGGER_MS,
  CALLOUT_VACUUM_RETRACT_MS,
  CALLOUT_VACUUM_RESIDUAL_RATIO,
  CALLOUT_VACUUM_SETTLE_MS,
} from './PublicAstridCalloutLayout';
import { usePublicAstridPlayerHeight } from './usePublicAstridPlayerHeight';

let frames: Map<number, FrameRequestCallback>;
let sequence: number;
let events: string[];
let resizeObservers: Array<{ callback: ResizeObserverCallback; targets: Set<Element>; disconnect(): void }>;
let mutationCallbacks: MutationCallback[];
let phone: boolean;
const originalResizeObserver = window.ResizeObserver;
const originalMutationObserver = window.MutationObserver;

function Stage({ active = true, beforeReveal = false, audience = 'app', reducedMotion = false, chatContent = true, chatAvailable = true, inspectorHidden = false }: { active?: boolean; beforeReveal?: boolean; audience?: 'app' | 'agent'; reducedMotion?: boolean; chatContent?: boolean; chatAvailable?: boolean; inspectorHidden?: boolean }) {
  const stage = useRef<HTMLDivElement>(null);
  usePublicAstridPlayerHeight(stage, active && beforeReveal);
  return <div ref={stage} data-testid="stage">
    <div className="astrid-editor-tilt"><div className="astrid-editor-surfaces">
      <div className="astrid-player-surface astrid-surface" />
      <div className="astrid-timeline-surface astrid-surface" />
      {chatAvailable && <div className="astrid-chat-surface astrid-surface">
        {chatContent && <>
        <div data-opening="true">
          <div className="j-prompt" />
          <div className="j-bubble" />
          <div className="astrid-example-result" />
        </div>
        </>}
      </div>}
      <div className="astrid-inspector-surface" data-test-inspector hidden={inspectorHidden}>
        <p>Select a clip to edit timing, position, audio, text, or effects.</p>
      </div>
    </div></div>
    <div className="astrid-preview-transport-outlet" />
    <button data-astrid-agent-launcher />
    {!beforeReveal && <PublicAstridCallouts stageRef={stage} audience={audience} reducedMotion={reducedMotion} active={active} />}
  </div>;
}
function paint() {
  const pending = [...frames.values()];
  frames.clear();
  act(() => pending.forEach((callback) => callback(performance.now())));
}
function settle() {
  for (let count = 0; frames.size && count < 200; count += 1) paint();
  expect(frames.size).toBe(0);
}

beforeEach(() => {
  frames = new Map(); sequence = 0; events = []; resizeObservers = []; mutationCallbacks = []; phone = false;
  class TestResizeObserver {
    readonly targets = new Set<Element>();
    constructor(readonly callback: ResizeObserverCallback) { resizeObservers.push(this); }
    observe(target: Element) { this.targets.add(target); }
    unobserve(target: Element) { this.targets.delete(target); }
    disconnect() { this.targets.clear(); }
  }
  class TestMutationObserver {
    constructor(callback: MutationCallback) { mutationCallbacks.push(callback); }
    observe() {} disconnect() {}
  }
  // The shared jsdom setup installs these as writable, non-configurable window
  // properties, so assignment is the reversible override here.
  window.ResizeObserver = TestResizeObserver as unknown as typeof ResizeObserver;
  window.MutationObserver = TestMutationObserver as unknown as typeof MutationObserver;
  vi.spyOn(window, 'requestAnimationFrame').mockImplementation((callback) => { frames.set(++sequence, callback); return sequence; });
  vi.spyOn(window, 'cancelAnimationFrame').mockImplementation((id) => { frames.delete(id); });
  vi.spyOn(window, 'matchMedia').mockImplementation((media) => ({
    get matches() { return media.includes('640') && phone; }, media,
    addEventListener: vi.fn(), removeEventListener: vi.fn(),
  } as unknown as MediaQueryList));
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
    events.push('read');
    if (this.dataset.testid === 'stage' || this.classList.contains('astrid-callouts')) return new DOMRect(0, 0, 500, 500);
    if (this.closest('[data-test-inspector][hidden]')) return new DOMRect(0, 0, 0, 0);
    if (this.closest('[data-test-hidden-tablist]')) return new DOMRect(0, 0, 0, 0);
    return new DOMRect(100, 100, 100, 80);
  });
  for (const name of ['clientWidth', 'clientLeft', 'clientTop', 'offsetWidth'] as const) {
    vi.spyOn(HTMLElement.prototype, name, 'get').mockImplementation(() => { events.push('read'); return name.endsWith('Width') ? 100 : 0; });
  }
  // jsdom assembles a computed style by calling setProperty on a fresh declaration. That is a read of
  // the document, so those calls are not counted as writes.
  const computedStyle = window.getComputedStyle.bind(window);
  let readingComputedStyle = false;
  vi.spyOn(window, 'getComputedStyle').mockImplementation((...args) => {
    readingComputedStyle = true;
    try { return computedStyle(...args); } finally { readingComputedStyle = false; }
  });
  const styleWrite = CSSStyleDeclaration.prototype.setProperty;
  vi.spyOn(CSSStyleDeclaration.prototype, 'setProperty').mockImplementation(function (this: CSSStyleDeclaration, ...args) { if (!readingComputedStyle) events.push('write'); return styleWrite.apply(this, args); });
  const attributeWrite = Element.prototype.setAttribute;
  vi.spyOn(Element.prototype, 'setAttribute').mockImplementation(function (this: Element, ...args) { events.push('write'); return attributeWrite.apply(this, args); });
});
afterEach(() => {
  cleanup();
  window.ResizeObserver = originalResizeObserver;
  window.MutationObserver = originalMutationObserver;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('bounded stage passes', () => {
  it('retracts every slot when its target is missing, then reconnects when that target arrives', () => {
    phone = true;
    const original = HTMLElement.prototype.animate;
    const animate = vi.fn(() => ({ cancel: vi.fn(), onfinish: null }) as unknown as Animation);
    HTMLElement.prototype.animate = animate;
    let now = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    try {
      const view = render(<Stage chatAvailable={false} />);
      settle();
      const paths = [...view.container.querySelectorAll<SVGPathElement>('.astrid-callout-connectors path')];
      const before = paths.map(path => path.getAttribute('d'));
      view.rerender(<Stage audience="agent" chatAvailable={false} />);
      now = 360;
      paint();
      expect(paths.every(path => path.getAttribute('d')?.startsWith('M'))).toBe(true);
      expect(paths.every((path, index) => path.getAttribute('d') !== before[index])).toBe(true);
      expect(paths.every(path => path.getAttribute('data-connector-target') === 'transition')).toBe(true);
      view.rerender(<Stage audience="agent" chatAvailable />);
      act(() => mutationCallbacks.at(-1)!([], {} as MutationObserver));
      now = 500;
      paint();
      expect(paths.every(path => path.getAttribute('d')?.startsWith('M'))).toBe(true);
      // Let the delayed third slot cross its scheduled gate before draining the
      // loop at a later fixed clock value.
      now = 640;
      paint();
      // The third slot starts 280ms after the first; advance past its natural
      // extension and settle window before draining the RAF loop.
      now = 1600;
      settle();
      expect(paths.map(path => path.getAttribute('data-connector-target'))).toEqual(['community', 'tools', 'workflows']);
      expect([...view.container.querySelectorAll<SVGCircleElement>('.astrid-callout-ping')]
        .every(ping => ping.getAttribute('data-astrid-reconnect-pulse') === 'true')).toBe(true);
    } finally { HTMLElement.prototype.animate = original; }
  });

  it.each([900, 1600])('extends after destination card geometry settles, before content arriving at %sms', (arrivalAt) => {
    phone = true;
    const original = HTMLElement.prototype.animate;
    const animate = vi.fn(() => ({ cancel: vi.fn(), onfinish: null }) as unknown as Animation);
    HTMLElement.prototype.animate = animate;
    let now = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    try {
      const view = render(<Stage chatContent={false} />);
      settle();
      view.rerender(<Stage audience="agent" chatContent={false} />);
      const path = view.container.querySelector('path[data-callout="community"]')!;
      // The destination card geometry is already final in this harness. The connector must
      // still honor its retraction floor before it starts extending, independent of chat content.
      now = 239;
      paint();
      const heldPath = path.getAttribute('d');
      expect(heldPath).toMatch(/^M/);
      now = 360;
      paint();
      now = 460;
      paint();
      expect(path.getAttribute('d')).not.toBe(heldPath);
      expect(view.container.querySelector('.j-prompt')).toBeNull();
      now = arrivalAt;
      paint();
      // On phones the connector that lands on Astrid's reply belongs to the tools chip.
      const replyPath = view.container.querySelector('path[data-callout="tools"]')!;
      const beforeArrival = replyPath.getAttribute('d');
      if (arrivalAt > 1240) {
        now = 2600;
        settle();
        expect(path.getAttribute('data-connector-target')).toBe('community');
      }
      view.rerender(<Stage audience="agent" />);
      const message = view.container.querySelector<HTMLElement>('.j-bubble')!;
      let targetWidth = 40;
      Object.defineProperty(message, 'getBoundingClientRect', { value: () => new DOMRect(130, 120, targetWidth, 30), configurable: true });
      act(() => mutationCallbacks.at(-1)!([], {} as MutationObserver));
      paint();
      expect(replyPath.getAttribute('d')).not.toBe(beforeArrival);
      expect(animate).toHaveBeenCalledTimes(9);
      now = 1700;
      settle();
      const endpoint = view.container.querySelector('.astrid-callout-dot-end[data-callout="tools"]')!;
      // Phones land on the left edge of Astrid's reply, so the endpoint holds while the bubble widens.
      expect(Number(endpoint.getAttribute('cx'))).toBe(130);
      targetWidth = 55;
      act(() => resizeObservers.at(-1)!.callback([], resizeObservers.at(-1)! as unknown as ResizeObserver));
      settle();
      expect(Number(endpoint.getAttribute('cx'))).toBe(130);
      expect(replyPath.getAttribute('data-connector-target')).toBe('tools');
    } finally { HTMLElement.prototype.animate = original; }
  });

  it.each([false, true])('reconnects after retract plus settled card geometry, before card animation finish (phone=%s)', (isPhone) => {
    phone = isPhone;
    const original = HTMLElement.prototype.animate;
    const cancel = vi.fn();
    const animate = vi.fn(() => ({ cancel, onfinish: null }) as unknown as Animation);
    HTMLElement.prototype.animate = animate;
    let now = 1000;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    try {
      const view = render(<Stage />);
      settle();
      const cards = [...view.container.querySelectorAll('article')];
      const paths = [...view.container.querySelectorAll('.astrid-callout-connectors path')];
      const oldPath = paths[0].getAttribute('d');
      view.rerender(<Stage audience="agent" />);
      const stage = view.getByTestId('stage');
      const sample = () => { fireEvent.transitionRun(stage); paint(); };
      expect([...view.container.querySelectorAll('article')]).toEqual(cards);
      expect([...view.container.querySelectorAll('.astrid-callout-connectors path')]).toEqual(paths);
      expect(animate).toHaveBeenCalledTimes(9);
      if (isPhone) {
        expect(animate).toHaveBeenCalledWith(
          [{ translate: '0 80px' }, { translate: '0 0' }],
          expect.objectContaining({ duration: 420 }),
        );
        expect(animate).toHaveBeenCalledWith(
          [{ translate: '0 0' }, { translate: '0 -80px' }],
          expect.objectContaining({ duration: 420, fill: 'forwards' }),
        );
        for (const card of cards) {
          const content = card.querySelector(':scope > .astrid-callout-content')!;
          const link = content.querySelector('.astrid-callout-toggle')!;
          expect(animate.mock.contexts).toContain(link.firstElementChild);
          expect(animate.mock.contexts).not.toContain(link);
          expect(animate.mock.contexts).not.toContain(content.querySelector('button'));
        }
      } else {
        expect(animate).toHaveBeenCalledWith(
          [{ translate: '0 80px' }, { translate: '0 0' }],
          expect.objectContaining({ duration: 560 }),
        );
        expect(animate).toHaveBeenCalledWith(
          [{ translate: '0 0' }, { translate: '0 -80px' }],
          expect.objectContaining({ duration: 560, fill: 'forwards' }),
        );
      }
      expect(view.container.querySelectorAll('article > .astrid-callout-outgoing')).toHaveLength(3);
      sample();
      expect(paths[0].getAttribute('data-connector-target')).toBe('transition');
      // The first draw must preserve the exact synchronously primed curve; its
      // endpoint can retain the old x coordinate when the contraction is vertical.
      expect(paths[0].getAttribute('d')).not.toBe(oldPath);
      const retractUntil = isPhone ? CALLOUT_VACUUM_PHONE_RETRACT_MS : CALLOUT_VACUUM_RETRACT_MS;
      now += 60;
      sample();
      expect(paths[0].getAttribute('d')).not.toBe(oldPath);
      now = 1000 + retractUntil - 1;
      sample();
      const heldPath = paths[0].getAttribute('d');
      expect(heldPath).toMatch(/^M/);
      now += 250;
      sample();
      now += 100;
      sample();
      expect(paths[0].getAttribute('d')).not.toBe(heldPath);
      expect(paths[0].getAttribute('data-connector-target')).toBe('transition');
      expect(view.container.querySelector('[data-layout-moving]')).not.toBeNull();
      now += 1200;
      settle();
      expect(paths[0].getAttribute('data-connector-target')).toBe('community');
      expect([...view.container.querySelectorAll<SVGCircleElement>('.astrid-callout-ping')]
        .every(ping => ping.getAttribute('data-astrid-reconnect-pulse') === 'true')).toBe(true);
      view.rerender(<Stage audience="app" />);
      if (isPhone) {
        expect(animate).toHaveBeenCalledWith(
          [{ translate: '0 -80px' }, { translate: '0 0' }],
          expect.objectContaining({ duration: 420 }),
        );
        expect(animate).toHaveBeenCalledWith(
          [{ translate: '0 0' }, { translate: '0 80px' }],
          expect.objectContaining({ duration: 420, fill: 'forwards' }),
        );
      }
      expect(cancel).toHaveBeenCalledTimes(9);
      expect([...view.container.querySelectorAll<SVGCircleElement>('.astrid-callout-ping')]
        .every(ping => ping.getAttribute('data-astrid-reconnect-pulse') === null)).toBe(true);
      view.rerender(<Stage audience="agent" reducedMotion />);
      expect(cancel).toHaveBeenCalledTimes(18);
      expect(animate).toHaveBeenCalledTimes(18);
      settle();
      expect(view.container.querySelector('[data-layout-moving]')).toBeNull();
      expect(view.container.querySelector('.astrid-callout-outgoing')).toBeNull();
    } finally { HTMLElement.prototype.animate = original; }
  });

  it('reverses the phone conversation in place and releases its motion when leaving Home', () => {
    phone = true;
    const original = HTMLElement.prototype.animate;
    const fold = { cancel: vi.fn(), reverse: vi.fn(), onfinish: null };
    HTMLElement.prototype.animate = function (this: HTMLElement) {
      return (this.classList.contains('astrid-chat-surface') ? fold : { cancel: vi.fn() }) as unknown as Animation;
    };
    try {
      const view = render(<Stage />);
      view.container.classList.add('astrid-public-site');
      settle();
      view.rerender(<Stage audience="agent" />);
      expect(view.container.hasAttribute('data-phone-fold')).toBe(true);
      view.rerender(<Stage audience="app" />);
      expect(fold.reverse).toHaveBeenCalledOnce();
      view.rerender(<Stage audience="app" active={false} />);
      expect(fold.cancel).toHaveBeenCalledOnce();
      expect(view.container.hasAttribute('data-phone-fold')).toBe(false);
    } finally { HTMLElement.prototype.animate = original; }
  });

  it.each(['app', 'agent'] as const)('leaves only the App launcher fold running when entering the journey from %s', (side) => {
    phone = true;
    const original = HTMLElement.prototype.animate;
    let poses: Keyframe[] = [];
    const fold = { cancel: vi.fn(), reverse: vi.fn(), updatePlaybackRate: vi.fn(), onfinish: null as (() => void) | null };
    HTMLElement.prototype.animate = function (this: HTMLElement, keys) {
      if (!this.classList.contains('astrid-chat-surface')) return { cancel: vi.fn() } as unknown as Animation;
      poses = keys as Keyframe[];
      return fold as unknown as Animation;
    };
    try {
      const view = render(<Stage />);
      view.container.classList.add('astrid-public-site');
      view.container.dataset.astridVisualActive = 'true';
      view.container.dataset.journey = '1';
      settle();
      view.rerender(<Stage audience="agent" />);
      expect(poses[0]).toHaveProperty('scale');
      expect(poses[0]).not.toHaveProperty('transform');
      view.container.dataset.audience = side;
      if (side === 'app') view.rerender(<Stage audience="app" />);
      view.container.dataset.journey = '2';
      view.rerender(<Stage audience={side} active={false} />);
      expect(fold.updatePlaybackRate).not.toHaveBeenCalled();
      if (side === 'app') {
        expect(fold.cancel).not.toHaveBeenCalled();
        expect(view.container.hasAttribute('data-phone-fold')).toBe(true);
        fold.onfinish!();
      }
      expect(fold.cancel).toHaveBeenCalledTimes(1);
      expect(view.container.hasAttribute('data-phone-fold')).toBe(false);
    } finally { HTMLElement.prototype.animate = original; }
  });

  it('holds a visible fifth-length residual before Agent extension', () => {
    phone = false;
    const original = HTMLElement.prototype.animate;
    HTMLElement.prototype.animate = vi.fn(() => ({ cancel: vi.fn(), onfinish: null }) as unknown as Animation);
    let now = 1000;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    try {
      const view = render(<Stage />);
      settle();
      view.rerender(<Stage audience="agent" />);
      const start = view.container.querySelector<SVGCircleElement>('.astrid-callout-dot-start')!;
      const end = view.container.querySelector<SVGCircleElement>('.astrid-callout-dot-end')!;
      const distance = () => Math.hypot(
        Number(end.getAttribute('cx')) - Number(start.getAttribute('cx')),
        Number(end.getAttribute('cy')) - Number(start.getAttribute('cy')),
      );
      now = 1000 + CALLOUT_VACUUM_RETRACT_MS - 1;
      paint();
      const residual = distance();
      // In the fixed-clock harness the destination cards are already settled,
      // so slot zero opens exactly at the retract boundary. Sample that gate
      // rather than stepping 250ms into its scheduled extension.
      now += 1;
      paint();
      expect(distance()).toBeCloseTo(residual, 1);
      now = 1000 + CALLOUT_VACUUM_RETRACT_MS + 2 * CALLOUT_VACUUM_RECONNECT_STAGGER_MS + 1;
      paint();
      now += 1200;
      settle();
      const settled = distance();
      expect(residual / settled).toBeCloseTo(CALLOUT_VACUUM_RESIDUAL_RATIO, 1);
    } finally { HTMLElement.prototype.animate = original; }
  });

  it.each([false, true])('uses the natural Agent reattachment duration after the geometry gate (phone=%s)', (isPhone) => {
    phone = isPhone;
    const original = HTMLElement.prototype.animate;
    HTMLElement.prototype.animate = vi.fn(() => ({ cancel: vi.fn(), onfinish: null }) as unknown as Animation);
    let now = 1000;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    try {
      const view = render(<Stage />);
      settle();
      view.rerender(<Stage audience="agent" />);
      const firstCallout = 'community';
      const path = view.container.querySelector(`path[data-callout="${firstCallout}"]`)!;
      const ping = view.container.querySelector<SVGCircleElement>(`circle[data-callout-ping="${firstCallout}"]`)!;
      const retractUntil = isPhone ? CALLOUT_VACUUM_PHONE_RETRACT_MS : CALLOUT_VACUUM_RETRACT_MS;
      const baseDuration = isPhone ? CALLOUT_VACUUM_PHONE_EXTEND_MS : CALLOUT_VACUUM_EXTEND_MS;
      now = 1000 + retractUntil;
      paint();
      expect(path.getAttribute('data-connector-target')).toBe('transition');
      expect(ping.getAttribute('data-astrid-reconnect-pulse')).toBeNull();
      now += baseDuration - 1;
      paint();
      expect(ping.getAttribute('data-astrid-reconnect-pulse')).toBeNull();
      now += CALLOUT_VACUUM_SETTLE_MS + 1;
      paint();
      expect(path.getAttribute('data-connector-target')).toBe(firstCallout);
      expect(ping.getAttribute('data-astrid-reconnect-pulse')).toBe('true');
    } finally { HTMLElement.prototype.animate = original; }
  });

  it.each([false, true])('keeps a finite organic settle after each reconnect (phone=%s)', (isPhone) => {
    phone = isPhone;
    const original = HTMLElement.prototype.animate;
    HTMLElement.prototype.animate = vi.fn(() => ({ cancel: vi.fn(), onfinish: null }) as unknown as Animation);
    let now = 1000;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    try {
      const view = render(<Stage />);
      settle();
      view.rerender(<Stage audience="agent" />);
      const firstCallout = 'community';
      const path = view.container.querySelector<SVGPathElement>(`path[data-callout="${firstCallout}"]`)!;
      const retractUntil = isPhone ? CALLOUT_VACUUM_PHONE_RETRACT_MS : CALLOUT_VACUUM_RETRACT_MS;
      const extendDuration = isPhone ? CALLOUT_VACUUM_PHONE_EXTEND_MS : CALLOUT_VACUUM_EXTEND_MS;
      for (const index of [0, 1, 2]) {
        now = 1000 + retractUntil + index * CALLOUT_VACUUM_RECONNECT_STAGGER_MS + 1;
        paint();
      }
      now = 1000 + retractUntil + extendDuration + 1;
      paint();
      const atExtensionEnd = path.getAttribute('d');
      expect(view.container.querySelector<SVGCircleElement>(`circle[data-callout-ping="${firstCallout}"]`)
        ?.getAttribute('data-astrid-reconnect-pulse')).toBe('true');
      now += CALLOUT_VACUUM_SETTLE_MS + CALLOUT_VACUUM_POST_CONNECT_SETTLE_MS / 2;
      paint();
      const duringSettle = path.getAttribute('d');
      expect(duringSettle).not.toBe(atExtensionEnd);
      now = 1000 + retractUntil + 2 * CALLOUT_VACUUM_RECONNECT_STAGGER_MS
        + extendDuration + CALLOUT_VACUUM_SETTLE_MS + CALLOUT_VACUUM_POST_CONNECT_SETTLE_MS
        + CALLOUT_VACUUM_CANONICALIZE_MS + 1;
      settle();
      const settled = path.getAttribute('d');
      expect(settled).not.toBe(duringSettle);
      expect(path.getAttribute('data-connector-target')).toBe(firstCallout);
    } finally { HTMLElement.prototype.animate = original; }
  });

  it.each([false, true])('canonicalizes controls before clearing the transition (phone=%s)', (isPhone) => {
    phone = isPhone;
    const original = HTMLElement.prototype.animate;
    HTMLElement.prototype.animate = vi.fn(() => ({ cancel: vi.fn(), onfinish: null }) as unknown as Animation);
    let now = 1000;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    try {
      const view = render(<Stage />);
      settle();
      view.rerender(<Stage audience="agent" />);
      const firstCallout = 'community';
      const path = view.container.querySelector<SVGPathElement>(`path[data-callout="${firstCallout}"]`)!;
      const start = view.container.querySelector<SVGCircleElement>(`.astrid-callout-dot-start[data-callout="${firstCallout}"]`)!;
      const end = view.container.querySelector<SVGCircleElement>(`.astrid-callout-dot-end[data-callout="${firstCallout}"]`)!;
      const retractUntil = isPhone ? CALLOUT_VACUUM_PHONE_RETRACT_MS : CALLOUT_VACUUM_RETRACT_MS;
      const extendDuration = isPhone ? CALLOUT_VACUUM_PHONE_EXTEND_MS : CALLOUT_VACUUM_EXTEND_MS;
      const postSettleAt = 1000 + retractUntil + extendDuration + CALLOUT_VACUUM_SETTLE_MS + CALLOUT_VACUUM_POST_CONNECT_SETTLE_MS;
      // Establish every slot's extension clock before sampling the terminal
      // phase; otherwise a deliberately late test frame would redefine a
      // staggered extension start instead of exercising canonicalization.
      for (const index of [0, 1, 2]) {
        now = 1000 + retractUntil + index * CALLOUT_VACUUM_RECONNECT_STAGGER_MS + 1;
        paint();
      }
      now = postSettleAt - 1;
      paint();
      const beforeCanonicalization = path.getAttribute('d');
      now = postSettleAt + CALLOUT_VACUUM_CANONICALIZE_MS / 2;
      paint();
      expect(path.getAttribute('d')).not.toBe(beforeCanonicalization);
      now = postSettleAt + CALLOUT_VACUUM_CANONICALIZE_MS + 1;
      paint();
      const canonical = path.getAttribute('d');
      const numbers = (canonical?.match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number);
      expect(numbers).toHaveLength(8);
      expect(numbers[0]).toBe(Number(start.getAttribute('cx')));
      expect(numbers[1]).toBe(Number(start.getAttribute('cy')));
      expect(numbers[6]).toBe(Number(end.getAttribute('cx')));
      expect(numbers[7]).toBe(Number(end.getAttribute('cy')));
      now += 1;
      paint();
      expect(path.getAttribute('d')).toBe(canonical);

      now = 1000 + retractUntil + 2 * CALLOUT_VACUUM_RECONNECT_STAGGER_MS
        + extendDuration + CALLOUT_VACUUM_SETTLE_MS + CALLOUT_VACUUM_POST_CONNECT_SETTLE_MS
        + CALLOUT_VACUUM_CANONICALIZE_MS + 1;
      settle();
      const settled = path.getAttribute('d');
      expect(frames.size).toBe(0);
      paint();
      expect(path.getAttribute('d')).toBe(settled);
    } finally { HTMLElement.prototype.animate = original; }
  });

  it.each([
    [false, 'agent', ['community', 'tools', 'workflows']],
    [true, 'agent', ['community', 'workflows', 'tools']],
    [false, 'app', ['models', 'effects', 'timeline']],
    [true, 'app', ['effects', 'timeline', 'models']],
  ] as const)('staggers reconnect pulses in the %s %s introduction order', (isPhone, audience, order) => {
    phone = isPhone;
    const original = HTMLElement.prototype.animate;
    HTMLElement.prototype.animate = vi.fn(() => ({ cancel: vi.fn(), onfinish: null }) as unknown as Animation);
    let now = 1000;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    try {
      const source = audience === 'agent' ? 'app' : 'agent';
      const view = render(<Stage audience={source} />);
      settle();
      view.rerender(<Stage audience={audience} />);
      const retractUntil = isPhone ? CALLOUT_VACUUM_PHONE_RETRACT_MS : CALLOUT_VACUUM_RETRACT_MS;
      const extendDuration = isPhone ? CALLOUT_VACUUM_PHONE_EXTEND_MS : CALLOUT_VACUUM_EXTEND_MS;
      // Paint each scheduled start first. This mirrors the live RAF clock and
      // ensures a paused frame cannot make all slots begin at the same timestamp.
      for (const index of order.keys()) {
        now = 1000 + retractUntil + index * CALLOUT_VACUUM_RECONNECT_STAGGER_MS + 1;
        paint();
      }
      for (const [index, id] of order.entries()) {
        now = 1000 + retractUntil + index * CALLOUT_VACUUM_RECONNECT_STAGGER_MS + extendDuration + 1;
        paint();
        const pulses = order.map(callout => view.container
          .querySelector<SVGCircleElement>(`circle[data-callout-ping="${callout}"]`)
          ?.getAttribute('data-astrid-reconnect-pulse') === 'true');
        expect(pulses.slice(0, index + 1).every(Boolean)).toBe(true);
        expect(pulses.slice(index + 1).every(pulsed => !pulsed)).toBe(true);
        expect(view.container.querySelector(`path[data-callout="${id}"]`)
          ?.getAttribute('data-connector-target')).toBe('transition');
      }
    } finally { HTMLElement.prototype.animate = original; }
  });

  it('has every App-to-Agent connector visibly retracted at the 320ms checkpoint', () => {
    phone = false;
    const original = HTMLElement.prototype.animate;
    HTMLElement.prototype.animate = vi.fn(() => ({ cancel: vi.fn(), onfinish: null }) as unknown as Animation);
    let now = 1000;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    try {
      const view = render(<Stage />);
      settle();
      const paths = [...view.container.querySelectorAll<SVGPathElement>('.astrid-callout-connectors path')];
      const before = paths.map(path => path.getAttribute('d'));
      view.rerender(<Stage audience="agent" />);
      now = 1320;
      paint();
      expect(paths.every(path => path.getAttribute('data-connector-target') === 'transition')).toBe(true);
      expect(paths.every((path, index) => path.getAttribute('d') !== before[index])).toBe(true);
    } finally { HTMLElement.prototype.animate = original; }
  });

  it.each([
    [false, 'app', ['models', 'effects', 'timeline']],
    [false, 'agent', ['community', 'tools', 'workflows']],
    [true, 'app', ['effects', 'timeline', 'models']],
    [true, 'agent', ['community', 'workflows', 'tools']],
  ] as const)('leaves a beat between complete notes (phone=%s, audience=%s)', (isPhone, audience, order) => {
    phone = isPhone;
    const view = render(<Stage audience={audience} />);
    const milliseconds = (element: HTMLElement, name: string) => parseFloat(element.style.getPropertyValue(`--astrid-${name}`));
    const cards = [...view.container.querySelectorAll<HTMLElement>('article.astrid-callout')];
    if (phone) cards.sort((a, b) => milliseconds(a, 'callout-start') - milliseconds(b, 'callout-start'));
    expect(cards.map(card => card.dataset.callout)).toEqual(order);
    expect(milliseconds(cards[0], 'callout-start')).toBe(270);
    expect(milliseconds(cards[2], 'endpoint-start')).toBe(3202.5);
    for (const [index, card] of cards.entries()) {
      const group = view.container.querySelector<SVGElement>(`g:has(path[data-callout="${card.dataset.callout}"])`)!;
      expect(group.getAttribute('style')).toBe(card.getAttribute('style'));
      const start = milliseconds(card, 'callout-start');
      const lineStart = milliseconds(card, 'connector-start');
      const endStart = milliseconds(card, 'endpoint-start');
      expect(milliseconds(card, 'card-duration')).toBe(isPhone ? 540 : 810);
      expect(milliseconds(card, 'connector-duration')).toBe(450);
      expect(lineStart - start).toBe(442.5);
      expect(endStart).toBe(lineStart + milliseconds(card, 'connector-duration'));
      if (cards[index + 1]) {
        const next = milliseconds(cards[index + 1], 'callout-start');
        expect(next - start).toBe(1020);
        expect(next - endStart).toBeGreaterThanOrEqual(80);
      }
    }
  });

  it.each([false, true])('connects to the centre of the empty Inspector card when visible (phone: %s)', (isPhone) => {
    phone = isPhone;
    const view = render(<Stage inspectorHidden />);
    settle();
    const path = view.container.querySelector<SVGPathElement>('path[data-callout="effects"]')!;
    const inspectorCard = view.container.querySelector<HTMLElement>('.astrid-inspector-surface')!;
    expect(path.getAttribute('data-connector-target')).toBeNull();
    expect(resizeObservers.some(observer => observer.targets.has(inspectorCard))).toBe(true);

    view.rerender(<Stage />);
    act(() => resizeObservers
      .filter(observer => observer.targets.has(inspectorCard))
      .forEach(observer => observer.callback([{ target: inspectorCard, contentRect: new DOMRect(100, 100, 100, 80) } as ResizeObserverEntry], observer as unknown as ResizeObserver)));
    expect(frames.size).toBeGreaterThan(0);
    paint();

    expect(path.getAttribute('data-connector-target')).toBe('effects');
    settle();
    const endpoint = view.container.querySelector('.astrid-callout-dot-end[data-callout="effects"]')!;
    // With no clip selected there is no Effects tab for the phone connector, so it uses the card too.
    expect(Number(endpoint.getAttribute('cx'))).toBe(150);
    expect(Number(endpoint.getAttribute('cy'))).toBe(140);
    expect(frames.size).toBe(0);
  });

  it('carries only the visible notes and drawn wire into an early swipe', () => {
    const view = render(<Stage />);
    const root = view.getByTestId('stage');
    root.dataset.astridDirectEntry = 'app';
    const card = root.querySelector<HTMLElement>('article[data-callout="models"]')!;
    const wire = root.querySelector<SVGPathElement>('path[data-callout="timeline"]')!;
    card.style.opacity = '0';
    wire.style.strokeDashoffset = '0.6';
    view.rerender(<Stage active={false} />);
    expect(card.style.getPropertyValue('--j-note-ink')).toBe('0');
    expect(wire.parentElement!.style.getPropertyValue('--j-note-dash')).toBe('0.6');
    delete root.dataset.astridDirectEntry;
    card.style.removeProperty('opacity');
    wire.style.removeProperty('stroke-dashoffset');
    view.rerender(<Stage />);
    settle();
    view.rerender(<Stage active={false} />);
    expect(card.style.getPropertyValue('--j-note-ink')).toBe('');
    expect(wire.parentElement!.style.getPropertyValue('--j-note-dash')).toBe('');
  });

  it.each([false, true])('carries the retreating tip with its card and resumes from that length (phone=%s)', (isPhone) => {
    phone = isPhone;
    const view = render(<Stage />);
    settle();
    const card = view.container.querySelector<HTMLElement>('article[data-callout="timeline"]')!;
    const stage = view.getByTestId('stage');
    stage.dataset.journeyFrom = '1';
    stage.dataset.journey = '2';
    for (const path of stage.querySelectorAll<SVGPathElement>('.astrid-callout-connectors path')) {
      path.style.strokeDashoffset = '0';
      Object.assign(path, {
        getTotalLength: () => 100,
        getPointAtLength: (length: number) => ({ x: length, y: 30 }),
        getAnimations: () => [{ playState: 'running' }],
      });
    }
    const path = stage.querySelector<SVGPathElement>('path[data-callout="timeline"]')!;
    const wire = path.parentElement!;
    const hinge = phone ? '93.0px 80.0px' : '0.0px 40.0px';
    view.rerender(<Stage active={false} />);
    expect(card.style.getPropertyValue('--j-note-pin')).toBe(hinge);
    path.style.strokeDashoffset = '0.6';
    Object.defineProperty(card, 'getBoundingClientRect', { configurable: true, value: () => new DOMRect(124, 120, 100, 80) });
    paint();
    expect(wire.style.translate).toBe('24px 20px');
    expect(wire.querySelector('.astrid-callout-dot-end')!.getAttribute('cx')).toBe('40');
    stage.dataset.journey = '1';
    Object.defineProperty(card, 'getBoundingClientRect', { value: () => new DOMRect(124, 120, 45, 36) });
    view.rerender(<Stage />);
    expect(wire.style.translate).toBe('');
    expect(wire.style.getPropertyValue('--j-replug-start')).toBe('0.6');
    path.style.removeProperty('stroke-dashoffset');
    settle();
    view.rerender(<Stage active={false} />);
    expect(card.style.getPropertyValue('--j-note-pin')).toBe(hinge);
  });

  it('keeps stable target observations across bursts of changes inside the editor', () => {
    const view = render(<Stage />);
    settle();
    const stage = view.getByTestId('stage');
    const observer = resizeObservers.find(item => item.targets.has(stage))!;
    const disconnect = vi.spyOn(observer, 'disconnect');
    const find = vi.spyOn(stage, 'querySelectorAll');
    const mutation = mutationCallbacks.at(-1)!;
    act(() => {
      for (let n = 0; n < 8; n++) mutation([], {} as MutationObserver);
    });
    expect(find).not.toHaveBeenCalled();
    settle();
    expect(observer.targets.has(stage)).toBe(true);
    expect(disconnect).not.toHaveBeenCalled();
    view.unmount();
    expect(disconnect).toHaveBeenCalledOnce();
  });

  it('reads all callout/stage boxes before writes and stops after stable scroll/resize bursts', () => {
    const view = render(<Stage />);
    events = [];
    paint();
    // The first layout pass now paints synchronously in the layout effect so the
    // committed audience cannot expose a stale connector for one frame. A queued
    // follow-up may therefore be read-only; when it writes, reads still come first.
    const firstWrite = events.indexOf('write');
    expect(firstWrite === -1 || events.lastIndexOf('read') < firstWrite).toBe(true);
    settle();
    const stage = view.getByTestId('stage');
    expect(stage.style.getPropertyValue('--astrid-player-height')).toBe('39.375px');
    expect(stage.querySelector('.astrid-callout-connectors path')!.getAttribute('d')).toMatch(/^M/);
    events = [];
    fireEvent.scroll(stage);
    fireEvent.scroll(window);
    fireEvent.resize(window);
    expect(frames.size).toBe(1);
    paint();
    expect(events).toContain('read');
    expect(events).not.toContain('write');
    expect(frames.size).toBe(0);
  });

  it.each([true, false])('parks after the browser rounds rider positions and normalizes tilt (phone=%s)', (isPhone) => {
    phone = isPhone;
    const view = render(<Stage active={false} />);
    const stage = view.getByTestId('stage');
    const player = stage.querySelector<HTMLElement>('.astrid-player-surface')!;
    const rider = stage.querySelector<HTMLElement>('.astrid-preview-transport-outlet')!;
    const tilt = stage.querySelector<HTMLElement>('.astrid-editor-tilt')!;
    let left = 25.46875;
    player.getBoundingClientRect = () => new DOMRect(left, 100, 100, 80);
    // Native CSS declarations serialize differently across browsers. jsdom
    // normally echoes the authored strings and misses an endless redraw.
    const write = rider.style.setProperty.bind(rider.style);
    rider.style.setProperty = vi.fn<CSSStyleDeclaration['setProperty']>((name, value) => {
      write(name, name === 'left' && value ? parseFloat(value).toFixed(4) + 'px' : value);
    });
    const rotate = tilt.style.setProperty.bind(tilt.style);
    tilt.style.setProperty = vi.fn<CSSStyleDeclaration['setProperty']>((name, value) => {
      rotate(name, value?.replaceAll('0.000deg', '0deg') ?? '');
    });
    view.rerender(<Stage />);
    paint();
    expect(rider.style.left).toBe('35.4688px');
    expect(frames.size).toBe(0);
    expect(rider.style.setProperty).toHaveBeenCalledTimes(4);
    expect(tilt.style.setProperty).toHaveBeenCalledTimes(isPhone ? 0 : 1);
    left += 10;
    fireEvent.resize(window);
    paint();
    expect(rider.style.left).toBe('45.4688px');
    expect(frames.size).toBe(1);
    paint();
    expect(frames.size).toBe(0);
    expect(rider.style.setProperty).toHaveBeenCalledTimes(5);
    // Restore a detached or externally cleared inline value on invalidation.
    rider.style.removeProperty('left');
    fireEvent.resize(window);
    settle();
    expect(rider.style.left).toBe('45.4688px');
  });

  it('carries the pointer pose through a switch and advances by time between paints', () => {
    let now = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    const view = render(<Stage />);
    settle();
    const stage = view.getByTestId('stage');
    const pose = () => stage.querySelector<HTMLElement>('.astrid-editor-tilt')!.style.transform;
    const pointer = new MouseEvent('pointermove', { bubbles: true, clientX: 400, clientY: 350 });
    Object.defineProperty(pointer, 'pointerType', { value: 'mouse' });
    fireEvent(stage, pointer);
    paint();
    expect(pose()).toContain('rotateX(-0.160deg)');
    const first = pose();
    view.rerender(<Stage audience="agent" />);
    expect(pose()).toBe(first);
    now = 100;
    paint();
    // A single late paint covers six 60 Hz intervals. At 120 Hz the
    // next pair of samples covers one more interval between them.
    const expected = (ticks: number) => 'rotateX(' + (-1.6 * (1 - 0.9 ** ticks)).toFixed(3) + 'deg)';
    expect(pose()).toContain(expected(7));
    now += 1000 / 120;
    paint();
    expect(pose()).toContain(expected(7.5));
    now += 1000 / 120;
    paint();
    expect(pose()).toContain(expected(8));
    view.rerender(<Stage reducedMotion />);
    expect(pose()).toBe('');
  });

  it('follows pointer easing then stops, and rejects retained-page frames/observer callbacks', () => {
    let now = 0;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    const view = render(<Stage />);
    settle();
    const stage = view.getByTestId('stage');
    const pointer = new MouseEvent('pointermove', { bubbles: true, clientX: 400, clientY: 350 });
    Object.defineProperty(pointer, 'pointerType', { value: 'mouse' });
    fireEvent(stage, pointer);
    expect(frames.size).toBe(1);
    events = [];
    paint();
    expect(events.lastIndexOf('read')).toBeLessThan(events.indexOf('write'));
    now = 1200;
    settle();
    expect(stage.querySelector<HTMLElement>('.astrid-editor-tilt')!.style.transform).toContain('rotateX(-1.600deg)');
    fireEvent.resize(window);
    const stale = [...frames.values()];
    const staleResize = resizeObservers[0]!.callback;
    const staleMutation = mutationCallbacks[0];
    view.rerender(<Stage active={false} />);
    events = [];
    act(() => { stale.forEach((callback) => callback(performance.now())); staleResize([], {} as ResizeObserver); staleMutation([], {} as MutationObserver); });
    fireEvent.resize(window);
    fireEvent.scroll(window);
    expect(events).toEqual([]);
    expect(frames.size).toBe(0);
  });

  it('coalesces pre-reveal player sizing, handles the phone breakpoint, and rejects stale callbacks', () => {
    const view = render(<Stage beforeReveal />);
    events = [];
    fireEvent.resize(window);
    fireEvent.resize(window);
    expect(frames.size).toBe(1);
    paint();
    expect(events.lastIndexOf('read')).toBeLessThan(events.indexOf('write'));
    expect(frames.size).toBe(0);
    phone = true;
    fireEvent.resize(window);
    paint();
    expect(view.getByTestId('stage').style.getPropertyValue('--astrid-player-height')).toBe('');
    fireEvent.resize(window);
    const stale = [...frames.values()];
    const observer = resizeObservers[0]!.callback;
    view.unmount();
    events = [];
    act(() => { stale.forEach((callback) => callback(performance.now())); observer([], {} as ResizeObserver); });
    expect(events).toEqual([]);
    expect(frames.size).toBe(0);
  });
});

it.each([false, true])('links each audience preview to its own example (phone=%s)', (isPhone) => {
  phone = isPhone;
  const goToChapter = vi.fn();
  const renderStage = (audience: 'app' | 'agent') => (
    <JourneyContext.Provider value={{ section: 1, step: 0, paused: false, reduced: true, goToChapter }}>
      <Stage audience={audience} reducedMotion />
    </JourneyContext.Provider>
  );
  const view = render(renderStage('app'));
  const destinations = { effects: '#extend', models: '#generate', timeline: '#edit', community: '#extend', tools: '#generate', workflows: '#edit' };
  for (const audience of ['app', 'agent'] as const) {
    view.rerender(renderStage(audience));
    const cards = view.container.querySelectorAll<HTMLElement>('.astrid-callouts article');
    expect(cards).toHaveLength(3);
    for (const card of cards) {
      const link = card.querySelector<HTMLAnchorElement>('.astrid-callout-link')!;
      const href = destinations[card.dataset.callout as keyof typeof destinations];
      const chapter = 2 + ['#generate', '#edit', '#extend'].indexOf(href);
      if (phone) {
        const toggle = card.querySelector('button')!;
        expect(toggle).toHaveAttribute('aria-expanded', 'false');
        expect(card.querySelector('.astrid-callout-heading a')).toBeNull();
        expect(link.parentElement?.tagName).toBe('P');
        expect(link.textContent).toBe(card.querySelector('p')?.textContent);
        expect(link.closest('.astrid-callout-body')).toHaveAttribute('inert');
        fireEvent.click(toggle);
        expect(toggle).toHaveAttribute('aria-expanded', 'true');
        expect(link.closest('.astrid-callout-body')).not.toHaveAttribute('inert');
      }
      expect(link).toHaveAttribute('href', href);
      expect(link).toHaveAccessibleName(/, go to (Unlock Open Models|Create with agents|Customize everything)$/);
      expect(link.querySelector('svg, .astrid-callout-destination')).toBeNull();
      expect(card.querySelectorAll('.astrid-callout-preview')).toHaveLength(1);
      if (card.dataset.callout === 'timeline') {
        expect(card.querySelector('h2')).toHaveTextContent('Agentic editing');
        const shots = card.querySelectorAll<HTMLImageElement>('.astrid-edit-clips img[alt=""]');
        expect(new Set([...shots].map(shot => shot.src)).size).toBe(4);
        expect(card.querySelectorAll('.astrid-edit-clips img + .astrid-edit-pointer')).toHaveLength(2);
      }
      if (card.dataset.callout === 'community') {
        expect(card.querySelectorAll('.astrid-beat-pin')).toHaveLength(3);
        const deliveries = card.querySelectorAll('.astrid-beat-delivery');
        expect(deliveries).toHaveLength(2);
        for (const delivery of deliveries) {
          expect(delivery.querySelector('.astrid-beat-user')).toBeInTheDocument();
          expect(delivery.querySelector('.astrid-beat-signal')?.getAttribute('d')).toBe(
            delivery.querySelector('.astrid-beat-share')?.getAttribute('d'),
          );
        }
      }
      if (card.dataset.callout === 'tools') {
        const preview = card.querySelector('.astrid-callout-preview.astrid-integration-logos')!;
        expect(preview.nextElementSibling).toBe(link.parentElement);
        expect(preview).toHaveTextContent(/^$/);
        const logos = preview.querySelectorAll<HTMLImageElement>('img');
        expect(logos).toHaveLength(4);
        expect(new Set([...logos].map(logo => logo.src)).size).toBe(4);
        expect(card.querySelector('.astrid-callout-prints')).toBeNull();
      }
      if (card.dataset.callout === 'workflows') {
        expect(card.querySelector('h2')).toHaveTextContent('Reusable workstreams');
        if (phone) expect(card.querySelector('button')).toHaveAccessibleName('Details about Reusable workstreams');
      }
      goToChapter.mockClear();
      expect(fireEvent.click(link, { detail: 1 })).toBe(false);
      expect(fireEvent.click(link, { detail: 0 })).toBe(false);
      for (const key of ['shiftKey', 'metaKey', 'ctrlKey', 'altKey']) {
        expect(fireEvent.click(link, { [key]: true })).toBe(true);
      }
      expect(goToChapter.mock.calls).toEqual([[chapter, false], [chapter, true]]);
    }
  }
  const integrations = view.container.querySelectorAll('li[data-integration]');
  expect(integrations).toHaveLength(4);
  expect(view.container.querySelector('article[data-callout="tools"] a[target]')).toBeNull();
});

it.each([
  ['app', 'effects', '.astrid-callout-orbit'],
  ['app', 'timeline', '.astrid-callout-edit'],
  ['agent', 'community', '.astrid-callout-beats'],
  ['agent', 'workflows', '.astrid-callout-workflow'],
] as const)('builds the hidden %s artwork on first disclosure and keeps the %s frame through closing', (audience, id, art) => {
  phone = true;
  const { container } = render(<Stage audience={audience} />);
  const card = container.querySelector(`article[data-callout="${id}"]`)!;
  const toggle = card.querySelector('button')!;
  const frame = card.querySelector('.astrid-callout-preview')!;
  const link = card.querySelector<HTMLAnchorElement>('.astrid-callout-link')!;
  expect(frame).toBeEmptyDOMElement();
  expect(link.closest('[inert]')).toHaveAttribute('id', toggle.getAttribute('aria-controls'));
  // The only network images keep their head start even on a phone.
  expect(container.querySelector(audience === 'app' ? '.astrid-render-source img' : '.astrid-integration-logos img')).not.toBeNull();
  act(() => toggle.focus());
  fireEvent.click(toggle, { detail: 0 });
  const picture = frame.querySelector(art);
  expect(picture).toBeInTheDocument();
  expect(link.closest('[inert]')).toBeNull();
  act(() => link.focus());
  fireEvent.keyDown(link, { key: 'Escape' });
  expect(toggle).toHaveFocus();
  expect(toggle).toHaveAttribute('aria-expanded', 'false');
  expect(frame.querySelector(art)).toBe(picture);
  fireEvent.click(toggle, { detail: 1 });
  expect(frame.querySelector(art)).toBe(picture);
});

it('keeps the developing picture on re-entry and advances the gallery across repeated cycles', () => {
  const { container } = render(<Stage />);
  const arrow = container.querySelector('.astrid-render-arrow')!;
  const start = 'AnimationEvent' in window ? 'animationstart' : 'webkitAnimationStart';
  const next = 'AnimationEvent' in window ? 'animationiteration' : 'webkitAnimationIteration';
  const gallery = () => [...container.querySelectorAll<HTMLImageElement>('.astrid-render-gallery img')].map(img => img.src);
  const initial = gallery();
  // The last print waits under the visible six until the next transfer.
  expect(new Set(initial).size).toBe(7);
  for (let i = 0; i < initial.length * 2; i++) {
    const before = gallery();
    const delivery = container.querySelector<HTMLImageElement>('.astrid-render-slot img')!;
    delivery.getAnimations = () => [{} as Animation];
    fireEvent(arrow, new Event(start, { bubbles: true }));
    expect(gallery()).toEqual(before);
    delivery.getAnimations = () => [];
    fireEvent(arrow, new Event(next, { bubbles: true }));
    expect(gallery()).toEqual([before.at(-1), ...before.slice(0, -1)]);
  }
  expect(gallery()).toEqual(initial);
});

it('activates the open tools link on release even when there is no click', () => {
  phone = true;
  const goToChapter = vi.fn();
  const view = render(
    <JourneyContext.Provider value={{ section: 1, step: 0, paused: false, reduced: true, goToChapter }}>
      <Stage audience="agent" reducedMotion />
    </JourneyContext.Provider>,
  );
  const card = view.container.querySelector('article[data-callout="tools"]')!;
  fireEvent.click(card.querySelector('button')!);
  const link = card.querySelector('.astrid-callout-link')!;
  const finger = { identifier: 1, clientX: 307, clientY: 481 };
  const drift = { ...finger, clientX: finger.clientX - 12 };
  const press = () => fireEvent.touchStart(link, { touches: [finger] });
  const lift = (end = finger) => fireEvent.touchEnd(link, { touches: [], changedTouches: [end] });

  press();
  fireEvent.touchMove(link, { touches: [{ ...finger, clientY: 420 }] });
  lift();
  press();
  fireEvent.touchMove(link, { touches: [drift] });
  lift(drift);
  press();
  fireEvent.touchCancel(link);
  lift();
  press();
  fireEvent.pointerCancel(link, { pointerType: 'touch' });
  lift();
  expect(goToChapter).not.toHaveBeenCalled();

  press();
  fireEvent.resize(window);
  // A tap can drift a little without generating touchmove. If the toolbar
  // moved the link during contact, the browser may never send its click.
  expect(lift(drift)).toBe(false);
  expect(goToChapter).toHaveBeenCalledExactlyOnceWith(2, false);
  fireEvent.click(link, { detail: 1 });
  expect(goToChapter).toHaveBeenCalledOnce();
  fireEvent.click(link, { detail: 0 });
  expect(goToChapter).toHaveBeenLastCalledWith(2, true);
  press();
  expect(lift()).toBe(false);
  expect(goToChapter).toHaveBeenLastCalledWith(2, false);
});

it('keeps a phone note open through a scroll or a press on its text', () => {
  phone = true;
  const view = render(<Stage audience="agent" />);
  const button = document.querySelector<HTMLButtonElement>('article[data-callout="tools"] button')!;
  const note = document.querySelector('article[data-callout="tools"] p')!;
  const stage = view.getByTestId('stage');
  fireEvent.click(button);
  fireEvent.pointerDown(stage, { pointerType: 'touch' });
  fireEvent.pointerCancel(stage, { pointerType: 'touch' });
  expect(button).toHaveAttribute('aria-expanded', 'true');

  fireEvent.pointerDown(note);
  fireEvent.focusIn(stage);
  fireEvent.click(note);
  expect(button).toHaveAttribute('aria-expanded', 'true');
  fireEvent.click(stage);
  expect(button).toHaveAttribute('aria-expanded', 'false');
});

it('returns Escape to its phone button and closes the note when focus moves on', () => {
  phone = true;
  render(<Stage audience="agent" />);
  const button = document.querySelector<HTMLButtonElement>('article[data-callout="tools"] button')!;
  const link = document.querySelector<HTMLAnchorElement>('article[data-callout="tools"] .astrid-callout-link')!;
  const other = document.querySelector<HTMLButtonElement>('article[data-callout="community"] button')!;
  fireEvent.click(button);
  act(() => link.focus());
  expect(button).toHaveAttribute('aria-expanded', 'true');
  fireEvent.keyDown(link, { key: 'Escape' });
  expect(button).toHaveFocus();
  expect(button).toHaveAttribute('aria-expanded', 'false');
  expect(link.closest('.astrid-callout-body')).toHaveAttribute('inert');
  fireEvent.click(button);
  expect(link.closest('.astrid-callout-body')).not.toHaveAttribute('inert');
  act(() => other.focus());
  expect(button).toHaveAttribute('aria-expanded', 'false');
  expect(other).toHaveFocus();
});

// Keep slot and connector identity, but not an unrelated subject's disclosure.
it('owns mobile disclosure content by subject across audience changes', () => {
  phone = true;
  const view = render(<Stage audience="app" />);
  const slots = [...document.querySelectorAll('article.astrid-callout')];
  const before = slots.map(slot => slot.querySelector('.astrid-callout-content'));
  fireEvent.click(document.querySelector('[data-callout="effects"] .astrid-callout-toggle')!);
  expect(document.querySelector('article[data-callout="effects"]')).toHaveAttribute('data-open', 'true');
  view.rerender(<Stage audience="agent" />);
  expect([...document.querySelectorAll('article.astrid-callout')]).toEqual(slots);
  for (const [index, slot] of slots.entries()) {
    expect(slot.querySelector('.astrid-callout-content')).not.toBe(before[index]);
    expect(slot.querySelector('.astrid-callout-toggle')).toHaveAttribute('aria-expanded', 'false');
  }
  view.rerender(<Stage audience="app" />);
  expect(document.querySelectorAll('article[data-open="true"]')).toHaveLength(0);
});

describe('the bottom phone connector', () => {
  const box = new DOMRect(30, 520, 262, 44);
  const old = [292, 536, 306, 536, 323, 495, 349, 495];
  const next = [16, 462, -9, 462, -8, 262, 14, 262];
  const travel = (time: number) => followPhoneLabel(time, old, next, box, box, 14, 80);

  it('unwinds along the existing Bézier and takes the outside of the label', () => {
    expect(travel(0)).toEqual([278, 456, 292, 456, 309, 415, 335, 415]);
    const tip = travel(81).slice(6);
    // De Casteljau at t=1/2, in the coordinates of the SVG.
    expect(tip).toEqual([(292 + 3 * 306 + 3 * 323 + 349) / 8 - 14, 435.5]);
    const stroke = Array.from({ length: 731 }, (_, t) => travel(t));
    for (const [i, curve] of stroke.entries()) {
      // Neither dot should ever run through the text. Leave a small
      // allowance at the two rounded corners.
      for (const j of [0, 6]) {
        const x = curve[j];
        const y = curve[j + 1];
        if (x > 25 && x < 269) expect(y).toBeGreaterThan(479);
        if (i > 0) expect(Math.hypot(x - stroke[i - 1][j], y - stroke[i - 1][j + 1])).toBeLessThan(3);
      }
    }
    expect(stroke.at(-1)).toEqual(next);
  });

  it('can turn around on the rounded edge without snapping to either side', () => {
    for (const ms of [33, 190, 267, 300, 372, 438, 490, 530, 622]) {
      const current = travel(ms);
      const screen = current.map((p, i) => p + (i % 2 ? 80 : 14));
      const first = followPhoneLabel(0, screen, old, box, box, 14, 80);
      first.forEach((v, i) => expect(v).toBeCloseTo(current[i], 6));
    }
  });

  it('keeps the rolling point attached during a change of position and width', () => {
    const moved = new DOMRect(40, 510, 250, 44);
    const start = followPhoneLabel(0, old, next, box, moved, 14, 80);
    expect(start.slice(0, 2)).toEqual([276, 446]);
    expect(followPhoneLabel(20, old, next, new DOMRect(), moved, 14, 80)).toEqual(next);
  });
});
