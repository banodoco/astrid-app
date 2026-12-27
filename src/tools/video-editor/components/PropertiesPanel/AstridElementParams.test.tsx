// @vitest-environment jsdom

import { fireEvent, render, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { TimelineEditability } from '@/tools/video-editor/lib/timeline-editability.ts';
import type { AstridElementDescriptor } from '@/tools/video-editor/runtime/astrid-element-host.ts';
import type { ResolvedTimelineClip, ResolvedTimelineConfig } from '@/tools/video-editor/types/index.ts';
import { AstridElementParams, AstridOutputCopyContext } from './AstridElementParams.tsx';
import type { AstridOutputCopy } from './AstridElementParams.tsx';
import type { ClipPanelProps } from './ClipPanelBody.tsx';
import { resolveAstridElementParamDescriptor } from './astrid-element-param-descriptor.ts';

const runtimeState = vi.hoisted(() => ({
  descriptors: [] as AstridElementDescriptor[],
  timelineEditability: undefined as TimelineEditability | undefined,
}));

vi.mock('@/tools/video-editor/contexts/VideoEditorRuntimeContext.tsx', () => ({
  useVideoEditorRuntime: () => ({
    astridElementHost: { descriptors: runtimeState.descriptors },
    timelineEditability: runtimeState.timelineEditability,
  }),
}));

const descriptor: AstridElementDescriptor = {
  id: 'v3-glow',
  kind: 'effect',
  packId: 'astrid-v3',
  revision: 'rev-7',
  componentPath: 'packs/v3/glow',
  schema: {
    title: 'Glow',
    properties: {
      selectedSegmentIndex: { type: 'number', title: 'Selected Segment Index' },
    },
  },
};

function clipFor(
  reference: Pick<AstridElementDescriptor, 'id' | 'kind' | 'packId' | 'revision'>,
  params: Record<string, unknown> = {},
): ResolvedTimelineClip {
  return {
    id: 'clip-v3-glow',
    at: 0,
    track: 'V1',
    hold: 2,
    clipType: 'effect-layer',
    elementRef: reference,
    params,
  } as unknown as ResolvedTimelineClip;
}

function renderForm({
  reference = descriptor,
  params = {},
  readOnly = false,
  onChange = vi.fn(),
}: {
  reference?: Pick<AstridElementDescriptor, 'id' | 'kind' | 'packId' | 'revision'>;
  params?: Record<string, unknown>;
  readOnly?: boolean;
  onChange?: ClipPanelProps['onChange'];
} = {}) {
  runtimeState.descriptors = [descriptor];
  return {
    ...render(
      <AstridElementParams
        clip={clipFor(reference, params)}
        readOnly={readOnly}
        registry={{} as ResolvedTimelineConfig['registry']}
        onChange={onChange}
      />,
    ),
    onChange,
  };
}

// PG-1 pinned examples (plans/138 evidence/examples.json at the PG-1 bases).
// The Python descriptor mirrors the `py_fixture` adapter test fixture; it is
// a fixture, never an installed example (Lead ruling recorded in tasks.md).
const PG1_PYTHON_REVISION = `sha256:${'0'.repeat(64)}`;
const PG1_REMOTION_REVISION = `sha256:${'1'.repeat(64)}`;
const PG1_REMOTION_AVAILABLE_REVISION = `sha256:${'2'.repeat(64)}`;

const pythonFixtureDescriptor: AstridElementDescriptor = {
  id: 'py-square',
  kind: 'effect',
  packId: 'py_fixture',
  revision: PG1_PYTHON_REVISION,
  componentPath: 'rendering/python/square.py',
  schema: {
    title: 'Python square',
    properties: {
      size: { type: 'integer', title: 'Size' },
      color: { type: 'array', items: { type: 'number' }, title: 'Color' },
      mediaBindings: { type: 'object', title: 'Media Bindings' },
    },
  },
};

const remotionDescriptor: AstridElementDescriptor = {
  id: 'audio-reactive-colour',
  kind: 'effect',
  packId: 'rendering',
  revision: PG1_REMOTION_REVISION,
  componentPath: 'packs/rendering/rendering/elements/effects/audio-reactive-colour/component.tsx',
  schema: {
    title: 'Audio-reactive colour',
    properties: {
      initialColor: { type: 'string', pattern: '^#[0-9A-Fa-f]{6}$', title: 'Initial Color' },
      schemaVersion: { type: 'integer', enum: [1], title: 'Schema Version' },
      events: { type: 'array', items: { type: 'object' }, title: 'Events' },
    },
  },
};

function pg1Clip(overrides: Record<string, unknown>): ResolvedTimelineClip {
  return {
    at: 1,
    hold: 1,
    track: 'titles',
    params: {},
    ...overrides,
  } as unknown as ResolvedTimelineClip;
}

function renderInspector(
  descriptors: AstridElementDescriptor[],
  clip: ResolvedTimelineClip,
  onChange: ClipPanelProps['onChange'] = vi.fn(),
) {
  runtimeState.descriptors = descriptors;
  return {
    ...render(
      <AstridElementParams
        clip={clip}
        registry={{} as ResolvedTimelineConfig['registry']}
        onChange={onChange}
      />,
    ),
    onChange,
  };
}

describe('AstridElementParams', () => {
  it('matches the exact host owner and pinned revision', () => {
    const clip = clipFor(descriptor);
    expect(resolveAstridElementParamDescriptor(clip, [descriptor], false, undefined)).toBe(descriptor);
    expect(resolveAstridElementParamDescriptor(
      clipFor({ ...descriptor, packId: 'other-owner' }),
      [descriptor],
      false,
      undefined,
    )).toBeUndefined();
    expect(resolveAstridElementParamDescriptor(
      clipFor({ ...descriptor, revision: 'stale-revision' }),
      [descriptor],
      false,
      undefined,
    )).toBeUndefined();

    renderForm();
    expect(screen.getByTestId('astrid-element-params')).toBeTruthy();
  });

  it('preserves existing params and writes through the current host descriptor', () => {
    const { onChange } = renderForm({ params: { selectedSegmentIndex: 2, futureParam: 'keep-me' } });
    fireEvent.change(screen.getByLabelText('Selected Segment Index'), { target: { value: '1' } });
    fireEvent.click(screen.getByTestId('astrid-element-accept'));
    expect(onChange).toHaveBeenLastCalledWith({
      params: { selectedSegmentIndex: 1, futureParam: 'keep-me' },
    });
  });

  it('does not expose the form for read-only timelines or stale host registrations', () => {
    const readOnly = renderForm({ readOnly: true });
    expect(screen.queryByTestId('astrid-element-params')).toBeNull();
    readOnly.unmount();

    const stale = renderForm({ reference: { ...descriptor, revision: 'stale-revision' } });
    expect(screen.queryByTestId('astrid-element-params')).toBeNull();
    stale.unmount();
  });

  it('uses distinct field ids for two form instances', () => {
    runtimeState.descriptors = [descriptor];
    render(
      <>
        <AstridElementParams
          clip={clipFor(descriptor)}
          registry={{} as ResolvedTimelineConfig['registry']}
          onChange={() => undefined}
        />
        <AstridElementParams
          clip={clipFor(descriptor)}
          registry={{} as ResolvedTimelineConfig['registry']}
          onChange={() => undefined}
        />
      </>,
    );
    const fields = screen.getAllByLabelText('Selected Segment Index');
    expect(fields).toHaveLength(2);
    expect(fields[0].id).not.toBe(fields[1].id);
  });
});

describe('AstridElementParams PG-1 examples', () => {
  it('managed file with no producer exposes no fictitious controls', () => {
    const managed = pg1Clip({
      id: 'pg1-managed-clip',
      track: 'video',
      at: 0,
      hold: undefined,
      to: 6,
      clipType: 'media',
      asset: 'pg1-plate',
      elementRef: undefined,
      params: {},
    });
    const onChange = vi.fn();
    const { container } = renderInspector(
      [pythonFixtureDescriptor, remotionDescriptor],
      managed,
      onChange,
    );
    expect(screen.queryByTestId('astrid-element-params')).toBeNull();
    expect(screen.queryByTestId('astrid-element-stale-params')).toBeNull();
    expect(screen.queryByTestId('astrid-element-unavailable-params')).toBeNull();
    expect(screen.queryByTestId('astrid-element-source-revision')).toBeNull();
    expect(container.querySelectorAll('input, button, select, textarea')).toHaveLength(0);
    expect(onChange).not.toHaveBeenCalled();
  });

  it('Python fixture (py_fixture, not an installed example) inspects with supported controls only', () => {
    const clip = pg1Clip({
      id: 'pg1-python-clip',
      clipType: 'py-square',
      elementRef: {
        id: 'py-square',
        kind: 'effect',
        packId: 'py_fixture',
        revision: PG1_PYTHON_REVISION,
      },
      params: { size: 20, color: [0, 0, 255, 128] },
    });
    const onChange = vi.fn();
    renderInspector([pythonFixtureDescriptor], clip, onChange);

    expect(screen.getByTestId('astrid-element-params')).toBeTruthy();
    expect(screen.getByTestId('astrid-element-source-revision').textContent)
      .toBe(`Source revision ${PG1_PYTHON_REVISION}`);
    // Supported integer and number-array (tint) controls are shown; the
    // unsupported object shape hides.
    expect(screen.getByLabelText('Size')).toBeTruthy();
    expect(screen.getByLabelText('Color')).toBeTruthy();
    expect(screen.queryByLabelText('Media Bindings')).toBeNull();
    // Selection/inspection alone invokes nothing.
    expect(onChange).not.toHaveBeenCalled();
  });

  it('registered Remotion composition inspects, hides the events control and shows its source revision', () => {
    const clip = pg1Clip({
      id: 'pg1-remotion-clip',
      clipType: 'audio-reactive-colour',
      elementRef: {
        id: 'audio-reactive-colour',
        kind: 'effect',
        packId: 'rendering',
        revision: PG1_REMOTION_REVISION,
      },
      params: {
        schemaVersion: 1,
        initialColor: '#3A7BD5',
        events: [
          { frame: 1, color: '#3A7BD5' },
          { frame: 6, color: '#D53A7B' },
        ],
      },
    });
    const onChange = vi.fn();
    renderInspector([remotionDescriptor], clip, onChange);

    expect(screen.getByTestId('astrid-element-params')).toBeTruthy();
    expect(screen.getByTestId('astrid-element-source-revision').textContent)
      .toBe(`Source revision ${PG1_REMOTION_REVISION}`);
    expect(screen.getByLabelText('Initial Color')).toBeTruthy();
    expect(screen.getByLabelText('Schema Version')).toBeTruthy();
    // Array-of-objects events have no native control, so they are hidden.
    expect(screen.queryByLabelText('Events')).toBeNull();
    expect(onChange).not.toHaveBeenCalled();
  });

  it('unavailable producer names its provider, shows the pinned source revision and hides controls', () => {
    const clip = pg1Clip({
      id: 'pg1-python-clip',
      clipType: 'py-square',
      elementRef: {
        id: 'py-square',
        kind: 'effect',
        packId: 'py_fixture',
        revision: PG1_PYTHON_REVISION,
      },
      params: { size: 20, color: [0, 0, 255, 128] },
    });
    const onChange = vi.fn();
    const { container } = renderInspector([], clip, onChange);

    expect(screen.queryByTestId('astrid-element-params')).toBeNull();
    expect(screen.getByTestId('astrid-element-unavailable-params')).toBeTruthy();
    expect(screen.getByTestId('astrid-element-inspection-state').textContent)
      .toMatch(/Unavailable producer/);
    expect(screen.getByTestId('astrid-element-inspection-state').textContent)
      .toContain('py_fixture');
    expect(screen.getByTestId('astrid-element-source-revision').textContent)
      .toBe(`Source revision ${PG1_PYTHON_REVISION}`);
    expect(container.querySelectorAll('input, button, select, textarea')).toHaveLength(0);
    expect(onChange).not.toHaveBeenCalled();
  });

  it('stale pin is labelled stale with both revisions and exposes no controls', () => {
    const clip = pg1Clip({
      id: 'pg1-remotion-clip',
      clipType: 'audio-reactive-colour',
      elementRef: {
        id: 'audio-reactive-colour',
        kind: 'effect',
        packId: 'rendering',
        revision: PG1_REMOTION_REVISION,
      },
      params: { schemaVersion: 1, initialColor: '#3A7BD5', events: [] },
    });
    const available = { ...remotionDescriptor, revision: PG1_REMOTION_AVAILABLE_REVISION };
    const onChange = vi.fn();
    const { container } = renderInspector([available], clip, onChange);

    expect(screen.queryByTestId('astrid-element-params')).toBeNull();
    expect(screen.getByTestId('astrid-element-stale-params')).toBeTruthy();
    expect(screen.getByTestId('astrid-element-inspection-state').textContent)
      .toMatch(/Stale source revision/);
    expect(screen.getByTestId('astrid-element-source-revision').textContent)
      .toBe(`Source revision ${PG1_REMOTION_REVISION}`);
    expect(screen.getByText(`Available revision ${PG1_REMOTION_AVAILABLE_REVISION}`)).toBeTruthy();
    expect(container.querySelectorAll('input, button, select, textarea')).toHaveLength(0);
    expect(onChange).not.toHaveBeenCalled();
  });

  it('selection alone invokes no producer or change on either editable example', () => {
    runtimeState.descriptors = [pythonFixtureDescriptor, remotionDescriptor];
    const onPythonChange = vi.fn();
    const onRemotionChange = vi.fn();
    render(
      <>
        <AstridElementParams
          clip={pg1Clip({
            id: 'pg1-python-clip',
            clipType: 'py-square',
            elementRef: {
              id: 'py-square',
              kind: 'effect',
              packId: 'py_fixture',
              revision: PG1_PYTHON_REVISION,
            },
            params: { size: 20, color: [0, 0, 255, 128] },
          })}
          registry={{} as ResolvedTimelineConfig['registry']}
          onChange={onPythonChange}
        />
        <AstridElementParams
          clip={pg1Clip({
            id: 'pg1-remotion-clip',
            clipType: 'audio-reactive-colour',
            elementRef: {
              id: 'audio-reactive-colour',
              kind: 'effect',
              packId: 'rendering',
              revision: PG1_REMOTION_REVISION,
            },
            params: { schemaVersion: 1, initialColor: '#3A7BD5', events: [] },
          })}
          registry={{} as ResolvedTimelineConfig['registry']}
          onChange={onRemotionChange}
        />
      </>,
    );
    expect(screen.getAllByTestId('astrid-element-params')).toHaveLength(2);
    expect(screen.getAllByTestId('astrid-element-source-revision')).toHaveLength(2);
    expect(onPythonChange).not.toHaveBeenCalled();
    expect(onRemotionChange).not.toHaveBeenCalled();
  });
});

// PG-2a: edit one graphic. The mocked runtime above is the test provider: it
// supplies host descriptors and captures each panel's emitted patch through
// its onChange, exactly as the PG-1 commit path receives `onChange({params})`.
describe('AstridElementParams PG-2a edit one graphic', () => {
  const paramsA = { size: 20, color: [0, 0, 255, 128] };
  const paramsB = { size: 30, color: [1, 2, 3, 4] };

  function pythonClip(
    id: string,
    params: Record<string, unknown>,
    revision: string = PG1_PYTHON_REVISION,
  ): ResolvedTimelineClip {
    return pg1Clip({
      id,
      clipType: 'py-square',
      elementRef: {
        id: 'py-square',
        kind: 'effect',
        packId: 'py_fixture',
        revision,
      },
      params,
    });
  }

  function twoPythonInstances(
    onAChange: ClipPanelProps['onChange'],
    onBChange: ClipPanelProps['onChange'],
    nextParamsB: Record<string, unknown> = paramsB,
  ) {
    return (
      <>
        <AstridElementParams
          clip={pythonClip('pg2a-clip-a', paramsA)}
          registry={{} as ResolvedTimelineConfig['registry']}
          onChange={onAChange}
        />
        <AstridElementParams
          clip={pythonClip('pg2a-clip-b', nextParamsB)}
          registry={{} as ResolvedTimelineConfig['registry']}
          onChange={onBChange}
        />
      </>
    );
  }

  function sizeValues(): string[] {
    return screen.getAllByLabelText('Size').map((field) => (field as HTMLInputElement).value);
  }

  it('repeats PG-2 inspection with two instances and Cancel leaves both untouched', () => {
    const onAChange = vi.fn();
    const onBChange = vi.fn();
    runtimeState.descriptors = [pythonFixtureDescriptor];
    render(twoPythonInstances(onAChange, onBChange));

    // PG-2 facts for both instances, and inspecting invokes nothing.
    expect(screen.getAllByTestId('astrid-element-params')).toHaveLength(2);
    expect(screen.getAllByTestId('astrid-element-source-revision')).toHaveLength(2);
    expect(screen.getAllByLabelText('Color')).toHaveLength(2);
    expect(sizeValues()).toEqual(['20', '30']);
    expect(onAChange).not.toHaveBeenCalled();
    expect(onBChange).not.toHaveBeenCalled();

    // Staging an edit on B commits nothing on either instance.
    fireEvent.change(screen.getAllByLabelText('Size')[1], { target: { value: '99' } });
    expect(onAChange).not.toHaveBeenCalled();
    expect(onBChange).not.toHaveBeenCalled();

    fireEvent.click(within(screen.getAllByTestId('astrid-element-params')[1]).getByTestId('astrid-element-cancel'));
    expect(onAChange).not.toHaveBeenCalled();
    expect(onBChange).not.toHaveBeenCalled();
    expect(sizeValues()).toEqual(['20', '30']);

    // The cancelled draft is gone: a fresh staged edit accepts from the
    // original basis, and A is still untouched.
    fireEvent.change(screen.getAllByLabelText('Size')[1], { target: { value: '55' } });
    fireEvent.click(within(screen.getAllByTestId('astrid-element-params')[1]).getByTestId('astrid-element-accept'));
    expect(onBChange).toHaveBeenCalledTimes(1);
    expect(onBChange).toHaveBeenLastCalledWith({ params: { size: 55, color: [1, 2, 3, 4] } });
    expect(onAChange).not.toHaveBeenCalled();
  });

  // The emitted patch and its inverse for A and B through the real PG-1
  // commit path and the fake provider transport are proved in
  // timelineLocalSaveHandoff.test.ts ("edits one of two py_fixture instances").
  it('Accept B once emits one params patch from B and none from A', () => {
    const onAChange = vi.fn();
    const onBChange = vi.fn();
    runtimeState.descriptors = [pythonFixtureDescriptor];
    render(twoPythonInstances(onAChange, onBChange));

    fireEvent.change(screen.getAllByLabelText('Size')[1], { target: { value: '42' } });
    expect(onBChange).not.toHaveBeenCalled();
    fireEvent.click(within(screen.getAllByTestId('astrid-element-params')[1]).getByTestId('astrid-element-accept'));

    // Exactly one commit, for B only, preserving B's other saved params.
    expect(onAChange).not.toHaveBeenCalled();
    expect(onBChange).toHaveBeenCalledTimes(1);
    const patch = onBChange.mock.calls[0][0] as { params: Record<string, unknown> };
    expect(patch).toEqual({ params: { size: 42, color: [1, 2, 3, 4] } });
    expect(sizeValues()).toEqual(['20', '42']);
    expect(screen.queryByTestId('astrid-element-refused')).toBeNull();
  });

  it('refuses Accept when the params basis moved underneath the staged edit', () => {
    const onAChange = vi.fn();
    const onBChange = vi.fn();
    runtimeState.descriptors = [pythonFixtureDescriptor];
    const view = render(twoPythonInstances(onAChange, onBChange));

    fireEvent.change(screen.getAllByLabelText('Size')[1], { target: { value: '42' } });
    // The saved params for B change outside the draft before Accept.
    view.rerender(twoPythonInstances(onAChange, onBChange, { size: 77, color: [1, 2, 3, 4] }));
    fireEvent.click(within(screen.getAllByTestId('astrid-element-params')[1]).getByTestId('astrid-element-accept'));

    expect(onBChange).not.toHaveBeenCalled();
    expect(onAChange).not.toHaveBeenCalled();
    // The refusal is not silent: B says the edit was not applied, A says nothing.
    expect(sizeValues()).toEqual(['20', '77']);
    expect(screen.getAllByTestId('astrid-element-refused')).toHaveLength(1);
    expect(within(screen.getAllByTestId('astrid-element-params')[1]).getByTestId('astrid-element-refused').textContent)
      .toBe('The graphic changed; your edit was not applied.');

    // The refused draft rebased to the current saved params: a fresh staged
    // edit now accepts against size 77's basis, and clears the notice.
    fireEvent.change(screen.getAllByLabelText('Size')[1], { target: { value: '88' } });
    expect(screen.queryByTestId('astrid-element-refused')).toBeNull();
    fireEvent.click(within(screen.getAllByTestId('astrid-element-params')[1]).getByTestId('astrid-element-accept'));
    expect(onBChange).toHaveBeenCalledTimes(1);
    expect(onBChange).toHaveBeenLastCalledWith({ params: { size: 88, color: [1, 2, 3, 4] } });
    expect(onAChange).not.toHaveBeenCalled();
  });

  it('refuses Accept when the pinned descriptor basis moved underneath the staged edit', () => {
    const nextRevision = `sha256:${'3'.repeat(64)}`;
    const onChange = vi.fn();
    runtimeState.descriptors = [pythonFixtureDescriptor];
    const view = renderInspector([pythonFixtureDescriptor], pythonClip('pg2a-clip-b', paramsB), onChange);

    fireEvent.change(screen.getByLabelText('Size'), { target: { value: '42' } });
    expect(onChange).not.toHaveBeenCalled();

    runtimeState.descriptors = [{ ...pythonFixtureDescriptor, revision: nextRevision }];
    view.rerender(
      <AstridElementParams
        clip={pythonClip('pg2a-clip-b', paramsB, nextRevision)}
        registry={{} as ResolvedTimelineConfig['registry']}
        onChange={onChange}
      />,
    );
    fireEvent.click(screen.getByTestId('astrid-element-accept'));

    expect(onChange).not.toHaveBeenCalled();
    expect(screen.getByTestId('astrid-element-refused').textContent).toBe('The graphic changed; your edit was not applied.');

    // The refused draft rebased to the new pinned revision: a fresh staged
    // edit now accepts against it.
    fireEvent.change(screen.getByLabelText('Size'), { target: { value: '55' } });
    fireEvent.click(screen.getByTestId('astrid-element-accept'));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenLastCalledWith({ params: { size: 55, color: [1, 2, 3, 4] } });
  });

  it('follows the same clip through an external params change and undo, accepting the next edit', () => {
    const onChange = vi.fn();
    runtimeState.descriptors = [pythonFixtureDescriptor];
    const panel = (size: number) => (
      <AstridElementParams
        clip={pythonClip('pg2a-clip-b', { size, color: [1, 2, 3, 4] })}
        registry={{} as ResolvedTimelineConfig['registry']}
        onChange={onChange}
      />
    );
    const view = render(panel(30));

    // The same clip's saved params move with no staged edit: the panel shows
    // the new values instead of the stale draft it was opened with.
    view.rerender(panel(77));
    expect(sizeValues()).toEqual(['77']);
    expect(onChange).not.toHaveBeenCalled();

    // Accept commits the staged 42 against the rebased basis.
    fireEvent.change(screen.getByLabelText('Size'), { target: { value: '42' } });
    fireEvent.click(screen.getByTestId('astrid-element-accept'));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenLastCalledWith({ params: { size: 42, color: [1, 2, 3, 4] } });
    expect(sizeValues()).toEqual(['42']);

    // The commit lands (42), then undo returns the saved params to 30: the
    // panel follows, so the next Accept is not refused against a stale basis.
    view.rerender(panel(42));
    expect(sizeValues()).toEqual(['42']);
    view.rerender(panel(30));
    expect(sizeValues()).toEqual(['30']);
    expect(screen.queryByTestId('astrid-element-refused')).toBeNull();

    // Accept once, undo, accept: the second Accept is emitted, not refused,
    // and the edit is not discarded.
    fireEvent.click(screen.getByTestId('astrid-element-accept'));
    expect(onChange).toHaveBeenCalledTimes(2);
    expect(onChange).toHaveBeenLastCalledWith({ params: { size: 30, color: [1, 2, 3, 4] } });
    expect(screen.queryByTestId('astrid-element-refused')).toBeNull();

    // A fresh edit still commits from the 30 basis.
    fireEvent.change(screen.getByLabelText('Size'), { target: { value: '55' } });
    fireEvent.click(screen.getByTestId('astrid-element-accept'));
    expect(onChange).toHaveBeenCalledTimes(3);
    expect(onChange).toHaveBeenLastCalledWith({ params: { size: 55, color: [1, 2, 3, 4] } });
  });

  it('follows the same clip through a pinned revision change with no staged edit', () => {
    const nextRevision = `sha256:${'4'.repeat(64)}`;
    const onChange = vi.fn();
    runtimeState.descriptors = [pythonFixtureDescriptor];
    const view = renderInspector([pythonFixtureDescriptor], pythonClip('pg2a-clip-b', paramsB), onChange);

    // The pin moves to a revision the host still offers, with no staged edit:
    // the panel rebases its identity basis instead of keeping the old one.
    runtimeState.descriptors = [{ ...pythonFixtureDescriptor, revision: nextRevision }];
    view.rerender(
      <AstridElementParams
        clip={pythonClip('pg2a-clip-b', paramsB, nextRevision)}
        registry={{} as ResolvedTimelineConfig['registry']}
        onChange={onChange}
      />,
    );
    expect(screen.getByTestId('astrid-element-source-revision').textContent)
      .toBe(`Source revision ${nextRevision}`);

    // The rebased basis accepts: the pin move alone does not refuse the edit.
    fireEvent.click(screen.getByTestId('astrid-element-accept'));
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(onChange).toHaveBeenLastCalledWith({ params: { ...paramsB } });
    expect(screen.queryByTestId('astrid-element-refused')).toBeNull();
  });

  // R1.4: the example tint is a number array (`color: [r, g, b, a]`), so it
  // must be editable. The test provider's document holds one params entry per
  // instance, patched only through the panel that owns the clip.
  it("edits B's color, emits one patch for B only, and its inverse restores both A and B", () => {
    runtimeState.descriptors = [pythonFixtureDescriptor];
    const document: Record<string, Record<string, unknown>> = {
      'pg2a-clip-a': { ...paramsA },
      'pg2a-clip-b': { ...paramsB },
    };
    const emitted: Array<{ id: string; params: Record<string, unknown> }> = [];
    const patchFor = (id: string) => (patch: { params: Record<string, unknown> }) => {
      emitted.push({ id, params: patch.params });
      document[id] = patch.params;
    };
    render(twoPythonInstances(patchFor('pg2a-clip-a'), patchFor('pg2a-clip-b')));
    const before = { ...document };

    // The tint is an editable control on both instances.
    const colorFields = screen.getAllByLabelText('Color') as HTMLInputElement[];
    expect(colorFields.map((field) => field.value)).toEqual(['[0,0,255,128]', '[1,2,3,4]']);

    // Staging a color edit on B commits nothing on either instance.
    fireEvent.change(colorFields[1], { target: { value: '[9, 8, 7, 6]' } });
    expect(emitted).toHaveLength(0);

    fireEvent.click(within(screen.getAllByTestId('astrid-element-params')[1]).getByTestId('astrid-element-accept'));

    // Exactly one patch, for id:B only, preserving B's other saved params.
    expect(emitted).toHaveLength(1);
    const [patch] = emitted;
    expect(patch.id).toBe('pg2a-clip-b');
    expect(patch.params).toEqual({ size: 30, color: [9, 8, 7, 6] });
    expect(document['pg2a-clip-a']).toEqual(paramsA);
    expect(document['pg2a-clip-b']).toEqual({ size: 30, color: [9, 8, 7, 6] });

    // The inverse patch (B's pre-edit params) restores both A and B exactly.
    const inverse = { id: patch.id, params: before[patch.id] };
    expect(inverse.params).toEqual(paramsB);
    document[inverse.id] = inverse.params;
    expect(document).toEqual(before);
  });

  // R1.4: the inverse is reachable through the panel itself, not only built by
  // hand. Editing B's color back to its saved value emits the restoring patch
  // from B alone, and applying it returns both instances to their pre-edit
  // document.
  it("emits the inverse patch from B's panel and restores both A and B", () => {
    runtimeState.descriptors = [pythonFixtureDescriptor];
    const document: Record<string, Record<string, unknown>> = {
      'pg2a-clip-a': { ...paramsA },
      'pg2a-clip-b': { ...paramsB },
    };
    const before = { 'pg2a-clip-a': { ...paramsA }, 'pg2a-clip-b': { ...paramsB } };
    const emitted: Array<{ id: string; params: Record<string, unknown> }> = [];
    const patchFor = (id: string) => (patch: { params: Record<string, unknown> }) => {
      emitted.push({ id, params: patch.params });
      document[id] = patch.params;
    };
    const view = render(twoPythonInstances(patchFor('pg2a-clip-a'), patchFor('pg2a-clip-b')));

    // Forward edit: B's color changes and one patch for B alone is emitted.
    fireEvent.change((screen.getAllByLabelText('Color') as HTMLInputElement[])[1], {
      target: { value: '[9, 8, 7, 6]' },
    });
    fireEvent.click(within(screen.getAllByTestId('astrid-element-params')[1]).getByTestId('astrid-element-accept'));
    expect(emitted).toHaveLength(1);
    expect(emitted[0]).toEqual({ id: 'pg2a-clip-b', params: { size: 30, color: [9, 8, 7, 6] } });

    // The inverse goes through the same panel: B re-renders at its edited
    // params, its color is set back, and Accept emits the restoring patch.
    view.rerender(twoPythonInstances(patchFor('pg2a-clip-a'), patchFor('pg2a-clip-b'), document['pg2a-clip-b']));
    fireEvent.change((screen.getAllByLabelText('Color') as HTMLInputElement[])[1], {
      target: { value: '[1, 2, 3, 4]' },
    });
    fireEvent.click(within(screen.getAllByTestId('astrid-element-params')[1]).getByTestId('astrid-element-accept'));

    expect(emitted).toHaveLength(2);
    expect(emitted[1]).toEqual({ id: 'pg2a-clip-b', params: paramsB });
    expect(document).toEqual(before);
  });
});

// R1.3: a clip's output copy has its own status, render quality and
// provenance. The provider below is the test provider: it owns the copy facts
// per clip, exactly as the editor host does, and the panel only presents them.
describe('AstridElementParams output copy', () => {
  const provenance = { renderIdentity: 'rendering@sha256:5', taskId: 'task-5', attemptId: 'attempt-2' };
  const remotionClip = pg1Clip({
    id: 'pg1-remotion-clip',
    clipType: 'audio-reactive-colour',
    elementRef: {
      id: 'audio-reactive-colour',
      kind: 'effect',
      packId: 'rendering',
      revision: PG1_REMOTION_REVISION,
    },
    params: { schemaVersion: 1, initialColor: '#3A7BD5', events: [] },
  });

  function renderWithOutputCopy(
    copy: AstridOutputCopy,
    descriptors: AstridElementDescriptor[],
    clipId: string = remotionClip.id,
  ) {
    runtimeState.descriptors = descriptors;
    return render(
      <AstridOutputCopyContext.Provider value={{ [clipId]: copy }}>
        <AstridElementParams
          clip={remotionClip}
          registry={{} as ResolvedTimelineConfig['registry']}
          onChange={() => undefined}
        />
      </AstridOutputCopyContext.Provider>,
    );
  }

  it('renders a current output copy with its render quality and provenance', () => {
    renderWithOutputCopy({ status: 'current', quality: 'preview', provenance }, [remotionDescriptor]);

    const section = screen.getByTestId('astrid-element-params');
    expect(within(section).getByTestId('astrid-output-copy-status').textContent).toBe('Output copy current');
    expect(within(section).getByTestId('astrid-output-copy-quality').textContent).toBe('Render quality preview');
    expect(within(section).getByTestId('astrid-output-copy-provenance').textContent)
      .toBe('Rendered by rendering@sha256:5 (task task-5, attempt attempt-2)');
  });

  it('renders a stale output copy from the provider while the source revision is current', () => {
    // The copy status is the provider's fact: it is not read from the source
    // inspection state, which is current for this clip and keeps its form.
    renderWithOutputCopy({ status: 'stale', quality: 'final', provenance }, [remotionDescriptor]);

    const section = screen.getByTestId('astrid-element-params');
    expect(screen.queryByTestId('astrid-element-stale-params')).toBeNull();
    expect(screen.getByLabelText('Initial Color')).toBeTruthy();
    expect(within(section).getByTestId('astrid-output-copy-status').textContent).toBe('Output copy stale');
    expect(within(section).getByTestId('astrid-output-copy-quality').textContent).toBe('Render quality final');
    expect(within(section).getByTestId('astrid-output-copy-provenance').textContent)
      .toBe('Rendered by rendering@sha256:5 (task task-5, attempt attempt-2)');
  });

  it('renders an unavailable output copy with no render quality or provenance', () => {
    renderWithOutputCopy({ status: 'unavailable', quality: null, provenance: null }, [remotionDescriptor]);

    const section = screen.getByTestId('astrid-element-params');
    expect(within(section).getByTestId('astrid-output-copy-status').textContent).toBe('Output copy unavailable');
    expect(screen.queryByTestId('astrid-output-copy-quality')).toBeNull();
    expect(screen.queryByTestId('astrid-output-copy-provenance')).toBeNull();
  });

  it('shows the copy facts beside a stale source revision and an unavailable producer', () => {
    const staleSource = renderWithOutputCopy(
      { status: 'current', quality: 'preview', provenance },
      [{ ...remotionDescriptor, revision: PG1_REMOTION_AVAILABLE_REVISION }],
    );
    const staleSection = screen.getByTestId('astrid-element-stale-params');
    expect(within(staleSection).getByTestId('astrid-element-inspection-state').textContent)
      .toMatch(/Stale source revision/);
    expect(within(staleSection).getByTestId('astrid-output-copy-status').textContent).toBe('Output copy current');
    expect(within(staleSection).getByTestId('astrid-output-copy-quality').textContent).toBe('Render quality preview');
    staleSource.unmount();

    const unavailableProducer = renderWithOutputCopy(
      { status: 'stale', quality: 'preview', provenance },
      [],
    );
    const unavailableSection = screen.getByTestId('astrid-element-unavailable-params');
    expect(within(unavailableSection).getByTestId('astrid-element-inspection-state').textContent)
      .toMatch(/Unavailable producer/);
    expect(within(unavailableSection).getByTestId('astrid-output-copy-status').textContent).toBe('Output copy stale');
    expect(within(unavailableSection).getByTestId('astrid-output-copy-provenance').textContent)
      .toBe('Rendered by rendering@sha256:5 (task task-5, attempt attempt-2)');
    expect(unavailableSection.querySelectorAll('input, button, select, textarea')).toHaveLength(0);
    unavailableProducer.unmount();
  });

  it('claims no output copy for a clip the provider has no record for', () => {
    renderWithOutputCopy({ status: 'current', quality: 'preview', provenance }, [remotionDescriptor], 'another-clip');

    expect(screen.getByTestId('astrid-element-params')).toBeTruthy();
    expect(screen.queryByTestId('astrid-output-copy')).toBeNull();
  });
});
