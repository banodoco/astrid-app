// @vitest-environment jsdom
import { createElement } from 'react';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ExtensionContext, PanelPreviewService, PanelVideoAdapter, TimelineClipSummary, TimelineSnapshot, TranscriptPanelAdapter, TranscriptPanelSnapshot, TranscriptSourceRow } from '@astrid/editor-sdk';
import { TranscriptPanel, playedFromReader, projectPlayedOccurrences } from '@astrid/packs/rendering/ui/transcript/TranscriptPanel';

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const source: TranscriptSourceRow = {
  sourceItemId: 'line',
  sourceId: 'default',
  assetId: 'media',
  start: 0,
  end: 2,
  text: 'Hello world.',
  words: [
    { id: 'hello', text: 'Hello', start: 0.2, end: 0.7 },
    { id: 'world', text: 'world', start: 1, end: 1.5 },
  ],
};

function occurrence(id: string, clipId: string, offset: number, firstTiming: 'word' | 'outside' | 'unusable' = 'word', secondTiming: 'word' | 'outside' | 'unusable' = 'word') {
  return {
    id,
    sourceItemId: source.sourceItemId,
    sourceId: source.sourceId,
    assetId: source.assetId,
    clipId,
    timelineStart: offset,
    timelineEnd: offset + 2,
    words: [
      { ...source.words![0], timing: firstTiming, timelineStart: firstTiming === 'word' ? offset + 0.2 : null, timelineEnd: firstTiming === 'word' ? offset + 0.7 : null },
      { ...source.words![1], timing: secondTiming, timelineStart: secondTiming === 'word' ? offset + 1 : null, timelineEnd: secondTiming === 'word' ? offset + 1.5 : null },
    ],
  };
}

function setup(occurrences = [occurrence('first', 'clip-1', 2)], timeline?: TimelineSnapshot) {
  vi.useFakeTimers();
  const snapshot: TranscriptPanelSnapshot = { sources: [source], occurrences };
  const adapter = {
    getSnapshot: () => snapshot,
    subscribe: () => ({ dispose: vi.fn() }),
    getMediaChoices: () => [{ assetId: 'media', label: 'Interview.mp4', kind: 'video' as const }],
    getPlayback: () => ({ playing: [], focused: null, assetId: null, sourceId: null, playingWordIds: [] }),
    selectSource: (_selection: unknown, selected: unknown) => selected,
    seek: () => ({ ok: false as const, reason: 'unavailable' as const }),
  } as unknown as TranscriptPanelAdapter;
  const dispose = vi.fn();
  const showFrame = vi.fn<PanelPreviewService['showFrame']>(() => ({ dispose }));
  const video = {
    transcript: adapter,
    preview: { showFrame } satisfies PanelPreviewService,
    seek: vi.fn(),
    view: {
      subscribe: () => ({ dispose: vi.fn() }),
      getSnapshot: () => ({ playhead: { time: 0, isPlaying: false } }),
    },
  } satisfies PanelVideoAdapter;
  const panel = (visible = true) => createElement(TranscriptPanel, {
    context: (timeline ? { creative: { reader: { snapshot: () => timeline } } } : {}) as ExtensionContext,
    instanceId: 'editor:transcript',
    visible,
    video,
  });
  const view = render(panel());
  return { ...view, panel, showFrame, dispose };
}

function hover(view: ReturnType<typeof setup>, word: Element) {
  fireEvent.mouseEnter(word);
  act(() => { vi.advanceTimersByTime(150); });
}

describe('TranscriptPanel word frame preview', () => {
  it('waits 150ms and cancels a pending preview while sweeping across words', () => {
    const view = setup();
    const words = view.getByRole('group', { name: 'Transcript text' }).querySelectorAll('[data-word-id]');
    fireEvent.mouseEnter(words[0]);
    act(() => { vi.advanceTimersByTime(149); });
    expect(view.showFrame).not.toHaveBeenCalled();

    fireEvent.mouseLeave(words[0]);
    fireEvent.mouseEnter(words[1]);
    act(() => { vi.advanceTimersByTime(149); });
    expect(view.showFrame).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(1); });
    expect(view.showFrame).toHaveBeenCalledOnce();
    expect(view.showFrame.mock.calls[0][0].seconds).toBe(3);
  });

  it('anchors the delayed preview to the word and disposes it on leave', () => {
    const view = setup();
    const word = view.getByText('Hello');
    vi.spyOn(word, 'getBoundingClientRect').mockReturnValue({ left: 10, top: 20, width: 30, height: 12 } as DOMRect);

    hover(view, word);

    expect(view.showFrame).toHaveBeenCalledWith({
      seconds: 2.2,
      anchor: { left: 10, top: 20, width: 30, height: 12 },
    });
    fireEvent.mouseLeave(word);
    expect(view.dispose).toHaveBeenCalledOnce();
  });

  it('does not preview words outside the occurrence or with unusable timing', () => {
    const view = setup([occurrence('first', 'clip-1', 2, 'outside', 'unusable')]);
    const words = view.getByRole('group', { name: 'Transcript text' }).querySelectorAll('[data-word-id]');
    expect([...words].some((word) => word.getAttribute('data-word-id') === 'hello')).toBe(false);
    const unusable = view.getByText('world');
    fireEvent.mouseEnter(unusable);
    act(() => { vi.advanceTimersByTime(300); });
    expect(view.showFrame).not.toHaveBeenCalled();
  });

  it('uses the repeated occurrence timeline projection for the hovered word', () => {
    const view = setup([
      occurrence('first', 'clip-1', 2),
      occurrence('repeat', 'clip-2', 12),
    ]);
    const helloWords = view.getAllByText('Hello');

    hover(view, helloWords[1]);

    expect(view.showFrame).toHaveBeenCalledWith(expect.objectContaining({ seconds: 12.2 }));
  });

  it('disposes the preview when the panel is hidden, scrolled, or unmounted', () => {
    const hidden = setup();
    hover(hidden, hidden.container.querySelector('[data-word-id="hello"]')!);
    hidden.rerender(hidden.panel(false));
    expect(hidden.dispose).toHaveBeenCalledOnce();

    const scrolled = setup();
    hover(scrolled, scrolled.container.querySelector('[data-word-id="hello"]')!);
    fireEvent.scroll(scrolled.container.querySelector('[data-testid="transcript-reading-area"]')!);
    expect(scrolled.dispose).toHaveBeenCalledOnce();

    const unmounted = setup();
    hover(unmounted, unmounted.container.querySelector('[data-word-id="hello"]')!);
    unmounted.unmount();
    expect(unmounted.dispose).toHaveBeenCalledOnce();
  });
});

describe('TS-15 transcript output words', () => {
  const clip = (id: string, status: TimelineClipSummary['status'], renders: boolean, at: number, track = 'main'): TimelineClipSummary => ({
    id, status, renders, track, at, duration: 2, assetKey: source.assetId, assetKind: 'video', managed: false,
  });
  const timeline: TimelineSnapshot = {
    projectId: 'project', baseVersion: 1, currentVersion: 1, extensionRequirements: [],
    assetKeys: [source.assetId], app: {},
    tracks: [
      { id: 'main', kind: 'visual', label: 'Main', status: 'output', renders: true, muted: false },
      { id: 'ref', kind: 'visual', label: 'Reference', status: 'reference', renders: false, muted: false },
    ],
    clips: [
      clip('output', 'output', true, 0),
      clip('draft', 'draft', false, 2),
      clip('reference', 'reference', false, 4, 'ref'),
      clip('guide', 'guide', false, 6),
      clip('previs', 'previs', false, 8),
      clip('custom-off', 'x-hidden', false, 10),
      clip('custom-on', 'x-approved', true, 12),
      clip('explicit-output', 'output', true, 14, 'ref'),
    ],
    shots: [{ id: 'placement', shotId: 'shot', name: 'Shot', at: 16, duration: 4, clips: [
      clip('placed-off', 'draft', false, 16),
      clip('placed-on', 'output', true, 18),
    ] }],
  };

  it('projects words only from effective rendering clips, including placed clips and overrides', () => {
    const played = playedFromReader(timeline);
    const words = projectPlayedOccurrences(played.clips, [source]);
    expect(words.map(occurrence => [occurrence.clipId, occurrence.words.map(word => word.text)])).toEqual([
      ['output', ['Hello', 'world']],
      ['custom-on', ['Hello', 'world']],
      ['explicit-output', ['Hello', 'world']],
      ['placed-on', ['Hello', 'world']],
    ]);
    expect(played.clips.find(clip => clip.id === 'placed-on')?.placementId).toBe('placement');
  });

  it('hovers reader-projected words only in clips whose effective status renders', () => {
    const view = setup([], timeline);
    const text = view.getByRole('group', { name: 'Transcript text' });
    expect([...text.querySelectorAll('[data-occurrence]')].map(line => line.getAttribute('data-occurrence'))).toEqual([
      'line@output', 'line@custom-on', 'line@explicit-output', 'line@placed-on',
    ]);
    const explicitOutput = text.querySelector('[data-occurrence="line@explicit-output"] [data-word-id="hello"]');
    expect(explicitOutput).not.toBeNull();
    hover(view, explicitOutput!);
    expect(view.showFrame).toHaveBeenCalledOnce();
    expect(view.showFrame).toHaveBeenLastCalledWith(expect.objectContaining({ seconds: 14.2 }));
    fireEvent.mouseLeave(explicitOutput!);
    const placedOutput = text.querySelector('[data-occurrence="line@placed-on"] [data-word-id="hello"]');
    expect(placedOutput).not.toBeNull();
    hover(view, placedOutput!);
    expect(view.showFrame).toHaveBeenCalledTimes(2);
    expect(view.showFrame).toHaveBeenLastCalledWith(expect.objectContaining({ seconds: 18.2 }));
  });
});
