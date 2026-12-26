import { afterEach, describe, expect, it, vi } from 'vitest';
import { followScore } from './followScore';

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

function fixture(reduced = false) {
  const page = document.createElement('main');
  page.className = 'astrid-public-site';
  page.innerHTML = `
    <div class="j-rhythm"><svg><g class="j-beat"/><g class="j-beat"/><g class="j-beat"/></svg></div>
    <div><audio></audio><button data-beat="7"></button><button data-beat="19"></button><button data-beat="27"></button></div>
  `;
  document.body.append(page);
  const player = page.querySelector('audio')!;
  const head = document.createElement('div');
  head.className = 'j-score-head';
  head.hidden = true;
  const frames = new Map<number, () => void>();
  let id = 0;
  vi.stubGlobal('requestAnimationFrame', (cb: () => void) => {
    frames.set(++id, cb);
    return id;
  });
  vi.stubGlobal('cancelAnimationFrame', (i: number) => frames.delete(i));
  const move = (time: number) => {
    player.currentTime = time;
    const pending = Array.from(frames.values());
    frames.clear();
    pending.forEach((cb) => cb());
  };
  let paused = true;
  vi.spyOn(player, 'paused', 'get').mockImplementation(() => paused);
  const emit = (event: string) => {
    if (event === 'play' || event === 'playing') paused = false;
    if (event === 'pause') paused = true;
    player.dispatchEvent(new Event(event));
  };
  const dispose = followScore(player, reduced);
  return {
    page,
    player,
    head,
    move,
    emit,
    dispose,
    frames,
    fraction: () => Number(head.style.getPropertyValue('--played')),
  };
}

describe('listening to the original score', () => {
  it('uses the media clock even when the editor mounts late, stalls, seeks or unmounts', () => {
    const { page, head, move, emit, dispose, frames, fraction } = fixture();
    expect(frames.size).toBe(0);
    emit('playing');
    move(6.25);
    page.append(head);
    emit('playing');
    expect(frames.size).toBe(1);
    move(7.1);
    expect(fraction()).toBeCloseTo(7.1 / 28);
    expect(page.querySelector('[data-beat="7"]')).toHaveAttribute('data-hit');
    expect(page.querySelector('.j-beat')).toHaveAttribute('data-hit');
    emit('waiting');
    expect(frames.size).toBe(0);
    expect(page.querySelector('[data-hit]')).toBeNull();
    expect(head.hidden).toBe(true);
    move(18.25);
    emit('playing');
    expect(fraction()).toBeCloseTo(18.25 / 28);
    move(27.1);
    expect(page.querySelector('[data-beat="27"]')).toHaveAttribute('data-hit');
    dispose();
    emit('playing');
    expect(head.hidden).toBe(true);
    expect(frames.size).toBe(0);
  });

  it('keeps a paused playhead on a scrubbed cut without scheduling more frames', () => {
    const { page, head, move, emit, dispose, frames, fraction } = fixture();
    page.append(head);
    emit('playing');
    move(19);
    emit('pause');
    expect(fraction()).toBeCloseTo(19 / 28);
    expect(frames.size).toBe(0);
    move(22);
    emit('seeked');
    expect(head.hidden).toBe(false);
    expect(fraction()).toBeCloseTo(22 / 28);
    expect(page.querySelector('[data-hit]')).toBeNull();
    expect(frames.size).toBe(0);
    emit('ended');
    expect(head.hidden).toBe(true);
    dispose();
  });

  it('resumes on the first moving frame after waiting without another playing event', () => {
    const { page, player, head, move, emit, dispose, frames, fraction } = fixture();
    vi.spyOn(player, 'readyState', 'get').mockReturnValue(HTMLMediaElement.HAVE_CURRENT_DATA);
    page.append(head);
    emit('playing');
    move(18.9);
    emit('pause');
    emit('play');
    emit('waiting');
    move(19.01);
    expect(fraction()).toBeCloseTo(19.01 / 28, 4);
    expect(page.querySelector('[data-beat="19"]')).toHaveAttribute('data-hit');
    expect(head.hidden).toBe(false);
    expect(frames.size).toBe(1);
    emit('timeupdate');
    expect(frames.size).toBe(1);
    dispose();
  });

  it('stays idle through a real stall and wakes only when the clock advances', () => {
    const { page, player, head, move, emit, dispose, frames, fraction } = fixture();
    vi.spyOn(player, 'readyState', 'get').mockReturnValue(HTMLMediaElement.HAVE_CURRENT_DATA);
    page.append(head);
    emit('playing');
    move(6.5);
    emit('waiting');
    move(6.5);
    emit('timeupdate');
    expect(head.hidden).toBe(true);
    expect(frames.size).toBe(0);
    move(7.05);
    emit('timeupdate');
    expect(fraction()).toBeCloseTo(7.05 / 28, 4);
    expect(head.hidden).toBe(false);
    expect(frames.size).toBe(1);
    emit('waiting');
    dispose();
    move(8);
    emit('timeupdate');
    expect(frames.size).toBe(0);
    expect(head.hidden).toBe(true);
  });

  it('only shows a stationary marker at each beat with reduced motion', () => {
    const { page, head, move, emit, dispose, fraction } = fixture(true);
    page.append(head);
    emit('playing');
    move(18.75);
    expect(head.hidden).toBe(true);
    move(19.05);
    expect(head.hidden).toBe(false);
    expect(fraction()).toBeCloseTo(19 / 28);
    move(19.4);
    expect(fraction()).toBeCloseTo(19 / 28);
    move(20);
    expect(head.hidden).toBe(true);
    move(27);
    expect(head.hidden).toBe(false);
    emit('pause');
    expect(head.hidden).toBe(false);
    move(22);
    emit('seeked');
    expect(head.hidden).toBe(true);
    dispose();
  });
});
