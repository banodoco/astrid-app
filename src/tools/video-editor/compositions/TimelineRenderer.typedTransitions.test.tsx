// @vitest-environment jsdom
import type { ReactNode } from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ASTRID_TRANSITION_CATALOG } from '../runtime/astrid-element-catalog';
import { INSTALLED_ASTRID_ELEMENT_HOST as host } from '../runtime/astrid-element-components';
import type { ResolvedTimelineClip } from '../types';
import { TimelineRenderer } from './TimelineRenderer';

// Use local frame four, halfway through the typed transitions.
vi.mock('remotion', async (original) => ({
  ...await original<typeof import('remotion')>(),
  useCurrentFrame: () => 4,
  useVideoConfig: () => ({ fps: 30, width: 1280, height: 720, durationInFrames: 120 }),
  useRemotionEnvironment: () => ({ isRendering: false, isClientSideRendering: false }),
  Sequence: ({ children }: { children: ReactNode }) => <>{children}</>,
  Img: () => <img alt="incoming" />,
}));

afterEach(cleanup);

const transitions = [
  { id: 'slide-push', style: { transform: 'translateX(50%)' } },
  { id: 'wipe', style: { clipPath: 'inset(0 50% 0 0)' } },
  { id: 'zoom-through', style: { opacity: '0.5', transform: 'scale(1.06)' } },
];

function renderTimeline(incoming: ResolvedTimelineClip) {
  return <TimelineRenderer astridElementHost={host} config={{
    output: { resolution: '1280x720', fps: 30, file: 'preview.mp4' },
    tracks: [{ id: 'V1', kind: 'visual', label: 'V1' }],
    registry: {},
    clips: [
      { id: 'a', track: 'V1', at: 0, hold: 2, clipType: 'text', text: { content: 'outgoing' } },
      incoming,
    ],
  }} />;
}

describe.each(['text', 'image'] as const)('TimelineRenderer incoming %s clip', (clipType) => {
  const clip: ResolvedTimelineClip = {
    id: 'b', track: 'V1', at: 2, hold: 2, clipType,
    ...(clipType === 'text'
      ? { text: { content: 'incoming' } }
      : { assetEntry: { src: 'incoming.png', type: 'image', resolution: '1280x720' } }),
  };
  const content = () => clipType === 'text' ? screen.queryByText('incoming') : screen.queryByAltText('incoming');

  function transitionStyle() {
    const body = content();
    expect(body).toBeInTheDocument();
    // VisualClip places the image in a viewport inside the transition.
    return (clipType === 'text' ? body?.parentElement : body?.parentElement?.parentElement)?.style;
  }

  describe.each(transitions)('typed $id', ({ id, style }) => {
    const row = ASTRID_TRANSITION_CATALOG.find(entry => entry.transitionId === id && entry.packId === 'rendering')!;
    const elementRef = { id, kind: 'transition' as const, packId: row.packId, revision: row.revision };
    const transition = { type: id, duration: 8 / 30, revision: row.revision };
    const saved = { ...clip, elementRef, transition };

    it('renders the exact saved identity', () => {
      render(renderTimeline(saved));
      expect(screen.queryByTestId('missing-transition-placeholder')).toBeNull();
      expect(transitionStyle()).toMatchObject(style);
    });

    // A reopened document can contain stale pins or a competing renderer ID.
    const stale = 'sha256:' + '0'.repeat(64);
    it.each([
      { reason: 'conflicting id', transition: { ...transition, id: id === 'wipe' ? 'slide-push' : 'wipe' } },
      { reason: 'conflicting type', transition: { ...transition, type: 'fade' } },
      { reason: 'missing element reference', elementRef: undefined },
      { reason: 'revision only with competing id', elementRef: undefined, transition: { ...transition, id: 'crossfade' } },
      { reason: 'revision only with competing type', elementRef: undefined, transition: { ...transition, id, type: 'cross-fade' } },
      { reason: 'wrong pack', elementRef: { ...elementRef, packId: 'other' } },
      { reason: 'missing pack', elementRef: { ...elementRef, packId: undefined } },
      { reason: 'wrong element revision', elementRef: { ...elementRef, revision: stale } },
      { reason: 'wrong transition revision', transition: { ...transition, revision: stale } },
      { reason: 'stale matching revisions', elementRef: { ...elementRef, revision: stale }, transition: { ...transition, revision: stale } },
    ])('shows a diagnostic for $reason', ({ reason: _reason, ...mismatch }) => {
      render(renderTimeline({ ...saved, ...mismatch }));
      expect(screen.queryByTestId('missing-transition-placeholder')).toHaveAttribute('data-clip-id', clip.id);
      expect(content()).toBeNull();
    });
  });

  it.each(['cross-fade', 'crossfade'])('preserves %s with a revision and no element reference', (type) => {
    render(renderTimeline({ ...clip, transition: { type, duration: 1, revision: 'astrid-rev-1' } }));
    expect(screen.queryByTestId('missing-transition-placeholder')).toBeNull();
    expect(Number(transitionStyle()?.opacity)).toBeCloseTo(4 / 30);
  });

  it('preserves untyped legacy transitions', () => {
    render(renderTimeline({ ...clip, transition: { type: 'wipe', duration: 8 / 30 } }));
    expect(screen.queryByTestId('missing-transition-placeholder')).toBeNull();
    expect(transitionStyle()?.clipPath).toBe('inset(0 50% 0 0)');
  });
});
