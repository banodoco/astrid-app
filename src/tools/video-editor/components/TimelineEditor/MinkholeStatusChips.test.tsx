// @vitest-environment jsdom
import { render, screen } from '@testing-library/react';
import type { ComponentProps } from 'react';
import { describe, expect, it, vi } from 'vitest';
import type { ClipMeta } from '@/tools/video-editor/lib/timeline-data';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { buildTimelineStatusRegistry } from '@/tools/video-editor/data/timelineStatusRegistry.ts';
import type { TimelineAction } from '@/tools/video-editor/types/timeline-canvas';

// Local fixture read (node: imports are restricted outside test files).
const FIXTURE = resolve(import.meta.dirname, '../../../../../tests/fixtures/timeline-status/minkhole_structure/structure.json');
function loadMinkholeOccurrences(): Array<{ clip_id: string; object_id: string; lane: string; status: ClipMeta['status'] }> {
  return (JSON.parse(readFileSync(FIXTURE).toString()) as { occurrences: Array<{ clip_id: string; object_id: string; lane: string; status: ClipMeta['status'] }> }).occurrences;
}

const mocks = vi.hoisted(() => ({ useWaveformData: vi.fn() }));
vi.mock('@/tools/video-editor/hooks/useWaveformData', () => ({ useWaveformData: mocks.useWaveformData }));

import { ClipAction } from './ClipAction';

// TS-19 phase 2 (App side): in the editor timeline, every fixture clip
// carries its status chip, and only non-rendering clips (draft/guide/
// previs) get the export-exclusion hatch. One representative clip per
// status from the Minkhole fixture; harness mirrors ClipAction.test.tsx.

function buildProps(clipMeta: ClipMeta): ComponentProps<typeof ClipAction> {
  const action: TimelineAction = { id: clipMeta.id ?? 'clip-1', start: 0, end: 2, effectId: 'effect-1' };
  return {
    action,
    clipMeta,
    isSelected: true,
    isPrimary: true,
    selectedClipIds: [action.id],
    audioSrc: undefined,
    clipWidth: 90,
    onSelect: vi.fn(),
    onSplitHere: vi.fn(),
    onSplitClipsAtPlayhead: vi.fn(),
    onDeleteClip: vi.fn(),
    onDeleteClips: vi.fn(),
    onToggleMuteClips: vi.fn(),
    canCreateShotFromSelection: true,
    existingShots: [],
    onCreateShotFromSelection: vi.fn(),
    onGenerateVideoFromSelection: vi.fn(),
    onNavigateToShot: vi.fn(),
    onOpenGenerateVideo: vi.fn(),
    isCreatingShot: false,
  };
}

describe('TS-19 Minkhole fixture status chips', () => {
  it.each(['output', 'draft', 'guide', 'previs'] as const)('shows the %s chip on a fixture clip', (statusId) => {
    mocks.useWaveformData.mockImplementation(() => ({ waveform: null, loading: false }));
    const occ = loadMinkholeOccurrences().find((entry) => entry.status === statusId)!;
    const clipMeta: ClipMeta = { id: occ.clip_id, track: occ.lane, clipType: 'media', status: occ.status, asset: occ.object_id };
    const { container } = render(<ClipAction {...buildProps(clipMeta)} />);
    const status = buildTimelineStatusRegistry().get(statusId)!;
    const hover = status.label + ' — ' + status.description + (status.renders ? '' : ' — not in export');
    const chip = screen.getByLabelText(hover);
    expect(chip).toHaveAttribute('data-timeline-status', statusId);
    expect(chip).toHaveTextContent(status.label[0]!);
    expect(chip).toHaveStyle({ backgroundColor: status.colour });
    const hatch = container.querySelector('[data-status-hatch]');
    if (status.renders) expect(hatch).toBeNull();
    else expect(hatch).toBeInTheDocument();
  });
});
