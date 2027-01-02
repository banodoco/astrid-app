import React, { useCallback, useRef, useState } from 'react';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  RemotionPreview,
  type PreviewHandle,
} from '@/tools/video-editor/components/PreviewPanel/RemotionPreview';
import { TimeRuler } from '@/tools/video-editor/components/TimelineEditor/TimeRuler';
import { useTimelineSync } from '@/tools/video-editor/hooks/useTimelineSync';
import { PANEL_PREVIEW_MAIN } from '@/tools/video-editor/runtime/panelSlotRegistry';

vi.mock('@/tools/video-editor/compositions/TimelineRenderer', () => ({
  TimelineRenderer: () => null,
}));

/**
 * Every mocked `<Player>` instance, in mount order. The fixture mounts the sibling
 * live player first and the focused panel's player second, so mount order is the
 * role each one plays — fixed when it mounts, never by a later render.
 */
const boundary = vi.hoisted(() => {
  const players: any[] = [];
  return {
    players,
    events: [] as any[],
    /** The focused panel's player: the one the ruler's gestures and frame reports address. */
    get focused() {
      return players[1] ?? null;
    },
    /** The sibling live player beside it, whose frames must never reach the shared clock. */
    get sibling() {
      return players[0] ?? null;
    },
    /** The focused panel's handle, the one production's target panel resolves to. */
    get player() {
      return players[1]?.handle ?? null;
    },
  };
});

vi.mock('@remotion/player', async () => {
  const ReactModule = await import('react');
  return {
    Player: ReactModule.forwardRef(function Player(props: any, ref: any) {
      const mounted = ReactModule.useRef<any>(null);
      if (!mounted.current) {
        let frame = props.initialFrame;
        let playing = false;
        const listeners = new Map<string, Set<(event: { detail?: any }) => void>>();
        const emit = (name: string, detail?: any) => {
          for (const listener of listeners.get(name) ?? []) {
            listener({ detail });
          }
        };
        mounted.current = {
          props,
          listeners,
          handle: {
            seekTo: vi.fn((next: number) => {
              frame = next;
              boundary.events.push({
                kind: 'seek',
                frame,
                fps: mounted.current.props.fps,
                config: mounted.current.props.inputProps.config.output.file,
              });
            }),
            getCurrentFrame: vi.fn(() => frame),
            isPlaying: vi.fn(() => playing),
            play: vi.fn(() => {
              playing = true;
              emit('play');
            }),
            pause: vi.fn(() => {
              playing = false;
              emit('pause');
            }),
            toggle: vi.fn(() => {
              playing = !playing;
              emit(playing ? 'play' : 'pause');
            }),
            addEventListener: (name: string, listener: any) => {
              if (!listeners.has(name)) {
                listeners.set(name, new Set());
              }
              listeners.get(name)!.add(listener);
            },
            removeEventListener: (name: string, listener: any) => {
              listeners.get(name)?.delete(listener);
            },
          },
        };
        boundary.players.push(mounted.current);
      }
      mounted.current.props = props;
      ReactModule.useImperativeHandle(ref, () => mounted.current.handle, []);
      return <div data-testid="external-player" />;
    }),
  };
});

const timelineConfig = {
  output: { fps: 30, resolution: '1280x720', file: 'pointerup' },
  tracks: [{ id: 'V1', kind: 'visual', label: 'V1' }],
  clips: [{ id: 'pointerup', at: 0, track: 'V1', clipType: 'hold', hold: 10 }],
  registry: {},
} as any;

let raf = new Map<number, FrameRequestCallback>();
let nextRaf = 0;
let clock = 1000;
let observed: any;
let modalities: Array<string | null | undefined> = [];

function flushFrame() {
  act(() => {
    const callbacks = [...raf.values()];
    raf.clear();
    for (const callback of callbacks) callback(clock);
  });
}

function settle() {
  for (let attempt = 0; attempt < 8; attempt += 1) {
    act(() => {
      vi.advanceTimersByTime(150);
    });
    if (!raf.size) return;
    flushFrame();
  }
  expect(raf.size, 'finite RAF work exhausted').toBe(0);
}

/** A real one-argument frame report, exactly as `RemotionPreview` receives it from `frameupdate`. */
function reportFrame(player: any, frame: number) {
  act(() => {
    for (const listener of player.listeners.get('frameupdate') ?? []) {
      listener({ detail: { frame } });
    }
  });
}

/** The focused panel's player reports a frame: production's frame → `onTimeUpdate(seconds)` path. */
function emitFrame(frame: number) {
  reportFrame(boundary.focused, frame);
}

/** The sibling live player reports its own frames, which the synchroniser must discard (Plan 24 `RS1.7`). */
function emitSiblingFrame(frame: number) {
  reportFrame(boundary.sibling, frame);
}


function Pointer(name: string, options: any) {
  class TestPointerEvent extends MouseEvent {
    pointerId: number;
    pointerType: string;

    constructor() {
      super(name, options);
      this.pointerId = options.pointerId ?? 1;
      this.pointerType = options.pointerType ?? 'mouse';
    }
  }
  return new TestPointerEvent();
}

function point(
  target: Element,
  kind: string,
  x: number,
  pointerId = 7,
  pointerType = 'mouse',
) {
  fireEvent(target, Pointer(kind, { bubbles: true, clientX: x, pointerId, pointerType, button: 0 }));
}

/**
 * The panel under the artist's hand: what production resolves to when it addresses
 * the focused player (Plan 24 `RS1.5`/`RS1.7`).
 */
const FOCUSED_PANEL_ID = PANEL_PREVIEW_MAIN;
/** A second live player beside it, whose frames must never move the one shared clock. */
const SIBLING_PANEL_ID = 'preview:side';

function OwnerChain({scrollLeft}: {scrollLeft: number}) {
  const previewRef = useRef<PreviewHandle>(null);
  const siblingRef = useRef<PreviewHandle>(null);
  const playerContainerRef = useRef<HTMLDivElement>(null);
  const siblingContainerRef = useRef<HTMLDivElement>(null);
  const timelineRef = useRef({ setTime: vi.fn() } as any);
  const fromPreview = useRef(false);
  const fromTimeline = useRef(false);
  const [time, setTime] = useState(0);
  const [owner, setOwner] = useState<any>('none');
  const forwards = useRef<Array<[string, number]>>([]);
  const captures = useRef(new Set<number>());
  const sync = useTimelineSync({
    timelineRef,
    // Stable, as production publishes it (Plan 24 `RS1.5`): the synchroniser's
    // focus re-baseline must run on a focus change, not on every render.
    resolvePreviewHandle: useCallback(() => previewRef.current, []),
    // The panel the synchroniser addresses: production reads it from the store, where
    // demonstrated focus (or the shell's declared panel) is what the artist is in.
    targetPanelId: FOCUSED_PANEL_ID,
    setCurrentTime: setTime,
    isSyncingFromPreview: fromPreview,
    isSyncingFromTimeline: fromTimeline,
  });
  observed = {
    previewRef,
    siblingRef,
    fromPreview,
    fromTimeline,
    timelineRef,
    forwards: forwards.current,
    time,
    owner,
    captures: captures.current,
  };

  return (
    <>
      {/* Two live players, mounted the way the shell mounts them. Each hands its own
          player's one-argument frame report on under its own panel id, and the
          synchroniser keeps only the focused panel's (Plan 24 `RS1.7`). The sibling
          mounts first so mount order gives `boundary` each player its role. */}
      <RemotionPreview
        ref={siblingRef}
        config={timelineConfig}
        panelId={SIBLING_PANEL_ID}
        onTimeUpdate={(seconds) => sync.onPreviewTimeUpdate(SIBLING_PANEL_ID, seconds)}
        playerContainerRef={siblingContainerRef}
      />
      <RemotionPreview
        ref={previewRef}
        config={timelineConfig}
        panelId={FOCUSED_PANEL_ID}
        onTimeUpdate={(seconds) => sync.onPreviewTimeUpdate(FOCUSED_PANEL_ID, seconds)}
        playerContainerRef={playerContainerRef}
      />
      <TimeRuler
        scale={10}
        scaleWidth={100}
        scaleSplitCount={10}
        startLeft={0}
        scrollLeft={scrollLeft}
        totalWidth={100}
        gestureOwner={owner}
        setGestureOwner={setOwner}
        setInputModalityFromPointerType={(pointerType) => {
          modalities.push(pointerType);
          return pointerType === 'touch' ? 'touch' : 'mouse';
        }}
        onClickTimeArea={(nextTime) => {
          forwards.current.push(['click', nextTime]);
          sync.onClickTimeArea(nextTime);
        }}
        onCursorDrag={(nextTime) => {
          forwards.current.push(['drag', nextTime]);
          sync.onCursorDrag(nextTime);
        }}
      />
    </>
  );
}

function mountedRuler(scrollLeft = 0) {
  const view = render(<OwnerChain scrollLeft={scrollLeft} />);
  settle();
  const ruler = view.getByTestId('timeline-ruler');
  const hit = ruler.lastElementChild!;
  const captures = observed.captures as Set<number>;
  Object.assign(hit, {
    setPointerCapture: (pointerId: number) => captures.add(pointerId),
    hasPointerCapture: (pointerId: number) => captures.has(pointerId),
    releasePointerCapture: (pointerId: number) => captures.delete(pointerId),
  });
  ruler.getBoundingClientRect = () =>
    ({
      left: 0,
      right: 100,
      top: 0,
      bottom: 30,
      width: 100,
      height: 30,
      x: 0,
      y: 0,
      toJSON() {},
    }) as DOMRect;
  return { ruler, hit, captures };
}

function beginDrag(hit: Element, pointerType = 'mouse') {
  point(hit, 'pointerdown', 0, 7, pointerType);
  point(hit, 'pointermove', 5, 7, pointerType);
}

beforeEach(() => {
  vi.useFakeTimers();
  boundary.players.length = 0;
  boundary.events = [];
  raf = new Map();
  nextRaf = 0;
  clock = 1000;
  observed = null;
  modalities = [];
  vi.spyOn(performance, 'now').mockImplementation(() => clock);
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
    raf.set(++nextRaf, callback);
    return nextRaf;
  });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => raf.delete(id));
  vi.stubGlobal('PointerEvent', class extends MouseEvent {
    pointerId: number;
    pointerType: string;

    constructor(name: string, options: any) {
      super(name, options);
      this.pointerId = options.pointerId ?? 1;
      this.pointerType = options.pointerType ?? 'mouse';
    }
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

it.each([0.5, 2])('seeks to the displayed tick on taps and drags inside a %sx scaled editor', (scale) => {
  const { ruler, hit } = mountedRuler(10);
  Object.defineProperty(ruler, 'offsetWidth', { value: 100 });
  ruler.getBoundingClientRect = () => new DOMRect(17, 0, 100 * scale, 30 * scale);
  const touch = (type: string, localX: number) => point(hit, type, 17 + localX * scale, 7, 'touch');

  touch('pointerdown', 20);
  touch('pointerup', 20);
  settle();
  expect(boundary.player.seekTo).toHaveBeenLastCalledWith(90);

  touch('pointerdown', 20);
  touch('pointermove', 40);
  flushFrame();
  touch('pointerup', 60);
  settle();
  expect(observed.forwards).toEqual([['click', 3], ['drag', 5], ['click', 7]]);
  expect(boundary.player.seekTo).toHaveBeenLastCalledWith(210);
});

it.each([[0, 100], [100, 0], [100, 99.5], [100, 100.4]])(
  'keeps one-to-one seeking for unmeasured or rounded widths (%i layout, %f displayed)', (layout, displayed) => {
    const { ruler, hit } = mountedRuler();
    Object.defineProperty(ruler, 'offsetWidth', { value: layout });
    ruler.getBoundingClientRect = () => new DOMRect(17, 0, displayed, 30);
    point(hit, 'pointerdown', 57);
    point(hit, 'pointerup', 57);
    settle();
    expect(observed.forwards).toEqual([['click', 4]]);
  },
);

it('commits the final release through explicit seek while preview feedback holds the drag guard', () => {
  const { hit, captures } = mountedRuler();
  beginDrag(hit);
  flushFrame();
  expect(boundary.player.seekTo).toHaveBeenLastCalledWith(15);

  emitFrame(15);
  expect(observed.fromPreview.current, 'actual preview callback enters held-RAF branch').toBe(true);
  // The focused panel's own frame report (15 frames at the timeline's 30 fps) reaches the
  // shared playhead: the fixture delivers it as the player does, one argument of seconds.
  expect(observed.timelineRef.current.setTime, 'the focused panel\'s frames drive the playhead').toHaveBeenLastCalledWith(0.5);
  point(hit, 'pointermove', 7);
  expect(boundary.player.seekTo).toHaveBeenCalledTimes(1);
  expect(observed.fromPreview.current).toBe(true);
  point(hit, 'pointerup', 10);
  settle();

  expect(observed.forwards).toEqual([['drag', 0.5], ['drag', 0.7], ['click', 1]]);
  expect(boundary.events.map((event: any) => event.frame)).toEqual([15, 30]);
  expect(observed.time).toBe(1);
  expect(captures.size).toBe(0);
  expect(observed.owner).toBe('none');
  expect(boundary.player.play).not.toHaveBeenCalled();
});

it('commits a completed drag after the preview guard clears', () => {
  const { hit } = mountedRuler();
  beginDrag(hit);
  flushFrame();
  emitFrame(15);
  expect(observed.fromPreview.current).toBe(true);
  flushFrame();
  expect(observed.fromPreview.current).toBe(false);

  point(hit, 'pointerup', 10);
  settle();

  expect(observed.forwards).toEqual([['drag', 0.5], ['click', 1]]);
  expect(boundary.player.seekTo).toHaveBeenLastCalledWith(30);
  expect(boundary.player.play).not.toHaveBeenCalled();
});

it('keeps mouse clicks, touch taps, and touch drags on the explicit seek path', () => {
  const { hit } = mountedRuler();

  point(hit, 'pointerdown', 10, 7, 'mouse');
  point(hit, 'pointerup', 20, 7, 'mouse');
  settle();
  expect(observed.forwards).toEqual([['click', 2]]);
  expect(boundary.player.seekTo).toHaveBeenLastCalledWith(60);

  point(hit, 'pointerdown', 20, 8, 'touch');
  point(hit, 'pointerup', 30, 8, 'touch');
  settle();
  point(hit, 'pointerdown', 0, 9, 'touch');
  point(hit, 'pointermove', 5, 9, 'touch');
  flushFrame();
  point(hit, 'pointerup', 10, 9, 'touch');
  settle();

  expect(observed.forwards).toEqual([['click', 2], ['click', 3], ['drag', 0.5], ['click', 1]]);
  expect(modalities).toEqual(['mouse', 'touch', 'touch']);
  expect(boundary.player.seekTo).toHaveBeenLastCalledWith(30);
  expect(boundary.player.play).not.toHaveBeenCalled();
});

it('suppresses timeline-origin frame feedback and avoids recursive seeks during drag', () => {
  const { hit } = mountedRuler();
  beginDrag(hit);
  expect(observed.fromTimeline.current).toBe(true);
  // The drag is the source: a report arriving while it runs writes the clock no further
  // time, which is the write that would seek the player again from inside its own callback.
  const writesBeforeTheReport = observed.timelineRef.current.setTime.mock.calls.length;
  emitFrame(6);

  expect(observed.timelineRef.current.setTime).toHaveBeenCalledTimes(writesBeforeTheReport);
  expect(boundary.player.seekTo).toHaveBeenCalledTimes(1);
  expect(boundary.player.seekTo).toHaveBeenLastCalledWith(15);

  flushFrame();
  point(hit, 'pointerup', 10);
  settle();
  expect(boundary.player.seekTo).toHaveBeenCalledTimes(2);
  expect(boundary.player.seekTo).toHaveBeenLastCalledWith(30);
  expect(boundary.player.play).not.toHaveBeenCalled();
});

it('takes the clock from the focused panel\'s frames and discards the sibling player\'s', () => {
  mountedRuler();
  const writes = observed.timelineRef.current.setTime.mock.calls.length;

  // The focused panel's player reports a frame; 15 frames at 30 fps is 0.5 s.
  emitFrame(15);
  expect(observed.timelineRef.current.setTime).toHaveBeenLastCalledWith(0.5);
  expect(observed.time, 'the timecode follows the focused picture').toBe(0.5);
  expect(observed.fromPreview.current, 'the report entered the preview-feedback guard').toBe(true);
  flushFrame();
  expect(observed.fromPreview.current, 'the guard releases on the next frame').toBe(false);

  // The sibling live player reports its own frames. Two players, one clock (Plan 24 `RS1.7`).
  emitSiblingFrame(90);
  expect(observed.timelineRef.current.setTime).toHaveBeenCalledTimes(writes + 1);
  expect(observed.timelineRef.current.setTime).toHaveBeenLastCalledWith(0.5);
  expect(observed.time).toBe(0.5);
  expect(observed.fromPreview.current).toBe(false);
});

it('commands only the focused panel\'s player, never the sibling\'s', () => {
  const { hit } = mountedRuler();
  beginDrag(hit);
  flushFrame();
  point(hit, 'pointerup', 10);
  settle();

  expect(boundary.player.seekTo).toHaveBeenLastCalledWith(30);
  expect(boundary.sibling.handle.seekTo).not.toHaveBeenCalled();
  expect(boundary.sibling.handle.play).not.toHaveBeenCalled();
});

it('keeps only the latest final target when release arrives during active seek work', () => {
  const { hit } = mountedRuler();
  beginDrag(hit);
  point(hit, 'pointermove', 7);
  expect(raf.size, 'first seek remains in bounded pending work').toBeGreaterThan(0);
  point(hit, 'pointerup', 10);

  settle();

  expect(observed.forwards).toEqual([['drag', 0.5], ['drag', 0.7], ['click', 1]]);
  expect(boundary.player.seekTo).toHaveBeenCalledTimes(2);
  expect(boundary.events.map((event: any) => event.frame)).toEqual([15, 30]);
  expect(boundary.player.play).not.toHaveBeenCalled();
});

it('ignores mismatched release and cancel, and a repeated matching cancel only releases its session', () => {
  const { hit, captures } = mountedRuler();
  beginDrag(hit);
  point(hit, 'pointercancel', 10, 8);
  expect(observed.owner).toBe('ruler');
  expect(captures.has(7)).toBe(true);
  expect(observed.forwards).toEqual([['drag', 0.5]]);

  point(hit, 'pointercancel', 10, 7);
  point(hit, 'pointercancel', 10, 7);
  settle();

  expect(observed.forwards).toEqual([['drag', 0.5]]);
  expect(boundary.player.seekTo).toHaveBeenCalledTimes(1);
  expect(boundary.player.seekTo).toHaveBeenLastCalledWith(15);
  expect(captures.size).toBe(0);
  expect(observed.owner).toBe('none');
});

it('ignores mismatched and repeated pointer-up after one successful final commit', () => {
  const { hit, captures } = mountedRuler();
  beginDrag(hit);
  point(hit, 'pointerup', 10, 8);
  expect(observed.owner).toBe('ruler');
  expect(captures.has(7)).toBe(true);
  expect(observed.forwards).toEqual([['drag', 0.5]]);

  point(hit, 'pointerup', 10, 7);
  point(hit, 'pointerup', 10, 7);
  settle();

  expect(observed.forwards).toEqual([['drag', 0.5], ['click', 1]]);
  expect(boundary.player.seekTo).toHaveBeenCalledTimes(2);
  expect(boundary.player.seekTo).toHaveBeenLastCalledWith(30);
  expect(captures.size).toBe(0);
  expect(observed.owner).toBe('none');
});

it('preserves an explicit pause made before the final release', () => {
  const { hit } = mountedRuler();
  act(() => observed.previewRef.current!.play());
  flushFrame();
  expect(boundary.player.isPlaying()).toBe(true);

  beginDrag(hit);
  settle();
  expect(boundary.player.isPlaying()).toBe(true);
  act(() => observed.previewRef.current!.pause());
  expect(boundary.player.isPlaying()).toBe(false);
  const playCallsBeforeFinalRelease = boundary.player.play.mock.calls.length;

  point(hit, 'pointerup', 10);
  settle();

  expect(observed.forwards).toEqual([['drag', 0.5], ['click', 1]]);
  expect(boundary.player.seekTo).toHaveBeenLastCalledWith(30);
  expect(boundary.player.isPlaying()).toBe(false);
  expect(boundary.player.play).toHaveBeenCalledTimes(playCallsBeforeFinalRelease);
});
