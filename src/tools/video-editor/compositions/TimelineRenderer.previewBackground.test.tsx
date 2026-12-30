// @vitest-environment jsdom
//
// Bug #1909: in empty shot windows the editor preview background was pure
// black, while renders use the theme background (`theme.visual.color.bg`,
// default `#050814` from @banodoco/timeline-composition's DEFAULT_THEME).
// The preview root must use that same theme background source.

import type { PropsWithChildren } from 'react';
import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { TimelineRenderer } from '@/tools/video-editor/compositions/TimelineRenderer';
import { INSTALLED_ASTRID_ELEMENT_HOST } from '@/tools/video-editor/runtime/astrid-element-components';
import { SequenceComponentRegistryProvider } from '@/tools/video-editor/sequences/SequenceComponentRegistryContext';
import type { ResolvedTimelineConfig } from '@/tools/video-editor/types';

vi.mock('remotion', async () => ({
  delayRender: () => 0,
  continueRender: () => {},
  AbsoluteFill: ({ children, style, ...props }: PropsWithChildren<{
    style?: { backgroundColor?: string };
  } & Record<string, unknown>>) => (
    <div
      data-testid="absolute-fill"
      data-bg={style?.backgroundColor}
      style={style}
      {...props}
    >
      {children}
    </div>
  ),
  Sequence: ({ children, ...props }: PropsWithChildren<Record<string, unknown>>) => (
    <div data-testid="sequence" {...props}>{children}</div>
  ),
  useCurrentFrame: () => 0,
  useRemotionEnvironment: () => ({ isRendering: false, isClientSideRendering: false }),
  useVideoConfig: () => ({ fps: 30, width: 1920, height: 1080 }),
}));

vi.mock('@/tools/video-editor/compositions/AudioAnalysisProvider', () => ({
  AudioAnalysisProvider: ({ children }: PropsWithChildren) => <>{children}</>,
}));

const buildEmptyConfig = (overrides?: Partial<ResolvedTimelineConfig>): ResolvedTimelineConfig => ({
  output: { resolution: '1920x1080', fps: 30, file: 'out.mp4' },
  tracks: [{ id: 'V1', kind: 'visual', label: 'V1' }],
  clips: [],
  registry: {},
  ...overrides,
});

const renderRootBackground = (config: ResolvedTimelineConfig): string | null => {
  render(
    <SequenceComponentRegistryProvider components={[]}>
      <TimelineRenderer astridElementHost={INSTALLED_ASTRID_ELEMENT_HOST} config={config} />
    </SequenceComponentRegistryProvider>,
  );
  // The outermost AbsoluteFill is the preview root (first in document order).
  return screen.getAllByTestId('absolute-fill')[0]?.getAttribute('data-bg') ?? null;
};

describe('TimelineRenderer preview root background (#1909)', () => {
  it('uses the DEFAULT_THEME background #050814 when the timeline has no theme background', () => {
    const background = renderRootBackground(buildEmptyConfig());
    expect(background).toBe('#050814');
    expect(background).not.toBe('black');
  });

  it('uses the theme background when the timeline overrides visual.color.bg', () => {
    const background = renderRootBackground(buildEmptyConfig({
      theme_overrides: { visual: { color: { bg: '#123456' } } },
    }));
    expect(background).toBe('#123456');
    expect(background).not.toBe('black');
  });
});
