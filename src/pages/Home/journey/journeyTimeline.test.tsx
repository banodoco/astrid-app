// @vitest-environment jsdom
import * as drafts from '@/tools/video-editor/data/timelineDraftIndexedDb.ts';
import { act, render, waitFor } from '@testing-library/react';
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
import { JourneyContext, type Section } from './JourneyContext.ts';
import { createJourneySession, journeySnapshot } from './journeyTimeline.ts';
import { JourneyPublisher } from './journeyTimelinePublisher.tsx';

describe('public timeline journey', () => {
  it('lands the three shots on the advertised cut frames using the editor’s duration rules', () => {
    const fps = 30;
    expect(base.timeline.output.fps).toBe(fps);
    const cuts = (step: number) =>
      journeySnapshot(base.timeline, 4, step)
        .clips.filter((clip) => clip.track === 'V1')
        .map((clip) => {
          const start = secondsToFrames(clip.at, fps);
          return [start, start + getClipDurationInFrames(clip, fps)];
        });
    expect(cuts(0)).toEqual([
      [0, 240],
      [240, 600],
      [600, 840],
    ]);
    expect(cuts(1)).toEqual([
      [0, 180],
      [240, 600],
      [600, 840],
    ]);
    expect(cuts(2)).toEqual([
      [0, 180],
      [180, 540],
      [540, 780],
    ]);
    expect(cuts(3)).toEqual([
      [0, 210],
      [210, 570],
      [570, 810],
    ]);
    expect(cuts(4)).toEqual(cuts(3));
    // The incoming transition supplies its own pre-roll. Subtracting the
    // crossfade again would move the start of the final shot by 45 frames.
    expect(cuts(5)).toEqual([
      [0, 210],
      [210, 660],
      [660, 810],
    ]);
    for (let step = 6; step <= 12; step++) {
      expect(cuts(step)).toEqual([
        [0, 210],
        [210, 660],
        [660, 840],
      ]);
    }
  });

  it('keeps nine source seconds for the fifteen-second middle shot without shortening the score', () => {
    const arranged = journeySnapshot(base.timeline, 4, 2);
    expect(arranged.clips[3]).toMatchObject({ at: 0, to: 28 });
    const beat = journeySnapshot(base.timeline, 4, 3).clips[1];
    const slowed = journeySnapshot(base.timeline, 4, 5).clips[1];
    expect(beat).toMatchObject({ at: 7, from: 0, to: 12 });
    expect(slowed).toMatchObject({ at: 7, from: 0, to: 9, speed: 0.6, asset: beat.asset });
    expect(getClipDurationInFrames(slowed, 30)).toBe(15 * 30);
  });

  it('leaves a different public example on its own media and provider', async () => {
    const session = createJourneySession(REPLACEMENT_PUBLIC_EXAMPLE);
    expect(session.example).toBe(REPLACEMENT_PUBLIC_EXAMPLE);
    expect(session.publish(4, 6)).toBeUndefined();
    const { dataProvider, timelineId, timeline } = session.example;
    expect(await dataProvider.loadTimeline(timelineId)).toMatchObject({ config: timeline, configVersion: 1 });
    expect(session.example.assetRegistry.assets).not.toHaveProperty('music');
  });

  it('validates every edit and leaves the five silent sources untouched', () => {
    const snapshot = (section: number, step: number) => {
      const config = journeySnapshot(base.timeline, section, step);
      expect(validateTimelineConfigSnapshot(config)).toMatchObject({ ok: true });
      return config;
    };
    expect(snapshot(2, 0).clips).toHaveLength(4);
    for (let step = 0; step <= 7; step++) {
      expect(snapshot(3, step).clips).toHaveLength(4 + Math.max(0, step - 2));
    }
    const lakes = snapshot(3, 7).clips.slice(4);
    for (let step = 0; step <= 12; step++) {
      const config = snapshot(4, step);
      expect(config.clips.slice(4)).toEqual(lakes);
      expect(config.tracks).toContainEqual(expect.objectContaining({ id: 'V2', role: 'source', volume: 0 }));
    }
    expect([4, 7, 8, 9].map((step) => snapshot(4, step).clips[3].volume)).toEqual([0.6, 0.4, 0.6, 0.75]);
    // The part of Edit still visible on the way into Vision holds the
    // selected version, even in the middle of the opening trim.
    for (let step = 0; step <= 12; step++) {
      expect(snapshot(5, step)).toEqual(snapshot(4, step));
    }
    expect(snapshot(4, 12)).toEqual(snapshot(4, 6));
    expect([10, 11, 12].map((step) => snapshot(4, step).clips[2].transition?.duration)).toEqual([
      0.75, 2, 1.5,
    ]);
    expect(snapshot(4, 6).clips[2]).toMatchObject({ at: 22, from: 2, to: 8 });
    expect(base.timeline.clips).toHaveLength(3);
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
      view.rerender(frame(4));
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
          <JourneyPublisher session={session} />
          <Capture />
        </PublicAstridEditorProvider>
      </JourneyContext.Provider>
    );
    const view = render(frame(1, 0));
    const adopted = async (version: number, count: number) =>
      waitFor(() =>
        expect(view.container.querySelector('output')?.textContent).toBe(`${version}/${count}/0`),
      );
    await adopted(1, 3);
    view.rerender(frame(4, 6));
    await adopted(2, 9);
    view.rerender(frame(3, 0));
    await adopted(3, 4);
    view.rerender(frame(3, 7));
    view.rerender(frame(1, 0));
    await adopted(5, 3);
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
    view.rerender(frame(3, 7));
    await waitFor(() => expect(delayed).toHaveBeenCalled());
    view.rerender(frame(1, 0));
    release();
    await waitFor(() => expect(view.container.querySelector('output')?.textContent).toMatch(/\/3\/0$/));
    view.rerender(frame(4, 3));
    await adopted(8, 9);
    expect(save).not.toHaveBeenCalled();
    expect(draft).not.toHaveBeenCalled();
    draft.mockRestore();
    view.unmount();
  });
});
