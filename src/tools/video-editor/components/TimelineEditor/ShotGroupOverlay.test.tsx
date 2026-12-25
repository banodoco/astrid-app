// @vitest-environment jsdom
import { fireEvent, render } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { ShotGroupBorders, ShotGroupLabels, type PositionedShotGroup } from './ShotGroupOverlay';
import {
  ACTION_ID_ATTR,
  SHOT_GROUP_DRAG_ANCHOR_CLIP_ID_ATTR,
  SHOT_GROUP_DRAG_ANCHOR_ROW_ID_ATTR,
  SHOT_GROUP_LABEL_ACTION_ID,
} from '@/tools/video-editor/lib/timeline-dom';

const positionedShotGroups: PositionedShotGroup[] = [{
  key: 'shot-1:V1',
  shotId: 'shot-1',
  shotName: 'Shot 1',
  clipIds: ['clip-1', 'clip-2'],
  start: 0,
  end: 4,
  rowId: 'V1',
  color: '#00a3ff',
  hasFinalVideo: false,
  hasStaleVideo: false,
  hasActiveTask: false,
  left: 10,
  top: 20,
  width: 120,
  height: 30,
}];

describe('ShotGroupLabels', () => {
  it('renders a read-only pending block without the missing-poster fallback', () => {
    const group: PositionedShotGroup = {
      ...positionedShotGroups[0], key: 'occ-1:V1:', shotName: 'chapter opening',
      clipIds: [], color: '#14b8a6', pending: true,
    };
    const openShotGroupMenu = vi.fn();
    const onSelectShotGroup = vi.fn();
    const { container } = render(<>
      <ShotGroupLabels
        positionedShotGroups={[group]}
        hidden={false}
        showTouchActions={true}
        scrollLeft={0}
        scrollTop={0}
        openShotGroupMenu={openShotGroupMenu}
        onSelectShotGroup={onSelectShotGroup}
      />
      <ShotGroupBorders positionedShotGroups={[group]} hidden={false} />
    </>);

    const label = container.querySelector('[data-pending-shot-label]');
    // A thin unlabelled strip: the shot's name is not known yet, and no raw id shows.
    expect(label?.textContent).toBe('');
    expect(label).toHaveAttribute('aria-hidden', 'true');
    expect(label?.className).toContain('pointer-events-none');
    expect(container.querySelector('[data-pending-shot-group]')).toBeTruthy();
    // A light version of the group's own colour, not a neutral grey.
    expect((container.querySelector('[data-pending-shot-group]') as HTMLElement).style.borderColor).toContain('rgb(20, 184, 166)');
    expect((label as HTMLElement).style.background).toContain('rgb(20, 184, 166)');
    expect(container.querySelector('[title="No canonical poster available"]')).toBeNull();
    expect(container.querySelector('button')).toBeNull();
    fireEvent.click(label!);
    fireEvent.doubleClick(label!);
    fireEvent.contextMenu(label!);
    expect(onSelectShotGroup).not.toHaveBeenCalled();
    expect(openShotGroupMenu).not.toHaveBeenCalled();
  });

  it('carries the drag-anchor attributes the clip drag machine resolves', () => {
    const { getByTitle } = render(
      <ShotGroupLabels
        positionedShotGroups={positionedShotGroups}
        hidden={false}
        showTouchActions={false}
        scrollLeft={0}
        scrollTop={0}
        openShotGroupMenu={vi.fn()}
      />,
    );
    const label = getByTitle('Shot 1');

    expect(label.getAttribute(ACTION_ID_ATTR)).toBe(SHOT_GROUP_LABEL_ACTION_ID);
    expect(label.getAttribute(SHOT_GROUP_DRAG_ANCHOR_CLIP_ID_ATTR)).toBe('clip-1');
    expect(label.getAttribute(SHOT_GROUP_DRAG_ANCHOR_ROW_ID_ATTR)).toBe('V1');
    expect(label.className).toContain('opacity-70');
    expect(label.classList.contains('h-1')).toBe(true);
    expect(label.className).toContain('translate-y-[14px]');
    expect(label.className).toContain('focus-within:h-[18px]');
    expect(label.className).toContain('hover:opacity-100');
    expect(label.className).toContain('z-[1]');
    expect(label.className).toContain('hover:z-30');
    expect(label.className).toContain('focus-within:z-30');
    // An inline z-index would override the hover/focus utilities.
    expect(label.style.zIndex).toBe('');
  });

  it('lets pointerdown bubble so label drags reach the shared drag listener', () => {
    const parentPointerDown = vi.fn();
    const { getByTitle } = render(
      <div onPointerDown={parentPointerDown}>
        <ShotGroupLabels
          positionedShotGroups={positionedShotGroups}
          hidden={false}
          showTouchActions={false}
          scrollLeft={0}
          scrollTop={0}
          openShotGroupMenu={vi.fn()}
        />
      </div>,
    );

    fireEvent.pointerDown(getByTitle('Shot 1'));

    expect(parentPointerDown).toHaveBeenCalledTimes(1);
  });

  it('still stops click, double-click, and context-menu propagation on the label', () => {
    const parentClick = vi.fn();
    const parentDoubleClick = vi.fn();
    const parentContextMenu = vi.fn();
    const onSelectClips = vi.fn();
    const onShotGroupNavigate = vi.fn();
    const openShotGroupMenu = vi.fn();
    const { getByTitle } = render(
      <div onClick={parentClick} onDoubleClick={parentDoubleClick} onContextMenu={parentContextMenu}>
        <ShotGroupLabels
          positionedShotGroups={positionedShotGroups}
          hidden={false}
          showTouchActions={false}
          scrollLeft={0}
          scrollTop={0}
          openShotGroupMenu={openShotGroupMenu}
          onSelectClips={onSelectClips}
          onShotGroupNavigate={onShotGroupNavigate}
        />
      </div>,
    );
    const label = getByTitle('Shot 1');

    fireEvent.click(label);
    fireEvent.doubleClick(label);
    fireEvent.contextMenu(label);

    expect(onSelectClips).toHaveBeenCalledWith(['clip-1', 'clip-2']);
    expect(onShotGroupNavigate).toHaveBeenCalledWith('shot-1');
    expect(openShotGroupMenu).toHaveBeenCalledTimes(1);
    expect(parentClick).not.toHaveBeenCalled();
    expect(parentDoubleClick).not.toHaveBeenCalled();
    expect(parentContextMenu).not.toHaveBeenCalled();
  });

  it('selects a canonical shot on click and opens it on double-click', () => {
    const onShotGroupOpen = vi.fn();
    const onSelectClips = vi.fn();
    const onSelectShotGroup = vi.fn();
    const canonicalIdentity = {
      projectId: 'project-1',
      occurrenceId: 'occ-1',
      parentDocumentId: 'timeline-1',
      shotId: 'shot-1',
      revisionId: 'rev-1',
      ordinal: 0,
      atMs: 0,
      durationMs: 1000,
      stableDeepLink: 'project/project-1/document/timeline-1/shot/shot-1/revision/rev-1/occurrence/occ-1',
      outputIdentity: 'project/project-1/document/timeline-1/occurrence/occ-1/output/final-video',
      revision: {},
    } as const;
    const { getByTitle } = render(
      <ShotGroupLabels
        positionedShotGroups={[{ ...positionedShotGroups[0], shotName: 'Opening', canonicalIdentity }]}
        hidden={false}
        showTouchActions={false}
        scrollLeft={0}
        scrollTop={0}
        openShotGroupMenu={vi.fn()}
        onSelectClips={onSelectClips}
        onSelectShotGroup={onSelectShotGroup}
        onShotGroupOpen={onShotGroupOpen}
      />,
    );

    fireEvent.click(getByTitle('Opening'));
    expect(onSelectShotGroup).toHaveBeenCalledTimes(1);
    expect(onSelectShotGroup.mock.calls[0][0].canonicalIdentity).toBe(canonicalIdentity);
    expect(onShotGroupOpen).not.toHaveBeenCalled();

    onSelectClips.mockClear();
    fireEvent.doubleClick(getByTitle('Opening'));
    expect(onSelectClips).not.toHaveBeenCalled();
    expect(onSelectShotGroup).toHaveBeenCalledTimes(2);
    expect(onShotGroupOpen).toHaveBeenCalledWith(canonicalIdentity);
  });

  it('selects and anchors an empty canonical group by occurrence identity', () => {
    const onSelectClips = vi.fn();
    const onSelectTrack = vi.fn();
    const canonicalIdentity = {
      projectId: 'project-1',
      occurrenceId: 'opening7',
      parentDocumentId: 'timeline-1',
      shotId: 'shot-7',
      revisionId: 'rev-1',
      ordinal: 6,
      atMs: 0,
      durationMs: 1000,
      stableDeepLink: 'shot/opening7',
      outputIdentity: 'output-opening7',
      revision: {},
    } as const;
    const { getByTitle } = render(
      <ShotGroupLabels
        positionedShotGroups={[{
          ...positionedShotGroups[0],
          key: 'opening7:V1',
          shotId: 'shot-7',
          shotName: 'Opening 7',
          clipIds: [],
          rowId: 'V1',
          canonicalIdentity,
        }]}
        hidden={false}
        showTouchActions={false}
        scrollLeft={0}
        scrollTop={0}
        openShotGroupMenu={vi.fn()}
        onSelectClips={onSelectClips}
        onSelectTrack={onSelectTrack}
        selectedCanonicalOccurrenceId="opening7"
      />,
    );
    const label = getByTitle('Opening 7');

    expect(label.getAttribute(SHOT_GROUP_DRAG_ANCHOR_CLIP_ID_ATTR)).toBe('opening7');
    expect(label.getAttribute('aria-pressed')).toBe('true');
    expect(label.classList.contains('h-1')).toBe(true);
    fireEvent.click(label);

    expect(onSelectTrack).toHaveBeenCalledWith('V1');
    expect(onSelectClips).toHaveBeenCalledWith(['opening7']);
  });

});

describe('ShotGroupBorders body target', () => {
  const identity = {
    projectId: 'p', occurrenceId: 'occ-1', parentDocumentId: 't', shotId: 'shot-1', revisionId: 'rev-1',
    ordinal: 0, atMs: 0, durationMs: 1000, stableDeepLink: 'x', outputIdentity: 'y', revision: {},
  } as const;
  const canonical = { ...positionedShotGroups[0], clipIds: [], canonicalIdentity: identity };

  it('selects a canonical shot from a body click and opens it on double-click', () => {
    const onSelectShotGroup = vi.fn();
    const onShotGroupOpen = vi.fn();
    const { container } = render(
      <ShotGroupBorders
        positionedShotGroups={[canonical]}
        hidden={false}
        openShotGroupMenu={vi.fn()}
        onSelectShotGroup={onSelectShotGroup}
        onShotGroupOpen={onShotGroupOpen}
      />,
    );
    const body = container.querySelector<HTMLElement>('[data-shot-group-body]');
    expect(body).toBeTruthy();
    expect(body!.className).not.toContain('pointer-events-none');
    expect(body!.getAttribute(ACTION_ID_ATTR)).toBeTruthy();

    fireEvent.click(body!);
    expect(onSelectShotGroup).toHaveBeenCalledWith(canonical);
    fireEvent.doubleClick(body!);
    expect(onShotGroupOpen).toHaveBeenCalledWith(identity);
  });

  it('keeps legacy groups (which have real clip elements) non-interactive', () => {
    const { container } = render(
      <ShotGroupBorders positionedShotGroups={[positionedShotGroups[0]]} hidden={false} onSelectShotGroup={vi.fn()} />,
    );
    expect(container.querySelector('[data-shot-group-body]')).toBeNull();
  });
});

describe('ShotGroupLabels stacking', () => {
  it('raises a hovered label above the time ruler (z-20)', () => {
    const { getByTitle } = render(
      <ShotGroupLabels
        positionedShotGroups={positionedShotGroups}
        hidden={false}
        showTouchActions={false}
        scrollLeft={0}
        scrollTop={0}
        openShotGroupMenu={vi.fn()}
        hoveredShotGroupKey="shot-1:V1"
      />,
    );
    expect(getByTitle('Shot 1').className).toContain('z-30');
    expect(getByTitle('Shot 1').className).not.toMatch(/(^|\s)z-10(\s|$)/);
  });
});


describe('ShotGroupBorders occurrence end-edge handle', () => {
  const identityOf = (occurrenceId: string, atMs: number) => ({
    projectId: 'p', occurrenceId, parentDocumentId: 't', shotId: `shot-${occurrenceId}`, revisionId: `rev-${occurrenceId}`,
    ordinal: 0, atMs, durationMs: 3000, stableDeepLink: 'x', outputIdentity: 'y', revision: {},
  });
  const occurrenceGroup = (occurrenceId: string, left: number): PositionedShotGroup => ({
    ...positionedShotGroups[0],
    key: `${occurrenceId}:v1:${occurrenceId}:alpha-video`,
    shotId: `shot-${occurrenceId}`,
    shotName: `Shot ${occurrenceId}`,
    clipIds: [`${occurrenceId}:alpha-video`, `${occurrenceId}:alpha-audio`],
    rowId: 'v1',
    left,
    width: 300,
    canonicalIdentity: identityOf(occurrenceId, left * 10),
  });
  const handles = (container: HTMLElement) => [...container.querySelectorAll<HTMLElement>('[data-occurrence-window]')];

  it('renders exactly one end-edge handle per canonical occurrence group, at its outer end', () => {
    const { container } = render(
      <ShotGroupBorders
        positionedShotGroups={[occurrenceGroup('u1', 0), occurrenceGroup('u2', 300)]}
        hidden={false}
        onSelectShotGroup={vi.fn()}
        onClipEdgeResizeEnd={vi.fn()}
      />,
    );
    const [u1, u2] = handles(container);
    expect(handles(container)).toHaveLength(2);
    expect(u1.dataset).toMatchObject({ resizeEdge: 'right', rowId: 'v1', occurrenceWindow: 'u1', occurrenceClipId: 'u1:alpha-video' });
    expect(u2.dataset).toMatchObject({ resizeEdge: 'right', rowId: 'v1', occurrenceWindow: 'u2', occurrenceClipId: 'u2:alpha-video' });
    // The handle is no clip: lookups by clip id never find it.
    expect(u1.hasAttribute('data-clip-id')).toBe(false);
    expect(container.querySelectorAll('[data-resize-edge="left"]')).toHaveLength(0);
    expect(parseFloat(u1.style.left) + parseFloat(u1.style.width)).toBe(300);
    expect(parseFloat(u2.style.left) + parseFloat(u2.style.width)).toBe(600);
  });

  it("names only its own occurrence: u1's handle never addresses u2", () => {
    const { container } = render(
      <ShotGroupBorders positionedShotGroups={[occurrenceGroup('u1', 0), occurrenceGroup('u2', 300)]}
        hidden={false} onClipEdgeResizeEnd={vi.fn()} />,
    );
    const u1 = handles(container).find((handle) => handle.dataset.occurrenceWindow === 'u1')!;
    expect(u1.dataset.occurrenceClipId?.startsWith('u1:')).toBe(true);
    expect(JSON.stringify({ ...u1.dataset })).not.toContain('u2');
  });

  it('renders no handle for legacy or pending groups, a canonical group with no member clip, or without the resize end', () => {
    const pending = { ...positionedShotGroups[0], key: 'occ-p:V1:', clipIds: [], pending: true };
    const empty = { ...occurrenceGroup('u3', 600), clipIds: [] };
    const { container, rerender } = render(
      <ShotGroupBorders positionedShotGroups={[positionedShotGroups[0], pending, empty]} hidden={false} onClipEdgeResizeEnd={vi.fn()} />,
    );
    expect(handles(container)).toHaveLength(0);
    rerender(<ShotGroupBorders positionedShotGroups={[occurrenceGroup('u1', 0)]} hidden={false} />);
    expect(handles(container)).toHaveLength(0);
    rerender(<ShotGroupBorders positionedShotGroups={[occurrenceGroup('u1', 0)]} hidden onClipEdgeResizeEnd={vi.fn()} />);
    expect(handles(container)).toHaveLength(0);
  });

  it('keeps a click on the handle from selecting or opening the shot body', () => {
    const onSelectShotGroup = vi.fn();
    const onShotGroupOpen = vi.fn();
    const onClipEdgeResizeEnd = vi.fn();
    const { container } = render(
      <ShotGroupBorders positionedShotGroups={[occurrenceGroup('u1', 0)]} hidden={false}
        onSelectShotGroup={onSelectShotGroup} onShotGroupOpen={onShotGroupOpen} onClipEdgeResizeEnd={onClipEdgeResizeEnd} />,
    );
    const [handle] = handles(container);
    fireEvent.click(handle);
    fireEvent.doubleClick(handle);
    expect(onSelectShotGroup).not.toHaveBeenCalled();
    expect(onShotGroupOpen).not.toHaveBeenCalled();
    // The overlay never ends a resize itself; the timeline's resize gesture does.
    expect(onClipEdgeResizeEnd).not.toHaveBeenCalled();
  });
});
