import { describe, expect, it, vi } from 'vitest';
import type { HistoryEntry, HistoryPage } from '@/integrations/runtime/timeline-commit-types.ts';
import { bindReferenceInspector } from './referenceInspector.ts';
import type { ReferenceEdit, ReferencePreview } from '../../data/referenceInspector.ts';
import trace from './__fixtures__/reference-inspector/requests.json';
import edit from './__fixtures__/reference-inspector/history-edit-reference.json';
import reset from './__fixtures__/reference-inspector/history-reset-reference.json';

// A single synthetic project, captured from the scoped Agent SDK and native Runtime.
// Keep the history rows intact so these tests exercise the production commit decoder.
const project = edit.receipt.project_id;
const timeline = edit.receipt.result.canonical_document.timeline_id;
const preview = trace[0].input as ReferencePreview;
const request = trace[2].input as ReferenceEdit;
const resetRequest = trace[8].input as ReferenceEdit;
const row = edit as unknown as HistoryEntry;
const other = reset as unknown as HistoryEntry;
const page = (items: HistoryEntry[] = [other, row], cursor: string | null = null): HistoryPage => ({
  head: { publication_id: other.publication_id, revision_id: other.revision_id },
  items, next_cursor: cursor,
});

function setup(index = 2, scope = project, documentId = timeline) {
  const calls = {
    preview: vi.fn(async (_input: ReferencePreview): Promise<unknown> => trace[index].response),
    edit: vi.fn(async (_input: ReferenceEdit): Promise<unknown> => trace[index].response),
  };
  const history = { listTimelineCommits: vi.fn(async () => page()) };
  return { client: bindReferenceInspector(scope, documentId, calls, history), calls, history };
}

describe('scoped reference inspector', () => {
  it('previews the real descriptor and preserves disabled settings without the host', async () => {
    const { client, calls } = setup(0);
    expect(await client.preview(preview)).toMatchObject({ kind: 'preview', offer: {
      selection: 'ec338d31305c', choices: [{ provider: 'alternate.alternate' }, { provider: 'ramp.ramp' }],
    } });
    calls.preview.mockResolvedValueOnce(trace[6].response);
    expect(await client.preview(trace[6].input as ReferencePreview)).toMatchObject({
      kind: 'preview', offer: { choices: [], saved: { values: [{ input_id: 'street', value: 0.65 }] } },
    });
    expect(calls.edit).not.toHaveBeenCalled();
  });

  it('decodes the captured write, its replay and the verified reset back to the original revision', async () => {
    const { client, calls, history } = setup();
    const accepted = { kind: 'accepted', revisionId: row.revision_id, publicationId: row.publication_id };
    expect(await client.edit(request)).toEqual(accepted);
    calls.edit.mockResolvedValueOnce(trace[3].response);
    expect(await client.edit(request)).toEqual(accepted);
    calls.edit.mockResolvedValueOnce(trace[7].response);
    expect(await client.edit(resetRequest)).toEqual({ kind: 'unknown' });
    expect(history.listTimelineCommits).toHaveBeenCalledTimes(2);
    calls.edit.mockResolvedValueOnce(trace[8].response);
    expect(await client.edit(resetRequest)).toEqual({
      kind: 'accepted', publicationId: other.publication_id, revisionId: preview.expected_revision,
    });
    expect(calls.edit.mock.calls[2]).toEqual(calls.edit.mock.calls[3]);
  });

  it('searches older history pages and checks a stable head', async () => {
    const { client, history } = setup();
    history.listTimelineCommits.mockResolvedValueOnce(page([other], 'older')).mockResolvedValueOnce(page([row]));
    expect(await client.edit(request)).toMatchObject({ kind: 'accepted' });
    expect(history.listTimelineCommits).toHaveBeenLastCalledWith(timeline, 'older', 50);
    history.listTimelineCommits.mockResolvedValueOnce(page([], 'older')).mockResolvedValueOnce({
      ...page([row]), head: { ...page().head, publication_id: 'moved' },
    });
    expect(await client.edit(request)).toEqual({ kind: 'read-failed' });
  });

  it.each([
    ['missing', page([other])],
    ['duplicate', page([row, row])],
    ['loop', page([], 'again')],
    ['legacy', page([{ ...row, intent: 'legacy_unknown' }])],
    ['wrong revision', page([{ ...row, revision_id: 'changed' }])],
    ['wrong receipt', page([{ ...row, receipt: other.receipt }])],
    ['invalid document', page([{ ...row, receipt: { ...row.receipt, result: {
      ...edit.receipt.result, canonical_document: {},
    } } }])],
  ] as const)('rejects %s history without resubmitting', async (_, broken) => {
    const { client, history, calls } = setup();
    history.listTimelineCommits.mockResolvedValue(broken);
    expect(await client.edit(request)).toEqual({ kind: 'read-failed' });
    expect(calls.edit).toHaveBeenCalledTimes(1);
  });

  it('refuses another project or timeline and rejects an unrelated successful response', async () => {
    expect(await setup(2, 'other').client.edit(request)).toEqual({ kind: 'read-failed' });
    expect(await setup(2, project, 'other').client.edit(request)).toEqual({ kind: 'read-failed' });
    expect(await setup().client.edit(resetRequest)).toEqual({ kind: 'read-failed' });
  });

  it('distinguishes no-op, stale, rejected, accepted-but-unread and lost responses', async () => {
    const { client, calls, history } = setup(5);
    expect(await client.edit(request)).toMatchObject({ kind: 'moved' });
    calls.edit.mockResolvedValueOnce({ ok: false, error: { code: 'validation_error', message: 'Refused' } });
    expect(await client.edit(request)).toMatchObject({ kind: 'refused' });
    calls.edit.mockResolvedValueOnce({ ok: false, error: { code: 'read_failed' } });
    expect(await client.edit(request)).toEqual({ kind: 'read-failed' });
    calls.edit.mockRejectedValueOnce(new Error('offline'));
    expect(await client.edit(request)).toEqual({ kind: 'unknown' });
    calls.edit.mockResolvedValueOnce({ ok: true, data: { request_id: request.request_id,
      revision: request.expected_revision, unchanged: true } });
    expect(await client.edit(request)).toEqual({ kind: 'unchanged' });
    expect(history.listTimelineCommits).not.toHaveBeenCalled();
  });

  it.each(['schema', 'placement', 'revision', 'operation', 'components', 'incomplete saved rows'])(
    'blocks an incompatible preview for %s', async (problem) => {
      const { client, calls } = setup(0);
      const data = structuredClone(trace[0].response.data!);
      if (problem === 'schema') data.schema!.maximum = 99;
      if (problem === 'placement') data.query!.input_id = 'another';
      if (problem === 'revision') data.query!.expected_revision = 'older';
      if (problem === 'operation') data.query!.version = 2;
      if (problem === 'components') data.applicability!.components = ['audio'];
      if (problem === 'incomplete saved rows') Object.assign(data, { saved: { values: [] } });
      calls.preview.mockResolvedValueOnce({ ok: true, data });
      expect(await client.preview(preview)).toMatchObject({ kind: 'refused' });
      expect(calls.edit).not.toHaveBeenCalled();
    },
  );
});
