// @vitest-environment jsdom
import { createElement } from 'react';
import { act, render } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { OpeningPreview, handOffOpening, type OpeningSession } from './OpeningPreview';
import { FIRST_LIGHT } from './content/light-study-v1/opening';

function handoff(state: Partial<OpeningSession>, active = true, media: Partial<HTMLVideoElement> = {}) {
  const film = Object.assign(document.createElement('video'), { currentTime: 2.4, pause: vi.fn() });
  Object.defineProperties(film, Object.getOwnPropertyDescriptors(media));
  const session: OpeningSession = {video: film, touched: true, playing: true, ...state};
  const player = {
    seek: vi.fn(), play: vi.fn(), pause: vi.fn(), togglePlayPause: vi.fn(),
    toggleFullscreen: vi.fn(), getCurrentTime: () => 0, isPlaying: false,
  };
  handOffOpening(session, player, active);
  expect(film.pause).toHaveBeenCalledOnce();
  expect(session.video).toBeUndefined();
  expect(session.playing).toBe(false);
  handOffOpening(session, player, active);
  return player;
}

describe('first clip handoff', () => {
  it('resumes once at the last displayed position even after browser detachment pauses the element', () => {
    const player = handoff({});
    expect(player.seek).toHaveBeenCalledExactlyOnceWith(2.4);
    expect(player.play).toHaveBeenCalledOnce();
  });

  it('never moves the full editor for a visitor who has not used the clip', () => {
    const player = handoff({ touched: false });
    expect(player.seek).not.toHaveBeenCalled();
    expect(player.play).not.toHaveBeenCalled();
  });

  it('preserves a paused position without resuming on a page switch, error or end', () => {
    for (const player of [
      handoff({playing: false}), handoff({}, false),
      handoff({}, true, {error: {code: 3} as MediaError}), handoff({}, true, {ended: true}),
    ]) {
      expect(player.seek).toHaveBeenCalledExactlyOnceWith(2.4);
      expect(player.play).not.toHaveBeenCalled();
    }
  });

  it('never seeks beyond the authored first clip', () => {
    const player = handoff({}, true, {currentTime: 999, ended: true});
    expect(player.seek).toHaveBeenCalledExactlyOnceWith(FIRST_LIGHT.duration);
    expect(player.play).not.toHaveBeenCalled();
  });
});

it('does not reattach failed native controls when Suspense replaces the monitor', async () => {
  const film = document.createElement('video');
  Object.defineProperty(film, 'error', { value: {code: 3} });
  const session: OpeningSession = {video: film};
  const request = () => ({source: FIRST_LIGHT.videoUrl, ready: Promise.resolve('blob:first-light')});
  let view!: ReturnType<typeof render>;
  await act(async () => {
    view = render(createElement(OpeningPreview, {request, session}));
  });
  expect(view.queryByRole('button')).toBeNull();
  expect(film.isConnected).toBe(false);
  view.unmount();
});
