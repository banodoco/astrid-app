// @vitest-environment jsdom
import { createRef, useState } from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { VideoEditorRuntimeContext, type VideoEditorRuntimeContextValue } from '@/tools/video-editor/contexts/VideoEditorRuntimeContext.tsx';
import type { ResolvedTimelineConfig } from '@/tools/video-editor/types/index.ts';
import type { TimelineStatusRecord } from '@/tools/video-editor/data/timelineStatusRegistry.ts';

const mocks = vi.hoisted(() => ({
  timeline: null as any,
  applyEdit: vi.fn(),
  setOccurrenceStatus: vi.fn(async () => {}),
}));
vi.mock('@/tools/video-editor/hooks/timelineStore.ts', async importOriginal => ({
  ...await importOriginal<typeof import('@/tools/video-editor/hooks/timelineStore.ts')>(),
  useTimelineEditorDataSafe: () => mocks.timeline,
  useTimelineEditorOpsSafe: () => ({ applyEdit: mocks.applyEdit }),
}));
vi.mock('@/tools/video-editor/hooks/useWaveformData.ts', () => ({ useWaveformData: () => ({ waveform: [] }) }));

import { TimelineStatusPicker, TrackSettingsFields } from './TrackLabel.tsx';
import { ClipAction } from './ClipAction.tsx';
import { ShotGroupContextMenu } from './ShotGroupContextMenu.tsx';

const review: TimelineStatusRecord = { id: 'x-review', label: 'Review', colour: '#123456', renders: true, description: '' };
const declaration: TimelineStatusRecord = { id: 'x-new', label: 'New review', colour: '#abcdef', renders: true, description: '' };
const config: ResolvedTimelineConfig = {
  tracks: [{ id: 'V1', label: 'Picture', kind: 'visual', status: 'guide' }],
  clips: [{ id: 'clip-1', at: 1, hold: 2, track: 'V1', clipType: 'hold' }],
  output: { resolution: '1280x720', fps: 30, file: 'out.mp4' },
  registry: {},
  meta: { other: true, astrid: { statuses: [review] } },
};
function mountTimeline() {
  const current = { config, resolvedConfig: config };
  mocks.timeline = { resolvedConfig: config, dataRef: { current } };
}
function enterDeclaration() {
  fireEvent.change(screen.getByLabelText('Status id'), { target: { value: declaration.id } });
  fireEvent.change(screen.getByLabelText('Status label'), { target: { value: declaration.label } });
  fireEvent.change(screen.getByLabelText('Status colour'), { target: { value: declaration.colour } });
  fireEvent.click(screen.getByRole('checkbox', { name: 'Included in export' }));
  fireEvent.click(screen.getByRole('button', { name: 'Create status' }));
}
afterEach(() => {
  mocks.timeline = null;
  vi.clearAllMocks();
});
describe('status picker on editor surfaces', () => {
  it('lists every builtin and project status and displays the newly declared status', async () => {
    function Picker() {
      const [meta, setMeta] = useState(config.meta);
      const [value, setValue] = useState<'guide' | 'x-new' | 'x-review'>('guide');
      return <TimelineStatusPicker inline label="Test status" meta={meta} value={value}
        onSelect={(status, row) => {
          if (row) setMeta({ ...meta, astrid: { statuses: [review, row] } });
          setValue(status as typeof value);
        }} />;
    }
    render(<Picker />);
    expect(screen.getAllByRole('option').map(option => option.textContent)).toEqual([
      'Output', 'Reference', 'Previs', 'Guide', 'Draft', 'Review', 'New status…',
    ]);
    fireEvent.change(screen.getByRole('combobox', { name: 'Test status' }), { target: { value: 'new-status' } });
    expect(screen.getByRole('button', { name: 'Create status' })).toBeDisabled();
    enterDeclaration();
    await waitFor(() => expect(screen.getByRole('combobox', { name: 'Test status' })).toHaveValue(declaration.id));
    expect(screen.getByRole('option', { name: declaration.label })).toBeInTheDocument();
  });

  it('sets an existing track status through its normal edit callback and saves a new declaration with the track', async () => {
    mountTimeline();
    const onChange = vi.fn();
    render(<TrackSettingsFields track={config.tracks[0]} onChange={onChange} />);
    const picker = screen.getByRole('combobox', { name: 'Track status' });
    fireEvent.click(picker);
    await userEvent.click(await screen.findByRole('option', { name: 'Review' }));
    await waitFor(() => expect(onChange).toHaveBeenCalledWith('V1', { status: review.id }));
    fireEvent.click(picker);
    await userEvent.click(await screen.findByRole('option', { name: 'New status…' }));
    enterDeclaration();
    await waitFor(() => expect(mocks.applyEdit).toHaveBeenCalledWith({
      type: 'config', resolvedConfig: {
        ...config, tracks: [{ ...config.tracks[0], status: declaration.id }],
        meta: { other: true, astrid: { statuses: [review, declaration] } },
      },
    }, { selectedTrackId: 'V1' }));
  }, 30000);

  it('writes an explicit clip status from its context menu, without changing its track', async () => {
    mountTimeline();
    render(<ClipAction action={{ id: 'clip-1', start: 1, end: 3, effectId: 'effect-1' }}
      clipMeta={{ track: 'V1', clipType: 'hold', hold: 2 }} isSelected onSelect={vi.fn()} selectedClipIds={['clip-1']} />);
    fireEvent.contextMenu(screen.getByRole('button'));
    const picker = await screen.findByRole('combobox', { name: 'Clip status' });
    expect(picker).toHaveValue('guide');
    fireEvent.change(picker, { target: { value: review.id } });
    expect(mocks.applyEdit).toHaveBeenCalledWith({
      type: 'config', resolvedConfig: { ...config, clips: [{ ...config.clips[0], status: review.id }] },
    }, { selectedClipId: 'clip-1' });
  });

  it('dispatches the shot-band status for the exact canonical occurrence', async () => {
    mountTimeline();
    const occurrence = { projectId: 'project', parentDocumentId: 'timeline', shotId: 'shot', revisionId: 'revision',
      occurrenceId: 'occ-2', ordinal: 1, atMs: 1000, durationMs: 1000, stableDeepLink: 'link',
      outputIdentity: 'output', revision: {}, trackId: 'V1' };
    const runtime = {
      setOccurrenceStatus: mocks.setOccurrenceStatus,
      shots: { canonicalComposition: { contract: { occurrences: [
        { occurrence_id: 'occ-1', status: 'output' }, { occurrence_id: 'occ-2', status: 'previs' },
      ] } } },
    } as unknown as VideoEditorRuntimeContextValue;
    const closeMenu = vi.fn();
    render(<VideoEditorRuntimeContext.Provider value={runtime}><ShotGroupContextMenu
      menu={{ x: 0, y: 0, shotId: 'shot', shotName: 'Shot', clipIds: [], rowId: 'V1', trackId: 'V1',
        hasFinalVideo: false, hasStaleVideo: false, canonicalIdentity: occurrence }}
      menuRef={createRef<HTMLDivElement>()} closeMenu={closeMenu} /></VideoEditorRuntimeContext.Provider>);
    const picker = screen.getByRole('combobox', { name: 'Shot status' });
    expect(picker).toHaveValue('previs');
    fireEvent.change(picker, { target: { value: 'draft' } });
    await waitFor(() => expect(closeMenu).toHaveBeenCalledTimes(1));
    expect(mocks.setOccurrenceStatus).toHaveBeenCalledWith(occurrence, 'draft', undefined);
  });
});
