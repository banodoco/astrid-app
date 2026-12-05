// @vitest-environment jsdom
import type { PropsWithChildren } from 'react';
import { render } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { TimelineRenderer } from './TimelineRenderer';
import type { AstridElementHost } from '@/tools/video-editor/runtime/astrid-element-host.ts';
import type { ResolvedTimelineConfig } from '@/tools/video-editor/types/index.ts';

vi.mock('remotion', async (importOriginal) => ({
  ...await importOriginal<typeof import('remotion')>(),
  delayRender: () => 0,
  continueRender: () => {},
  AbsoluteFill: ({ children, ...props }: PropsWithChildren<Record<string, unknown>>) => (
    <div data-testid="absolute-fill" {...props}>{children}</div>
  ),
  useCurrentFrame: () => 0,
  useVideoConfig: () => ({ width: 1920, height: 1080, fps: 30 }),
  useRemotionEnvironment: () => ({ isRendering: false, isClientSideRendering: false }),
}));

vi.mock('./AudioAnalysisProvider.tsx', () => ({
  AudioAnalysisProvider: ({ children }: PropsWithChildren) => <>{children}</>,
}));

const host: AstridElementHost = {
  descriptors: [],
  sequenceRegistry: {},
  resolveComponent: () => undefined,
  resolveSequenceClipEntry: () => undefined,
  describeClipCapability: () => undefined,
};

const emptyConfig = (): ResolvedTimelineConfig => ({
  output: { resolution: '1920x1080', fps: 30, file: 'preview.mp4' },
  tracks: [{ id: 'V1', kind: 'visual', label: 'V1' }],
  clips: [],
  registry: {},
});

function expectPreviewBackground(config: ResolvedTimelineConfig, expected: string) {
  const { container } = render(<TimelineRenderer config={config} astridElementHost={host} />);
  const root = container.querySelector<HTMLElement>(':scope > [data-testid="absolute-fill"]');
  expect(root).toBeInTheDocument();
  expect(window.getComputedStyle(root!).backgroundColor).toBe(expected);
}

describe('TimelineRenderer preview background', () => {
  it('paints the default render theme background on an empty frame', () => {
    expectPreviewBackground(emptyConfig(), 'rgb(5, 8, 20)');
  });

  it('paints the authored theme color.bg on an empty frame', () => {
    expectPreviewBackground({
      ...emptyConfig(),
      theme_overrides: { visual: { color: { bg: '#123456' } } },
    }, 'rgb(18, 52, 86)');
  });
});
