// @vitest-environment jsdom
import { fireEvent, render, screen, within, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ShotPlanCard, ShotPlanStatusChip } from './ShotPlanCard';
import type { CanonicalShotOccurrence } from '@/tools/video-editor/data/shotCompositionAdapter';
import type { ResolvedTimelineConfig } from '@/tools/video-editor/types/index';

const occurrence = (id: string, revision: CanonicalShotOccurrence['revision']): CanonicalShotOccurrence => ({
  projectId: 'p', parentDocumentId: 'timeline', shotId: id, occurrenceId: 'occ-' + id,
  revisionId: 'rev-' + id, ordinal: 0, atMs: 0, durationMs: 1000, stableDeepLink: id,
  outputIdentity: id, revision,
});

const plan = {
  intent: 'Keep the performance', line: 'Look at the snow', on_screen: ['Bus', 'Snow'],
  method: ['LM', 'R'], status: 'in_progress', check: 'Check the mouth and timing',
  steps: [{ name: 'redub', note: 'Time the line' }, { name: 'grade', note: 'Match colour' }, { name: 'finish', note: 'Add snow' }],
  inputs: [
    { media: 'sha256:still', note: 'Opening still', use: 'start', step: 'redub' },
    { clip: 'footage', note: 'Edit the footage', use: 'x-treatment', step: 'grade' },
    { from: { shot: 'intro', take: 'approved' }, note: 'Use the approved look', use: 'x-unregistered', step: 'grade' },
    { make: 'Snow plate', note: 'Still to create', use: 'layout', step: 'finish' },
  ],
  takes: [{ generation: 'run-redub', media: 'sha256:voice', step: 'redub', note: 'Good timing', covers: ['LM'] }],
};

const config = {
  clips: [{ id: 'footage', asset: 'footage-asset' }],
  registry: {
    still: { media_id: 'sha256:still', type: 'image', src: '/still.png' },
    'footage-asset': { media_id: 'sha256:footage', type: 'video', src: '/footage.mp4', thumbnailUrl: '/footage.png' },
    linked: { media_id: 'sha256:linked', type: 'image', src: '/linked.png' },
  },
  meta: { astrid: { use_tags: [{ id: 'x-treatment', label: 'Treatment', colour: '#123456', description: 'Custom', asks: null }] } },
} as unknown as ResolvedTimelineConfig;

const occurrences = [occurrence('opening', { metadata: { name: 'Opening', plan } }),
  occurrence('intro', { metadata: { name: 'Intro shot', plan: {
    status: 'approved', takes: [{ media: 'sha256:linked' }],
  } } })];

describe('ShotPlanCard', () => {
  it('renders the list-shaped plan, all four thing kinds, steps, take and open tag vocabulary without edits', () => {
    const onAsk = vi.fn();
    const before = structuredClone(plan);
    const { container } = render(<ShotPlanCard plan={plan} shotName="Opening" occurrenceId="occ-opening"
      config={config} occurrences={occurrences} onAsk={onAsk} />);
    const card = screen.getByTestId('shot-plan-inspector');
    for (const value of ['Keep the performance', 'Look at the snow', 'Bus, Snow', 'LM, R', 'in_progress',
      'Check the mouth and timing', 'run-redub', 'Good timing']) {
      expect(card).toHaveTextContent(value);
    }
    const input = (kind: string) => card.querySelector<HTMLElement>('[data-input-kind="' + kind + '"]')!;
    expect(input('media')).toHaveAttribute('title', 'Opening still');
    expect(within(input('media')).getByRole('img')).toHaveAttribute('src', '/still.png');
    expect(within(input('media')).getByText('Start')).toBeInTheDocument();
    expect(input('clip')).toHaveAttribute('title', 'Edit the footage');
    expect(within(input('clip')).getByRole('img')).toHaveAttribute('src', '/footage.png');
    expect(within(input('clip')).getByText('Treatment')).toHaveStyle({ color: '#123456' });
    expect(input('from')).toHaveTextContent('Intro shot · approved');
    expect(within(input('from')).getByText('x-unregistered')).toBeInTheDocument();
    expect(within(input('from')).getByRole('img')).toHaveAttribute('src', '/linked.png');
    expect(input('make')).toHaveClass('border-dashed');
    expect(input('make')).toHaveTextContent('Snow plate');
    expect(input('make').querySelector('img,video')).toBeNull();
    for (const [step, state] of [['redub', 'done'], ['grade', 'ready'], ['finish', 'waiting']]) {
      expect(screen.getByText(step, { selector: 'span' }).closest('li')).toHaveTextContent(state);
    }
    expect(container.querySelector('input,textarea,select,[contenteditable="true"],[role="checkbox"]')).toBeNull();
    expect(within(card).getAllByRole('button')).toHaveLength(1);
    expect(card).toHaveTextContent('To change this plan, ask the agent');
    fireEvent.click(within(card).getByRole('button', { name: 'Ask about this shot' }));
    expect(onAsk).toHaveBeenCalledWith('Ask about this shot: Opening');
    expect(plan).toEqual(before);
  });

  it('keeps an unresolved linked step waiting rather than inventing a take', () => {
    render(<ShotPlanCard plan={plan} shotName="Opening" config={config} occurrences={[]} />);
    expect(screen.getByText('grade', { selector: 'span' }).closest('li')).toHaveTextContent('waiting');
    expect(screen.getByText('intro · approved')).toBeInTheDocument();
  });

  it('uses the host read resolver for an unplaced media reference and never renders the managed id as a URL', async () => {
    const resolveAssetUrl = vi.fn(async () => '/unplaced.png');
    render(<ShotPlanCard shotName="Opening" plan={{ inputs: [{ media: 'sha256:unplaced', note: 'Still not on the timeline' }] }}
      assetResolver={{ resolveAssetUrl }} />);
    await waitFor(() => expect(resolveAssetUrl).toHaveBeenCalledWith('sha256:unplaced'));
    expect(await screen.findByRole('img')).toHaveAttribute('src', '/unplaced.png');
  });

  it('marks a later step ready only after every earlier step is done', () => {
    const twoStepPlan = (takes: unknown[]) => ({
      steps: [{ name: 'first', note: 'First step' }, { name: 'second', note: 'Second step' }],
      inputs: [
        { media: 'sha256:first', note: 'First input', step: 'first' },
        { media: 'sha256:second', note: 'Second input', step: 'second' },
      ],
      takes,
    });
    const statusOf = (step: string) =>
      screen.getByText(step, { selector: 'span' }).closest('li')?.textContent;
    const { rerender } = render(<ShotPlanCard plan={twoStepPlan([])} shotName="Opening" />);
    expect(statusOf('first')).toContain('ready');
    expect(statusOf('second')).toContain('waiting');
    rerender(<ShotPlanCard plan={twoStepPlan([{ step: 'first', media: 'sha256:first-take' }])} shotName="Opening" />);
    expect(statusOf('first')).toContain('done');
    expect(statusOf('second')).toContain('ready');
  });

  it('colours plan states and flattens the overall note to one-line hover', () => {
    const { rerender } = render(<ShotPlanStatusChip plan={{ status: 'planned', intent: 'First\nsecond' }} />);
    const chip = screen.getByTestId('shot-plan-status-chip');
    expect(chip).toHaveAttribute('title', 'planned — First second');
    const initial = chip.style.color;
    rerender(<ShotPlanStatusChip plan={{ status: 'approved' }} />);
    expect(chip).toHaveTextContent('approved');
    expect(chip.style.color).not.toBe(initial);
  });
});
