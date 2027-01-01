import { cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { LayerSignal } from './LayerSignal';

function scene({ open = true, live = true, settled = false, leaving = false } = {}) {
  return (
    <main className="astrid-public-site">
      <aside className="j-messenger" data-open={open}>
        <div className="j-chat-frame">
          <button className="j-chat-heading" />
        </div>
      </aside>
      <div className="j-stack">
        <button id="example-0" className="j-layer-button">Runtime</button>
        <div className="j-runtime" />
        <div className="j-work" />
        <LayerSignal index={0} settled={settled} live={live} direct={false} leaving={leaving} />
      </div>
    </main>
  );
}

function layout(boxes: Record<string, DOMRect>) {
  vi.stubGlobal(
    'DOMMatrixReadOnly',
    class {
      m11 = 1;
      m12 = 0;
    },
  );
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(function (this: Element) {
    return boxes[this.classList[0]] ?? new DOMRect();
  });
}

describe('the request wire', () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('hinges at the end of the incoming wire and lights the plate only after the outward trip', () => {
    layout({
      'j-cable': new DOMRect(100, 50, 900, 600),
      'j-runtime': new DOMRect(150, 500, 530, 80),
      'j-work': new DOMRect(800, 70, 260, 260),
      'j-chat-frame': new DOMRect(800, 370, 260, 260),
    });
    const { container, rerender } = render(scene());
    const wire = container.querySelector('.j-cable')!;
    const incoming = wire.querySelector('.j-incoming path')!;
    expect(incoming).toHaveAttribute('d', 'M830,320 L830,280');
    expect(container.querySelector('.j-work')).toHaveStyle({
      transformOrigin: '130px 260px',
    });
    const end = 'AnimationEvent' in window ? 'animationend' : 'webkitAnimationEnd';
    fireEvent(incoming, new Event(end, { bubbles: true }));
    rerender(scene({ settled: true }));
    expect(wire).toHaveAttribute('data-routing');
    fireEvent(wire.querySelector('.j-outgoing path')!, new Event(end, { bubbles: true }));
    expect(wire).not.toHaveAttribute('data-routing');
    rerender(scene({ leaving: true }));
    expect(container.querySelector('.j-cable')).toBe(wire);
    expect(wire).toHaveAttribute('data-routing');
  });

  it('keeps both work sockets and the chat end attached throughout a desktop fold', async () => {
    vi.stubGlobal('innerWidth', 1440);
    const boxes = {
      'j-cable': new DOMRect(100, 50, 900, 600),
      'j-runtime': new DOMRect(150, 500, 530, 80),
      'j-work': new DOMRect(800, 70, 260, 260),
      'j-chat-frame': new DOMRect(800, 370, 260, 260),
      'j-chat-heading': new DOMRect(800, 370, 260, 44),
    };
    layout(boxes);
    let next!: FrameRequestCallback;
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => { next = callback; return 1; });
    const { container, rerender } = render(scene());
    const work = container.querySelector('.j-work')!;
    const move = { transitionProperty: 'translate', playState: 'running' };
    Object.defineProperty(work, 'getAnimations', { value: () => [move] });
    const input = container.querySelector('.j-incoming path')!;
    const output = container.querySelector('.j-outgoing circle:first-of-type')!;
    rerender(scene({ open: false }));
    await Promise.resolve();
    boxes['j-work'].y = 140;
    boxes['j-chat-heading'] = new DOMRect(900, 460, 160, 46);
    next(0);
    expect(input).toHaveAttribute('d', 'M880,410 L880,350');
    expect(output).toHaveAttribute('cy', '227.8');
    // Reverse before the launcher has reached its corner. The full
    // inbox still occupies its original rectangle behind the header.
    rerender(scene());
    boxes['j-work'].y = 110;
    boxes['j-chat-heading'] = new DOMRect(860, 410, 200, 45);
    move.playState = 'finished';
    next(16);
    expect(input).toHaveAttribute('d', 'M860,360 L860,320');
    expect(output).toHaveAttribute('cy', '197.8');
  });

  it('routes the request up the right edge and returns down the left to the layer name', () => {
    layout({
      'j-cable': new DOMRect(0, 300, 390, 320),
      'j-layer-button': new DOMRect(14, 562, 342, 48),
      'j-runtime': new DOMRect(60, 565, 300, 42),
      'j-work': new DOMRect(12, 50, 366, 240),
      'j-chat-heading': new DOMRect(330, 562, 48, 48),
    });
    const { container } = render(scene({ open: false, live: false }));
    const wire = container.querySelector('.j-cable')!;
    expect(wire).not.toHaveAttribute('data-routing');
    expect(wire).toHaveAttribute('data-incoming');
    expect(wire.querySelector('.j-incoming path')).toHaveAttribute('d', expect.stringMatching(/^M378,286 /));
    const input = wire.querySelector('.j-incoming circle:last-of-type')!;
    const output = wire.querySelector('.j-outgoing circle:first-of-type')!;
    expect(wire).toHaveAttribute('data-loop');
    expect(input).toHaveAttribute('cx', '378');
    expect(output).toHaveAttribute('cx', '12');
    expect(output.getAttribute('cy')).toBe(input.getAttribute('cy'));
    const lamp = wire.querySelector('.j-outgoing circle:last-of-type')!;
    expect(lamp).toHaveAttribute('cx', '17');
    expect(lamp).toHaveAttribute('cy', '286');
    expect(container.querySelector('.j-work')).toHaveStyle({
      transformOrigin: '366px 218px',
    });
  });

  it('keeps the existing wire untouched when a layout cue has not moved a socket', () => {
    layout({
      'j-cable': new DOMRect(0, 300, 390, 320),
      'j-layer-button': new DOMRect(14, 562, 342, 48),
      'j-runtime': new DOMRect(60, 565, 300, 42),
      'j-work': new DOMRect(12, 50, 366, 240),
      'j-chat-heading': new DOMRect(330, 562, 48, 48),
    });
    const { container, rerender } = render(scene({ open: false }));
    const wire = container.querySelector('.j-cable')!;
    const changes = new MutationObserver(() => {});
    changes.observe(wire, { subtree: true, attributes: true });
    rerender(scene({ open: false, settled: true }));
    expect(changes.takeRecords().map(record => record.attributeName)).toEqual([]);
    changes.disconnect();
  });
});
