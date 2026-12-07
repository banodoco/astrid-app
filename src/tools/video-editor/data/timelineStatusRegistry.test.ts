import { describe, expect, it } from 'vitest';
import { BUILTIN_TIMELINE_STATUSES } from '@/tools/video-editor/types/index.ts';
import { buildTimelineStatusRegistry } from './timelineStatusRegistry.ts';

const custom = {
  id: 'x-temp-vo',
  label: 'Temporary voice',
  colour: '#123abc',
  renders: false,
  description: 'Scratch narration.',
};
const metaWith = (...statuses: unknown[]) => ({ astrid: { statuses } });

describe('timeline status registry', () => {
  it('contains every built-in with its canonical colour, label and render flag', () => {
    const registry = buildTimelineStatusRegistry();
    expect([...registry.keys()]).toEqual([...BUILTIN_TIMELINE_STATUSES]);
    expect([...registry.values()].map(({ label, colour, renders }) => ({ label, colour, renders }))).toEqual([
      { label: 'Output', colour: '#22c55e', renders: true },
      { label: 'Reference', colour: '#64748b', renders: false },
      { label: 'Previs', colour: '#a78bfa', renders: false },
      { label: 'Guide', colour: '#38bdf8', renders: false },
      { label: 'Draft', colour: '#f59e0b', renders: false },
    ]);
    expect([...registry.values()].every(entry => entry.description.length > 0)).toBe(true);
  });

  it('loads project statuses, retaining both render choices and colours without mutating metadata', () => {
    const deliverable = { ...custom, id: 'x-deliverable', colour: '#abcdef', renders: true };
    const meta = metaWith(custom, deliverable);
    const before = JSON.stringify(meta);
    const registry = buildTimelineStatusRegistry(meta);
    expect(registry.size).toBe(7);
    expect(registry.get('x-temp-vo')).toEqual(custom);
    expect(registry.get('x-deliverable')).toEqual(deliverable);
    expect(registry.get('output')?.renders).toBe(true);
    expect(JSON.stringify(meta)).toBe(before);
    expect(buildTimelineStatusRegistry().has('x-temp-vo')).toBe(false);
  });

  it('uses only the canonical namespace and supports projects without declarations', () => {
    expect(buildTimelineStatusRegistry({}).size).toBe(5);
    expect(buildTimelineStatusRegistry({ astrid: { other: true }, statuses: [custom] }).size).toBe(5);
  });

  it.each(['output', 'unknown', 'x-', 'x-Bad'])('refuses non-custom declaration ID %s', id => {
    expect(() => buildTimelineStatusRegistry(metaWith({ ...custom, id }))).toThrow(/\.id must match/);
  });

  it('refuses duplicates instead of replacing their record', () => {
    expect(() => buildTimelineStatusRegistry(metaWith(custom, { ...custom, renders: true }))).toThrow(/duplicate vocabulary id/);
  });

  it.each([
    [null, /must be a record/],
    [{ ...custom, label: ' ' }, /\.label/],
    [{ ...custom, colour: '' }, /\.colour/],
    [{ ...custom, renders: 'false' }, /\.renders/],
    [{ ...custom, description: undefined }, /\.description/],
  ] as const)('refuses malformed declarations (%j)', (row, error) => {
    expect(() => buildTimelineStatusRegistry(metaWith(row))).toThrow(error);
  });

  it('refuses malformed metadata containers', () => {
    expect(() => buildTimelineStatusRegistry([])).toThrow('meta must be an object');
    expect(() => buildTimelineStatusRegistry({ astrid: null })).toThrow('meta.astrid must be an object');
    expect(() => buildTimelineStatusRegistry({ astrid: { statuses: {} } })).toThrow('meta.astrid.statuses must be a list');
  });
});
