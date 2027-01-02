// @vitest-environment jsdom
import * as drafts from '@/tools/video-editor/data/timelineDraftIndexedDb.ts';
import { act, render, renderHook, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { validateTimelineConfigSnapshot } from '@/tools/video-editor/lib/timeline-domain.ts';
import { getClipDurationInFrames, secondsToFrames } from '@/tools/video-editor/lib/config-utils.ts';
import {
  useTimelineChromeSelector,
  useTimelineDataSelector,
} from '@/tools/video-editor/hooks/timelineStore.ts';
import { LIGHT_STUDY_PUBLIC_EXAMPLE as base } from '../content/light-study-v1/public-example.ts';
import { REPLACEMENT_PUBLIC_EXAMPLE } from '../__tests__/fixtures/replacementPublicAstridExample.ts';
import { PublicAstridEditorProvider } from '../PublicAstridEditorProvider.tsx';
import { JourneyContext, GENERATE, EDIT, EXTEND, type Section } from './JourneyContext.ts';
import { createJourneySession, journeySnapshot } from './journeyTimeline.ts';
import { JourneyPublisher } from './journeyTimelinePublisher.tsx';
import { useOpeningTrack } from './useOpeningTrack';

describe('public timeline journey', () => {
  it('lands the five shots on the advertised cut frames using the editor’s duration rules', () => {
    const fps = 30;
    expect(base.timeline.output.fps).toBe(fps);
    const cuts = (step: number) =>
      journeySnapshot(base.timeline, EDIT, step)
        .clips.filter((clip) => clip.track === 'V1')
        .map((clip) => {
          const start = secondsToFrames(clip.at, fps);
          return [start, start + getClipDurationInFrames(clip, fps)];
        });
    const assembled = [
      [0, 150],
      [150, 300],
      [300, 450],
      [450, 600],
      [600, 750],
    ];
    expect(cuts(0)).toEqual(assembled);
    expect(cuts(1)).toEqual([[0, 90], ...assembled.slice(1)]);
    expect(cuts(2)).toEqual([
      [0, 90],
      [90, 240],
      [240, 390],
      [390, 540],
      [540, 690],
    ]);
    expect(cuts(3)).toEqual([
      [0, 90],
      [90, 210],
      [210, 330],
      [330, 450],
      [450, 600],
    ]);
    expect(cuts(4)).toEqual(cuts(3));
    expect(cuts(5)).toEqual([
      [0, 90],
      [90, 210],
      [210, 330],
      [330, 570],
      [570, 810],
    ]);
    expect(cuts(6)).toEqual([
      [0, 90],
      [90, 210],
      [210, 330],
      [330, 570],
      [570, 840],
    ]);
  });

  it('slows the last pair while reserving enough incoming footage for the dissolve', () => {
    const slowed = journeySnapshot(base.timeline, EDIT, 5);
    expect(slowed.clips[3]).toMatchObject({ at: 11, from: 0, to: 4, speed: 0.5 });
    expect(slowed.clips[4]).toMatchObject({ at: 19, from: 1, to: 5, speed: 0.5 });
    for (const shot of slowed.clips.slice(3, 5)) expect(getClipDurationInFrames(shot, 30)).toBe(240);
  });

  it('leaves a different public example on its own media and provider', async () => {
    const session = createJourneySession(REPLACEMENT_PUBLIC_EXAMPLE);
    expect(session.example).toBe(REPLACEMENT_PUBLIC_EXAMPLE);
    expect(session.publish(EDIT, 6)).toBeUndefined();
    const { dataProvider, timelineId, timeline } = session.example;
    expect(await dataProvider.loadTimeline(timelineId)).toMatchObject({ config: timeline, configVersion: 1 });
    expect(session.example.assetRegistry.assets).not.toHaveProperty('music');
  });

  it('validates every edit and keeps the source identities on the picture lane above the music', () => {
    const snapshot = (section: number, step: number) => {
      const config = journeySnapshot(base.timeline, section, step);
      expect(validateTimelineConfigSnapshot(config)).toMatchObject({ ok: true });
      return config;
    };
    const start = snapshot(GENERATE, 0);
    expect(start.tracks.map((track) => track.label)).toEqual(['Light study', 'Music']);
    expect(start.clips).toHaveLength(6);
    for (let step = 0; step <= 7; step++) {
      expect(snapshot(GENERATE, step)).toEqual(start);
    }
    for (let step = 0; step <= 6; step++) {
      const config = snapshot(EDIT, step);
      expect(config.clips).toHaveLength(6);
      config.clips.slice(0, 5).forEach((shot, i) => {
        const id = 'lake-0' + (i + 1);
        expect(shot).toMatchObject({ id, asset: id, track: 'V1', volume: 0 });
        expect(shot.from).toBeGreaterThanOrEqual(0);
        expect(shot.to).toBeLessThanOrEqual(5);
      });
      expect(config.clips[5]).toMatchObject({ track: 'A1', at: 0, to: 28, volume: step < 4 ? 1 : 0.6 });
    }
    expect(snapshot(EDIT, 0)).toEqual(start);
    const finalCut = snapshot(EDIT, 6);
    for (let step = 0; step <= 4; step++) {
      expect(snapshot(EXTEND, step)).toEqual(finalCut);
      expect(snapshot(5, step)).toEqual(finalCut);
    }
    expect([5, 6].map((step) => snapshot(EDIT, step).clips[4].transition?.duration)).toEqual([1, 1]);
    expect(finalCut.clips[4]).toMatchObject({ at: 19, from: 0.5, to: 5 });
    expect(base.timeline.clips).toHaveLength(3);
  });

  it('reverses the same live strip mid-slide and retires its guides on a skip or reduced motion', () => {
    const surface = document.createElement('div');
    surface.innerHTML = `
      <span></span>
      <div data-timeline-row-layout="managed">
        <div data-editor-tour-track="V1">
          <div><div data-track-label>Light study</div></div>
          <div data-action-id="light-study-01"></div>
          <div data-action-id="light-study-02"></div>
          <div data-action-id="light-study-03"></div>
        </div>
      </div>`;
    const marker = { current: surface.querySelector('span')! };
    const scroller = surface.querySelector('[data-timeline-row-layout]')!;
    const label = surface.querySelector('[data-track-label]')!;
    Object.defineProperty(scroller, 'clientWidth', { value: 320 });
    Object.defineProperty(label.parentElement, 'offsetWidth', { value: 40 });
    const clips = Array.from(surface.querySelectorAll<HTMLElement>('[data-action-id]'));
    const moves = clips.map((clip, index) => {
      Object.defineProperty(clip, 'offsetLeft', { value: 40 + index * 100 });
      Object.defineProperty(clip, 'offsetWidth', { value: 100 });
      const move = { reverse: vi.fn(), cancel: vi.fn(), onfinish: null as (() => void) | null };
      Object.defineProperty(clip, 'animate', { value: vi.fn(() => move) });
      return move;
    });
    const { result, rerender, unmount } = renderHook(
      ({ section, reduced, version }: { section: Section; reduced: boolean; version: number }) =>
        useOpeningTrack(marker, section, version, reduced),
      { initialProps: { section: 1 as Section, reduced: false, version: 1 } },
    );
    const go = (section: Section, reduced = false, version = 1) => rerender({ section, reduced, version });
    go(GENERATE);
    expect(result.current).toBe(true);
    expect(surface.querySelectorAll('.j-roll-guides i')).toHaveLength(5);
    expect(surface.querySelector<HTMLElement>('.j-roll-guides')?.style.width).toBe('250px');
    go(1);
    expect(result.current).toBe(false);
    moves.forEach((move) => expect(move.reverse).toHaveBeenCalledOnce());
    clips.forEach((clip) => expect(clip.animate).toHaveBeenCalledOnce());
    act(() => moves[0].onfinish?.());
    expect(surface.querySelector('.j-roll-guides')).toBeNull();
    go(GENERATE);
    go(EDIT);
    expect(surface.querySelector('.j-roll-guides')).toBeNull();
    expect(moves[0].onfinish).toBeNull();
    go(1);
    go(GENERATE, true);
    expect(result.current).toBe(false);
    expect(surface.querySelector('.j-roll-guides')).toBeNull();
    // Hold the empty slots across a delayed read. The new clips take
    // over the guides without a gap or a second set of placeholders.
    vi.stubGlobal('innerWidth', 390);
    const clock = { currentTime: 1000 };
    const previousClock = Object.getOwnPropertyDescriptor(document, 'timeline');
    Object.defineProperty(document, 'timeline', { configurable: true, value: clock });
    try {
      clips.forEach((clip, i) => { clip.dataset.actionId = 'lake-0' + (i + 1); });
      go(1, false, 2);
      expect(surface.querySelectorAll('.j-roll-guides i')).toHaveLength(5);
      clips.forEach((clip, i) => { clip.dataset.actionId = 'light-study-0' + (i + 1); });
      clock.currentTime += 150;
      go(1, false, 3);
      // The read consumed 150ms of the move. Keep the original start.
      moves.forEach(move => expect(move).toHaveProperty('startTime', 1000));
      expect(surface.querySelectorAll('.j-roll-guides i')).toHaveLength(5);
      // The incoming picture moves with the phone row's 510ms resize.
      clips.forEach((clip) => expect(clip.animate).toHaveBeenLastCalledWith(
        expect.anything(),
        expect.objectContaining({ direction: 'reverse', duration: 510 }),
      ));

      // A stalled provider can miss the whole return. The finished
      // row should already contain its clips without replaying the slide.
      go(GENERATE, true, 4);
      clips.forEach((clip, i) => { clip.dataset.actionId = 'lake-0' + (i + 1); });
      go(1, false, 5);
      expect(surface.querySelectorAll('.j-roll-guides i')).toHaveLength(5);
      const calls = vi.mocked(clips[0].animate).mock.calls.length;
      clock.currentTime += 800;
      clips.forEach((clip, i) => { clip.dataset.actionId = 'light-study-0' + (i + 1); });
      go(1, false, 6);
      expect(clips[0].animate).toHaveBeenCalledTimes(calls);
      expect(surface.querySelector('.j-roll-guides')).toBeNull();
    } finally {
      if (previousClock) Object.defineProperty(document, 'timeline', previousClock);
      else Reflect.deleteProperty(document, 'timeline');
      unmount();
      vi.unstubAllGlobals();
    }
    expect(surface.querySelector('.j-roll-guides')).toBeNull();
  });

  it('keeps the live waveform through a mobile return and reverses the same movement on interruption', () => {
    const surface = document.createElement('div');
    surface.innerHTML = `
      <span></span>
      <div data-editor-tour-track="V1"></div>
      <div data-editor-tour-track="A1"><div data-action-id="music"></div></div>`;
    const marker = { current: surface.querySelector('span')! };
    const music = surface.querySelector<HTMLElement>('[data-action-id="music"]')!;
    const move = { reverse: vi.fn(), cancel: vi.fn(), onfinish: null as (() => void) | null };
    Object.defineProperty(music, 'animate', { value: vi.fn(() => move) });
    vi.stubGlobal('innerWidth', 390);
    try {
      const { result, rerender, unmount } = renderHook(
        ({ section, reduced }: { section: Section; reduced: boolean }) =>
          useOpeningTrack(marker, section, 1, reduced),
        { initialProps: { section: GENERATE as Section, reduced: false } },
      );
      const go = (section: Section, reduced = false) => rerender({ section, reduced });
      go(1);
      expect(result.current).toBe(true);
      expect(music.animate).toHaveBeenCalledWith(
        [expect.anything(), { translate: 'calc(-100% - 2px)' }],
        // Clear the score during the 200ms hold before the row shrinks.
        expect.objectContaining({ fill: 'both', duration: 200 }),
      );
      go(GENERATE);
      expect(result.current).toBe(false);
      go(1);
      expect(move.reverse).toHaveBeenCalledTimes(2);
      expect(music.animate).toHaveBeenCalledOnce();
      act(() => move.onfinish?.());
      expect(result.current).toBe(false);
      expect(move.cancel).toHaveBeenCalledOnce();
      go(GENERATE);
      go(1);
      go(EDIT);
      expect(move.onfinish).toBeNull();
      expect(result.current).toBe(false);
      go(GENERATE);
      go(1, true);
      expect(result.current).toBe(false);
      go(GENERATE);
      vi.stubGlobal('innerWidth', 1440);
      go(1);
      expect(result.current).toBe(false);
      expect(music.animate).toHaveBeenCalledTimes(2);
      unmount();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('fits both wider and narrower rows before paint and restores the original zoom and scroll on return', async () => {
    const observers = new Map<Element, () => void>();
    const OriginalResizeObserver = window.ResizeObserver;
    window.ResizeObserver = class implements ResizeObserver {
      readonly notify: () => void;
      constructor(callback: ResizeObserverCallback) {
        this.notify = () => callback([], this);
      }
      observe(node: Element) {
        observers.set(node, this.notify);
      }
      unobserve(node: Element) {
        if (observers.get(node) === this.notify) observers.delete(node);
      }
      disconnect() {
        for (const node of observers.keys()) this.unobserve(node);
      }
    };
    const session = createJourneySession(base);
    function Scale() {
      const width = useTimelineDataSelector((state) => state.scaleWidth);
      return <output>{width}</output>;
    }
    const frame = (section: Section) => (
      <JourneyContext.Provider value={{ section, step: 0, paused: true, reduced: false }}>
        <PublicAstridEditorProvider example={session.example}>
          <JourneyPublisher session={session} />
          <div data-timeline-row-layout="managed" />
          <Scale />
        </PublicAstridEditorProvider>
      </JourneyContext.Provider>
    );
    const view = render(frame(1));
    try {
      const row = view.container.querySelector<HTMLElement>('[data-timeline-row-layout]')!;
      const scale = () => Number(view.container.querySelector('output')!.textContent);
      // Read the original zoom from the loaded editor. Neither change of
      // chapter below gets an extra frame in which to correct the row.
      await waitFor(
        () =>
          expect(view.container.querySelector('[data-journey-timeline]')?.getAttribute('data-version')).toBe(
            '1',
          ),
        { timeout: 5000 },
      );
      const original = scale();
      let width = 768;
      Object.defineProperty(row, 'clientWidth', { get: () => width });
      row.style.setProperty('--label-width', '40px');
      row.scrollLeft = 37;
      view.rerender(frame(EDIT));
      expect(scale()).toBe(130);
      expect(row.scrollLeft).toBe(0);
      act(() => {
        width = 320;
        observers.get(row)!();
        // Check before act flushes batched updates, like a browser about to paint.
        expect(scale()).toBe(50);
      });
      // During a desktop-to-phone resize the track labels can still be
      // desktop-sized when the timeline has already become phone-sized.
      act(() => {
        width = 333;
        row.style.setProperty('--label-width', '144px');
        observers.get(row)!();
        expect(scale()).toBe(33);
      });
      act(() => {
        width = 898;
        observers.get(row)!();
        expect(scale()).toBe(134);
      });
      view.rerender(frame(1));
      expect(scale()).toBe(original);
      expect(row.scrollLeft).toBe(37);
      expect(observers.has(row)).toBe(false);
    } finally {
      view.unmount();
      window.ResizeObserver = OriginalResizeObserver;
    }
  });

  it('adopts newer versions on skip, replay and return without saving or creating checkpoints', async () => {
    const session = createJourneySession(base);
    const draft = vi.spyOn(drafts, 'saveTimelineDraft');
    const save = vi.spyOn(session.example.dataProvider, 'saveTimeline');
    function Capture() {
      const data = useTimelineDataSelector((state) => state.data);
      const checkpoints = useTimelineChromeSelector((state) => state.checkpoints);
      return (
        <output>{[data?.configVersion, data?.config.clips.length, checkpoints.length].join('/')}</output>
      );
    }
    const frame = (section: Section, step: number) => (
      <JourneyContext.Provider value={{ section, step, paused: false, reduced: false }}>
        <PublicAstridEditorProvider example={session.example}>
          <main className="astrid-public-site">
            <JourneyPublisher session={session} />
            <Capture />
          </main>
        </PublicAstridEditorProvider>
      </JourneyContext.Provider>
    );
    const view = render(frame(1, 0));
    const adopted = async (version: number, count: number) =>
      waitFor(() =>
        expect(view.container.querySelector('output')?.textContent).toBe(`${version}/${count}/0`),
      );
    const site = view.container.querySelector('main')!;
    await adopted(1, 3);
    expect(site).toHaveAttribute('data-opening-strip');
    view.rerender(frame(EDIT, 6));
    await adopted(2, 6);
    expect(site).not.toHaveAttribute('data-opening-strip');
    view.rerender(frame(GENERATE, 0));
    await adopted(3, 6);
    view.rerender(frame(GENERATE, 7));
    view.rerender(frame(1, 0));
    await adopted(4, 3);
    expect(site).toHaveAttribute('data-opening-strip');
    // If an intermediate result arrives after a rapid reversal, the hero
    // remains intact and the next distinct snapshot must still be adopted.
    let release!: () => void;
    const pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    const load = session.example.dataProvider.loadTimeline;
    const delayed = vi
      .spyOn(session.example.dataProvider, 'loadTimeline')
      .mockImplementationOnce(async (id) => {
        const example = await load(id);
        await pending;
        return example;
      });
    view.rerender(frame(GENERATE, 7));
    await waitFor(() => expect(delayed).toHaveBeenCalled());
    expect(site).toHaveAttribute('data-opening-strip');
    view.rerender(frame(1, 0));
    release();
    await waitFor(() => expect(view.container.querySelector('output')?.textContent).toMatch(/\/3\/0$/));
    view.rerender(frame(EDIT, 3));
    await adopted(7, 6);
    expect(site).not.toHaveAttribute('data-opening-strip');
    expect(save).not.toHaveBeenCalled();
    expect(draft).not.toHaveBeenCalled();
    draft.mockRestore();
    view.unmount();
  });
});
