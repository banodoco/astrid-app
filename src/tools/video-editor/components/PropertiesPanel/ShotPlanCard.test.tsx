// @vitest-environment jsdom
import { fireEvent, render, screen, within, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ShotPlanCard, ShotPlanStatusChip } from './ShotPlanCard';
import type { CanonicalShotOccurrence } from '@/tools/video-editor/data/shotCompositionAdapter';
import type { ResolvedTimelineConfig } from '@/tools/video-editor/types/index';
import type { EditOutcome, Offer, ReferenceEdit, ReferenceInspector, ReferencePreview } from '../../data/referenceInspector.ts';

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

const available: Offer = {
  choices: [{ provider: 'first', digest: 'first-pin' }, { provider: 'second', digest: 'second-pin' }],
  selection: 'offer-1', saved: null, remedy: '',
};
const stored = {
  binding: { operation: 'reference.strength', version: 1, provider: 'first', digest: 'first-pin' },
  values: [
    { input_id: 'street', component: 'image' as const, value: 0.65 },
    { input_id: 'block', component: 'soundtrack' as const, value: 0.3 },
  ],
};

function inspector(offer = available, outcome: EditOutcome = { kind: 'accepted', revisionId: 'new', publicationId: 'published' }) {
  const preview = vi.fn(async (_input: ReferencePreview) => ({ kind: 'preview' as const, offer }));
  const edit = vi.fn(async (_input: ReferenceEdit): Promise<EditOutcome> => outcome);
  const refresh = vi.fn();
  const client: ReferenceInspector = { preview, edit };
  const props = {
    plan: {
      version: 2, controls: offer.saved ? [offer.saved] : [],
      inputs: [
        { input_id: 'street', media: 'a', use: 'look' },
        { input_id: 'person', media: 'a', use: 'character' },
        { input_id: 'block', media: 'v', use: 'motion' },
        { input_id: 'voice', media: 's', use: 'voice' },
        { input_id: 'hard', media: 'a', use: 'keyframe' },
      ],
    },
    shotName: 'Opening', occurrenceId: 'occ-film',
    occurrences: [occurrence('film', { assets: [
      { object_id: 'a', media_type: 'image' }, { object_id: 'v', media_type: 'video' },
      { object_id: 's', media_type: 'audio' },
    ] })],
    parentRevision: 'parent-0', references: client, refresh,
  };
  return { props, edit, preview, refresh };
}

const selectInput = (name: RegExp) => fireEvent.click(screen.getByRole('button', { name }));
const numeric = () => screen.getByRole('spinbutton', { name: 'Numeric strength' });
const changeNumber = (value: string) => fireEvent.change(numeric(), { target: { value } });
const choose = async (value: string) =>
  fireEvent.change(await screen.findByRole('combobox'), { target: { value } });

describe('reference strength controls', () => {
  it('discovers unplaced plan inputs without inventing media kinds or combining placements', async () => {
    const { props, preview, edit } = inspector();
    const media = 'sha256:' + 'a'.repeat(64);
    const resolveMediaKinds = vi.fn(async () => new Map([[media, 'image']]));
    const inputs = [
      { input_id: 'actor', media, use: 'look' }, { input_id: 'street', media, use: 'look' },
      { input_id: 'start', media, use: 'start' }, { input_id: 'unknown', media: 'untrusted', use: 'look' },
    ];
    render(<ShotPlanCard {...props} plan={{ version: 2, inputs }}
      references={{ ...props.references, resolveMediaKinds }} occurrences={[]} />);
    await screen.findByRole('button', { name: /street · image/ });
    expect(screen.getByRole('button', { name: /actor · image/ })).toBeVisible();
    expect(screen.queryByRole('button', { name: /start ·|unknown ·/ })).toBeNull();
    expect(resolveMediaKinds).toHaveBeenCalledOnce();
    expect(resolveMediaKinds).toHaveBeenCalledWith([media], expect.any(AbortSignal));
    expect(preview).not.toHaveBeenCalled();
    expect(edit).not.toHaveBeenCalled();
    selectInput(/street · image/);
    await screen.findByRole('combobox');
    expect(preview).toHaveBeenCalledWith(expect.objectContaining({ input_id: 'street', component: 'image' }));
  });

  it('uses the schema slider commit boundary for a keyboard adjustment', async () => {
    const { props, edit } = inspector({ ...available, saved: stored });
    render(<ShotPlanCard {...props} />);
    selectInput(/street · image/);
    await screen.findByRole('combobox');
    const slider = screen.getByRole('slider');
    fireEvent.keyDown(slider, { key: 'ArrowLeft', code: 'ArrowLeft' });
    fireEvent.keyUp(slider, { key: 'ArrowLeft', code: 'ArrowLeft' });
    await waitFor(() => expect(edit).toHaveBeenCalledTimes(1));
    expect(edit.mock.calls[0][0]).toMatchObject({ provider: 'first', value: 0.64 });
  });

  it('distinguishes two placements and commits the offered provider and parent head once', async () => {
    const { props, edit, preview, refresh } = inspector();
    render(<ShotPlanCard {...props} />);
    expect(screen.queryByRole('button', { name: /hard ·/ })).toBeNull();
    selectInput(/person · image/);
    await screen.findByRole('combobox');
    expect(numeric()).toBeDisabled();
    await choose('second');
    changeNumber('0.1');
    changeNumber('0.65');
    expect(edit).not.toHaveBeenCalled();
    selectInput(/^Apply$/);
    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
    expect(preview).toHaveBeenCalledWith({ shot_occurrence: 'occ-film', expected_revision: 'parent-0',
      input_id: 'person', component: 'image' });
    expect(edit).toHaveBeenCalledTimes(1);
    expect(edit).toHaveBeenCalledWith({ ...preview.mock.calls[0][0], provider: 'second', value: 0.65,
      selection_revision: 'offer-1', request_id: expect.any(String) });
    expect(numeric()).toBeDisabled();
  });

  it('limits the guide opt-in to video and its separate soundtrack', async () => {
    const { props, preview, edit } = inspector();
    render(<ShotPlanCard {...props} />);
    selectInput(/Use as reference · block · video/);
    await screen.findByRole('combobox');
    expect(preview).toHaveBeenCalledWith(expect.objectContaining({ component: 'video', as_reference: true }));
    selectInput(/Use as reference · block · soundtrack/);
    await choose('first');
    changeNumber('0');
    fireEvent.keyDown(numeric(), { key: 'Enter' });
    await screen.findByText('Saved. Refreshing the timeline.');
    expect(edit).toHaveBeenCalledWith(expect.objectContaining({
      component: 'soundtrack', as_reference: true, input_id: 'block', value: 0,
    }));
  });

  it('lists every affected value and requires consent before replacing the provider', async () => {
    const { props, edit } = inspector({ ...available, saved: stored });
    render(<ShotPlanCard {...props} />);
    selectInput(/street · image/);
    await choose('second');
    expect(numeric()).toBeDisabled();
    const rows = within(screen.getByRole('group', { name: 'street · image' }));
    expect(rows.getByText('street · image · 0.65')).toBeVisible();
    expect(rows.getByText('block · soundtrack · 0.3')).toBeVisible();
    fireEvent.click(rows.getByRole('checkbox'));
    changeNumber('0.4');
    selectInput(/^Apply$/);
    await waitFor(() => expect(edit).toHaveBeenCalledWith(expect.objectContaining({
      provider: 'second', replace_provider: true, value: 0.4,
    })));
  });

  it('preserves a disabled value, resets without provider flags and reconciles the identical key', async () => {
    const { props, edit, refresh } = inspector({ ...available, choices: [], saved: stored,
      remedy: 'Restore the host' }, { kind: 'unknown' });
    render(<ShotPlanCard {...props} />);
    selectInput(/block · soundtrack/);
    await screen.findByText('Restore the host');
    expect(numeric()).toHaveValue(0.3);
    expect(numeric()).toBeDisabled();
    selectInput(/^Reset$/);
    await screen.findByRole('button', { name: 'Check saved edit' });
    expect(refresh).not.toHaveBeenCalled();
    expect(edit.mock.calls[0][0]).toEqual({ reset: true, request_id: expect.any(String),
      shot_occurrence: 'occ-film', input_id: 'block', component: 'soundtrack', expected_revision: 'parent-0' });
    expect(screen.getByRole('button', { name: /street · image/ })).toBeDisabled();
    edit.mockResolvedValueOnce({ kind: 'accepted', publicationId: 'reset', revisionId: 'initial' });
    selectInput(/Check saved edit/);
    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1));
    expect(edit.mock.calls[0]).toEqual(edit.mock.calls[1]);
  });

  it.each(['refused', 'moved', 'read-failed'] as const)('handles a %s response without resubmitting', async (kind) => {
    const { props, refresh, edit } = inspector(available, kind === 'read-failed'
      ? { kind } : { kind, message: 'No longer available' });
    render(<ShotPlanCard {...props} />);
    selectInput(/voice · audio/);
    await choose('first');
    changeNumber('1.2');
    expect(screen.getByRole('button', { name: 'Apply' })).toBeDisabled();
    changeNumber('0.55');
    selectInput(/^Apply$/);
    await screen.findByText(kind === 'read-failed' ? /Could not verify/ : 'No longer available');
    expect(edit).toHaveBeenCalledTimes(1);
    expect(refresh).toHaveBeenCalledTimes(kind === 'refused' ? 0 : 1);
    expect(screen.queryByRole('button', { name: 'Check saved edit' })).toBeNull();
  });

  it('keeps the card read-only without a bound client or a parent revision', () => {
    const { props, preview } = inspector({ ...available, saved: stored });
    const view = render(<ShotPlanCard {...props} references={null} />);
    expect(screen.getByRole('button', { name: /street · image · 0.65/ })).toBeDisabled();
    view.rerender(<ShotPlanCard {...props} parentRevision={undefined} />);
    expect(screen.getByRole('button', { name: /street · image/ })).toBeDisabled();
    expect(preview).not.toHaveBeenCalled();
  });
});
